-- En una base de PRUEBAS con auth.users, schema.sql y teams.sql instalados.
-- Todos los datos son ficticios y se revierten al terminar.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('ae000000-0000-4000-8000-000000000001','admin-qa@workance.invalid',now()),
 ('ae000000-0000-4000-8000-000000000002','miembro-qa@workance.invalid',now()),
 ('ae000000-0000-4000-8000-000000000003','externo-qa@workance.invalid',now()),
 ('ae000000-0000-4000-8000-000000000004','pendiente-qa@workance.invalid',null);

create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Falló: %',label; end if; end $$;
create function pg_temp.denied(action text,args jsonb,expected text) returns void language plpgsql as $$
begin
    begin perform public.workance_teams(action,args);
    exception when others then if sqlstate=expected then return; end if; raise; end;
    raise exception 'Se esperaba % en la acción %',expected,action;
end $$;
create function pg_temp.deny_save(rev bigint,doc jsonb,expected text) returns void language plpgsql as $$
begin
    begin perform public.jornada_guardar(rev,gen_random_uuid(),doc);
    exception when others then if sqlstate=expected then return; end if; raise; end;
    raise exception 'Se esperaba % al editar la agenda',expected;
end $$;
create function pg_temp.login_as(n integer) returns void language sql as $$
select set_config('request.jwt.claim.sub','ae000000-0000-4000-8000-'||lpad(n::text,12,'0'),true)::text;
$$;

-- Reproduce una firma recibida antes del cambio a modo consulta.
create function pg_temp.activity_history(row_id uuid, author uuid, content text)
returns uuid language sql security definer set search_path='' as $$
    insert into workance_private.updates(record_id,author_id,author_name,body)
    values(row_id,author,'Integrante de prueba',content) returning id;
$$;

set local role authenticated;
do $tests$
declare
    a text:='ae000000-0000-4000-8000-000000000001';
    b text:='ae000000-0000-4000-8000-000000000002';
    team jsonb;
    other_team jsonb;
    third_goal_id text;
    shared_goal_id text;
    invite_id text;
    args jsonb;
    doc jsonb;
    colleague_doc jsonb;
    saved jsonb;
    snap jsonb;
    original jsonb;
    card jsonb;
    next_record jsonb;
    status jsonb;
