-- Solo datos ficticios. Se ejecuta con schema.sql, teams.sql, spaces.sql y team-area-shares.sql.
begin;
create function pg_temp.check_area(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Falló la prueba de áreas: %',label; end if; end $$;
create function pg_temp.expect_area_error(action text,args jsonb,expected text) returns void language plpgsql as $$
begin
    begin perform public.workance_area_shares(action,args);
    exception when others then if sqlstate=expected then return; end if; raise; end;
    raise exception 'Se esperaba % al ejecutar %',expected,action;
end $$;

insert into auth.users(id,email,email_confirmed_at) select ('aa100000-0000-4000-8000-00000000000'||n)::uuid,
    'areas-'||n||'@workance.invalid',now() from generate_series(1,5) n;

insert into workance_private.teams(id,name) values('aa200000-0000-4000-8000-000000000001','Uno'),('aa200000-0000-4000-8000-000000000002','Dos');
insert into workance_private.members(team_id,user_id,role) select ('aa200000-0000-4000-8000-00000000000'||t)::uuid,
    ('aa100000-0000-4000-8000-00000000000'||u)::uuid,role from (values(1,1,'member'),(1,2,'admin'),(2,1,'member'),(2,3,'admin'),(1,5,'member'),(2,5,'member')) m(t,u,role);
-- La prueba usa una única transacción reversible. Simula otro ciclo de revisión del equipo.
create function pg_temp.reset_revision(team uuid) returns bigint language plpgsql security definer set search_path='' as $$
declare value bigint;
begin update workance_private.teams set revision_tx=null where id=team returning revision into value; return value; end $$;

-- Vincula directamente para simular un nombre compartido antes de instalar la unicidad.
create function pg_temp.legacy_share(t uuid,u uuid,source text) returns void language sql security definer set search_path='' as $$
    insert into workance_private.area_shares(team_id,owner_id,area_id) values(t,u,source);
$$;
create function pg_temp.share_args(source text, targets jsonb) returns jsonb language sql as $$
    select jsonb_build_object('areaId',source,'teamIds',targets,'expectedTeamIds',v->'teamIds','stamp',v->'stamp')
    from public.workance_area_shares('mine',jsonb_build_object('areaId',source)) v;
$$;
set local role authenticated;
do $area$
declare
    a text:='aa100000-0000-4000-8000-000000000001'; b text:='aa100000-0000-4000-8000-000000000002';
    c text:='aa100000-0000-4000-8000-000000000003'; stranger text:='aa100000-0000-4000-8000-000000000004';
    both_teams text:='aa100000-0000-4000-8000-000000000005';
    team1 text:='aa200000-0000-4000-8000-000000000001'; team2 text:='aa200000-0000-4000-8000-000000000002';
    req jsonb:='{"areaId":"tes"}'; doc jsonb; preview jsonb; args jsonb; val jsonb; second jsonb; prev_rev bigint; renamed jsonb;
begin
    perform set_config('request.jwt.claim.sub',a,true);
    doc:='{"version":1,"tasks":[],"goals":[],"team":{"areas":[
         {"id":"tes","name":"Tesorería","archived":false,"scope":"external","secreto":"privado"},
         {"id":"otra","name":"Área privada","archived":false}],
         "subareas":[{"id":"s","name":"Mercados","areaId":"tes","archived":false},{"id":"se","name":"Subárea archivada","areaId":"tes","archived":true}],
         "people":[{"id":"p","name":"Contacto uno","areaId":"tes","subareaId":"s","role":"Analista","email":"p@example.test","detail":"Documentación","archived":false,"secreto":"privado"},
                   {"id":"p2","name":"Contacto privado","areaId":"otra","archived":false},{"id":"p3","name":"Persona archivada","areaId":"tes","archived":true},
                   {"id":"p4","name":"Subárea archivada","areaId":"tes","subareaId":"se","archived":false}]}}';
    perform public.jornada_guardar(0,gen_random_uuid(),doc);
    preview:=public.workance_area_shares('mine',req);
    perform pg_temp.check_area(preview->'teamIds'='[]' and preview#>>'{subareas,0,name}'='Mercados'
        and jsonb_array_length(preview->'people')=1,'vista previa activa y sin vínculos iniciales');
    args:=req||jsonb_build_object('stamp',preview->'stamp','expectedTeamIds',preview->'teamIds','teamIds',jsonb_build_array(team2,team1));
    perform pg_temp.expect_area_error('save',args||jsonb_build_object('teamIds',jsonb_build_array(team1,'bb200000-0000-4000-8000-000000000003')),'42501');
    perform pg_temp.check_area(public.workance_area_shares('mine',req)->'teamIds'='[]','los fallos son atómicos');
    val:=public.workance_area_shares('save',args);
    perform pg_temp.check_area(val->'teamIds'=jsonb_build_array(team1,team2) and public.workance_area_shares('save',args)=val,'varios equipos y reintento');
    perform pg_temp.check_area(public.jornada_leer()->'document'=doc,'compartir conserva el documento personal');
    perform pg_temp.check_area(public.workance_area_shares('mention-catalog','{}')->'areas'='[]','el autor no duplica sus entradas personales');

    perform set_config('request.jwt.claim.sub',b,true);
    val:=public.workance_area_shares('list',jsonb_build_object('teamId',team1));
    perform pg_temp.check_area(val#>>'{areas,0,ownerId}'=a and val#>>'{areas,0,people,0,role}'='Analista'
        and val#>>'{areas,0,people,0,detail}'='Documentación' and val#>>'{areas,0,people,0,email}'='p@example.test'
        and jsonb_array_length(val#>'{areas,0,people}')=1 and jsonb_array_length(val#>'{areas,0,subareas}')=1
        and val::text !~* 'privad|archivada|secreto','aislamiento de campos, personas y áreas');
    perform pg_temp.expect_area_error('list',jsonb_build_object('teamId',team2),'42501');
    val:=public.workance_area_shares('mention-catalog','{}');
    perform pg_temp.check_area(val->>'userId'=b and jsonb_array_length(val->'areas')=1 and val#>>'{areas,0,ownerId}'=a
        and val#>'{areas,0,teamNames}'='["Uno"]' and val#>'{areas,0,area}'='{"id":"tes","name":"Tesorería","scope":"external"}'
        and val#>'{areas,0,subareas}'='[{"id":"s","name":"Mercados","areaId":"tes"}]'
        and val#>'{areas,0,people}'='[{"id":"p","name":"Contacto uno","areaId":"tes","subareaId":"s","role":"Analista"}]',
        'el editor recibe identificadores y nombres activos, sin correos, notas ni hijos archivados o sin compartir');
    perform pg_temp.expect_area_error('save',args||jsonb_build_object('ownerId',a,'teamIds',jsonb_build_array(team1)),'PT404');
    second:='{"version":1,"goals":[],"tasks":[],"team":{"areas":[{"id":"tes","name":"Mi propia área","archived":false},
        {"id":"old","name":"TESORERIA","scope":"external","archived":false},{"id":"local","name":"Tesorería","archived":false}],"people":[]}}';
    perform public.jornada_guardar(0,gen_random_uuid(),second);
    preview:=public.workance_area_shares('mine',req);
    perform public.workance_area_shares('save',req||jsonb_build_object('expectedTeamIds',preview->'teamIds','stamp',preview->'stamp','teamIds',jsonb_build_array(team1)));
    val:=public.workance_area_shares('list',jsonb_build_object('teamId',team1));
    perform pg_temp.check_area(jsonb_array_length(val->'areas')=2 and val#>>'{areas,0,ownerId}'=b,'IDs locales repetidos tienen propietarios independientes');
    perform pg_temp.check_area(public.workance_area_shares('area-names','{}')->'areas'=
        jsonb_build_array(jsonb_build_object('teamId',team1,'teamName','Uno','scope','external','name','Tesorería')),
        'al crear se muestran sólo nombres activos compartidos por otros integrantes del mismo equipo');
    perform pg_temp.expect_area_error('save',pg_temp.share_args('old',jsonb_build_array(team1)),'22023');
    perform pg_temp.check_area(public.workance_area_shares('mine','{"areaId":"old"}')->'teamIds'='[]','la colisión no crea un vínculo');
    perform public.workance_area_shares('save',pg_temp.share_args('local',jsonb_build_array(team1)));
    perform public.workance_area_shares('save',pg_temp.share_args('local','[]'));
    renamed:=jsonb_set(jsonb_set(second,'{team,areas,0,name}','"tesorería"'),'{team,areas,0,scope}','"external"');
    begin
        perform public.jornada_guardar(1,gen_random_uuid(),renamed);
        raise exception 'Se permitió un cambio de nombre que entraba en conflicto';
    exception when sqlstate '22023' then null; end;
    perform pg_temp.check_area(public.jornada_leer()->'document'=second,'renombrar en conflicto conserva el original');
    perform pg_temp.legacy_share(team1::uuid,b::uuid,'old');
    second:=jsonb_set(second,'{team,people}','[{"id":"as","areaId":"old","name":"Analista","archived":false}]');
    perform public.jornada_guardar(1,gen_random_uuid(),second);
    perform pg_temp.check_area(jsonb_array_length(public.workance_area_shares('list',jsonb_build_object('teamId',team1))->'areas')=3,
        'directorios homónimos anteriores conservan sus contactos y enlaces al editar detalles');
    perform public.workance_area_shares('save',pg_temp.share_args('old','[]'));
    perform set_config('request.jwt.claim.sub',both_teams,true);
    val:=public.workance_area_shares('mention-catalog','{}');
    perform pg_temp.check_area(jsonb_array_length(val->'areas')=2 and val#>>'{areas,0,ownerId}'=b and val#>>'{areas,1,ownerId}'=a
        and val#>'{areas,1,teamNames}'='["Dos","Uno"]','dos vías al mismo directorio se consolidan, dos autores con el mismo ID siguen separados');

    perform set_config('request.jwt.claim.sub',c,true);
    perform pg_temp.check_area(public.workance_area_shares('list',jsonb_build_object('teamId',team2))#>>'{areas,0,ownerId}'=a,'equipo alternativo autorizado');
    perform public.jornada_guardar(0,gen_random_uuid(),'{"version":1,"goals":[],"tasks":[],"team":{"areas":[{"id":"new","name":"MI PROPIA ÁREA","archived":false}],"people":[]}}');
    perform public.workance_area_shares('save',pg_temp.share_args('new',jsonb_build_array(team2)));
    perform pg_temp.check_area(public.workance_area_shares('mine','{"areaId":"new"}')->'teamIds'=jsonb_build_array(team2),
        'el mismo nombre y tipo pueden pertenecer a equipos distintos');
    perform public.workance_area_shares('save',pg_temp.share_args('new','[]'));

    perform set_config('request.jwt.claim.sub',stranger,true);
    perform pg_temp.expect_area_error('list',jsonb_build_object('teamId',team1),'42501');
    perform pg_temp.check_area(public.workance_area_shares('area-names',jsonb_build_object('teamId',team1))->'areas'='[]',
        'un tercero no ve los nombres de áreas al crear');
    perform pg_temp.check_area(public.workance_area_shares('mention-catalog',jsonb_build_object('teamId',team1,'ownerId',a))->'areas'='[]',
        'no se puede consultar el catálogo de otro usuario ni forzar el equipo');

    perform set_config('request.jwt.claim.sub',a,true);
    preview:=public.workance_area_shares('mine',req);
    prev_rev:=pg_temp.reset_revision(team1::uuid);
    doc:=jsonb_set(doc,'{team,people,0,detail}','"Correo actualizado"');
    perform public.jornada_guardar(1,gen_random_uuid(),doc);
    perform pg_temp.check_area((public.workance_space('revision',jsonb_build_object('teamId',team1))->>'revision')::bigint=prev_rev+1,'el contenido modificado invalida la vista del equipo');
    args:=req||jsonb_build_object('expectedTeamIds',preview->'teamIds','stamp',preview->'stamp','teamIds',jsonb_build_array(team2));
    perform pg_temp.expect_area_error('save',args,'PT409');
    preview:=public.workance_area_shares('mine',req);
    perform public.workance_area_shares('save',args||jsonb_build_object('stamp',preview->'stamp'));
    perform pg_temp.expect_area_error('save',args||jsonb_build_object('stamp',preview->'stamp','teamIds','[]'::jsonb),'PT409');
    perform set_config('request.jwt.claim.sub',b,true);
    val:=public.workance_area_shares('list',jsonb_build_object('teamId',team1));
    perform pg_temp.check_area(jsonb_array_length(val->'areas')=1 and val#>>'{areas,0,ownerId}'=b,'descompartir retira solo el área del autor');
    perform pg_temp.check_area(public.workance_area_shares('mention-catalog','{}')->'areas'='[]','el editor deja de ofrecer el área retirada');
    perform set_config('request.jwt.claim.sub',c,true);
    val:=public.workance_area_shares('list',jsonb_build_object('teamId',team2));
    perform pg_temp.check_area(val#>>'{areas,0,people,0,detail}'='Correo actualizado','el otro equipo ve cambios del directorio original');
    perform set_config('request.jwt.claim.sub',a,true);
    doc:=jsonb_set(doc,'{team,areas,0,archived}','true');
    perform public.jornada_guardar(2,gen_random_uuid(),doc);
    perform pg_temp.expect_area_error('mine',req,'PT404');
    doc:=jsonb_set(doc,'{team,areas,0,archived}','false');
    perform public.jornada_guardar(3,gen_random_uuid(),doc);
    perform pg_temp.check_area(public.workance_area_shares('mine',req)->'teamIds'='[]','reactivar no restaura vínculos');
    preview:=public.workance_area_shares('mine',req);
    perform public.workance_area_shares('save',req||jsonb_build_object('expectedTeamIds','[]'::jsonb,'stamp',preview->'stamp','teamIds',jsonb_build_array(team2)));
end $area$;
reset role;
delete from workance_private.members where team_id='aa200000-0000-4000-8000-000000000002' and user_id='aa100000-0000-4000-8000-000000000005';
set local role authenticated;
select set_config('request.jwt.claim.sub','aa100000-0000-4000-8000-000000000005',true);
select pg_temp.check_area(jsonb_array_length(public.workance_area_shares('mention-catalog','{}')->'areas')=1
    and public.workance_area_shares('mention-catalog','{}')#>>'{areas,0,area,name}'='Mi propia área',
    'al perder la membresía deja de recibir el directorio de ese equipo y conserva el de su otro equipo');
reset role;
delete from workance_private.members where team_id='aa200000-0000-4000-8000-000000000002' and user_id='aa100000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','aa100000-0000-4000-8000-000000000003',true);
select pg_temp.check_area(public.workance_area_shares('list','{"teamId":"aa200000-0000-4000-8000-000000000002"}')->'areas'='[]','retirar a quien comparte revoca sus áreas');
select pg_temp.check_area(public.workance_area_shares('mention-catalog','{}')->'areas'='[]','la baja del autor retira sus menciones');
select set_config('request.jwt.claim.sub','aa100000-0000-4000-8000-000000000001',true);
select pg_temp.expect_area_error('list','{"teamId":"aa200000-0000-4000-8000-000000000002"}','42501');
select pg_temp.check_area(public.jornada_leer()->'document'#>>'{team,areas,0,name}'='Tesorería','se conserva el directorio del exmiembro');
select pg_temp.check_area(not has_function_privilege('anon','public.workance_area_shares(text,jsonb)','execute')
    and not has_table_privilege('authenticated','workance_private.area_shares','select')
    and not has_function_privilege('authenticated','workance_private.area_projection(jsonb,text)','execute'),'permisos limitados al RPC');
rollback;
