-- Workance · actualizar una instalación que ya tiene Mis equipos.
begin;

-- spaces.sql
-- Ejecutar después de teams.sql. Las lecturas por vista usan la cuenta autenticada.

alter table workance_private.teams add column if not exists revision bigint not null default 1;
alter table workance_private.teams add column if not exists revision_tx bigint;
alter table workance_private.goals add column if not exists space_color text check (space_color ~ '^#[A-Fa-f0-9]{6}$');
alter table workance_private.members add column if not exists display_label text;
update workance_private.members m set display_label=workance_private.display_name(m.user_id) where display_label is null;

create index if not exists records_by_day on workance_private.records(team_id,(data->>'date')) where kind='activity';
create index if not exists notes_by_review on workance_private.records(team_id,(data->>'reviewDate')) where kind='note';
create index if not exists updates_by_date on workance_private.updates(created_at,record_id);

-- El nombre identifica un objetivo dentro de un equipo. Los homónimos anteriores conservan sus ID.
create or replace function workance_private.goal_name_key(value text)
returns text language sql immutable strict set search_path='' as $$
    select translate(lower(btrim(regexp_replace(normalize(value,NFC),
        U&'[\0009-\000D \00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g'))),
        'áéíóúü','aeiouu');
$$;
create index if not exists goals_by_team_name_key
    on workance_private.goals(team_id,workance_private.goal_name_key(title));

create or replace function workance_private.check_goal_name()
returns trigger language plpgsql set search_path='' as $$
declare key text:=workance_private.goal_name_key(new.title);
begin
    if tg_op='UPDATE' then
        if new.team_id=old.team_id and key=workance_private.goal_name_key(old.title) then return new; end if;
    end if;
    if key='' then raise exception using errcode='22023',message='Escribe el nombre del objetivo.'; end if;
    -- El mismo bloqueo que las RPC de alta y vinculación serializa escrituras de dos integrantes.
    perform 1 from workance_private.teams where id=new.team_id for update;
    if exists(select 1 from workance_private.goals g where g.team_id=new.team_id
        and g.id<>new.id and workance_private.goal_name_key(g.title)=key) then
        raise exception using errcode='PT409',message='Ya existe un objetivo con ese nombre en el equipo.';
    end if;
    return new;
end;
$$;
revoke all on function workance_private.goal_name_key(text),workance_private.check_goal_name() from public,anon,authenticated;
drop trigger if exists goal_name_checked on workance_private.goals;
create trigger goal_name_checked before insert or update of title,team_id on workance_private.goals
    for each row execute function workance_private.check_goal_name();

create or replace function workance_private.bump_space_revision(p_team uuid)
returns void language sql security definer set search_path='' as $$
    update workance_private.teams set revision=revision+1,revision_tx=txid_current()
    where id=p_team and revision_tx is distinct from txid_current();
$$;
create or replace function workance_private.space_revision_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
    if tg_table_schema='workance_private' and tg_table_name='updates' then
        select r.team_id into target from workance_private.records r
        where r.id=case when tg_op='DELETE' then old.record_id else new.record_id end;
    else
        target:=case when tg_op='DELETE' then old.team_id else new.team_id end;
    end if;
    perform workance_private.bump_space_revision(target);
    return null;
end;
$$;
do $$ declare tbl text; begin
    foreach tbl in array array['records','members','updates','goals','invitations'] loop
        execute format('drop trigger if exists space_changed on workance_private.%I',tbl);
        execute format('create trigger space_changed after insert or update or delete on workance_private.%I for each row execute function workance_private.space_revision_trigger()',tbl);
    end loop;
end $$;

create or replace function workance_private.space_name_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.name is distinct from old.name and new.revision_tx is distinct from txid_current() then
        new.revision:=old.revision+1; new.revision_tx:=txid_current();
    end if;
    return new;
end;
$$;
drop trigger if exists space_renamed on workance_private.teams;
create trigger space_renamed before update of name on workance_private.teams
for each row execute function workance_private.space_name_changed();

create or replace function workance_private.member_display()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    new.display_label:=workance_private.display_name(new.user_id);
    return new;
end;
$$;
drop trigger if exists space_member_name on workance_private.members;
create trigger space_member_name before insert on workance_private.members for each row execute function workance_private.member_display();
create or replace function workance_private.profile_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare label text;
begin
    if tg_op='UPDATE' and old.document#>>'{profile,name}' is not distinct from new.document#>>'{profile,name}' then return null; end if;
    label:=workance_private.display_name(new.user_id);
    update workance_private.members set display_label=label where user_id=new.user_id and display_label is distinct from label;
    return null;
end;
$$;
drop trigger if exists space_profile_name on jornada_private.agendas;
create trigger space_profile_name after insert or update of document on jornada_private.agendas for each row execute function workance_private.profile_changed();

-- Contratos opcionales de las migraciones de calendario y correo. Reinstalar no las sobrescribe.
do $$ begin
 if to_regprocedure('workance_private.invite_delivery(uuid)') is null then
     execute $sql$create function workance_private.invite_delivery(uuid) returns jsonb language sql stable set search_path='' as 'select ''{}''::jsonb'$sql$;
 end if;
 if to_regprocedure('workance_private.note_order(uuid)') is null then
     execute $sql$create function workance_private.note_order(uuid) returns jsonb language sql stable set search_path='' as 'select ''{}''::jsonb'$sql$;
 end if;
 if to_regprocedure('workance_private.space_chat_events(uuid,jsonb)') is null then
     execute $sql$create function workance_private.space_chat_events(uuid,jsonb) returns jsonb language sql stable set search_path='' as 'select ''[]''::jsonb'$sql$;
 end if;
end $$;

create or replace function workance_private.space_row(r workance_private.records, payload jsonb, updates jsonb default '[]')
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',r.id,'sourceId',r.source_id,'kind',r.kind,'authorId',r.author_id,
    'authorName',r.author_name,'goalId',r.goal_id,'threadId',r.thread_id,'assigneeId',r.assignee_id,'data',payload,
    'version',r.version,'linked',r.linked,'createdAt',r.created_at,'updatedAt',r.updated_at,
    'lastMovedBy',r.moved_by,'lastMovedAt',r.moved_at,'updates',coalesce(updates,'[]'));
