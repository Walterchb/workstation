-- Solo en base de prueba con profile-identity.sql instalado. No deja datos.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('c8100000-0000-4000-8000-000000000001','admin@workance.invalid',now()),
 ('c8100000-0000-4000-8000-000000000002','socio@workance.invalid',now());
create function pg_temp.identity_check(assertion boolean,reason text) returns void language plpgsql as $$
begin if assertion is distinct from true then raise exception 'Perfil: %',reason; end if; end;
$$;
create function pg_temp.deny_profile(document jsonb,rev bigint) returns void language plpgsql as $$
begin
    begin perform public.jornada_guardar(rev,gen_random_uuid(),document);
    exception when invalid_parameter_value then return; end;
    raise exception 'Se aceptó un perfil incompleto o con formato inválido';
end;
$$;
set local role authenticated;
do $test$
declare
    admin uuid := 'c8100000-0000-4000-8000-000000000001';
    person uuid := 'c8100000-0000-4000-8000-000000000002';
    team jsonb; old_team jsonb; inv jsonb;
    before_row jsonb; row_now jsonb; evt jsonb; before_evt jsonb; note jsonb; comment_data jsonb;
    search_result jsonb; result jsonb; doc jsonb; changed jsonb; op uuid := gen_random_uuid();
    identity jsonb := '{"givenNames":"Inés María","familyNames":"de la Cruz","name":"DE LA CRUZ, INÉS MARÍA"}';
    empty_doc jsonb := '{"version":1,"goals":[],"tasks":[]}';
