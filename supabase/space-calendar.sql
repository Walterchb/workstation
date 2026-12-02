-- Calendario y orden del tablero de cada espacio. Ejecutar después de spaces.sql.
begin;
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
notify pgrst,'reload schema';
commit;
