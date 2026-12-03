-- Mis equipos. Ejecutar después de schema.sql, con el rol del proyecto.
-- Una transacción instala la extensión de colaboración sin compartir filas históricas.
begin;

create schema if not exists workance_private;
revoke all on schema workance_private from public, anon, authenticated;
grant usage on schema workance_private to authenticated;

create table if not exists workance_private.teams (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(name) between 1 and 120)
);
create table if not exists workance_private.members (
    team_id uuid not null references workance_private.teams on delete cascade,
    user_id uuid not null references auth.users on delete cascade,
    role text not null check (role in ('admin','member')),
    primary key(team_id,user_id)
);
create index if not exists members_by_user on workance_private.members(user_id,team_id);
create table if not exists workance_private.invitations (
    id uuid primary key default gen_random_uuid(),
    team_id uuid not null references workance_private.teams on delete cascade,
    email text not null check (email = lower(btrim(email)) and length(email) <= 254),
    display_name text not null default '',
    role text not null check (role in ('admin','member')),
    expires_at timestamptz not null default (now() + interval '14 days'),
    unique(team_id,email)
);
create index if not exists invitations_by_email on workance_private.invitations(email,expires_at);
create table if not exists workance_private.goals (
    id uuid primary key default gen_random_uuid(),
    team_id uuid not null references workance_private.teams on delete cascade,
    title text not null check (length(title) between 1 and 120)
);
create unique index if not exists goals_by_team_title on workance_private.goals(team_id,lower(title));
create table if not exists workance_private.records (
    id uuid primary key default gen_random_uuid(),
    team_id uuid not null references workance_private.teams on delete cascade,
    author_id uuid not null, -- conserva la autoría incluso después de la baja de una cuenta
    author_name text not null,
    source_id text not null check (length(source_id) between 1 and 256),
    kind text not null check (kind in ('activity','note')),
    goal_id uuid references workance_private.goals on delete set null,
    thread_id uuid,
    assignee_id uuid,
    data jsonb not null,
    version bigint not null default 1,
    linked boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    moved_by uuid,
    moved_at timestamptz,
    unique(team_id,author_id,kind,source_id)
);
create index if not exists records_by_thread on workance_private.records(team_id,thread_id);
create index if not exists records_by_goal on workance_private.records(goal_id);
create table if not exists workance_private.updates (
    id uuid primary key default gen_random_uuid(),
    record_id uuid not null references workance_private.records on delete cascade,
    author_id uuid not null,
    author_name text not null,
    body text not null check (length(body) between 1 and 4000),
    created_at timestamptz not null default now()
);
create index if not exists updates_by_record on workance_private.updates(record_id,created_at,id);

alter table workance_private.teams enable row level security;
alter table workance_private.members enable row level security;
alter table workance_private.invitations enable row level security;
alter table workance_private.goals enable row level security;
alter table workance_private.records enable row level security;
alter table workance_private.updates enable row level security;
revoke all on workance_private.teams,workance_private.members,workance_private.invitations,
    workance_private.goals,workance_private.records,workance_private.updates from public, anon, authenticated;

-- Solo se proyectan datos elegidos por el autor. El directorio, perfil completo,
-- calendario, otros registros y campos desconocidos no atraviesan esta proyección.
create or replace function workance_private.pick(obj jsonb, keys text[])
returns jsonb language sql immutable strict set search_path='' as $$
    select coalesce(jsonb_object_agg(k,v),'{}') from jsonb_each(obj) e(k,v)
    where k=any(keys) and jsonb_typeof(v) in ('string','number','boolean');
$$;
create or replace function workance_private.project_row(kind text, item jsonb)
returns jsonb language plpgsql immutable strict set search_path='' as $$
declare
    result jsonb;
    refs jsonb;