begin
    perform set_config('request.jwt.claim.sub',admin::text,true);
    team:=jsonb_build_object('teamId',public.workance_teams('create','{"name":"Activo"}')->>'id');
    old_team:=jsonb_build_object('teamId',public.workance_teams('create','{"name":"Anterior"}')->>'id');
    inv:=public.workance_teams('invite',team||'{"email":"socio@workance.invalid","displayName":"Alias del directorio"}');
    perform set_config('request.jwt.claim.sub',person::text,true);
    perform public.workance_teams('accept',inv);
    perform set_config('request.jwt.claim.sub',admin::text,true);
    inv:=public.workance_teams('invite',old_team||'{"email":"socio@workance.invalid","displayName":"Otro alias"}');
    perform set_config('request.jwt.claim.sub',person::text,true);
    perform public.workance_teams('accept',inv);
    doc:=empty_doc||jsonb_build_object('profile',jsonb_build_object('name','Firma antigua','photo',''),'tasks',
        jsonb_build_array(jsonb_build_object('id','registro','date','2026-10-01','title','Entregable','segments','[]'::jsonb,'share',team),
                          jsonb_build_object('id','registro-anterior','date','2026-10-01','title','Anterior','segments','[]'::jsonb,'share',old_team)),
        'notes',jsonb_build_array(jsonb_build_object('id','nota','title','Nota','lane','inbox','share',team)));
    perform public.jornada_guardar(0,gen_random_uuid(),doc);
    note:=public.workance_space('notes',team)#>'{records,0}';
    perform public.workance_teams('comment',team||jsonb_build_object('recordId',note->>'id','text','Aporte histórico'));
    before_row:=public.workance_space('agenda',team||'{"from":"2026-10-01","to":"2026-10-01"}')#>'{records,0}';
    comment_data:=public.workance_space('record',team||jsonb_build_object('id',note->>'id','recordId',note->>'id'))#>'{records,0,updates,0}';
    perform pg_temp.identity_check(comment_data->>'text'='Aporte histórico','fixture de comentario');
    evt:=public.workance_calendar_space('save_event',team||'{"event":{"id":"c8100000-0000-4000-8000-000000000099","title":"Evento","kind":"event","allDay":true,"startDate":"2026-10-01","endDate":"2026-10-01","startTime":"","endTime":""}}');
    before_evt:=public.workance_calendar_space('get',team||evt)#>'{events,0}';
    perform public.workance_teams('leave',old_team);

    perform pg_temp.deny_profile(doc||'{"profile":{"givenNames":"A"}}',1);
    perform pg_temp.deny_profile(doc||'{"profile":{"givenNames":"Inés","familyNames":"-","name":"-, INÉS"}}',1);
    perform pg_temp.deny_profile(doc||'{"profile":{"givenNames":"Inés","familyNames":"Cruz","name":"Alias"}}',1);
    perform pg_temp.deny_profile(doc||'{"profile":{"givenNames":"Inés","familyNames":"Cruz, Lima","name":"CRUZ, LIMA, INÉS"}}',1);
    changed:=doc||jsonb_build_object('profile',(doc->'profile')||identity);
    perform pg_temp.identity_check(public.jornada_guardar(1,op,changed)=2 and public.jornada_guardar(1,op,changed)=2,'reintento idempotente');
    perform pg_temp.identity_check(public.jornada_leer()#>'{document}'=changed,'toda la agenda conservada');
    perform pg_temp.deny_profile(doc,2);
    perform pg_temp.deny_profile(changed-'profile',2);
    perform pg_temp.deny_profile(changed||'{"profile":null}',2);

    perform set_config('request.jwt.claim.sub',admin::text,true);
    row_now:=public.workance_space('agenda',team||'{"from":"2026-10-01","to":"2026-10-01"}')#>'{records,0}';
    perform pg_temp.identity_check(row_now->>'authorName'=identity->>'name' and row_now-'authorName'=before_row-'authorName','autor actual con mismo registro, versión, fecha y contenido');
    result:=public.workance_space('record',team||jsonb_build_object('id',note->>'id','recordId',note->>'id'))#>'{records,0,updates,0}';
    perform pg_temp.identity_check(result->>'authorName'=identity->>'name' and result-'authorName'=comment_data-'authorName','firma registrada sin alterar su fecha');
    result:=public.workance_calendar_space('get',team||evt)#>'{events,0}';
    perform pg_temp.identity_check(result->>'authorName'=identity->>'name' and result-'authorName'=before_evt-'authorName','evento conserva secuencia y fecha');
    result:=public.workance_space('meta',team);
    perform pg_temp.identity_check(exists(select 1 from jsonb_array_elements(result->'members') m where m->>'id'=person::text and m->>'name'=identity->>'name'),'etiqueta canónica por UID');
    search_result:=public.workance_space('chat',team||'{"query":"ines","kind":"activity"}');
    perform pg_temp.identity_check(search_result->>'total'='1','chat encuentra por nombre actualizado');
    result:=public.workance_space('agenda',old_team||'{"from":"2026-10-01","to":"2026-10-01"}')#>'{records,0}';
    perform pg_temp.identity_check(result->>'authorName'='Firma antigua' and result->>'linked'='false','equipos anteriores conservan la última firma compartida');

    inv:=public.workance_teams('invite',old_team||'{"email":"socio@workance.invalid","displayName":"Reinvitado"}');
    perform set_config('request.jwt.claim.sub',person::text,true);
    perform public.workance_teams('accept',inv);
    result:=public.workance_space('agenda',old_team||'{"from":"2026-10-01","to":"2026-10-01"}')#>'{records,0}';
    perform pg_temp.identity_check(result->>'authorName'=identity->>'name' and result->>'linked'='false','al volver se actualiza el rótulo sin volver a publicar el registro');
    result:=public.workance_space('meta',old_team);
    perform pg_temp.identity_check(exists(select 1 from jsonb_array_elements(result->'members') m where m->>'id'=person::text and m->>'name'=identity->>'name'),'la ficha de la invitación no prevalece sobre la identidad');
    perform set_config('request.jwt.claim.sub',admin::text,true);
    perform pg_temp.deny_profile(empty_doc||'{"profile":{"givenNames":"Luz","familyNames":"","name":"LUZ"}}',0);
    perform public.jornada_guardar(0,gen_random_uuid(),empty_doc||'{"profile":{"givenNames":"Li","familyNames":"李","name":"李, LI"}}');
end;
$test$;
rollback;