$$;
create or replace function workance_private.space_fold(t text)
returns text language sql immutable parallel safe set search_path='' as $$
  select translate(lower(coalesce(t,'')),'áéíóúü','aeiouu');
$$;
create or replace function workance_private.space_updates(rid uuid,lo timestamptz,hi timestamptz,member uuid,refs jsonb)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'authorId',u.author_id,'authorName',u.author_name,
       'createdAt',u.created_at,'text',u.body) order by u.created_at,u.id),'[]')
 from workance_private.updates u where u.record_id=rid and (lo is null or u.created_at>=lo)
 and (hi is null or u.created_at<hi) and (member is null or u.author_id=member)
 and (refs is null or exists(select 1 from jsonb_array_elements(refs) ref where ref->>'type'='update' and ref->>'id'=u.id::text));
$$;

create or replace function workance_private.space_action(p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); tid uuid:=nullif(p_args->>'teamId','')::uuid; gid uuid:=nullif(p_args->>'goalId','')::uuid;
 person uuid:=nullif(p_args->>'memberId','')::uuid;
 from_day date:=nullif(p_args->>'from','')::date; to_day date:=nullif(p_args->>'to','')::date;
 cutoff_from timestamptz:=from_day::timestamp at time zone 'America/Lima'; cutoff_to timestamptz:=(to_day+1)::timestamp at time zone 'America/Lima';
 label text; team_role text; rev bigint; res jsonb; people jsonb; objectives jsonb; inv jsonb:='[]'; rows jsonb:='[]'; events jsonb:='[]';
 inv_self jsonb; selected workance_private.records%rowtype; term text:=workance_private.space_fold(btrim(p_args->>'query'));
 lim integer:=greatest(1,least(120,coalesce((p_args->>'limit')::integer,80))); skip_n integer:=greatest(0,coalesce((p_args->>'offset')::integer,0));
 refs jsonb:=p_args->'references'; allowed jsonb:='[]'; cnt bigint:=0;
