-- Ficha de una mención. Requiere team-area-shares.sql.
begin;
create or replace function workance_private.mention_area(p_action text,p_args jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
    viewer uuid := auth.uid();
    v_owner_id uuid := (p_args->>'ownerId')::uuid;
    v_team_id uuid := nullif(p_args->>'teamId','')::uuid;
    kind text := p_args->>'kind';
    target text := p_args->>'id';
    directory jsonb;
    v_area_id text;
    projection jsonb;
begin
    if viewer is null then raise exception using errcode='42501',message='Inicia sesión para consultar el directorio.'; end if;
    if p_action is distinct from 'get' or kind is null or kind not in ('area','subarea','person') or
       v_owner_id is null or coalesce(target,'')='' then return null; end if;
    -- La cuenta sólo puede resolver fichas de un directorio compartido con ella.
    select a.document->'team' into directory from jornada_private.agendas a
    where a.user_id=v_owner_id and exists (
        select 1 from workance_private.area_shares s
        join workance_private.members m on m.team_id=s.team_id and m.user_id=viewer
        where s.owner_id=a.user_id and (v_team_id is null or s.team_id=v_team_id)
    );
    if directory is null then return null; end if;
    if kind='area' then v_area_id:=target;
    else
        select e->>'areaId' into v_area_id
        from jsonb_array_elements(directory->(case kind when 'subarea' then 'subareas' else 'people' end)) e
        where e->>'id'=target and e->'archived'='false'::jsonb;
    end if;
    if not exists (
        select 1 from workance_private.area_shares s
        join workance_private.members m on m.team_id=s.team_id and m.user_id=viewer
        where s.owner_id=v_owner_id and s.area_id=v_area_id
        and (v_team_id is null or s.team_id=v_team_id)
    ) then return null; end if;
    projection:=workance_private.area_projection(directory,v_area_id);
    if projection is null or (kind<>'area' and not exists (
        select 1 from jsonb_array_elements(projection->(case kind when 'subarea' then 'subareas' else 'people' end)) e where e->>'id'=target
    )) then return null; end if;
    -- Mostrar sólo el detalle del contacto seleccionado. Los demás figuran con nombre y cargo.
    return jsonb_build_object('area',projection->'area','subareas',projection->'subareas','people',(
        select coalesce(jsonb_agg(case when kind='person' and p->>'id'=target then p-'email' else p-'email'-'detail' end),'[]'::jsonb)
        from jsonb_array_elements(projection->'people') p
    ));
end;
$$;
create or replace function public.workance_mention_area(p_action text,p_args jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
    select workance_private.mention_area(p_action,p_args);
$$;
revoke all on function workance_private.mention_area(text,jsonb),public.workance_mention_area(text,jsonb) from public,anon,authenticated;
grant execute on function workance_private.mention_area(text,jsonb),public.workance_mention_area(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
