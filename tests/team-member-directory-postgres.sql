-- Prueba aislada de la ficha de identificación. Todos los cambios se revierten.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('2be00000-0000-4000-a000-000000000001','ana@equipo.invalid',now()),
 ('2be00000-0000-4000-a000-000000000002','luis@equipo.invalid',now()),
 ('2be00000-0000-4000-a000-000000000003','externo@equipo.invalid',now());

create function pg_temp.check_member_dir(ok boolean, reason text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Directorio: %',reason; end if; end; $$;
create function pg_temp.simulate_email_change(person uuid, address text) returns void
language sql security definer set search_path='' as $$
    update auth.users set email=address where id=person;
$$;
set local role authenticated;
do $test$
declare
    ana constant uuid := '2be00000-0000-4000-a000-000000000001';
    luis constant uuid := '2be00000-0000-4000-a000-000000000002';
    outsider constant uuid := '2be00000-0000-4000-a000-000000000003';
    photo constant text := 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAEAAQBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AIf/Z';
    doc jsonb := '{"version":1,"tasks":[],"goals":[],"profile":{"name":"VÉLEZ, ANA","givenNames":"Ana","familyNames":"Vélez"}}';
    luis_or_external uuid; args jsonb; invite jsonb; res jsonb; member jsonb; previous_rev bigint;
begin
    perform set_config('request.jwt.claim.sub',ana::text,true);
    doc:=jsonb_set(doc,'{profile,photo}',to_jsonb(photo));
    perform public.jornada_guardar(0,gen_random_uuid(),doc);
    args:=jsonb_build_object('teamId',public.workance_teams('create','{"name":"Equipo de prueba"}')->>'id');
    invite:=public.workance_teams('invite',args||'{"email":"luis@equipo.invalid"}');

    perform set_config('request.jwt.claim.sub',luis::text,true);
    perform public.workance_teams('accept',invite);
    res:=public.workance_member_directory('memberDirectory',args);
    previous_rev:=(res->>'revision')::bigint;
    perform pg_temp.check_member_dir(jsonb_array_length(res->'members')=2 and res->'invitations'='[]','lista de integrantes');
    select item into member from jsonb_array_elements(res->'members') item where item->>'id'=ana::text;
    perform pg_temp.check_member_dir(member->>'email'='ana@equipo.invalid' and member->>'photo'=photo
        and member->>'name'='VÉLEZ, ANA' and member->>'role'='admin','perfil visible al colega');
    select item into member from jsonb_array_elements(res->'members') item where item->>'id'=luis::text;
    perform pg_temp.check_member_dir(member->>'email'='luis@equipo.invalid' and not member?'photo','registro sin imagen');
    perform pg_temp.check_member_dir(not exists(select 1 from jsonb_array_elements(public.workance_space('meta',args)->'members') m
        where m ?| array['email','photo']),'las consultas de navegación deben seguir siendo livianas');
    perform pg_temp.check_member_dir(not exists(select 1 from jsonb_array_elements(public.workance_space('chat',args)->'members') m
        where m ?| array['email','photo']),'el chat solo recibe nombres de miembros');

    perform set_config('request.jwt.claim.sub',ana::text,true);
    perform public.jornada_guardar(1,gen_random_uuid(),jsonb_set(doc,'{profile,photo}','""'));
    perform pg_temp.simulate_email_change(ana,'ana-nueva@equipo.invalid');
    res:=public.workance_member_directory('memberDirectory',args||jsonb_build_object('ifRevision',previous_rev));
    perform pg_temp.check_member_dir(not exists(select 1 from jsonb_array_elements(res->'members') m where m?'photo'),'foto retirada se refleja al actualizar');
    perform pg_temp.check_member_dir(exists(select 1 from jsonb_array_elements(res->'members') m
        where m->>'email'='ana-nueva@equipo.invalid'),'el correo confirmado actual se refleja al actualizar');
    perform public.workance_teams('remove',args||jsonb_build_object('userId',luis::text));
    res:=public.workance_member_directory('memberDirectory',args);
    perform pg_temp.check_member_dir(jsonb_array_length(res->'members')=1 and not(res::text like '%luis@%'),'correo del miembro retirado desaparece');

    foreach luis_or_external in array array[luis,outsider] loop
        perform set_config('request.jwt.claim.sub',luis_or_external::text,true);
        begin
            perform public.workance_member_directory('memberDirectory',args);
            raise exception 'Un usuario fuera del equipo obtuvo el directorio';
        exception when insufficient_privilege then null; end;
    end loop;
    perform pg_temp.check_member_dir(not has_function_privilege('anon','public.workance_member_directory(text,jsonb)','execute'),'sin acceso anónimo');
end $test$;
rollback;