begin
 if actor is null then raise exception using errcode='42501',message='Inicia sesión para consultar el espacio.'; end if;
 if p_action='goal-names' then
   return jsonb_build_object('userId',actor,'goals',(
     select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'title',g.title,'color',g.space_color,
       'teamId',t.id,'teamName',t.name) order by t.name,t.id,g.title,g.id),'[]'::jsonb)
     from workance_private.members m join workance_private.teams t on t.id=m.team_id
     join workance_private.goals g on g.team_id=t.id where m.user_id=actor));
 end if;
 if p_action='catalog' then
   select lower(btrim(u.email)) into label from auth.users u where u.id=actor and u.email_confirmed_at is not null;
   if label is null then raise exception using errcode='42501',message='Ingresa con una cuenta de correo verificada.'; end if;
   return jsonb_build_object('userId',actor,'teams',(
       select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'role',m.role,'revision',t.revision) order by t.name,t.id),'[]')
       from workance_private.members m join workance_private.teams t on t.id=m.team_id where m.user_id=actor
   ),'invitations',(
       select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'teamId',t.id,'teamName',t.name,'role',i.role,'expiresAt',i.expires_at)
        order by t.name,t.id),'[]') from workance_private.invitations i join workance_private.teams t on t.id=i.team_id
        where i.email=label and i.expires_at>now()
   ));
 end if;
 select t.name,m.role,t.revision into label,team_role,rev from workance_private.members m join workance_private.teams t on t.id=m.team_id
 where m.team_id=tid and m.user_id=actor;
 if not found then raise exception using errcode='42501',message='No tienes acceso a ese espacio.'; end if;
 res:=jsonb_build_object('id',tid,'name',label,'role',team_role,'revision',rev);
 if p_action='revision' then return res; end if;
 if p_action='linkGoal' then
    label:=btrim(p_args->>'title');
    if coalesce(length(label),0) not between 1 and 120 then raise exception using errcode='22023',message='Escribe un nombre de objetivo de hasta 120 caracteres.'; end if;
    -- Respeta el mismo orden de locks que las altas/bajas del equipo. Todos los integrantes pueden vincular su objetivo personal.
    perform 1 from workance_private.teams t where t.id=tid for update;
    if not exists(select 1 from workance_private.members m where m.team_id=tid and m.user_id=actor) then
      raise exception using errcode='42501',message='No tienes acceso a ese espacio.';
    end if;
    begin
      select jsonb_build_object('id',g.id,'title',g.title) into strict res
      from workance_private.goals g where g.team_id=tid and workance_private.goal_name_key(g.title)=workance_private.goal_name_key(label);
      return res;
    exception when no_data_found then
      insert into workance_private.goals(team_id,title,space_color) values(tid,label,
        case when p_args->>'color' ~ '^#[a-fA-F0-9]{6}$' then upper(p_args->>'color') end)
        returning jsonb_build_object('id',id,'title',title) into res;
      return res;
    when too_many_rows then
      raise exception using errcode='PT409',message='Hay objetivos anteriores con ese nombre. Selecciona el objetivo del equipo que deseas vincular.';
    end;
 end if;
 if p_action not in ('meta','agenda','analysis','notes','goals','record','threads','chat','metrics','refs','search','reminders') or p_action is null then
   raise exception using errcode='22023',message='Vista de equipo desconocida.';
 end if;
 if (p_action in ('agenda','analysis') and (from_day is null or to_day is null)) or to_day<from_day or
    (p_action='reminders' and to_day is null) then raise exception using errcode='22023',message='Revisa el período del espacio.'; end if;
 if p_action='refs' and (jsonb_typeof(refs) is distinct from 'array' or jsonb_array_length(refs)>64) then
   raise exception using errcode='22023',message='Revisa las referencias de los registros.';
 end if;
 -- Una respuesta mínima basta para reutilizar una vista que el cliente ya obtuvo con estos filtros y esta revisión.
 if p_args->>'ifRevision'=rev::text then return res || '{"unchanged":true}'::jsonb; end if;

 -- Dedicar tiempo a un objetivo y cerrar un entregable son hechos distintos. Sumar por
 -- registro, antes de agrupar, conserva incluso las actividades sin tramos cerrados.
 if p_action='metrics' then
   with measured as materialized (
     select r.author_id,r.author_name,r.goal_id,coalesce(r.data->>'kind','activity')='space' as is_space,
       (select coalesce(sum(case when s->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
           and s->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and s->>'end'>s->>'start'
         then extract(epoch from ((s->>'end')::time-(s->>'start')::time))/60 else 0 end),0)::bigint
        from jsonb_array_elements(case when jsonb_typeof(r.data->'segments')='array' then r.data->'segments' else '[]'::jsonb end) s) as minutes
     from workance_private.records r where r.team_id=tid and r.kind='activity'
       and (from_day is null or r.data->>'date'>=from_day::text) and (to_day is null or r.data->>'date'<=to_day::text)
       and (person is null or r.author_id=person) and (gid is null or r.goal_id=gid)
       and (nullif(p_args->>'threadId','') is null or r.thread_id=(p_args->>'threadId')::uuid)
       and (nullif(p_args->>'status','') is null or r.data->>'status'=p_args->>'status')
   ), totals as (
     select grouping(author_id,goal_id) as dimension, author_id,goal_id,max(author_name) as author_name,
       jsonb_build_object('taskCount',count(*) filter(where not is_space),'spaceCount',count(*) filter(where is_space),
         'taskMinutes',coalesce(sum(minutes) filter(where not is_space),0),'spaceMinutes',coalesce(sum(minutes) filter(where is_space),0)) as figures
     from measured group by grouping sets ((),(author_id),(goal_id))
   )
   select t.figures || jsonb_build_object(
     'byAuthor',coalesce((select jsonb_agg(a.figures||jsonb_build_object('id',a.author_id,'name',coalesce(m.display_label,a.author_name)) order by a.author_id)
       from totals a left join workance_private.members m on m.team_id=tid and m.user_id=a.author_id where a.dimension=1),'[]'),
     'byGoal',coalesce((select jsonb_agg(g.figures||jsonb_build_object('id',g.goal_id,'title',coalesce(o.title,'Sin objetivo de equipo')) order by g.goal_id)
       from totals g left join workance_private.goals o on o.team_id=tid and o.id=g.goal_id where g.dimension=2),'[]'))
   into rows from totals t where t.dimension=3;
   return res || jsonb_build_object('records','[]'::jsonb,'metrics',rows);
 end if;

 select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(m.display_label,'Integrante'),'role',m.role) order by m.role,m.user_id),'[]')
 into people from workance_private.members m where m.team_id=tid;
 select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'title',g.title,'color',coalesce(g.space_color,
    (array['#087F79','#3067B6','#8759A4','#B16B32','#BB5266','#528048'])[1+get_byte(uuid_send(g.id),15)%6])) ||
    case when p_action='goals' and gid is null then jsonb_build_object('count',(select count(*) from workance_private.records r where r.goal_id=g.id and r.team_id=tid)) else '{}' end
    order by g.title,g.id),'[]') into objectives from workance_private.goals g where g.team_id=tid
 and (p_action<>'search' or term<>'' and strpos(workance_private.space_fold(g.title),term)>0);
 if team_role='admin' and p_action='meta' and p_args->>'invitations'='true' then
   select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'displayName',i.display_name,'role',i.role,'expiresAt',i.expires_at) ||
       workance_private.invite_delivery(i.id) order by i.email),'[]') into inv
   from workance_private.invitations i where i.team_id=tid and i.expires_at>now();
 end if;

 if p_action in ('meta','threads') and nullif(p_args->>'sourceId','') is not null then
   select jsonb_build_object('id',r.id,'sourceId',r.source_id,'authorId',r.author_id,'kind',r.kind,'linked',r.linked,
     'foreignUpdates',exists(select 1 from workance_private.updates u where u.record_id=r.id and u.author_id<>actor)) into inv_self
   from workance_private.records r where r.team_id=tid and r.author_id=actor and r.source_id=p_args->>'sourceId' and r.kind=p_args->>'kind';
   res:=res||jsonb_build_object('self',inv_self);
 end if;
 if p_action='agenda' then
   select coalesce(jsonb_agg(workance_private.space_row(r,r.data) order by r.data->>'date',r.id),'[]') into rows
   from workance_private.records r where r.team_id=tid and r.kind='activity' and r.data->>'date' between from_day::text and to_day::text
   and (person is null or r.author_id=person) and (gid is null or r.goal_id=gid);
 elsif p_action in ('notes','reminders') then
   select coalesce(jsonb_agg(workance_private.space_row(r,r.data) order by r.created_at,r.id),'[]') into rows
   from workance_private.records r where r.team_id=tid and r.kind='note' and (p_action='notes' or
     (nullif(r.data->>'reviewDate','')<=to_day::text and r.data->>'lane'<>'resolved'));
   if p_action='notes' then res:=res||jsonb_build_object('noteOrder',workance_private.note_order(tid)); end if;
 elsif p_action='goals' and gid is not null then
   select coalesce(jsonb_agg(workance_private.space_row(r,r.data) order by r.data->>'date',r.id),'[]') into rows
   from workance_private.records r where r.team_id=tid and r.goal_id=gid;
 elsif p_action='threads' then
   select coalesce(jsonb_agg(workance_private.space_row(s.r,workance_private.pick((s.r).data,array['title','date'])) order by (s.r).data->>'date' desc),'[]') into rows
   from (select distinct on (r.thread_id) r from workance_private.records r where r.team_id=tid and r.kind='activity'
     and not (r.source_id=coalesce(p_args->>'sourceId','') and r.author_id=actor)
     order by r.thread_id,r.data->>'date' desc,r.id) s;
 elsif p_action='record' then
   select * into selected from workance_private.records r where r.team_id=tid and ((p_args?'recordId' and r.id=(p_args->>'recordId')::uuid)
     or (not p_args?'recordId' and r.author_id=actor and r.source_id=p_args->>'sourceId' and r.kind=p_args->>'kind'));
   if found then
     rows:=jsonb_build_array(workance_private.record_json(selected));
     if p_args?'recordId' and selected.thread_id is not null then
        res:=res||jsonb_build_object('related',(select coalesce(jsonb_agg(workance_private.space_row(r,workance_private.pick(r.data,array['title','date','status'])||jsonb_build_object('segments',r.data->'segments'))),'[]')
         from workance_private.records r where r.team_id=tid and r.thread_id=selected.thread_id and r.id<>selected.id));
     end if;
   end if;
 elsif p_action='refs' then
   with requested as (select v->>'type' as k,v->>'id' as id from jsonb_array_elements(refs) as v),
   parent_ids as (
    select r.id from workance_private.records r join requested q on r.id::text=q.id and
      q.k=(case r.kind when 'activity' then 'task' else 'note' end)
      where r.team_id=tid and (person is null or r.author_id=person or r.assignee_id=person)
    union select u.record_id from workance_private.updates u join requested q on q.k='update' and u.id::text=q.id
       join workance_private.records r on r.id=u.record_id and r.team_id=tid where person is null or u.author_id=person)
   select coalesce(jsonb_agg(workance_private.space_row(r,r.data,workance_private.space_updates(r.id,null,null,person,refs))),'[]') into rows
   from workance_private.records r join parent_ids offered on offered.id=r.id;
   events:=workance_private.space_chat_events(tid,p_args);
   select coalesce(jsonb_agg(v->>'type'||'/'||(v->>'id')),'[]') into allowed from jsonb_array_elements(refs) v
     where case v->>'type'
       when 'goal' then exists(select 1 from jsonb_array_elements(objectives) g where g->>'id'=v->>'id')
       when 'update' then exists(select 1 from jsonb_array_elements(rows) r, jsonb_array_elements(r->'updates') u where u->>'id'=v->>'id')
       when 'event' then exists(select 1 from jsonb_array_elements(events) e where e->>'id'=v->>'id')
       else exists(select 1 from jsonb_array_elements(rows) r where r->>'id'=v->>'id' and
         v->>'type'=case r->>'kind' when 'activity' then 'task' else 'note' end
         and (person is null or r->>'authorId'=person::text or r->>'assigneeId'=person::text)) end;
   res:=res||jsonb_build_object('allowedKeys',allowed);
   if p_args->>'idsOnly'='true' then rows:='[]'; events:='[]'; end if;
 elsif p_action in ('analysis','chat','search') then
   if p_action='search' then lim:=least(40,lim); end if;
   -- Las firmas se seleccionan por su propia fecha y autor, incluso cuando la fila original es anterior.
   with candidates as (
     select r as item, greatest(coalesce(r.data->>'date',r.data->>'reviewDate',''),to_char(r.updated_at at time zone 'America/Lima','YYYY-MM-DD')) recent
     from workance_private.records r where r.team_id=tid and (gid is null or r.goal_id=gid)
       and (( (person is null or r.author_id=person or r.assignee_id=person)
         and (from_day is null or coalesce(r.data->>'date',r.data->>'reviewDate')>=from_day::text)
         and (to_day is null or coalesce(r.data->>'date',r.data->>'reviewDate')<=to_day::text))
         or exists(select 1 from workance_private.updates u where u.record_id=r.id
           and (person is null or u.author_id=person) and (cutoff_from is null or u.created_at>=cutoff_from)
           and (cutoff_to is null or u.created_at<cutoff_to)))
       and (p_action<>'chat' or (nullif(p_args->>'kind','') is null or r.kind=p_args->>'kind')
         and (nullif(p_args->>'threadId','') is null or r.thread_id=(p_args->>'threadId')::uuid))
       and (p_action<>'search' or term<>'')
       and (term='' or not exists(select 1 from regexp_split_to_table(term,'[[:space:]]+') q
         where strpos(workance_private.space_fold(concat_ws(' ',r.data->>'title',r.data->>'context',r.data->>'comment',
           r.data->>'body',r.data->>'topic',r.author_name,r.data->>'category',(select m.display_label from workance_private.members m where m.team_id=tid and m.user_id=r.assignee_id),(select g.title from workance_private.goals g where g.id=r.goal_id))),q)=0
         and not exists(select 1 from workance_private.updates u where u.record_id=r.id
           and (person is null or u.author_id=person) and (cutoff_from is null or u.created_at>=cutoff_from)
           and (cutoff_to is null or u.created_at<cutoff_to) and strpos(workance_private.space_fold(u.author_name||' '||u.body),q)>0)))),
   paged as (select item from candidates order by recent desc,(item).id limit case when p_action='analysis' then null else lim end offset skip_n)
   select (select count(*) from candidates),coalesce(jsonb_agg(workance_private.space_row(item,
       case when p_action='search' then workance_private.pick((item).data,array['title','date','reviewDate','status','topic','lane'])
         else (item).data end,case when p_action='search' then '[]' else workance_private.space_updates((item).id,cutoff_from,cutoff_to,person,null) end)),'[]')
     into cnt,rows from paged;
   res:=res||jsonb_build_object('total',cnt,'hasMore',skip_n+jsonb_array_length(rows)<cnt);
   if p_action='chat' or (p_action='search' and term<>'') then events:=workance_private.space_chat_events(tid,p_args||jsonb_build_object('limit',lim,'offset',skip_n)); end if;
 end if;
 return res||jsonb_build_object('members',people,'goals',objectives,'invitations',inv,'records',rows,'events',events);
