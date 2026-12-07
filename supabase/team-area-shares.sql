-- Instalar después de schema.sql, teams.sql y spaces.sql.
begin;

-- Un vínculo autoriza un área concreta. El directorio de origen permanece en Personal.
create table if not exists workance_private.area_shares (
    team_id uuid not null,
    owner_id uuid not null references jornada_private.agendas(user_id) on delete cascade,
    area_id text not null check (btrim(area_id) <> ''),
    primary key(team_id,owner_id,area_id),
    foreign key(team_id,owner_id) references workance_private.members(team_id,user_id) on delete cascade
);
create index if not exists area_shares_by_source on workance_private.area_shares(owner_id,area_id,team_id);
alter table workance_private.area_shares enable row level security;
revoke all on workance_private.area_shares from public,anon,authenticated;

-- Devuelve NULL si el área ya no está activa. Las columnas que se incorporen al
-- directorio personal en el futuro necesitarán autorización explícita aquí.
create or replace function workance_private.area_projection(directory jsonb, source_id text)
returns jsonb language sql immutable strict set search_path='' as $$
    with area as (
        select a from jsonb_array_elements(directory->'areas') a
        where a->>'id'=source_id and a->'archived'='false'::jsonb
    ), children as materialized (
        select s from jsonb_array_elements(directory->'subareas') s
        where s->>'areaId'=source_id and s->'archived'='false'::jsonb
    )
    select jsonb_build_object(
        'area', jsonb_build_object('id',source_id,'name',a->>'name','scope',coalesce(a->>'scope','internal'),'archived',false),
        'subareas',coalesce((select jsonb_agg(workance_private.pick(s,array['id','name','areaId','archived']) order by s->>'id')
            from children),'[]'::jsonb),
        'people',coalesce((select jsonb_agg(workance_private.pick(p,array['id','name','areaId','subareaId','role','email','detail','archived']) order by p->>'id')
            from jsonb_array_elements(directory->'people') p where p->>'areaId'=source_id and p->'archived'='false'::jsonb
            and (p->>'subareaId' is null or exists(select 1 from children where s->>'id'=p->>'subareaId'))),'[]'::jsonb)
    ) from area;
$$;

-- Clave de comparación para el directorio. Las áreas internas y externas
-- constituyen grupos distintos; la eñe sigue siendo una letra propia.
create or replace function workance_private.area_name_key(label text)
returns text language sql immutable strict set search_path='' as $$
    select btrim(regexp_replace(regexp_replace(lower(replace(replace(normalize(label,NFD),
        U&'n\0303','ñ'),U&'N\0303','ñ')),U&'[\0300-\036f]','','g'),'[[:space:]]+',' ','g'));
$$;

