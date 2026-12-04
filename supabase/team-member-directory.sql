-- Mis equipos → Integrantes. Requiere schema.sql, teams.sql y spaces.sql.
begin;

create or replace function workance_private.member_directory(tid uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare directory jsonb; people jsonb;
begin
    -- Reutiliza la verificación de membresía y el acceso a invitaciones de la vista de gestión.
    directory:=workance_private.space_action('meta',jsonb_build_object('teamId',tid,'invitations',true));
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id',m.user_id,'name',coalesce(m.display_label,'Integrante'),'role',m.role,
        'email',u.email,'photo',case
            when octet_length(p.photo) <= 87407 and p.photo ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$'
            then p.photo end)) order by m.role,m.user_id),'[]'::jsonb)
      into people
      from workance_private.members m join auth.users u on u.id=m.user_id
      left join jornada_private.agendas a on a.user_id=m.user_id
      cross join lateral (select a.document#>>'{profile,photo}' as photo) p
      where m.team_id=tid and exists(select 1 from workance_private.members mine
          where mine.team_id=tid and mine.user_id=auth.uid());
    return jsonb_set(directory,'{members}',people);
end;
$$;

create or replace function public.workance_member_directory(p_action text,p_args jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
    if p_action is distinct from 'memberDirectory' or nullif(p_args->>'teamId','') is null then
        raise exception using errcode='22023',message='Selecciona un equipo para ver sus integrantes.';
    end if;
    return workance_private.member_directory((p_args->>'teamId')::uuid);
end;
$$;
revoke all on function workance_private.member_directory(uuid),public.workance_member_directory(text,jsonb) from public,anon,authenticated;
grant execute on function workance_private.member_directory(uuid),public.workance_member_directory(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
