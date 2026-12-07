-- Sólo datos ficticios. Ejecutar después de team-area-shares.sql y mention-area.sql.
begin;
insert into auth.users(id,email,email_confirmed_at) select ('ad100000-0000-4000-8000-00000000000'||n)::uuid,
  'ficha-'||n||'@workance.invalid',now() from generate_series(1,4) n;
insert into workance_private.teams(id,name) values('ad200000-0000-4000-8000-000000000001','Uno'),('ad200000-0000-4000-8000-000000000002','Dos');
insert into workance_private.members(team_id,user_id,role) select ('ad200000-0000-4000-8000-00000000000'||t)::uuid,
 ('ad100000-0000-4000-8000-00000000000'||u)::uuid,'member' from (values(1,1),(1,2),(1,3),(2,1),(2,2)) m(t,u);

set local role authenticated;
do $seed$
declare u text; doc jsonb; n integer;
begin
  for n in 1..2 loop
    u:='ad100000-0000-4000-8000-00000000000'||n;
    perform set_config('request.jwt.claim.sub',u,true);
    doc:='{"version":1,"tasks":[],"goals":[],"team":{"areas":[{"id":"a","name":"Riesgos","archived":false},{"id":"b","name":"Privada","archived":false}],
      "subareas":[{"id":"s","name":"Mercados","areaId":"a","archived":false}],
      "people":[{"id":"p","name":"Ana","areaId":"a","subareaId":"s","role":"Analista","detail":"Procedimientos","email":"p@example.invalid","archived":false},
      {"id":"q","name":"Ana","areaId":"a","role":"Gerente","detail":"Confidencial","archived":false},
      {"id":"h","name":"Archivo","areaId":"a","archived":true},{"id":"z","name":"Privada","areaId":"b","archived":false}]}}';
    if n=2 then doc:=jsonb_set(doc,'{team,areas,0,name}','"Operaciones"'); end if;
    perform public.jornada_guardar(0,gen_random_uuid(),doc);
  end loop;
end $seed$;
reset role;
insert into workance_private.area_shares(team_id,owner_id,area_id) select 'ad200000-0000-4000-8000-000000000001',
 ('ad100000-0000-4000-8000-00000000000'||n)::uuid,'a' from generate_series(1,2) n;
set local role authenticated;
do $checks$
declare a text:='ad100000-0000-4000-8000-000000000001'; b text:='ad100000-0000-4000-8000-000000000002';
 t text:='ad200000-0000-4000-8000-000000000001'; t2 text:='ad200000-0000-4000-8000-000000000002'; args jsonb; val jsonb;
begin
  perform set_config('request.jwt.claim.sub',b,true);
  args:=jsonb_build_object('teamId',t,'ownerId',a,'kind','person','id','p');
  val:=public.workance_mention_area('get',args);
  if val#>>'{area,name}' is distinct from 'Riesgos' or jsonb_array_length(val->'people')<>2
   or val#>>'{subareas,0,name}' is distinct from 'Mercados' or val::text not like '%Procedimientos%'
   or val::text ~* 'email|example|Confidencial|Privada|Archivo' then raise exception 'Proyección de persona incorrecta: %',val; end if;
  if public.workance_mention_area('get',args||jsonb_build_object('ownerId',b))#>>'{area,name}' is distinct from 'Operaciones' then raise exception 'Homónimos'; end if;
  if public.workance_mention_area('get',args-'teamId') is distinct from val then raise exception 'Mención compartida en Personal'; end if;
  if public.workance_mention_area('get',args||jsonb_build_object('teamId',t2)) is not null then raise exception 'Otro equipo del mismo lector'; end if;
  if public.workance_mention_area('get',args||'{"id":"z"}') is not null or public.workance_mention_area('get',args||'{"id":"h"}') is not null then raise exception 'Privada o archivada'; end if;
  if public.workance_mention_area('get',args||'{"kind":"subarea","id":"s"}')::text ~ 'Procedimientos|Confidencial' then raise exception 'Detalles ajenos'; end if;
  perform set_config('request.jwt.claim.sub','ad100000-0000-4000-8000-000000000004',true);
  if public.workance_mention_area('get',args) is not null or public.workance_mention_area('get',args-'teamId') is not null then raise exception 'Lector ajeno'; end if;
end $checks$;
reset role;
delete from workance_private.area_shares where owner_id='ad100000-0000-4000-8000-000000000001';
set local role authenticated;
do $revoked$
begin
  perform set_config('request.jwt.claim.sub','ad100000-0000-4000-8000-000000000002',true);
  if public.workance_mention_area('get','{"ownerId":"ad100000-0000-4000-8000-000000000001","kind":"person","id":"p"}') is not null then raise exception 'Vínculo revocado'; end if;
end $revoked$;
rollback;