-- Las dos rutas de escritura toman primero el bloqueo de los equipos implicados.
-- Así dos integrantes que comparten a la vez tampoco crean dos nombres iguales.
create or replace function workance_private.check_area_share_name(tid uuid, owner uuid, source text, candidate jsonb)
returns void language plpgsql set search_path='' as $$
declare conflict_team text;
begin
    select t.name into conflict_team
    from workance_private.area_shares s join workance_private.teams t on t.id=s.team_id
    join jornada_private.agendas a on a.user_id=s.owner_id
    cross join lateral jsonb_array_elements(a.document#>'{team,areas}') entry
    where s.team_id=tid and (s.owner_id,s.area_id)<>(owner,source) and entry->>'id'=s.area_id
      and entry->'archived'='false'::jsonb and coalesce(entry->>'scope','internal')=candidate->>'scope'
      and workance_private.area_name_key(entry->>'name')=workance_private.area_name_key(candidate->>'name')
    limit 1;
    if found then
        raise exception using errcode='22023',message=format('Ya existe un área %s llamada «%s» en %s. Puedes consultarla en Áreas del equipo.',
            case candidate->>'scope' when 'external' then 'externa' else 'interna' end,candidate->>'name',conflict_team);
    end if;
end;
$$;

drop trigger if exists space_changed on workance_private.area_shares;
create trigger space_changed after insert or delete on workance_private.area_shares
for each row execute function workance_private.space_revision_trigger();

create or replace function workance_private.area_source_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare link record; visible jsonb; prior jsonb;
begin
    if not exists(select 1 from workance_private.area_shares where owner_id=new.user_id) then return null; end if;
    if new.document->'team' is not distinct from old.document->'team' then return null; end if;
    -- La baja de un integrante bloquea primero el equipo y después retira los vínculos.
    -- Mantener ese orden evita bloquear una baja concurrente al archivar o borrar el área.
    perform t.id from workance_private.teams t where exists(
        select 1 from workance_private.area_shares s where s.owner_id=new.user_id and s.team_id=t.id
    ) order by t.id for update;
    for link in select area_id,team_id from workance_private.area_shares where owner_id=new.user_id order by team_id,area_id loop
        visible:=workance_private.area_projection(new.document->'team',link.area_id);
        prior:=workance_private.area_projection(old.document->'team',link.area_id);
        if visible is null then
            -- Eliminar/archivar el área revoca el vínculo. Reactivarla no vuelve a publicarla.
            delete from workance_private.area_shares where owner_id=new.user_id and team_id=link.team_id and area_id=link.area_id;
        elsif visible is distinct from prior then
            if (workance_private.area_name_key(visible#>>'{area,name}'),visible#>>'{area,scope}') is distinct from
               (workance_private.area_name_key(prior#>>'{area,name}'),prior#>>'{area,scope}') then
                perform workance_private.check_area_share_name(link.team_id,new.user_id,link.area_id,visible->'area');
            end if;
            perform workance_private.bump_space_revision(link.team_id);
        end if;
    end loop;
    return null;
end;
$$;
drop trigger if exists workance_sync_shared_areas on jornada_private.agendas;
create trigger workance_sync_shared_areas after update of document on jornada_private.agendas
for each row execute function workance_private.area_source_changed();

create or replace function workance_private.area_share_action(p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    actor uuid:=auth.uid(); requested text:=p_args->>'areaId'; tid uuid;
    directory jsonb; projection jsonb; result jsonb; stamp text;
    current_teams uuid[]; expected uuid[]; desired uuid[];
begin
    if actor is null then raise exception using errcode='42501',message='Inicia sesión para consultar áreas.'; end if;
    if p_action='area-names' then
        select jsonb_build_object('userId',actor,'areas',coalesce(jsonb_agg(jsonb_build_object(
            'teamId',t.id,'teamName',t.name,'name',entry->>'name','scope',coalesce(entry->>'scope','internal'))
            order by t.name,t.id,entry->>'name'),'[]'::jsonb)) into result
        from workance_private.members me join workance_private.area_shares s on s.team_id=me.team_id and s.owner_id<>actor
        join workance_private.teams t on t.id=s.team_id join jornada_private.agendas a on a.user_id=s.owner_id
        cross join lateral jsonb_array_elements(a.document#>'{team,areas}') entry
        where me.user_id=actor and entry->>'id'=s.area_id and entry->'archived'='false'::jsonb;
        return result;
    end if;
    if p_action='mention-catalog' then
        -- Una misma área puede llegar por varios equipos. Proyectar una sola vez y
        -- devolver sólo los campos necesarios para identificar una mención en Personal.
        with sources as (
            select s.owner_id,s.area_id,min(m.display_label) as owner_name,
                array_agg(distinct t.name order by t.name) as team_names
            from workance_private.members me
            join workance_private.area_shares s on s.team_id=me.team_id and s.owner_id<>actor
            join workance_private.teams t on t.id=s.team_id
            join workance_private.members m on (m.team_id,m.user_id)=(s.team_id,s.owner_id)
            where me.user_id=actor
            group by s.owner_id,s.area_id
        ), visible as materialized (
            select s.*,workance_private.area_projection(a.document->'team',s.area_id) as item
            from sources s join jornada_private.agendas a on a.user_id=s.owner_id
        )
        select jsonb_build_object('userId',actor,'areas',coalesce(jsonb_agg(jsonb_build_object(
            'ownerId',v.owner_id,'ownerName',coalesce(v.owner_name,'Integrante'),'teamNames',v.team_names,
            'area',workance_private.pick(v.item->'area',array['id','name','scope']),
            'subareas',(select coalesce(jsonb_agg(workance_private.pick(s,array['id','name','areaId']) order by s->>'id'),'[]')
                from jsonb_array_elements(v.item->'subareas') s),
            'people',(select coalesce(jsonb_agg(workance_private.pick(p,array['id','name','areaId','subareaId','role']) order by p->>'id'),'[]')
                from jsonb_array_elements(v.item->'people') p)
        ) order by v.item#>>'{area,name}',v.owner_id,v.area_id),'[]'::jsonb)) into result
        from visible v where v.item is not null;
        return result;
    end if;
    if p_action='list' then
        tid:=(p_args->>'teamId')::uuid;
        -- Una sola lectura verifica la membresía y obtiene las proyecciones autorizadas.
        select jsonb_build_object('id',t.id,'name',t.name,'revision',t.revision,
            'areas',coalesce((
                select jsonb_agg(projection.value || jsonb_build_object('ownerId',s.owner_id,'ownerName',coalesce(m.display_label,'Integrante'))
                    order by projection.value#>>'{area,name}',s.owner_id,s.area_id)
                from workance_private.area_shares s join jornada_private.agendas a on a.user_id=s.owner_id
                join workance_private.members m on (m.team_id,m.user_id)=(s.team_id,s.owner_id)
                cross join lateral workance_private.area_projection(a.document->'team',s.area_id) as projection(value)
                where s.team_id=t.id and projection.value is not null),'[]'::jsonb))
          into result from workance_private.teams t join workance_private.members me on me.team_id=t.id
          where t.id=tid and me.user_id=actor;
        if not found then raise exception using errcode='42501',message='Ya no tienes acceso a ese equipo.'; end if;
        return result;
    end if;
    if p_action is null or p_action not in ('save','mine') or coalesce(btrim(requested),'')='' then
        raise exception using errcode='22023',message='Selecciona un área de tu directorio.';
    end if;
    if p_action='save' then
        if jsonb_typeof(p_args->'expectedTeamIds') is distinct from 'array' or jsonb_typeof(p_args->'teamIds') is distinct from 'array'
            or nullif(p_args->>'stamp','') is null then
            raise exception using errcode='22023',message='Revisa los equipos y confirma la selección.';
        end if;
        select array(select distinct x::uuid from jsonb_array_elements_text(p_args->'teamIds') x order by 1),
               array(select distinct x::uuid from jsonb_array_elements_text(p_args->'expectedTeamIds') x order by 1)
          into desired,expected;
        if array_position(desired,null) is not null or array_position(expected,null) is not null then
            raise exception using errcode='22023',message='Selecciona equipos válidos.';
        end if;
        -- Serializa las ediciones de origen y las confirmaciones de la misma cuenta.
        select a.document->'team' into directory from jornada_private.agendas a where a.user_id=actor for update;
        perform t.id from workance_private.teams t join workance_private.members m on m.team_id=t.id and m.user_id=actor
          where t.id=any(desired || expected) order by t.id for update of t;
        if exists(select 1 from unnest(desired) d where not exists(
            select 1 from workance_private.members m where m.team_id=d and m.user_id=actor)) then
            raise exception using errcode='42501',message='Ya no perteneces a uno de los equipos seleccionados.';
        end if;
    else
        select a.document->'team' into directory from jornada_private.agendas a where a.user_id=actor;
    end if;
    projection:=workance_private.area_projection(directory,requested);
    if projection is null then raise exception using errcode='PT404',message='Esta área ya no está activa en tu directorio personal.'; end if;
    select array(select s.team_id from workance_private.area_shares s where s.owner_id=actor and s.area_id=requested order by s.team_id) into current_teams;
    stamp:=encode(sha256(convert_to(projection::text,'UTF8')),'hex');
    if p_action='mine' then return projection||jsonb_build_object('stamp',stamp,'teamIds',current_teams); end if;
    if current_teams=desired then return jsonb_build_object('teamIds',current_teams); end if;
    if expected is distinct from current_teams or stamp is distinct from p_args->>'stamp' then
        raise exception using errcode='PT409',message='El área o los equipos cambiaron. Revisa la selección actual antes de confirmar.';
    end if;
    perform workance_private.check_area_share_name(d,actor,requested,projection->'area') from unnest(desired) d where not(d=any(current_teams));
    delete from workance_private.area_shares s where s.owner_id=actor and s.area_id=requested and not(s.team_id=any(desired));
    insert into workance_private.area_shares(team_id,owner_id,area_id)
        select d,actor,requested from unnest(desired) d where not(d=any(current_teams));
    return jsonb_build_object('teamIds',desired);
end;
$$;

create or replace function public.workance_area_shares(p_action text,p_args jsonb)
returns jsonb language sql security invoker set search_path='' as $$
    select workance_private.area_share_action(p_action,p_args);
$$;
revoke all on function workance_private.area_name_key(text),workance_private.check_area_share_name(uuid,uuid,text,jsonb),
    workance_private.area_projection(jsonb,text),workance_private.area_source_changed(),
    workance_private.area_share_action(text,jsonb),public.workance_area_shares(text,jsonb) from public,anon,authenticated;
grant execute on function workance_private.area_share_action(text,jsonb),public.workance_area_shares(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