begin
    if jsonb_typeof(item->'title') is distinct from 'string' or btrim(item->>'title')='' then
        raise exception using errcode='22023',message='Escribe el título que compartirás con el equipo.';
    end if;
    if kind='note' then
        if exists(select 1 from jsonb_each(item) e(k,v) where k in ('body','lane','topic','reviewDate') and jsonb_typeof(v)<>'string') then
            raise exception using errcode='22023',message='Revisa los campos de la nota que quieres compartir.';
        end if;
        return workance_private.pick(item,array['title','body','lane','topic','reviewDate']);
    end if;
    if exists(select 1 from jsonb_each(item) e(k,v) where
        (k in ('context','comment','date','status','kind','priority','origin','category') and jsonb_typeof(v)<>'string')
        or (k in ('done','meeting') and jsonb_typeof(v)<>'boolean')) then
        raise exception using errcode='22023',message='Revisa los campos de la actividad que quieres compartir.';
    end if;
    if coalesce(item->>'kind','activity')<>'activity' then
        raise exception using errcode='22023',message='Solo las actividades se pueden compartir con el equipo.';
    end if;
    if coalesce(item->>'date','')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception using errcode='22023',message='La fecha de la actividad que quieres compartir no es válida.';
    end if;
    perform (item->>'date')::date;
    if jsonb_typeof(coalesce(item->'segments','[]'))<>'array' or exists(
        select 1 from jsonb_array_elements(coalesce(item->'segments','[]')) s
        where coalesce(s->>'start','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
            or s->>'end' is null or ((s->>'end')<>'' and (s->>'end'!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' or s->>'end'<=s->>'start'))
    ) then
        raise exception using errcode='22023',message='Revisa el horario de la actividad que quieres compartir.';
    end if;
    result := workance_private.pick(item,array['title','date','context','comment','status','kind',
        'done','priority','origin','category','meeting']);
    result := result || jsonb_build_object('segments',(
        select coalesce(jsonb_agg(workance_private.pick(v,array['start','end']) order by idx),'[]')
        from jsonb_array_elements(coalesce(item->'segments','[]')) with ordinality segments(v,idx)
        where jsonb_typeof(v)='object'
    ));
    select jsonb_agg(workance_private.pick(v,array['id','field','label','start','end','kind','areaId',
        'areaName','subareaId','subareaName']) order by idx) into refs
    from jsonb_array_elements(coalesce(item->'mentions','[]')) with ordinality mentions(v,idx)
    where v->>'kind' in ('area','person','subarea') and v->>'field' in ('context','comment');
    if refs is not null then result := result || jsonb_build_object('mentions',refs); end if;
    return result;
end;
$$;

create or replace function workance_private.display_name(account uuid)
returns text language sql stable set search_path='' as $$
    select coalesce(nullif(left(btrim(a.document #>> '{profile,name}'),120),''),
        nullif(split_part(u.email,'@',1),''),'Integrante')
    from auth.users u left join jornada_private.agendas a on a.user_id=u.id where u.id=account;
$$;

create or replace function workance_private.record_json(r workance_private.records)
returns jsonb language sql stable set search_path='' as $$
    select jsonb_build_object('id',r.id,'sourceId',r.source_id,'kind',r.kind,'authorId',r.author_id,
        'authorName',r.author_name,'goalId',r.goal_id,'threadId',r.thread_id,'assigneeId',r.assignee_id,
        'data',r.data,'version',r.version,'linked',r.linked,'createdAt',r.created_at,'updatedAt',r.updated_at,
        'lastMovedBy',r.moved_by,'lastMovedAt',r.moved_at,'updates',(
            select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'authorId',u.author_id,
                'authorName',u.author_name,'createdAt',u.created_at,'text',u.body) order by u.created_at,u.id),'[]')
            from workance_private.updates u where u.record_id=r.id
        ));
$$;

create or replace function workance_private.shared_items(doc jsonb)
returns table(kind text,source_id text,item jsonb)
language sql immutable set search_path='' as $$
    select 'activity'::text,t->>'id',t from jsonb_array_elements(coalesce(doc->'tasks','[]')) t
        where nullif(t#>>'{share,teamId}','') is not null
    union all
    select 'note',n->>'id',n from jsonb_array_elements(coalesce(doc->'notes','[]')) n
        where nullif(n#>>'{share,teamId}','') is not null;
$$;

create or replace function workance_private.sync_agenda()
returns trigger language plpgsql security definer set search_path='' as $$
declare
    previous jsonb;
    diff record;
    old_team uuid;
    new_team uuid;
    target_goal uuid;
    target_thread uuid;
    assignee uuid;
    projected jsonb;
    shared workance_private.records%rowtype;
    rid uuid;
    name text;
begin
    -- Un movimiento de tablero autorizado puede actualizar solo la columna de la nota
    -- en la agenda del autor. Su propia proyección la actualiza ese RPC en la misma transacción.
    if auth.uid() is distinct from new.user_id then return new; end if;
    if tg_op='UPDATE' then previous:=old.document; end if;
    if (previous->'tasks',previous->'notes') is not distinct from (new.document->'tasks',new.document->'notes') then return new; end if;
    if not exists(select 1 from workance_private.shared_items(new.document))
        and not exists(select 1 from workance_private.shared_items(previous)) then return new; end if;
    -- La identidad local es única por persona y tipo. Un cliente antiguo o una
    -- importación no pueden vincular dos filas ambiguas del mismo tipo a dos equipos.
    if exists (
        select 1 from (
            select 'activity' as kind,t as item from jsonb_array_elements(new.document->'tasks') t
            union all select 'note',n from jsonb_array_elements(coalesce(new.document->'notes','[]')) n
        ) all_rows group by kind,item->>'id'
        having count(*)>1 and bool_or(nullif(item#>>'{share,teamId}','') is not null)
    ) then raise exception using errcode='22023',message='Hay dos registros con la misma identidad que se intenta compartir.'; end if;
    -- Una escritura personal que también cambia de equipo bloquea los equipos implicados
    -- en un orden consistente con la retirada de miembros y los cambios de asignaciones.
    perform t.id from workance_private.teams t where t.id in (
        with diff as (
            select o.item as prior,n.item as current from workance_private.shared_items(previous) o
            full join workance_private.shared_items(new.document) n using(kind,source_id)
            where o.item is distinct from n.item
        ) select (prior#>>'{share,teamId}')::uuid from diff
          union select (current#>>'{share,teamId}')::uuid from diff
    ) and exists(select 1 from workance_private.members m where m.team_id=t.id and m.user_id=new.user_id)
    order by t.id for update;
    for diff in
        select coalesce(o.kind,n.kind) as kind,coalesce(o.source_id,n.source_id) as source_id,
            o.item as prior,n.item as current
        from workance_private.shared_items(previous) o full join workance_private.shared_items(new.document) n using(kind,source_id)
        where o.item is distinct from n.item
    loop
        old_team:=(diff.prior#>>'{share,teamId}')::uuid;
        new_team:=(diff.current#>>'{share,teamId}')::uuid;
        if old_team is not null and old_team is distinct from new_team then
            if exists(select 1 from workance_private.records r
                join workance_private.updates u on u.record_id=r.id and u.author_id<>new.user_id
                join workance_private.members m on m.team_id=r.team_id and m.user_id=new.user_id
                where r.team_id=old_team and r.author_id=new.user_id and r.kind=diff.kind and r.source_id=diff.source_id and r.linked) then
                raise exception using errcode='PT409',message='El registro tiene aportes firmados por otros integrantes. Consérvalo en su equipo.';
            end if;
            delete from workance_private.records r where r.team_id=old_team and r.kind=diff.kind
                and r.author_id=new.user_id and r.source_id=diff.source_id and r.linked
                and exists(select 1 from workance_private.members m where m.team_id=old_team and m.user_id=new.user_id);
        end if;
        if new_team is null then continue; end if;
        if not exists(select 1 from workance_private.members m where m.team_id=new_team and m.user_id=new.user_id) then
            if new_team=old_team then continue; end if;
            raise exception using errcode='42501',message='Ya no puedes compartir con ese equipo.';
        end if;
        select * into shared from workance_private.records r
        where r.team_id=new_team and r.author_id=new.user_id and r.kind=diff.kind and r.source_id=diff.source_id;
        -- La reincorporación al equipo nunca vuelve a publicar ediciones privadas por sí sola.
        if found and not shared.linked and new_team=old_team then continue; end if;
        rid:=coalesce(shared.id,gen_random_uuid());
        target_goal:=nullif(diff.current#>>'{share,goalId}','')::uuid;
        target_thread:=nullif(diff.current#>>'{share,threadId}','')::uuid;
        assignee:=nullif(diff.current#>>'{share,assigneeId}','')::uuid;
        if target_goal is not null and not exists(select 1 from workance_private.goals g where g.id=target_goal and g.team_id=new_team) then
            raise exception using errcode='22023',message='El objetivo elegido no pertenece al equipo.';
        end if;
        if target_thread is not null and (diff.kind<>'activity' or not exists(select 1 from workance_private.records r
            where r.team_id=new_team and r.kind='activity' and r.thread_id=target_thread)) then
            raise exception using errcode='22023',message='La actividad que quieres continuar no está en este equipo.';
        end if;
        if assignee is not null and (diff.kind<>'note' or not exists(select 1 from workance_private.members m
            where m.team_id=new_team and m.user_id=assignee)) then
            -- Una baja ya retira la asignación del tablero. Una ficha personal desactualizada
            -- puede conservar el identificador sin impedir editar otros campos de la nota.
            if assignee::text=diff.prior#>>'{share,assigneeId}' and new_team=old_team then assignee:=null;
            else raise exception using errcode='22023',message='Selecciona a un integrante activo del equipo.'; end if;
        end if;
        if diff.kind='activity' then target_thread:=coalesce(target_thread,rid); end if;
        projected:=workance_private.project_row(diff.kind,diff.current);
        if diff.kind='note' and coalesce(projected->>'lane','') not in ('inbox','followup','waiting','resolved') then
            raise exception using errcode='22023',message='La columna de la nota no es válida.';
        end if;
        if diff.kind='note' and shared.linked and diff.prior->>'lane' is not distinct from diff.current->>'lane' then
            projected:=jsonb_set(projected,'{lane}',shared.data->'lane');
        end if;
        if shared.id is null then
            name:=coalesce(name,workance_private.display_name(new.user_id));
            insert into workance_private.records(id,team_id,author_id,author_name,kind,source_id,goal_id,thread_id,assignee_id,data)
            values(rid,new_team,new.user_id,name,diff.kind,diff.source_id,target_goal,target_thread,assignee,projected);
        elsif (shared.data,shared.goal_id,shared.thread_id,shared.assignee_id,shared.linked) is distinct from
              (projected,target_goal,target_thread,assignee,true) then
            update workance_private.records set data=projected,goal_id=target_goal,thread_id=target_thread,
                assignee_id=assignee,linked=true,version=version+1,updated_at=now(),
                moved_by=case when diff.kind='note' and shared.data->>'lane' is distinct from projected->>'lane' then new.user_id else moved_by end,
                moved_at=case when diff.kind='note' and shared.data->>'lane' is distinct from projected->>'lane' then now() else moved_at end
            where id=rid;
        end if;
    end loop;
    return new;
end;
$$;

drop trigger if exists workance_agenda_teams on jornada_private.agendas;
create trigger workance_agenda_teams after insert or update of document on jornada_private.agendas
for each row execute function workance_private.sync_agenda();

create table if not exists workance_private.operations (
    actor uuid not null references auth.users on delete cascade,
    operation_id uuid not null,
    action text not null,
    args_hash bytea not null,
    result jsonb not null,
    primary key(actor,operation_id)
);
alter table workance_private.operations enable row level security;
revoke all on workance_private.operations from public, anon, authenticated;

create or replace function workance_private.team_action(p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    acting_user uuid:=auth.uid();
    actor_email text;
    team uuid;
    entity uuid;
    target uuid;
    op_id uuid;
    acted workance_private.operations%rowtype;
    request_hash bytea;
    caller_role text;
    target_role text;
    requested_role text;
    label text;
    mail text;
    lane text;
    answer jsonb;
    invitation workance_private.invitations%rowtype;
    card workance_private.records%rowtype;
    pos bigint;
begin
    select lower(btrim(u.email)) into actor_email from auth.users u
    where u.id=acting_user and u.email_confirmed_at is not null;
    if actor_email is null then
        raise exception using errcode='42501',message='Inicia sesión con una cuenta de correo verificada.';
    end if;
    if jsonb_typeof(p_args) is distinct from 'object' then
        raise exception using errcode='22023',message='Los datos de la acción son incorrectos.';
    end if;
    if p_action='index' then
        return jsonb_build_object('userId',acting_user,'teams',(
            select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'role',m.role) order by t.name,t.id),'[]')
            from workance_private.members m join workance_private.teams t on t.id=m.team_id where m.user_id=acting_user
        ),'invitations',(
            select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'teamId',t.id,'teamName',t.name,
                'role',i.role,'expiresAt',i.expires_at) order by t.name,t.id),'[]')
            from workance_private.invitations i join workance_private.teams t on t.id=i.team_id
            where i.email=actor_email and i.expires_at>now()
        ));
    end if;

    if p_action in ('create','goal','comment') then
        op_id:=nullif(p_args->>'operationId','')::uuid;
        if op_id is not null then
            request_hash:=sha256(convert_to(p_args::text,'UTF8'));
            perform pg_advisory_xact_lock(hashtextextended(acting_user::text||op_id::text,0));
            select * into acted from workance_private.operations o where o.actor=acting_user and o.operation_id=op_id;
            if found and (acted.action<>p_action or acted.args_hash is distinct from request_hash) then
                raise exception using errcode='PT409',message='La operación ya se utilizó para otro cambio.';
            end if;
        end if;
    end if;
    if p_action='create' then
        label:=btrim(p_args->>'name');
        if coalesce(length(label),0) not between 1 and 120 then
            raise exception using errcode='22023',message='Escribe un nombre de equipo de hasta 120 caracteres.';
        end if;
        if acted.operation_id is not null then
            if not exists(select 1 from workance_private.members m where m.team_id=(acted.result->>'id')::uuid and m.user_id=acting_user) then
                raise exception using errcode='42501',message='Ya no perteneces a ese equipo.';
            end if;
            return acted.result;
        end if;
        insert into workance_private.teams(name) values(label) returning id into team;
        insert into workance_private.members values(team,acting_user,'admin');
        answer:=jsonb_build_object('id',team);
        if op_id is not null then insert into workance_private.operations values(acting_user,op_id,p_action,request_hash,answer); end if;
        return answer;
    end if;

    if p_action in ('accept','decline','revoke') then
        entity:=nullif(p_args->>'id','')::uuid;
        select i.team_id into team from workance_private.invitations i where i.id=entity
            and ((p_action in ('accept','decline') and i.email=actor_email)
            or (p_action='revoke' and exists(select 1 from workance_private.members m where m.team_id=i.team_id and m.user_id=acting_user and m.role='admin')));
        if team is null then
            raise exception using errcode='PT404',message='La invitación ya no está disponible para esta cuenta.';
        end if;
    else
        team:=nullif(p_args->>'teamId','')::uuid;
        if not exists(select 1 from workance_private.members m where m.team_id=team and m.user_id=acting_user) then
            raise exception using errcode='42501',message='No tienes acceso a ese equipo.';
        end if;
    end if;

    -- La agenda se bloquea antes del equipo, igual que en jornada_guardar.
    if p_action='move_note' then
        entity:=nullif(p_args->>'recordId','')::uuid;
        perform a.user_id from jornada_private.agendas a join workance_private.records r on r.author_id=a.user_id
        where r.id=entity and r.team_id=team and r.kind='note' and r.linked for update of a;
    end if;
    if p_action<>'team' then
        perform t.id from workance_private.teams t where t.id=team for update;
    end if;
    select m.role into caller_role from workance_private.members m where m.user_id=acting_user and m.team_id=team;
    if p_action in ('accept','decline','revoke') then
        select * into invitation from workance_private.invitations i where i.id=entity and i.team_id=team;
        if not found or (p_action='revoke' and caller_role is distinct from 'admin') or
            (p_action<>'revoke' and (invitation.email<>actor_email or invitation.expires_at<=now())) then
            raise exception using errcode='PT404',message='La invitación ya no está disponible para esta cuenta.';
        end if;
        if p_action='accept' then
            insert into workance_private.members(team_id,user_id,role) values(team,acting_user,invitation.role)
            on conflict(team_id,user_id) do nothing;
        end if;
        delete from workance_private.invitations i where i.id=entity;
        return jsonb_build_object('ok',true,'id',team);
    end if;
    if caller_role is null then raise exception using errcode='42501',message='No tienes acceso a ese equipo.'; end if;
    if p_action='team' then
        select jsonb_build_object('id',t.id,'name',t.name,'role',m.role,
            'members',(select coalesce(jsonb_agg(jsonb_build_object('id',v.user_id,'name',
                workance_private.display_name(v.user_id),'role',v.role) order by v.role,v.user_id),'[]')
                from workance_private.members v where v.team_id=t.id),
            'invitations',case when m.role='admin' then (select coalesce(jsonb_agg(jsonb_build_object(
                'id',i.id,'email',i.email,'displayName',i.display_name,'role',i.role,'expiresAt',i.expires_at) order by i.email),'[]')
                from workance_private.invitations i where i.team_id=t.id and i.expires_at>now()) else '[]'::jsonb end,
            'goals',(select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'title',g.title) order by g.title,g.id),'[]')
                from workance_private.goals g where g.team_id=t.id),
            'records',(select coalesce(jsonb_agg(workance_private.record_json(r) order by r.created_at,r.id),'[]')
                from workance_private.records r where r.team_id=t.id)
        ) into answer from workance_private.teams t join workance_private.members m on m.team_id=t.id
        where t.id=team and m.user_id=acting_user;
        if answer is null then raise exception using errcode='42501',message='No tienes acceso a ese equipo.'; end if;
        return answer;
    end if;
    if p_action in ('invite','role','remove','goal','rename') and caller_role<>'admin' then
        raise exception using errcode='42501',message='Solo los administradores del equipo pueden hacer este cambio.';
    end if;
    if acted.operation_id is not null then return acted.result; end if;
    if p_action='invite' then
        mail:=lower(btrim(p_args->>'email'));
        requested_role:=coalesce(p_args->>'role','member');
        label:=coalesce(btrim(p_args->>'displayName'),'');
        if mail is null or length(mail)>254 or mail!~'^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
            or requested_role not in ('admin','member') or length(label)>120 then
            raise exception using errcode='22023',message='Revisa el correo, el nombre o el rol de la invitación.';
        end if;
        if exists(select 1 from workance_private.members m join auth.users u on u.id=m.user_id
            where m.team_id=team and lower(btrim(u.email))=mail) then
            raise exception using errcode='PT409',message='Esta persona ya forma parte del equipo.';
        end if;
        insert into workance_private.invitations(team_id,email,role,display_name) values(team,mail,requested_role,label)
        on conflict(team_id,email) do update set role=excluded.role,display_name=excluded.display_name,
            expires_at=now()+interval '14 days'
        returning id into entity;
        return jsonb_build_object('id',entity);
    elsif p_action in ('role','remove','leave') then
        target:=case when p_action='leave' then acting_user else nullif(p_args->>'userId','')::uuid end;
        select m.role into target_role from workance_private.members m where m.team_id=team and m.user_id=target;
        if target_role is null then raise exception using errcode='PT404',message='La persona ya no pertenece al equipo.'; end if;
        requested_role:=p_args->>'role';
        if p_action='role' and (requested_role is null or requested_role not in ('admin','member')) then
            raise exception using errcode='22023',message='Elige un rol válido.';
        end if;
        if target_role='admin' and (p_action<>'role' or requested_role<>'admin') and
            not exists(select 1 from workance_private.members m where m.team_id=team and m.role='admin' and m.user_id<>target) then
            raise exception using errcode='PT409',message='Designa a otro administrador antes de hacer este cambio.';
        end if;
        if p_action='role' then
            update workance_private.members set role=requested_role where user_id=target and team_id=team;
        else
            delete from workance_private.members where user_id=target and team_id=team;
            update workance_private.records set linked=false where team_id=team and author_id=target and linked;
            update workance_private.records set assignee_id=null,updated_at=now(),version=version+1 where team_id=team and assignee_id=target;
        end if;
        return jsonb_build_object('ok',true);
    elsif p_action='rename' then
        label:=btrim(p_args->>'name');
        if coalesce(length(label),0) not between 1 and 120 then
            raise exception using errcode='22023',message='Escribe un nombre de equipo de hasta 120 caracteres.';
        end if;
        update workance_private.teams set name=label where id=team;
        return jsonb_build_object('id',team);
    elsif p_action='goal' then
        label:=btrim(p_args->>'title');
        if coalesce(length(label),0) not between 1 and 120 then
            raise exception using errcode='22023',message='Escribe un objetivo de hasta 120 caracteres.';
        end if;
        if exists(select 1 from workance_private.goals g where g.team_id=team and lower(g.title)=lower(label)) then
            raise exception using errcode='PT409',message='Ya existe un objetivo con ese nombre en el equipo.';
        end if;
        insert into workance_private.goals(team_id,title) values(team,label) returning id into entity;
        answer:=jsonb_build_object('id',entity);
    elsif p_action in ('comment','move_note') then
        entity:=nullif(p_args->>'recordId','')::uuid;
        select * into card from workance_private.records r where r.id=entity and r.team_id=team;
        if not found then raise exception using errcode='PT404',message='El registro ya no está disponible en este equipo.'; end if;
        if p_action='comment' then
            if card.kind='activity' then
                raise exception using errcode='22023',message='Actualiza la actividad en tu espacio Personal.';
            end if;
            label:=btrim(p_args->>'text');
            if coalesce(length(label),0) not between 1 and 4000 then
                raise exception using errcode='22023',message='Escribe una actualización de hasta 4000 caracteres.';
            end if;
            insert into workance_private.updates(record_id,author_id,author_name,body)
            values(entity,acting_user,workance_private.display_name(acting_user),label) returning id into entity;
            answer:=jsonb_build_object('id',entity);
        else
            lane:=p_args->>'status';
            if card.kind<>'note' or lane is null or lane not in ('inbox','followup','waiting','resolved') then
                raise exception using errcode='22023',message='Selecciona una nota y una columna válidas.';
            end if;
            if (p_args->>'version')::bigint is distinct from card.version then
                raise exception using errcode='PT409',message='La nota cambió. Actualiza el tablero antes de moverla.';
            end if;
            if card.data->>'lane' is distinct from lane then
                update workance_private.records set data=jsonb_set(data,'{lane}',to_jsonb(lane)),
                    moved_by=acting_user,moved_at=now(),updated_at=now(),version=version+1 where id=card.id returning * into card;
                if card.linked and exists(select 1 from workance_private.members m where m.team_id=team and m.user_id=card.author_id) then
                    select idx-1 into pos from jornada_private.agendas a,
                        lateral jsonb_array_elements(a.document->'notes') with ordinality notes(n,idx)
                    where a.user_id=card.author_id and n->>'id'=card.source_id and n#>>'{share,teamId}'=team::text
                        and n->>'lane' is distinct from lane;
                    if pos is not null then
                        update jornada_private.agendas set document=jsonb_set(document,array['notes',pos::text,'lane'],to_jsonb(lane)),
                            revision=revision+1,last_operation=gen_random_uuid(),updated_at=now() where user_id=card.author_id;
                    end if;
                end if;
            end if;
            return jsonb_build_object('id',card.id,'version',card.version,'record',workance_private.record_json(card));
        end if;
    else
        raise exception using errcode='22023',message='La acción solicitada no existe.';
    end if;
    if op_id is not null then insert into workance_private.operations values(acting_user,op_id,p_action,request_hash,answer); end if;
    return answer;
end;
$$;

-- La única entrada para el cliente usa su sesión. Los helpers que leen tablas privadas
-- comprueban cuenta, membresía y rol antes de entregar datos o permitir una escritura.
create or replace function public.workance_teams(p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
    -- Cuenta primero, equipo después, igual que al confirmar el perfil en otra sesión.
    if p_action in ('create','accept') then
        perform pg_advisory_xact_lock(hashtextextended('workance-profile/'||auth.uid()::text,0));
    end if;
    return workance_private.team_action(p_action,p_args);
end;
$$;
revoke all on function workance_private.pick(jsonb,text[]),workance_private.project_row(text,jsonb),
    workance_private.display_name(uuid),workance_private.record_json(workance_private.records),
    workance_private.shared_items(jsonb),workance_private.sync_agenda(),workance_private.team_action(text,jsonb)
    from public,anon,authenticated;
grant execute on function workance_private.team_action(text,jsonb) to authenticated;
revoke all on function public.workance_teams(text,jsonb) from public,anon,authenticated;
grant execute on function public.workance_teams(text,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
