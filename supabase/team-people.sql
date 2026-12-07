-- Requiere schema.sql, teams.sql y spaces.sql. Sólo se exponen las proyecciones del equipo.
begin;

-- Un marcador acompaña al objetivo personal, sin crear una fila/avance de agenda.
-- Esta proyección permite listar vínculos sin leer las agendas privadas de otros miembros.
create table if not exists workance_private.activity_followers (
    team_id uuid not null,
    goal_id uuid not null references workance_private.goals(id) on delete cascade,
    thread_id uuid not null,
    user_id uuid not null,
    primary key(team_id,goal_id,thread_id,user_id),
    foreign key(team_id,user_id) references workance_private.members(team_id,user_id) on delete cascade
);
create index if not exists activity_followers_by_member on workance_private.activity_followers(team_id,user_id);
alter table workance_private.activity_followers enable row level security;
revoke all on table workance_private.activity_followers from public,anon,authenticated;

create or replace function workance_private.activity_link_keys(goals jsonb)
returns table(team_id uuid,goal_id uuid,thread_id uuid,intents text[])
language sql immutable set search_path='' as $$
    select (link->>'teamId')::uuid,(link->>'goalId')::uuid,(link->>'threadId')::uuid,
        array_agg(distinct coalesce(link->>'linkId','') order by coalesce(link->>'linkId',''))
    from jsonb_array_elements(case when jsonb_typeof(goals)='array' then goals else '[]' end) goal
    cross join lateral jsonb_array_elements(case when jsonb_typeof(goal->'activityLinks')='array' then goal->'activityLinks' else '[]' end) link
    where goal->'workspaceLinks'->>(link->>'teamId')=link->>'goalId' and link->>'teamId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and link->>'goalId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and link->>'threadId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' group by 1,2,3;
$$;

create or replace function workance_private.check_activity_links()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous jsonb:='[]'; old_photo text; change record;
begin
    if tg_op='UPDATE' then previous:=old.document->'goals';old_photo:=old.document#>>'{profile,photo}';end if;
    if previous is not distinct from new.document->'goals' and old_photo is not distinct from new.document#>>'{profile,photo}' then return null; end if;

    -- Los responsables de una nueva referencia y el alta/baja de membresía se serializan sobre el equipo.
    for change in
        with previous_keys as (select * from workance_private.activity_link_keys(previous)),
        next_keys as (select * from workance_private.activity_link_keys(new.document->'goals'))
        select team_id,goal_id,thread_id,case when n.intents is null then 'remove' else 'link' end as action
          from previous_keys p full join next_keys n using(team_id,goal_id,thread_id) where p.intents is distinct from n.intents
        union all
        select team_id,null,null,'photo' from workance_private.members where user_id=new.user_id
          and old_photo is distinct from new.document#>>'{profile,photo}'
        order by 1,2,3
    loop
        perform id from workance_private.teams where id=change.team_id for update;
        if change.action='link' then
            if not exists(select 1 from workance_private.members m where m.team_id=change.team_id and m.user_id=new.user_id)
                or not exists(select 1 from workance_private.records r where r.team_id=change.team_id and r.goal_id=change.goal_id
                  and coalesce(r.thread_id,r.id)=change.thread_id and r.kind='activity' and r.linked and coalesce(r.data->>'kind','activity')='activity')
            then raise exception using errcode='PT409',message='El equipo o la actividad cambió. Vuelve a abrir el objetivo para vincularla.'; end if;
            insert into workance_private.activity_followers(team_id,goal_id,thread_id,user_id)
              values(change.team_id,change.goal_id,change.thread_id,new.user_id) on conflict do nothing;
        elsif change.action='remove' then
            delete from workance_private.activity_followers f where f.team_id=change.team_id and f.goal_id=change.goal_id
              and f.thread_id=change.thread_id and f.user_id=new.user_id;
        end if;
        perform workance_private.bump_space_revision(change.team_id);
    end loop;
    return null;
end; $$;

create or replace trigger workance_people_links after insert or update of document on jornada_private.agendas
for each row execute function workance_private.check_activity_links();

create or replace function workance_private.people_photo(photo text)
returns text language sql immutable strict set search_path='' as $$
    select case when octet_length(photo)<=87407 and photo ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$' then photo end;
$$;

