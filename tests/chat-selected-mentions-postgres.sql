begin;
insert into auth.users(id,email,email_confirmed_at)
select ('11000000-0000-4000-8000-00000000000'||i)::uuid,'u'||i||'@workance.invalid',now() from generate_series(1,3) i;
insert into workance_private.teams(id,name) values('22000000-0000-4000-8000-000000000001','Ops');
insert into workance_private.members(team_id,user_id,role) select '22000000-0000-4000-8000-000000000001',id,'member' from auth.users where email in ('u1@workance.invalid','u2@workance.invalid');
insert into jornada_private.agendas(user_id,revision,last_operation,document) select id,1,gen_random_uuid(),
 '{"version":1,"goals":[],"tasks":[],"team":{"areas":[{"id":"a","name":"Área A","archived":false},{"id":"oculta","name":"Privada","archived":false}],"people":[
 {"id":"p","areaId":"a","name":"Ana","role":"Analista","detail":"Secreto","email":"privado@example.test","archived":false},
 {"id":"h","areaId":"oculta","name":"Privada","archived":false}]}}' from auth.users where email in ('u1@workance.invalid','u2@workance.invalid');
insert into workance_private.area_shares(team_id,owner_id,area_id) select '22000000-0000-4000-8000-000000000001',user_id,'a' from jornada_private.agendas;
insert into workance_private.goals(team_id,id,title) values('22000000-0000-4000-8000-000000000001','33000000-0000-4000-8000-000000000001','Gerencia');
insert into workance_private.records(team_id,id,goal_id,author_id,author_name,kind,source_id,data)
select '22000000-0000-4000-8000-000000000001',('44000000-0000-4000-8000-00000000000'||i)::uuid,
 '33000000-0000-4000-8000-000000000001',('11000000-0000-4000-8000-00000000000'||i)::uuid,'Autor '||i,'activity','fila'||i,
 jsonb_build_object('title','Revisión','date','2026-11-0'||i,'comment','A @Ana','mentions',
 '[{"id":"p","field":"comment","kind":"person","start":2,"end":6,"label":"Ana"}]'::jsonb)
from generate_series(1,2) i;
set local role authenticated;
select set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000001',true);
do $qa$
declare
 args jsonb:='{"teamId":"22000000-0000-4000-8000-000000000001"}'; rows jsonb;
 one jsonb:='{"kind":"person","id":"contact:11000000-0000-4000-8000-000000000001:p"}';
begin
 rows:=public.workance_chat_mentions('search',args||'{"kind":"person","query":"ana"}');
 if jsonb_array_length(rows)<>2 or rows::text ~ 'Privada|Secreto|privado@' then raise exception 'Directorio fuera de alcance: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||jsonb_build_object('mentions',jsonb_build_array(one)));
 if rows#>>'{0,total}'<>'1' or rows#>>'{0,references,0,id}'<>'44000000-0000-4000-8000-000000000001' then raise exception 'Contacto homónimo mezclado: %',rows; end if;
 rows:=public.workance_chat_mentions('search',args||'{"kind":"activity","query":"revision"}');
 if jsonb_array_length(rows)<>1 or rows#>>'{0,id}'<>'group:44000000-0000-4000-8000-000000000001' or rows#>>'{0,detail}'<>'' then raise exception 'Actividad única incorrecta: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||'{"mentions":[{"kind":"activity","id":"group:44000000-0000-4000-8000-000000000001"}]}');
 if rows#>>'{0,total}'<>'2' or rows#>>'{0,references,0,id}'<>'44000000-0000-4000-8000-000000000002' then raise exception 'No incluye la continuidad: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||'{"mentions":[{"kind":"activity","id":"44000000-0000-4000-8000-000000000001"}]}');
 if rows#>>'{0,total}'<>'1' then raise exception 'Referencia antigua cambió: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||'{"memberId":"11000000-0000-4000-8000-000000000002","mentions":[{"kind":"activity","id":"44000000-0000-4000-8000-000000000001"}]}');
 if rows<>'[]' then raise exception 'Perspectiva ajena'; end if;
 rows:=public.workance_chat_mentions('resolve',args||'{"from":"2026-11-02","mentions":[{"kind":"goal","id":"33000000-0000-4000-8000-000000000001"}]}');
 if rows#>>'{0,references,0,id}'<>'44000000-0000-4000-8000-000000000002' or rows#>>'{0,total}'<>'1' then raise exception 'Objetivo o fecha incorrectos'; end if;
 perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000003',true);
 begin perform public.workance_chat_mentions('resolve',args||jsonb_build_object('mentions',jsonb_build_array(one)));
 raise exception 'Acceso externo'; exception when insufficient_privilege then null; end;
end $qa$;
reset role;
delete from workance_private.area_shares where owner_id='11000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000002',true);
do $$ begin
 if public.workance_chat_mentions('resolve','{"teamId":"22000000-0000-4000-8000-000000000001","mentions":[{"kind":"person","id":"contact:11000000-0000-4000-8000-000000000001:p"}]}')<>'[]' then
 raise exception 'Contacto retirado sigue disponible'; end if;
 if has_function_privilege('anon','public.workance_chat_mentions(text,jsonb)','execute') then raise exception 'Acceso anónimo'; end if;
end $$;
reset role;
insert into workance_private.goals(team_id,id,title) values('22000000-0000-4000-8000-000000000001','33000000-0000-4000-8000-000000000002','Auditoría');
insert into workance_private.records(team_id,goal_id,author_id,author_name,kind,source_id,data)
select '22000000-0000-4000-8000-000000000001',('33000000-0000-4000-8000-00000000000'||case when i=12 then 2 else 1 end)::uuid,
 '11000000-0000-4000-8000-000000000001','Autor','activity','prueba'||i,
 jsonb_build_object('title',case when i=13 then 'Revision' else U&'\00A0REVISIO\0301N  ' end,
 'date','2026-11-'||lpad(i::text,2,'0'),'kind',case when i=14 then 'space' else 'activity' end)
from generate_series(3,14) i;
set local role authenticated;
do $$
declare args jsonb:='{"teamId":"22000000-0000-4000-8000-000000000001"}'; rows jsonb;
 ref jsonb:='{"mentions":[{"kind":"activity","id":"group:44000000-0000-4000-8000-000000000001"}]}';
begin
 rows:=public.workance_chat_mentions('search',args||'{"kind":"activity","query":"revision"}');
 if jsonb_array_length(rows)<>3 or not (rows @> '[{"detail":"Gerencia"},{"detail":"Auditoría"},{"detail":""}]') then
   raise exception 'Homónimos o tildes mezclados: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||ref||'{"from":"2026-11-03","to":"2026-11-10","offset":6}');
 if rows#>>'{0,total}'<>'8' or jsonb_array_length(rows#>'{0,references}')<>2 then raise exception 'Paginación y fechas: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||ref||'{"memberId":"11000000-0000-4000-8000-000000000001"}');
 if rows#>>'{0,total}'<>'10' then raise exception 'Ámbito de integrante: %',rows; end if;
 rows:=public.workance_chat_mentions('resolve',args||ref||'{"memberId":"11000000-0000-4000-8000-000000000002"}');
 if rows<>'[]' then raise exception 'Ancla ajena al integrante'; end if;
end $$;
rollback;
