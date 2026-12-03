-- Prueba transaccional en base aislada después de schema, teams, spaces y space-invitations.
begin;
do $test$
declare
    admin_id uuid:=gen_random_uuid();
    member_id uuid:=gen_random_uuid();
    team_id uuid:=gen_random_uuid();
    recipient uuid:=gen_random_uuid();
    first_send jsonb;
    retry_send jsonb;
    state jsonb;
begin
    insert into auth.users(id,email,email_confirmed_at) values(admin_id,'admin-qa-mail@workance.invalid',now()),
        (member_id,'member-qa-mail@workance.invalid',now());
    insert into workance_private.teams(id,name) values(team_id,'Equipo de prueba');
    insert into workance_private.members values(team_id,admin_id,'admin'),(team_id,member_id,'member');
    insert into workance_private.invitations(id,team_id,email,role) values(recipient,team_id,'nuevo-qa@workance.invalid','member');
    if has_function_privilege('authenticated','public.workance_invite_mail_prepare(uuid,uuid,uuid,text)','EXECUTE')
       or has_function_privilege('anon','public.workance_invite_mail_prepare(uuid,uuid,uuid,text)','EXECUTE')
       or not has_function_privilege('service_role','public.workance_invite_mail_prepare(uuid,uuid,uuid,text)','EXECUTE')
       or has_function_privilege('authenticated','public.workance_invite_mail_finish(uuid,uuid,uuid,text,text)','EXECUTE')
       or has_function_privilege('anon','public.workance_invite_mail_claim(uuid,uuid,uuid,boolean)','EXECUTE')
       or not has_function_privilege('service_role','public.workance_invite_mail_claim(uuid,uuid,uuid,boolean)','EXECUTE') then
        raise exception 'Permisos de despacho incorrectos';
    end if;
    begin
        perform public.workance_invite_mail_claim(member_id,team_id,recipient,true);
        raise exception 'Un miembro reservó un envío';
    exception when insufficient_privilege then null; end;
    first_send:=public.workance_invite_mail_claim(admin_id,team_id,recipient,false);
    state:=public.workance_invite_mail_claim(admin_id,team_id,recipient,true);
    if first_send->>'email'<>'nuevo-qa@workance.invalid' or state->>'status'<>'sending' then raise exception 'Reserva duplicada'; end if;
    if not first_send?'activationHash' or first_send->>'activationHash' is not null then raise exception 'Reserva sin estado inicial de activación'; end if;
    state:=public.workance_invite_mail_prepare(recipient,(first_send->>'attempt')::uuid,(first_send->>'lease')::uuid,repeat('c',64));
    if state->>'status'<>'ready' or workance_private.invite_delivery(recipient)?'activationHash' then
        raise exception 'La preparación no conservó la credencial en privado';
    end if;
    state:=public.workance_invite_mail_finish(recipient,(first_send->>'attempt')::uuid,(first_send->>'lease')::uuid,'unconfirmed',null);
    if state->>'status'<>'unconfirmed' then raise exception 'Se ocultó una respuesta incierta'; end if;
    update workance_private.teams set name='Nuevo nombre' where id=team_id;
    retry_send:=public.workance_invite_mail_claim(admin_id,team_id,recipient,true);
    if retry_send->>'activationHash' is distinct from repeat('c',64) then raise exception 'Un intento recuperado perdió su enlace'; end if;
    state:=public.workance_invite_mail_prepare(recipient,(first_send->>'attempt')::uuid,(first_send->>'lease')::uuid,repeat('e',64));
    if state->>'status'<>'superseded' then raise exception 'Una reserva anterior pudo sustituir el enlace'; end if;
    if first_send->>'attempt'<>retry_send->>'attempt' or first_send->>'lease'=retry_send->>'lease' or first_send->>'teamName'<>retry_send->>'teamName' then
        raise exception 'Reintento inconsistente con el identificador de Resend';
    end if;
    state:=public.workance_invite_mail_finish(recipient,(first_send->>'attempt')::uuid,(first_send->>'lease')::uuid,'failed',null);
    if state->>'status'<>'superseded' then raise exception 'Un envío anterior pudo sobrescribir el estado'; end if;
    state:=public.workance_invite_mail_finish(recipient,(retry_send->>'attempt')::uuid,(retry_send->>'lease')::uuid,'sent','accepted-by-provider');
    if exists(select 1 from workance_private.invitation_mail where invitation_id=recipient and activation_hash is not null) then
        raise exception 'Una entrega confirmada conservó el token transitorio';
    end if;
    if state->>'status'<>'sent' or state->>'sentAt' is null then raise exception 'Falta fecha de envío'; end if;
    state:=public.workance_invite_mail_claim(admin_id,team_id,recipient,false);
    if not (state->>'reused')::boolean then raise exception 'Se duplicó el correo enviado'; end if;
    begin
        perform public.workance_invite_mail_claim(admin_id,team_id,recipient,true);
        raise exception 'Reenvío inmediato sin enfriamiento';
    exception when sqlstate 'PT429' then null; end;
    update workance_private.invitation_mail set sent_at=now()-interval '3 minutes' where invitation_id=recipient;
    state:=public.workance_invite_mail_claim(admin_id,team_id,recipient,true);
    if state->>'attempt'=retry_send->>'attempt' then raise exception 'El reenvío explícito no generó un nuevo correo'; end if;
    perform public.workance_invite_mail_finish(recipient,(state->>'attempt')::uuid,(state->>'lease')::uuid,'failed',null);
    state:=workance_private.invite_delivery(recipient);
    if state->>'mailStatus'<>'failed' then raise exception 'Estado del administrador incorrecto'; end if;
    update workance_private.invitations set expires_at=now()-interval '1 minute' where id=recipient;
    begin
        perform public.workance_invite_mail_claim(admin_id,team_id,recipient,true);
        raise exception 'Se envió una invitación vencida';
    exception when sqlstate 'PT404' then null; end;
    update workance_private.invitations set expires_at=now()+interval '14 days' where id=recipient;
    if workance_private.invite_delivery(recipient)->>'mailStatus'<>'unsent' then raise exception 'Invitación renovada con estado viejo'; end if;
end
$test$;
rollback;
