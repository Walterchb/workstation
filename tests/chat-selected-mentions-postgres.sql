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
 if jsonb_array_length(rows)<>2 or rows#>>'{0,id}'<>'44000000-0000-4000-8000-000000000002' then raise exception 'No distingue dos actividades: %',rows; end if;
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
rollback;
