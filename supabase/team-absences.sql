-- Disponibilidad de cuenta visible para los miembros actuales de un mismo equipo.
-- Requiere schema.sql, teams.sql y spaces.sql. Las fechas son días civiles inclusivos.
begin;

create or replace function workance_private.absence_date(value text)
returns date language plpgsql immutable strict set search_path='' as $$
begin
    if length(value)<>10 or value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value,4)='0000' then return null; end if;
    return value::date;
exception when datetime_field_overflow or invalid_datetime_format then return null;
end; $$;

create or replace function workance_private.team_absences(p_team_id uuid,p_from date,p_to date,p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
    if not exists(select 1 from workance_private.members where team_id=p_team_id and user_id=(select auth.uid())) then
        raise exception using errcode='42501',message='Ya no tienes acceso a este equipo.';
    end if;
    if p_user_id is not null and not exists(select 1 from workance_private.members where team_id=p_team_id and user_id=p_user_id) then
        raise exception using errcode='42501',message='El perfil ya no está disponible en este equipo.';
    end if;
    if p_from is null or p_to is null or p_from>p_to or p_from<date '0001-01-01' or p_to>date '9999-12-31' then
        raise exception using errcode='22023',message='Elige un rango de fechas válido para consultar las ausencias.';
    end if;

    with periods as materialized (
        select m.user_id,coalesce(nullif(m.display_label,''),nullif(a.document#>>'{profile,name}',''),'Integrante') as name,
            workance_private.absence_date(p->>'from') as start_day, workance_private.absence_date(p->>'to') as end_day,
            coalesce(p->>'kind','vacation') as kind,p->>'slot' as slot
          from workance_private.members m join jornada_private.agendas a on a.user_id=m.user_id
          cross join lateral jsonb_array_elements(case when jsonb_typeof(a.document->'vacations')='array'
            then a.document->'vacations' else '[]'::jsonb end) as items(p)
          where m.team_id=p_team_id and (p_user_id is null or m.user_id=p_user_id)
    )
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('userId',user_id,'name',name,
            'from',start_day,'to',end_day,'kind',kind,'slot',case when kind='half' then slot end))
            order by start_day,end_day,name,user_id,kind,slot),'[]'::jsonb) into result
      from periods where start_day<=p_to and end_day>=p_from and start_day<=end_day
        and (kind in ('vacation','leave') or (kind='half' and start_day=end_day and slot in ('am','pm')));
    return jsonb_build_object('teamId',p_team_id,'from',p_from,'to',p_to,'absences',result);
end; $$;

create or replace function public.workance_absences(p_team_id uuid,p_from date,p_to date,p_user_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
    select workance_private.team_absences(p_team_id,p_from,p_to,p_user_id);
$$;

create or replace function workance_private.absences_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare tid uuid;
begin
    if tg_op='UPDATE' then
        if coalesce(old.document->'vacations','[]'::jsonb)=coalesce(new.document->'vacations','[]'::jsonb) then return null; end if;
    elsif coalesce(new.document->'vacations','[]'::jsonb)='[]'::jsonb then return null;
    end if;
    for tid in select team_id from workance_private.members where user_id=new.user_id order by team_id loop
        perform workance_private.bump_space_revision(tid);
    end loop;
    return null;
end; $$;

create or replace trigger workance_absences_changed after insert or update of document on jornada_private.agendas
for each row execute function workance_private.absences_changed();

revoke all on function workance_private.absence_date(text),workance_private.team_absences(uuid,date,date,uuid),
    workance_private.absences_changed(),public.workance_absences(uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function workance_private.team_absences(uuid,date,date,uuid),public.workance_absences(uuid,date,date,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