end;
$$;

create or replace function public.workance_space(p_action text,p_args jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
 select workance_private.space_action(p_action,p_args);
$$;
revoke all on function workance_private.space_action(text,jsonb),public.workance_space(text,jsonb),workance_private.space_revision_trigger(),
 workance_private.bump_space_revision(uuid),workance_private.space_name_changed(),workance_private.member_display(),workance_private.profile_changed(),
 workance_private.invite_delivery(uuid),workance_private.note_order(uuid),workance_private.space_chat_events(uuid,jsonb),
 workance_private.space_row(workance_private.records,jsonb,jsonb),workance_private.space_fold(text),workance_private.space_updates(uuid,timestamptz,timestamptz,uuid,jsonb)
 from public,anon,authenticated;
grant execute on function workance_private.space_action(text,jsonb),public.workance_space(text,jsonb) to authenticated;

-- space-calendar.sql
-- Calendario y orden del tablero de cada espacio. Ejecutar después de spaces.sql.

create table if not exists workance_private.event_categories (
    team_id uuid not null references workance_private.teams on delete cascade,
    id text not null check (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
    name text not null check(length(name) between 1 and 80),
    color text not null check(color ~ '^#[a-fA-F0-9]{6}$'),
    version bigint not null default 1,
    primary key (team_id,id)
);
create unique index if not exists team_event_category_names on workance_private.event_categories(team_id,lower(name));
create table if not exists workance_private.calendar_events (
    team_id uuid not null references workance_private.teams on delete cascade,
    id uuid not null, author_id uuid not null, author_name text not null,
    title text not null check(length(title) between 1 and 180),
    kind text not null check(kind in ('event','meeting')),
    category_id text, all_day boolean not null, start_date date not null, end_date date not null,
    start_time text not null, end_time text not null,
    location text not null check(length(location)<=240), description text not null check(length(description)<=6000),
    reminder_minutes integer check(reminder_minutes in (0,5,10,15,30,60,1440)),
    sequence integer not null default 0, updated_at timestamptz not null default now(),
    primary key(team_id,id),
    foreign key(team_id,category_id) references workance_private.event_categories(team_id,id),
    check (start_date between date '0001-01-01' and date '9999-12-31' and end_date between start_date and date '9999-12-31'),
    check ((all_day and start_time='' and end_time='') or (not all_day and
        start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and
        (start_date<end_date or start_time<end_time)))
);
create index if not exists team_events_period on workance_private.calendar_events(team_id,start_date,end_date);
create table if not exists workance_private.team_note_positions (
    team_id uuid not null references workance_private.teams on delete cascade,
    record_id uuid not null references workance_private.records on delete cascade, position integer not null,
    primary key(team_id,record_id)
);
alter table workance_private.event_categories enable row level security;
alter table workance_private.calendar_events enable row level security;
alter table workance_private.team_note_positions enable row level security;
revoke all on workance_private.event_categories,workance_private.calendar_events,workance_private.team_note_positions from public,anon,authenticated;

create or replace function workance_private.initial_event_categories(t uuid)
returns void language sql set search_path='' as $$
    insert into workance_private.event_categories(team_id,id,name,color) values
    (t,'gestion','Gestión','#2D7974'),(t,'analisis','Análisis','#4876AC'),
    (t,'coordinacion','Coordinación','#8566A7'),(t,'tramites','Trámites','#B16F3C') on conflict do nothing;
$$;
-- La marca evita volver a crear una categoría predeterminada que el administrador eliminó.
create table if not exists workance_private.initialized_calendars(
    team_id uuid primary key references workance_private.teams on delete cascade);
alter table workance_private.initialized_calendars enable row level security;
revoke all on workance_private.initialized_calendars from public,anon,authenticated;
create or replace function workance_private.setup_team_calendar()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    insert into workance_private.initialized_calendars values(new.id);
    perform workance_private.initial_event_categories(new.id); return new;
end; $$;
drop trigger if exists workance_calendar_seed on workance_private.teams;
create trigger workance_calendar_seed after insert on workance_private.teams for each row execute function workance_private.setup_team_calendar();
with added as (insert into workance_private.initialized_calendars select id from workance_private.teams on conflict do nothing returning team_id)
select workance_private.initial_event_categories(team_id) from added;

create or replace function workance_private.note_order(t uuid) returns jsonb language sql stable set search_path='' as $$
    select coalesce(jsonb_object_agg(lane,ids),'{}') from
      (select r.data->>'lane' as lane,jsonb_agg(r.id order by p.position nulls last,r.created_at,r.id) as ids
       from workance_private.records r left join workance_private.team_note_positions p on p.team_id=r.team_id and p.record_id=r.id
       where r.team_id=t and r.kind='note' group by r.data->>'lane') lanes;
$$;
create or replace function workance_private.event_json(e workance_private.calendar_events, category text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',e.id,'teamId',e.team_id,'calendarId','team','authorId',e.author_id,'authorName',e.author_name,
     'title',e.title,'kind',e.kind,'allDay',e.all_day,'startDate',to_char(e.start_date,'YYYY-MM-DD'),
     'endDate',to_char(e.end_date,'YYYY-MM-DD'),'startTime',e.start_time,'endTime',e.end_time,'categoryId',coalesce(e.category_id,''),
     'categoryName',coalesce(category,''),'description',e.description,'location',e.location,'reminderMinutes',e.reminder_minutes,
     'sequence',e.sequence,'updatedAt',to_char(e.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
$$;
create or replace function workance_private.space_chat_events(t uuid, args jsonb)
returns jsonb language sql stable set search_path='' as $$
    select coalesce(jsonb_agg(evt order by d desc,s,id),'[]') from (
      select workance_private.event_json(e,c.name) evt, e.start_date d, e.start_time s, e.id
      from workance_private.calendar_events e left join workance_private.event_categories c
        on c.team_id=t and c.id=e.category_id where e.team_id=t
        and (not args ? 'references' or exists(select 1 from jsonb_array_elements(args->'references') ref
               where ref->>'type'='event' and ref->>'id'=e.id::text))
        and (nullif(args->>'memberId','') is null or e.author_id::text=args->>'memberId')
        and nullif(args->>'goalId','') is null
        and (nullif(args->>'from','') is null or e.end_date>=nullif(args->>'from','')::date)
        and (nullif(args->>'to','') is null or e.start_date<=nullif(args->>'to','')::date)
        and not exists (select 1 from regexp_split_to_table(lower(trim(coalesce(args->>'query',args->>'q',''))),'\s+') term
          where term<>'' and strpos(lower(concat_ws(' ',e.title,e.description,e.location,e.author_name,c.name)),term)=0)
      order by e.start_date desc,e.start_time,e.id limit least(120,greatest(1,coalesce((args->>'limit')::int,80)))
      offset least(100000,greatest(0,coalesce((args->>'offset')::int,0)))
    ) matched;
$$;

create or replace function workance_private.calendar_action(p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    acting uuid := auth.uid(); t uuid:=(p_args->>'teamId')::uuid; member_role text; team_name text;
    entity uuid; cid text; e jsonb; events jsonb:='[]'; catalog jsonb;
    start_day date; end_day date; expected integer; persisted integer; author uuid; v bigint;
    destination text; before_card uuid; ids uuid[]; pos integer;
begin
    if acting is null then raise exception using errcode='42501',message='Ingresa con tu cuenta.'; end if;
    select m.role,team.name into member_role,team_name from workance_private.members m join workance_private.teams team on team.id=m.team_id
      where m.team_id=t and m.user_id=acting;
    if member_role is null then raise exception using errcode='42501',message='No tienes acceso a ese equipo.'; end if;
    if p_action='order_note' then
       entity:=(p_args->>'recordId')::uuid; destination:=p_args->>'status'; before_card:=nullif(p_args->>'beforeId','')::uuid;
       -- El flujo existente bloquea primero la agenda del autor y después el equipo.
       perform workance_private.team_action('move_note',p_args);
       if before_card is not null and (before_card=entity or not exists(
           select 1 from workance_private.records where team_id=t and id=before_card and kind='note' and data->>'lane'=destination))
         then raise exception using errcode='PT409',message='La posición de la nota cambió. Actualiza el tablero.'; end if;
       select array_agg(r.id order by p.position nulls last,r.created_at,r.id) into ids from workance_private.records r
         left join workance_private.team_note_positions p on p.team_id=t and p.record_id=r.id
         where r.team_id=t and r.kind='note' and r.data->>'lane'=destination and r.id<>entity;
       ids:=coalesce(ids,array[]::uuid[]); pos:=coalesce(array_position(ids,before_card),cardinality(ids)+1);
       ids:=ids[:pos-1] || array[entity] || ids[pos:];
       insert into workance_private.team_note_positions as dest(team_id,record_id,position)
          select t,n.id,n.pos from unnest(ids) with ordinality as n(id,pos)
          on conflict(team_id,record_id) do update set position=excluded.position where dest.position<>excluded.position;
       -- Una reordenación también debe invalidar una operación sobre la misma tarjeta ya abierta.
       update workance_private.records set version=version+1 where team_id=t and id=entity and version=(p_args->>'version')::bigint;
       return jsonb_build_object('ok',true);
    end if;
    if p_action not in ('range','get','search') then
       perform 1 from workance_private.teams where id=t for update;
       select role into member_role from workance_private.members where team_id=t and user_id=acting;
       if member_role is null then raise exception using errcode='42501',message='Ya no tienes acceso a ese equipo.'; end if;
    end if;
    case p_action
    when 'range' then
       start_day:=(p_args->>'from')::date; end_day:=(p_args->>'to')::date;
       if start_day is null or end_day is null or end_day<start_day or end_day-start_day>62 then
            raise exception using errcode='22023',message='Selecciona un período de hasta 62 días.'; end if;
       select coalesce(jsonb_agg(workance_private.event_json(r,c.name) order by r.start_date,r.start_time,r.id),'[]') into events
       from workance_private.calendar_events r left join workance_private.event_categories c on c.team_id=t and c.id=r.category_id
       where r.team_id=t and r.start_date<=end_day and r.end_date>=start_day;
    when 'get' then
       entity:=(p_args->>'id')::uuid;
       select jsonb_build_array(workance_private.event_json(r,c.name)) into events from workance_private.calendar_events r
       left join workance_private.event_categories c on c.team_id=t and c.id=r.category_id where r.team_id=t and r.id=entity;
       if events is null then raise exception using errcode='PT404',message='El evento ya no está disponible.'; end if;
    when 'search' then
       events:=workance_private.space_chat_events(t,p_args || jsonb_build_object('limit',least(40,coalesce((p_args->>'limit')::int,20))));
    when 'save_event' then
       e:=p_args->'event'; entity:=(e->>'id')::uuid; expected:=(p_args->>'expectedSequence')::integer;
       select author_id,sequence into author,persisted from workance_private.calendar_events where team_id=t and id=entity;
       if author is not null and author<>acting then raise exception using errcode='42501',message='Solo el autor puede editar este evento.'; end if;
       if persisted is distinct from expected then raise exception using errcode='PT409',message='El evento cambió. Vuelve a abrirlo.'; end if;
       if not e ?& array['title','startDate','endDate','allDay','kind','startTime','endTime'] then
           raise exception using errcode='22023',message='Completa los datos del evento.'; end if;
       insert into workance_private.calendar_events as r(team_id,id,author_id,author_name,title,kind,all_day,
           start_date,end_date,start_time,end_time,category_id,location,description,reminder_minutes)
       values (t,entity,acting,workance_private.display_name(acting),btrim(e->>'title'),e->>'kind',(e->>'allDay')::boolean,
           (e->>'startDate')::date,(e->>'endDate')::date,e->>'startTime',e->>'endTime',nullif(e->>'categoryId',''),
           coalesce(e->>'location',''),coalesce(e->>'description',''),(e->>'reminderMinutes')::int)
       on conflict(team_id,id) do update set title=excluded.title,kind=excluded.kind,all_day=excluded.all_day,
           start_date=excluded.start_date,end_date=excluded.end_date,start_time=excluded.start_time,end_time=excluded.end_time,
           category_id=excluded.category_id,location=excluded.location,description=excluded.description,reminder_minutes=excluded.reminder_minutes,
           updated_at=now(),sequence=r.sequence+1;
       return jsonb_build_object('id',entity);
    when 'delete_event' then
       entity:=(p_args->>'id')::uuid;
       select author_id,sequence into author,persisted from workance_private.calendar_events where id=entity and team_id=t;
       if author is null then raise exception using errcode='PT404',message='El evento ya no está disponible.'; end if;
       if author<>acting then raise exception using errcode='42501',message='Solo el autor puede eliminar este evento.'; end if;
       if persisted is distinct from (p_args->>'expectedSequence')::int then raise exception using errcode='PT409',message='El evento cambió. Vuelve a abrirlo.'; end if;
       delete from workance_private.calendar_events where id=entity and team_id=t;
       return jsonb_build_object('id',entity);
    when 'save_category','delete_category' then
       if member_role<>'admin' then raise exception using errcode='42501',message='Solo los administradores gestionan categorías del calendario.'; end if;
       e:=p_args->'category'; cid:=e->>'id'; expected:=(p_args->>'expectedVersion')::integer;
       select version into v from workance_private.event_categories where team_id=t and id=cid;
       if v is distinct from expected then raise exception using errcode='PT409',message='La categoría cambió. Vuelve a abrirla.'; end if;
       if p_action='save_category' then
          insert into workance_private.event_categories as c(team_id,id,name,color) values(t,cid,btrim(e->>'name'),e->>'color')
          on conflict(team_id,id) do update set name=excluded.name,color=excluded.color,version=c.version+1;
       else
          delete from workance_private.event_categories where team_id=t and id=cid;
       end if;
       return jsonb_build_object('id',cid);
    else raise exception using errcode='22023',message='Acción de calendario desconocida.';
    end case;
    select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'color',c.color,'version',c.version)
           order by c.name,c.id),'[]') into catalog from workance_private.event_categories c where c.team_id=t;
    return jsonb_build_object('id',t,'name',team_name,'role',member_role,'categories',catalog,'events',events,
                            'revision',(select revision from workance_private.teams where id=t));
exception when foreign_key_violation then raise exception using errcode='22023',message='La categoría se utiliza en eventos o ya no está disponible.';
    when unique_violation then raise exception using errcode='PT409',message='Ya existe una categoría con ese nombre.';
    when check_violation or not_null_violation then raise exception using errcode='22023',message='Revisa los datos, fechas y colores del calendario.';
end; $$;

drop trigger if exists workance_calendar_revision on workance_private.calendar_events;
create trigger workance_calendar_revision after insert or update or delete on workance_private.calendar_events for each row execute function workance_private.space_revision_trigger();
drop trigger if exists workance_category_revision on workance_private.event_categories;
create trigger workance_category_revision after insert or update or delete on workance_private.event_categories for each row execute function workance_private.space_revision_trigger();
drop trigger if exists workance_note_order_revision on workance_private.team_note_positions;
create trigger workance_note_order_revision after insert or update or delete on workance_private.team_note_positions for each row execute function workance_private.space_revision_trigger();
create or replace function public.workance_calendar_space(p_action text,p_args jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$ select workance_private.calendar_action(p_action,p_args); $$;
revoke all on function workance_private.initial_event_categories(uuid),workance_private.setup_team_calendar(),
 workance_private.note_order(uuid),workance_private.event_json(workance_private.calendar_events,text),
 workance_private.space_chat_events(uuid,jsonb),workance_private.calendar_action(text,jsonb),public.workance_calendar_space(text,jsonb)
 from public,anon,authenticated;
grant execute on function workance_private.calendar_action(text,jsonb),public.workance_calendar_space(text,jsonb) to authenticated;

-- space-invitations.sql
-- En el SQL Editor, después de teams.sql y spaces.sql.

create table if not exists workance_private.invitation_mail (
    invitation_id uuid primary key references workance_private.invitations(id) on delete cascade,
    attempt uuid not null unique,
    lease uuid not null,
    status text not null check (status in ('sending','sent','failed','unconfirmed')),
    started_at timestamptz not null,
    leased_at timestamptz not null,
    sent_at timestamptz,
    team_name text not null,
    provider_id text
);
-- Credencial transitoria exclusiva del servidor; permite repetir exactamente el mismo correo ante una respuesta incierta.
alter table workance_private.invitation_mail add column if not exists activation_hash text;
create table if not exists workance_private.mail_history (
    attempt uuid primary key,
    actor uuid not null,
    recipient_hash bytea not null,
    started_at timestamptz not null
);
create index if not exists mail_history_actor on workance_private.mail_history(actor,started_at);
create index if not exists mail_history_recipient on workance_private.mail_history(recipient_hash,started_at);
create index if not exists mail_history_age on workance_private.mail_history(started_at);
alter table workance_private.mail_history enable row level security;
alter table workance_private.invitation_mail enable row level security;
revoke all on workance_private.invitation_mail,workance_private.mail_history from public,anon,authenticated;

-- La lista del administrador comparte solo el estado, nunca credenciales ni intentos internos.
create or replace function workance_private.invite_delivery(target uuid)
returns jsonb language sql stable set search_path='' as $$
    select coalesce((select jsonb_build_object('mailStatus',
        case when m.status='sending' and m.leased_at <= now()-interval '90 seconds' then 'unconfirmed' else m.status end,
        'sentAt',m.sent_at)
        from workance_private.invitation_mail m where m.invitation_id=target),
        '{"mailStatus":"unsent"}'::jsonb)
$$;
revoke all on function workance_private.invite_delivery(uuid) from public,anon,authenticated;

create or replace function workance_private.reset_renewed_mail()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if old.expires_at<=now() and new.expires_at>now() then
        delete from workance_private.invitation_mail where invitation_id=new.id;
    end if;
    return new;
end
$$;
revoke all on function workance_private.reset_renewed_mail() from public,anon,authenticated;
drop trigger if exists workance_reset_renewed_mail on workance_private.invitations;
create trigger workance_reset_renewed_mail after update of expires_at on workance_private.invitations
for each row execute function workance_private.reset_renewed_mail();

-- La Edge verifica la identidad con Supabase Auth; solo el backend puede reservar y confirmar.
create or replace function public.workance_invite_mail_claim(p_actor uuid,p_team uuid,p_invitation uuid,p_resend boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    inv workance_private.invitations%rowtype;
    previous workance_private.invitation_mail%rowtype;
    generation uuid;
    lease_id uuid:=gen_random_uuid();
    team_name text;
    recipient_hash bytea;
    replay boolean;
begin
    select t.name into team_name from workance_private.teams t where t.id=p_team for update;
    if not exists(select 1 from workance_private.members m join auth.users u on u.id=m.user_id
        where m.team_id=p_team and m.user_id=p_actor and m.role='admin' and u.email_confirmed_at is not null) then
        raise exception using errcode='42501',message='Solo un administrador puede enviar invitaciones.';
    end if;
    select * into inv from workance_private.invitations i where i.id=p_invitation and i.team_id=p_team for update;
    if not found or inv.expires_at<=now() then
        raise exception using errcode='PT404',message='La invitación ya no está pendiente.';
    end if;
    select * into previous from workance_private.invitation_mail m where m.invitation_id=inv.id;
    if previous.status='sent' and not p_resend then
        return jsonb_build_object('status','sent','sentAt',previous.sent_at,'reused',true);
    elsif previous.status='sent' and previous.sent_at>now()-interval '2 minutes' then
        raise exception using errcode='PT429',message='Espera dos minutos antes de reenviar el correo.';
    elsif previous.status='sending' and previous.leased_at>now()-interval '90 seconds' then
        return jsonb_build_object('status','sending');
    end if;
    replay:=previous.status in ('sending','unconfirmed') and previous.started_at>now()-interval '23 hours';
    if previous.status in ('sending','unconfirmed') and not replay and not p_resend then
        raise exception using errcode='PT409',message='Envío anterior sin confirmar. Revisa la invitación y elige Reenviar correo.';
    end if;
    if coalesce(replay,false) then
        generation:=previous.attempt;
        team_name:=previous.team_name;
    else
        recipient_hash:=sha256(convert_to(inv.email,'UTF8'));
        perform pg_advisory_xact_lock(hashtextextended('workance-mail/actor/'||p_actor::text,0));
        perform pg_advisory_xact_lock(hashtextextended('workance-mail/to/'||inv.email,0));
        if (select count(*) from workance_private.mail_history h where h.actor=p_actor and h.started_at>now()-interval '1 hour')>=30
           or (select count(*) from workance_private.mail_history h where h.recipient_hash=sha256(convert_to(inv.email,'UTF8')) and h.started_at>now()-interval '1 hour')>=5 then
            raise exception using errcode='PT429',message='Alcanzaste el límite de envíos. Vuelve a intentarlo más tarde.';
        end if;
        generation:=gen_random_uuid();
        delete from workance_private.mail_history h where h.started_at<now()-interval '1 day';
        insert into workance_private.mail_history values(generation,p_actor,recipient_hash,now());
    end if;
    insert into workance_private.invitation_mail as m
        (invitation_id,attempt,lease,status,started_at,leased_at,team_name)
        values(inv.id,generation,lease_id,'sending',case when replay then previous.started_at else now() end,now(),team_name)
        on conflict(invitation_id) do update set attempt=excluded.attempt,lease=excluded.lease,
            status='sending',started_at=excluded.started_at,leased_at=excluded.leased_at,team_name=excluded.team_name,
            activation_hash=case when replay then m.activation_hash else null end;
    perform workance_private.bump_space_revision(p_team);
    return jsonb_build_object('status','reserved','email',inv.email,'teamName',team_name,
        'attempt',generation,'lease',lease_id,'activationHash',case when replay then previous.activation_hash end);
end
$$;

create or replace function public.workance_invite_mail_prepare(p_invitation uuid,p_attempt uuid,p_lease uuid,p_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
    -- Una cadena vacía conserva también la elección del enlace para cuentas ya activas.
    if p_hash is null or (p_hash<>'' and p_hash !~ '^[A-Za-z0-9_-]{32,128}$') then
        raise exception using errcode='22023',message='Enlace de activación no válido.';
    end if;
    update workance_private.invitation_mail set activation_hash=p_hash
        where invitation_id=p_invitation and attempt=p_attempt and lease=p_lease and status='sending'
        and (activation_hash is null or activation_hash=p_hash);
    if not found then return jsonb_build_object('status','superseded'); end if;
    return jsonb_build_object('status','ready');
end
$$;
revoke all on function public.workance_invite_mail_prepare(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.workance_invite_mail_prepare(uuid,uuid,uuid,text) to service_role;

create or replace function public.workance_invite_mail_finish(p_invitation uuid,p_attempt uuid,p_lease uuid,p_status text,p_provider_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    sent_time timestamptz;
    team uuid;
begin
    if p_status is null or p_status not in ('sent','failed','unconfirmed') or
        (p_status='sent' and coalesce(length(p_provider_id),0) not between 1 and 200) then
        raise exception using errcode='22023',message='Estado de envío incorrecto.';
    end if;
    select i.team_id into team from workance_private.invitations i where i.id=p_invitation;
    if team is null then return jsonb_build_object('status','closed'); end if;
    -- El orden de bloqueo coincide con claim y con los cambios de miembros del equipo.
    perform t.id from workance_private.teams t where t.id=team for update;
    update workance_private.invitation_mail m set status=p_status,
        activation_hash=case when p_status='unconfirmed' then m.activation_hash else null end,
        sent_at=case when p_status='sent' then now() else m.sent_at end,
        provider_id=case when p_status='sent' then p_provider_id else m.provider_id end
        where m.invitation_id=p_invitation and m.attempt=p_attempt and m.lease=p_lease and m.status='sending'
        returning m.sent_at into sent_time;
    if not found then return jsonb_build_object('status','superseded'); end if;
    perform workance_private.bump_space_revision(team);
    return jsonb_build_object('status',p_status,'sentAt',sent_time);
end
$$;

revoke all on function public.workance_invite_mail_claim(uuid,uuid,uuid,boolean),
    public.workance_invite_mail_finish(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.workance_invite_mail_claim(uuid,uuid,uuid,boolean),
    public.workance_invite_mail_finish(uuid,uuid,uuid,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
