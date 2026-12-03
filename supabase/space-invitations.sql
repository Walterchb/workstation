-- En el SQL Editor, después de teams.sql y spaces.sql.
begin;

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
notify pgrst,'reload schema';
commit;
