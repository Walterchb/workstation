-- Ejecutar después de schema.sql, teams.sql, spaces.sql y space-calendar.sql.
-- La web obtiene nombre(s) y apellido(s) al entrar. Un perfil antiguo conserva
-- su alias mientras su titular lo completa; jamás se infieren nombres del correo.
begin;

create or replace function workance_private.check_profile_identity()
returns trigger language plpgsql set search_path='' as $$
declare
    profile jsonb := new.document->'profile';
    previous jsonb;
    part text;
    display text;
begin
    if tg_op='UPDATE' then
        previous:=old.document->'profile';
        if profile is not distinct from previous then return new; end if;
    end if;
    if not (coalesce(previous,'{}') ?| array['givenNames','familyNames']
         or coalesce(profile,'{}') ?| array['givenNames','familyNames']) then
        return new;
    end if;
    foreach part in array array['givenNames','familyNames'] loop
        if jsonb_typeof(profile->part) is distinct from 'string'
            or ((profile->>part) collate pg_catalog."und-x-icu") !~ '[[:alpha:]]'
            or ((profile->>part) collate pg_catalog."und-x-icu") ~ '[,[:cntrl:]]'
            or normalize(profile->>part,NFC) <> (profile->>part)
            or (profile->>part) <> btrim(regexp_replace((profile->>part) collate pg_catalog."und-x-icu",'[[:space:]]+',' ','g'))
        then
            raise exception using errcode='22023',message='Completa tu nombre y apellido en Mi perfil.';
        end if;
    end loop;
    -- ICU aplica las conversiones Unicode completas, también en nombres compuestos.
    display:=upper(((profile->>'familyNames')||', '||(profile->>'givenNames')) collate pg_catalog."und-x-icu");
    -- maxlength del formulario usa unidades UTF-16 (dos por carácter suplementario).
    if length(display)+regexp_count(display collate pg_catalog."C", U&'[\+010000-\+10FFFF]')>80
        or profile->>'name' is distinct from display then
        raise exception using errcode='22023',message='El nombre para mostrar debe tener el formato APELLIDOS, NOMBRES y hasta 80 caracteres.';
    end if;
    return new;
end;
$$;
drop trigger if exists account_identity_check on jornada_private.agendas;
create trigger account_identity_check before insert or update of document on jornada_private.agendas
    for each row execute function workance_private.check_profile_identity();

-- Actualizar únicamente las etiquetas en el espacio: la cuenta autora, las firmas,
-- las fechas, el contenido, las versiones de edición y los documentos originales se conservan.
create or replace function workance_private.refresh_author_labels(person uuid, team uuid, label text)
returns void language plpgsql set search_path='' as $$
begin
    update workance_private.records set author_name=label
        where team_id=team and author_id=person and author_name is distinct from label;
    update workance_private.updates u set author_name=label
        from workance_private.records r where r.team_id=team and u.record_id=r.id
        and u.author_id=person and u.author_name is distinct from label;
    update workance_private.calendar_events set author_name=label
        where team_id=team and author_id=person and author_name is distinct from label;
end;
$$;

create or replace function workance_private.account_identity_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare
    profile jsonb := new.document->'profile';
    team uuid;
begin
    if not coalesce(profile ?& array['givenNames','familyNames'],false) then return null; end if;
    if tg_op='UPDATE' and old.document#>>'{profile,name}'=profile->>'name'
        and (old.document->'profile') ?& array['givenNames','familyNames'] then return null; end if;
    -- Serializar con las altas de membresía que coincidan con una edición de identidad.
    perform pg_advisory_xact_lock(hashtextextended('workance-profile/'||new.user_id::text,0));
    for team in
        select t.id from workance_private.teams t join workance_private.members m on m.team_id=t.id
        where m.user_id=new.user_id order by t.id for update of t
    loop
        if exists(select 1 from workance_private.members m where m.team_id=team and m.user_id=new.user_id) then
            perform workance_private.refresh_author_labels(new.user_id,team,profile->>'name');
        end if;
    end loop;
    return null;
end;
$$;
drop trigger if exists account_identity_labels on jornada_private.agendas;
create trigger account_identity_labels after insert or update of document on jornada_private.agendas
    for each row execute function workance_private.account_identity_changed();

create or replace function workance_private.member_identity_joined()
returns trigger language plpgsql security definer set search_path='' as $$
declare
    profile jsonb;
begin
    select a.document->'profile' into profile from jornada_private.agendas a where a.user_id=new.user_id;
    if profile ?& array['givenNames','familyNames'] then
        perform workance_private.refresh_author_labels(new.user_id,new.team_id,profile->>'name');
    end if;
    return new;
end;
$$;
-- El rótulo del miembro se obtiene desde su cuenta en space_member_name; el alias
-- del directorio de quien envió la invitación nunca reemplaza su nombre.
drop trigger if exists account_identity_joined on workance_private.members;
create trigger account_identity_joined before insert on workance_private.members
    for each row execute function workance_private.member_identity_joined();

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

revoke all on function workance_private.check_profile_identity(),
    workance_private.refresh_author_labels(uuid,uuid,text),workance_private.account_identity_changed(),
    workance_private.member_identity_joined() from public,anon,authenticated;
commit;