begin
    perform pg_temp.login_as(1);
    args:=jsonb_build_object('name','Mesa de prueba','operationId',gen_random_uuid());
    team:=jsonb_build_object('teamId',public.workance_teams('create',args)->>'id');
    perform pg_temp.expect(public.workance_teams('create',args)->>'id'=team->>'teamId','crear con el mismo operationId');
    perform pg_temp.denied('create',args||'{"name":"Otra"}','PT409');
    perform pg_temp.denied('leave',team,'PT409');
    perform pg_temp.denied('role',team||jsonb_build_object('userId',a,'role','member'),'PT409');
    args:=team||jsonb_build_object('title','Objetivo común','operationId',gen_random_uuid());
    shared_goal_id:=public.workance_teams('goal',args)->>'id';
    perform pg_temp.expect(public.workance_teams('goal',args)->>'id'=shared_goal_id,'objetivo idempotente');
    other_team:=jsonb_build_object('teamId',public.workance_teams('create','{"name":"Segundo equipo"}')->>'id');
    third_goal_id:=public.workance_teams('goal',other_team||'{"title":"Otro objetivo"}')->>'id';

    args:=team||'{"email":" MIEMBRO-QA@workance.invalid ","role":"member","displayName":"Contacto de prueba"}';
    invite_id:=public.workance_teams('invite',args)->>'id';
    perform pg_temp.expect(public.workance_teams('invite',args)->>'id'=invite_id,'una invitación pendiente por correo y equipo');
    perform pg_temp.login_as(3);
    perform pg_temp.expect(public.workance_teams('index')->'invitations'='[]','el tercero no recibe invitaciones ajenas');
    perform pg_temp.denied('accept',jsonb_build_object('id',invite_id),'PT404');
    perform pg_temp.denied('team',team,'42501');
    perform pg_temp.login_as(4);
    perform pg_temp.denied('index','{}','42501');
    perform pg_temp.login_as(2);
    perform pg_temp.expect(public.workance_teams('index')#>>'{invitations,0,id}'=invite_id,'descubrimiento por correo confirmado');
    perform public.workance_teams('accept',jsonb_build_object('id',invite_id));
    perform pg_temp.denied('role',team||jsonb_build_object('userId',b,'role','admin'),'42501');
    perform pg_temp.denied('invite',team||'{"email":"externo-qa@workance.invalid"}','42501');

    perform pg_temp.login_as(1);
    doc:=jsonb_build_object('version',1,'goals','[]'::jsonb,'tasks',jsonb_build_array(
        jsonb_build_object('id','a1','title','Revisar contrato','date','2026-12-02','comment','Envié el modelo a @Legal',
            'segments','[{"start":"09:00","end":"09:30","soloYo":"soloYo"}]'::jsonb,
            'mentions','[{"id":"l","kind":"area","label":"Legal","field":"comment","start":17,"end":23,"detail":"soloYo"}]'::jsonb,
            'soloYo','soloYo','share',team||jsonb_build_object('goalId',shared_goal_id)),
        jsonb_build_object('id','a2','title','soloYo','date','2026-12-02','segments','[]'::jsonb)
    ),'notes',jsonb_build_array(jsonb_build_object('id','n1','title','Nota','lane','inbox','share',team||jsonb_build_object('assigneeId',b))),
       'profile',jsonb_build_object('name','Persona Uno','photo','soloYo'),'team',jsonb_build_object('detail','soloYo'));
    perform pg_temp.deny_save(0,jsonb_set(doc,'{tasks}',(doc->'tasks')||jsonb_build_array(jsonb_set(doc#>'{tasks,0}','{share}',other_team))),'22023');
    perform public.jornada_guardar(0,gen_random_uuid(),doc);
    perform pg_temp.deny_save(1,jsonb_set(doc,'{tasks,0,share,goalId}',to_jsonb(third_goal_id)),'22023');

    perform pg_temp.login_as(2);
    snap:=public.workance_teams('team',team);
    perform pg_temp.expect(jsonb_array_length(snap->'records')=2 and snap::text not like '%soloYo%','solo proyecciones y campos seleccionados');
    select r into original from jsonb_array_elements(snap->'records') r where r->>'kind'='activity';
    select r into card from jsonb_array_elements(snap->'records') r where r->>'kind'='note';
    perform pg_temp.expect(original->>'authorId'=a and original->>'authorName'='Persona Uno' and
        original->>'threadId'=original->>'id','identidad y autor históricos');
    colleague_doc:=jsonb_build_object('version',1,'goals','[]'::jsonb,'tasks',jsonb_build_array(jsonb_build_object(
        'id','a1','title','Revisar contrato','date','2026-12-03','comment','Recibí el modelo','segments','[{"start":"11:00","end":"11:30"}]'::jsonb,
        'share',team||jsonb_build_object('goalId',shared_goal_id,'threadId',original->>'threadId'))));
    perform public.jornada_guardar(0,gen_random_uuid(),colleague_doc);
    snap:=public.workance_teams('team',team);
    select r into next_record from jsonb_array_elements(snap->'records') r where r->>'authorId'=b;
    perform pg_temp.expect(next_record->>'id'<>original->>'id' and next_record->>'threadId'=original->>'threadId','continuidad entre autores con ID local y título iguales');
    args:=team||jsonb_build_object('recordId',original->>'id','text','Actualización firmada','operationId',gen_random_uuid());
    perform pg_temp.denied('comment',args,'22023');
    perform pg_temp.denied('comment',args||jsonb_build_object('recordId',next_record->>'id'),'22023');
    perform pg_temp.activity_history((original->>'id')::uuid,b::uuid,'Actualización anterior al modo consulta');
    status:=public.workance_teams('move_note',team||jsonb_build_object('recordId',card->>'id','version',1,'status','waiting'));
    perform pg_temp.expect(status#>>'{record,data,lane}'='waiting' and status->>'version'='2','movimiento canónico');
    perform pg_temp.denied('move_note',team||jsonb_build_object('recordId',card->>'id','version',1,'status','resolved'),'PT409');

    perform pg_temp.login_as(1);
    perform pg_temp.denied('comment',args,'22023');
    args:=team||jsonb_build_object('recordId',card->>'id','text','Seguimiento de la nota','operationId',gen_random_uuid());
    perform pg_temp.expect(public.workance_teams('comment',args)=public.workance_teams('comment',args),'las notas conservan las actualizaciones idempotentes');
    saved:=public.jornada_leer();
    perform pg_temp.expect(saved#>>'{document,notes,0,lane}'='waiting' and saved->>'revision'='2','una columna en ambas vistas');
    select r into original from jsonb_array_elements(public.workance_teams('team',team)->'records') r where r->>'id'=original->>'id';
    perform pg_temp.expect(jsonb_array_length(original->'updates')=1 and original#>>'{updates,0,authorId}'=b,'autoría del comentario histórico');
    perform pg_temp.deny_save(1,doc,'PT409');
    doc:=saved->'document';
    perform pg_temp.deny_save(2,doc#-'{tasks,0,share}','PT409');
    perform pg_temp.deny_save(2,jsonb_set(doc,'{tasks,0,share}',other_team),'PT409');
    perform pg_temp.deny_save(2,doc#-'{tasks,0}','PT409');
    perform pg_temp.expect(public.jornada_leer()->>'revision'='2','los tres rechazos son atómicos');
    perform public.workance_teams('remove',team||jsonb_build_object('userId',b));
    perform pg_temp.login_as(2);
    perform pg_temp.denied('team',team,'42501');
    perform pg_temp.denied('comment',args,'42501');
    colleague_doc:=jsonb_set(colleague_doc,'{tasks,0,comment}','"Comentario privado posterior"');
    perform public.jornada_guardar(1,gen_random_uuid(),colleague_doc);
    perform pg_temp.login_as(1);
    snap:=public.workance_teams('team',team);
    perform pg_temp.expect(snap::text not like '%privado posterior%' and snap::text like '%Recibí el modelo%','la baja conserva el aporte y congela el vínculo');
    select r into card from jsonb_array_elements(snap->'records') r where r->>'kind'='note';
    perform pg_temp.expect(card->>'assigneeId' is null,'se libera la asignación al salir un integrante');
    doc:=jsonb_set(doc,'{notes,0,body}','"Ajuste de redacción"');
    perform public.jornada_guardar(2,gen_random_uuid(),doc);
    perform pg_temp.expect(public.jornada_leer()#>>'{document,notes,0,lane}'='waiting','editar el texto conserva la columna compartida');
    perform public.jornada_guardar(3,gen_random_uuid(),doc#-'{notes,0,share}');
    perform pg_temp.expect(jsonb_array_length(public.workance_teams('team',team)->'records')=2,'se puede retirar la nota sin aportes de terceros');
    invite_id:=public.workance_teams('invite',team||'{"email":"miembro-qa@workance.invalid"}')->>'id';
    perform public.workance_teams('revoke',jsonb_build_object('id',invite_id));
    perform pg_temp.login_as(2);
    perform pg_temp.denied('accept',jsonb_build_object('id',invite_id),'PT404');
    perform pg_temp.login_as(1);
    invite_id:=public.workance_teams('invite',team||'{"email":"miembro-qa@workance.invalid"}')->>'id';
    perform pg_temp.login_as(2);
    perform public.workance_teams('accept',jsonb_build_object('id',invite_id));
    colleague_doc:=jsonb_set(colleague_doc,'{tasks,0,comment}','"Solo lo publicaré tras confirmarlo"');
    perform public.jornada_guardar(2,gen_random_uuid(),colleague_doc);
    snap:=public.workance_teams('team',team);
    perform pg_temp.expect(snap::text not like '%tras confirmarlo%' and exists(
        select 1 from jsonb_array_elements(snap->'records') r where r->>'authorId'=b and r->>'linked'='false'),
        'la reincorporación no reanuda el envío de datos privados');
    perform public.jornada_guardar(3,gen_random_uuid(),colleague_doc#-'{tasks,0,share}');
    perform public.jornada_guardar(4,gen_random_uuid(),colleague_doc);
    snap:=public.workance_teams('team',team);
    perform pg_temp.expect(exists(select 1 from jsonb_array_elements(snap->'records') r
        where r->>'authorId'=b and r->>'linked'='true' and r->>'id'=next_record->>'id'
            and r#>>'{data,comment}'='Solo lo publicaré tras confirmarlo'),'recompartir explícitamente conserva la identidad');
    perform pg_temp.login_as(1);
    perform public.workance_teams('role',team||jsonb_build_object('userId',b,'role','admin'));
    perform public.workance_teams('leave',team);
    perform pg_temp.denied('team',team,'42501');
    perform pg_temp.login_as(2);
    perform pg_temp.expect(public.workance_teams('team',team)->>'role'='admin','transferencia y salida del anterior administrador');
end;
$tests$;
rollback;