create or replace function workance_private.activity_minutes(payload jsonb)
returns bigint language sql immutable strict set search_path='' as $$
    select coalesce(sum(case when s->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and s->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and s->>'end'>s->>'start'
        then extract(epoch from ((s->>'end')::time-(s->>'start')::time))/60 else 0 end),0)::bigint
    from jsonb_array_elements(case when jsonb_typeof(payload->'segments')='array' then payload->'segments' else '[]' end) s
    where coalesce(payload->>'kind','activity')='activity';
$$;

create index if not exists records_by_member_day on workance_private.records(team_id,author_id,(data->>'date'))
where kind='activity' and linked;

create or replace function workance_private.team_people(p_action text,p_args jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
    actor uuid:=auth.uid(); tid uuid:=(p_args->>'teamId')::uuid; gid uuid:=(p_args->>'goalId')::uuid;
    target uuid:=(p_args->>'userId')::uuid; thread uuid:=(p_args->>'threadId')::uuid;
    local_day date:=(now() at time zone 'America/Lima')::date; yr integer; first_year integer; start_day date; end_day date; requested_day date;
    team_name text; rev bigint; include_photos boolean; person jsonb; days jsonb; people jsonb; threads jsonb; goal jsonb; selected jsonb;
begin
    select t.name,t.revision into team_name,rev from workance_private.members m join workance_private.teams t on t.id=m.team_id
    where m.team_id=tid and m.user_id=actor;
    if not found then raise exception using errcode='42501',message='Ya no tienes acceso a este equipo.'; end if;

    if p_action='profile-day' then
        if not exists(select 1 from workance_private.members where team_id=tid and user_id=target) then
            raise exception using errcode='42501',message='El perfil ya no está disponible en este equipo.'; end if;
        requested_day:=(p_args->>'date')::date;
        if requested_day is null or not isfinite(requested_day) or requested_day > local_day then
            raise exception using errcode='22023',message='Elige una fecha de actividad válida.'; end if;
        select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.data->>'title','minutes',duration.minutes)
            order by r.data->>'title',r.id),'[]') into selected
        from workance_private.records r cross join lateral (select workance_private.activity_minutes(r.data) as minutes) duration
        where r.team_id=tid and r.author_id=target and r.kind='activity' and r.linked and r.data->>'date'=requested_day::text and duration.minutes>0;
        return jsonb_build_object('teamId',tid,'userId',target,'date',requested_day,'activities',selected);
    end if;
    if p_action='profile' then
        select jsonb_strip_nulls(jsonb_build_object('id',m.user_id,'name',coalesce(m.display_label,'Integrante'),
            'email',u.email,'role',m.role,'photo',workance_private.people_photo(a.document#>>'{profile,photo}'))) into person
        from workance_private.members m join auth.users u on u.id=m.user_id left join jornada_private.agendas a on a.user_id=m.user_id
        where m.team_id=tid and m.user_id=target;
        if not found then raise exception using errcode='42501',message='El perfil ya no está disponible en este equipo.'; end if;
        yr:=coalesce((p_args->>'year')::integer,extract(year from local_day)::integer);
        if yr not between 1 and extract(year from local_day)::integer then raise exception using errcode='22023',message='Elige un año válido.'; end if;
        select coalesce(extract(year from min(r.data->>'date')::date),extract(year from local_day))::integer into first_year
        from workance_private.records r where r.team_id=tid and r.author_id=target and r.kind='activity' and r.linked
        and r.data->>'date'<=local_day::text and workance_private.activity_minutes(r.data)>0;
        start_day:=make_date(yr,1,1); end_day:=make_date(yr,12,31);
        select coalesce(jsonb_agg(jsonb_build_object('date',day,'count',n) order by day),'[]') into days
        from (select r.data->>'date' as day,count(*) as n from workance_private.records r
             where r.team_id=tid and r.author_id=target and r.kind='activity' and r.linked
               and r.data->>'date' between start_day::text and least(end_day,local_day)::text
               and workance_private.activity_minutes(r.data)>0 group by r.data->>'date') d;
        return jsonb_build_object('teamId',tid,'teamName',team_name,'member',person,'year',yr,'firstYear',first_year,
            'today',local_day,'from',start_day,'to',end_day,'days',days);
    end if;
    if p_action is null or p_action not in ('participants','thread') then
        raise exception using errcode='22023',message='Consulta de equipo desconocida.';
    end if;
    select jsonb_strip_nulls(jsonb_build_object('id',g.id,'title',g.title,'color',g.space_color)) into goal
    from workance_private.goals g where g.id=gid and g.team_id=tid;
    if not found then raise exception using errcode='PT404',message='El objetivo ya no está disponible en el equipo.'; end if;

    if p_action='thread' then
        select workance_private.space_row(r,r.data) into selected from workance_private.records r
        where r.team_id=tid and r.goal_id=gid and coalesce(r.thread_id,r.id)=thread and r.kind='activity' and r.linked
          and coalesce(r.data->>'kind','activity')='activity'
        order by r.data->>'date' desc, r.updated_at desc,r.id limit 1;
        if not found then raise exception using errcode='PT404',message='La actividad ya no está disponible en el objetivo.'; end if;
        return jsonb_build_object('teamId',tid,'teamName',team_name,'goal',goal,'record',selected,'linkedToMe',
            exists(select 1 from workance_private.activity_followers f where (f.team_id,f.goal_id,f.thread_id,f.user_id)=(tid,gid,thread,actor))
            or exists(select 1 from workance_private.records r where r.team_id=tid and r.goal_id=gid and coalesce(r.thread_id,r.id)=thread
              and r.author_id=actor and r.kind='activity' and r.linked and coalesce(r.data->>'kind','activity')='activity'));
    end if;

    include_photos := p_args->>'photoRevision' is distinct from rev::text;
    with entries as materialized (
        select id,coalesce(thread_id,id) as thread,author_id,author_name,linked,updated_at
        from workance_private.records where team_id=tid and goal_id=gid and kind='activity' and coalesce(data->>'kind','activity')='activity'
    ), active_members as materialized (
        select m.user_id,m.display_label,m.role,
            case when include_photos then workance_private.people_photo(a.document#>>'{profile,photo}') end as photo
        from workance_private.members m
        left join jornada_private.agendas a on a.user_id=m.user_id and include_photos where m.team_id=tid
    ), member_info as (
        select m.user_id as uid,coalesce(m.display_label,'Integrante') as name,
          jsonb_strip_nulls(jsonb_build_object('id',m.user_id,'name',coalesce(m.display_label,'Integrante'),'role',m.role,'active',true,
            'photo',m.photo)) as item
        from active_members m union all
        select h.author_id,h.author_name,jsonb_build_object('id',h.author_id,'name',h.author_name,'active',false)
        from (select distinct on (author_id) author_id,author_name from entries e
              where not exists(select 1 from active_members m where m.user_id=e.author_id) order by author_id,updated_at desc,id) h
    ), links as (
        select e.thread,e.author_id as uid from entries e join active_members m on m.user_id=e.author_id where e.linked
        union
        select f.thread_id,f.user_id from workance_private.activity_followers f
        where f.team_id=tid and f.goal_id=gid and exists(select 1 from entries e where e.thread=f.thread_id and e.linked)
    ), participants as (
        select e.thread as id,(array_agg(e.author_id) filter(where e.id=e.thread))[1] as creator,
            array_agg(distinct e.author_id order by e.author_id) as contributors,bool_or(e.linked) as linkable from entries e group by e.thread
    )
    select (select coalesce(jsonb_agg(item order by name,uid),'[]') from member_info),
           (select coalesce(jsonb_agg(jsonb_build_object('threadId',p.id,'creatorId',p.creator,'contributorIds',p.contributors,'linkable',p.linkable,
                'linkedIds',array(select l.uid from links l where l.thread=p.id order by l.uid)) order by p.id),'[]') from participants p)
    into people,threads;
    return jsonb_build_object('teamId',tid,'goalId',gid,'viewerId',actor,'revision',rev,'photosIncluded',include_photos,'members',people,'threads',threads);
end; $$;

create or replace function public.workance_team_people(p_action text,p_args jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
 select workance_private.team_people(p_action,p_args);
$$;
revoke all on function workance_private.activity_link_keys(jsonb),workance_private.check_activity_links(),
    workance_private.people_photo(text),workance_private.activity_minutes(jsonb),workance_private.team_people(text,jsonb),
    public.workance_team_people(text,jsonb) from public,anon,authenticated;
grant execute on function workance_private.team_people(text,jsonb),public.workance_team_people(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
