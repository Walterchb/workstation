-- Instalar schema.sql, teams.sql, spaces.sql y team-people.sql en una base de prueba.
begin;
create function pg_temp.u(n int) returns uuid language sql immutable as $$select ('ee000000-0000-4000-a000-'||lpad(n::text,12,'0'))::uuid$$;
create function pg_temp.ok(v boolean,label text) returns void language plpgsql as $$
begin if v is distinct from true then raise exception 'Perfiles/compartido: %',label; end if; end; $$;
insert into auth.users(id,email,email_confirmed_at) select pg_temp.u(n),'test-'||n||'@workance.invalid',now() from generate_series(1,5) n;
insert into workance_private.teams(id,name) values(pg_temp.u(10),'Mesa'),(pg_temp.u(11),'Otro');
insert into workance_private.members(team_id,user_id,role) select pg_temp.u(t),pg_temp.u(u),r from
 (values(10,1,'admin'),(10,2,'member'),(10,3,'member'),(11,1,'member'),(11,4,'admin')) x(t,u,r);
insert into workance_private.goals(id,team_id,title) values(pg_temp.u(20),pg_temp.u(10),'Cierre'),(pg_temp.u(21),pg_temp.u(10),'Otro'),(pg_temp.u(22),pg_temp.u(11),'Cierre');
insert into workance_private.records(id,team_id,goal_id,author_id,author_name,source_id,thread_id,kind,linked,data)
select pg_temp.u(i),pg_temp.u(t),pg_temp.u(g),pg_temp.u(a),'Autor '||a,i::text,pg_temp.u(h),k,linked,
 jsonb_build_object('kind',sk,'title','Cierre','date',day,'segments',case seg
  when 2 then '[{"start":"08:30","end":"09:00"},{"start":"15:00","end":"15:40"}]'::jsonb
  when 1 then '[{"start":"08:30","end":"09:00"}]'::jsonb when -1 then '[{"start":"09:01","end":""}]'::jsonb else '[]'::jsonb end)
from (values
 (30,10,20,1,30,'activity','activity',true,'2024-02-29',2),(31,10,20,2,30,'activity','activity',true,'2024-03-01',1),
 (32,10,20,1,32,'activity','activity',true,'2024-02-29',1),(33,10,20,1,33,'activity','activity',true,'2024-02-28',0),
 (34,10,20,1,34,'activity','activity',true,'2024-02-27',-1),(35,10,20,1,35,'note','note',true,'2024-02-26',1),
 (36,10,20,1,36,'activity','space',true,'2024-02-25',1),(37,10,20,5,37,'activity','activity',false,'2024-02-24',1),
 (38,10,21,1,38,'activity','activity',true,'2023-01-01',1),(39,11,22,1,39,'activity','activity',true,'2022-02-28',1),
 (40,10,20,1,40,'activity','activity',false,'2024-02-24',1),(41,10,20,1,41,'activity','activity',true,'9999-01-01',1)
) x(i,t,g,a,h,k,sk,linked,day,seg);
set local role authenticated;
do $t$
declare
 team constant uuid:=pg_temp.u(10); goal constant uuid:=pg_temp.u(20); thread constant uuid:=pg_temp.u(30);
 args jsonb:=jsonb_build_object('teamId',team,'goalId',goal,'userId',pg_temp.u(1),'year',2024,'threadId',thread);
 doc jsonb; profile jsonb; people jsonb; row jsonb; entry jsonb;
begin
 perform set_config('request.jwt.claim.sub',pg_temp.u(3)::text,true);
 profile:=public.workance_team_people('profile',args);
 perform pg_temp.ok(profile->>'teamName'='Mesa' and profile->'member'->>'email'='test-1@workance.invalid' and
   profile->'days'='[{"date":"2024-02-29","count":2}]' and profile->>'firstYear'='2023','mapa considera una vez cada registro real sólo del equipo');
 perform pg_temp.ok((public.workance_team_people('profile-day',args||'{"date":"2024-02-29"}')->'activities')=
   jsonb_build_array(jsonb_build_object('id',pg_temp.u(30),'title','Cierre','minutes',70),jsonb_build_object('id',pg_temp.u(32),'title','Cierre','minutes',30)),'duración y desglose coinciden con mapa');
 perform pg_temp.ok(public.workance_team_people('profile',args||jsonb_build_object('userId',pg_temp.u(3)))->'days'='[]','perfil sin registros');
 begin perform public.workance_team_people('profile-day',args||'{"date":"9999-01-01"}');
 raise exception 'Fecha futura admitida'; exception when invalid_parameter_value then null;end;
 begin perform public.workance_team_people('profile',args||jsonb_build_object('userId',pg_temp.u(5)));
 raise exception 'Perfil de exintegrante visible'; exception when insufficient_privilege then null;end;
 begin perform public.workance_team_people('profile',args||jsonb_build_object('teamId',pg_temp.u(11)));
 raise exception 'Perfil de otro equipo visible'; exception when insufficient_privilege then null;end;
 begin perform public.workance_team_people('participants',args||jsonb_build_object('goalId',pg_temp.u(22)));
 raise exception 'Objetivo ajeno visible'; exception when sqlstate 'PT404' then null;end;
 begin perform public.workance_team_people('thread',args||jsonb_build_object('threadId',pg_temp.u(37)));
 raise exception 'Enlace a fuente retirada'; exception when sqlstate 'PT404' then null;end;
 people:=public.workance_team_people('participants',args);
 select v into row from jsonb_array_elements(people->'threads') v where v->>'threadId'=thread::text;
 perform pg_temp.ok(row->>'creatorId'=pg_temp.u(1)::text and row->'contributorIds'=jsonb_build_array(pg_temp.u(1),pg_temp.u(2)) and
  row->'linkedIds'=jsonb_build_array(pg_temp.u(1),pg_temp.u(2)),'creador, coautor y vínculos inferidos por hilo, sin homónimos');
 perform pg_temp.ok(jsonb_array_length(people->'members')=4 and exists(select 1 from jsonb_array_elements(people->'members') v where
  v->>'id'=pg_temp.u(5)::text and v='{"id":"ee000000-0000-4000-a000-000000000005","active":false,"name":"Autor 5"}'),'sólo integrantes del equipo y nombre histórico de exautor');
 perform pg_temp.ok(people->'photosIncluded'='true' and public.workance_team_people('participants',args||jsonb_build_object('photoRevision',people->'revision'))->'photosIncluded'='false','omite fotos por revisión');
 row:=public.workance_team_people('thread',args);
 perform pg_temp.ok(row->'linkedToMe'='false' and row->'record'->>'id'=pg_temp.u(31)::text,'fuente exacta vigente más reciente');
 entry:=jsonb_build_object('teamId',team,'goalId',goal,'threadId',thread,'linkId','first','title','Etiqueta personal confidencial');
 doc:=jsonb_build_object('version',1,'tasks','[]'::jsonb,'goals',jsonb_build_array(jsonb_build_object('id','g','workspaceLinks',jsonb_build_object(team::text,goal),'activityLinks',jsonb_build_array(entry))));
 perform public.jornada_guardar(0,gen_random_uuid(),doc);
 people:=public.workance_team_people('participants',args);
 select v into row from jsonb_array_elements(people->'threads') v where v->>'threadId'=thread::text;
 perform pg_temp.ok(row->'linkedIds' ? pg_temp.u(3)::text and not(row->'contributorIds' ? pg_temp.u(3)::text)
   and people::text not like '%confidencial%' and public.workance_team_people('thread',args)->'linkedToMe'='true','marcar sin fabricar contribución ni exponer etiqueta privada');
 begin
   perform public.jornada_guardar(1,gen_random_uuid(),jsonb_set(doc,'{goals,0,activityLinks,0,threadId}',to_jsonb(pg_temp.u(38))));
   raise exception 'Vínculo con objetivo equivocado'; exception when sqlstate 'PT409' then null;end;
 perform pg_temp.ok(not has_function_privilege('anon','public.workance_team_people(text,jsonb)','execute') and
   not has_table_privilege('authenticated','workance_private.activity_followers','select'),'marcadores privados');
end;$t$;
reset role;
delete from workance_private.members where team_id=pg_temp.u(10) and user_id=pg_temp.u(3);
insert into workance_private.members(team_id,user_id,role) values(pg_temp.u(10),pg_temp.u(3),'member');
set local role authenticated;
do $t$
declare args jsonb:=jsonb_build_object('teamId',pg_temp.u(10),'goalId',pg_temp.u(20),'threadId',pg_temp.u(30));doc jsonb;
begin
 perform set_config('request.jwt.claim.sub',pg_temp.u(3)::text,true);
 doc:=(public.jornada_leer())->'document';
 perform public.jornada_guardar(1,gen_random_uuid(),doc||'{"unrelated":true}');
 perform pg_temp.ok(public.workance_team_people('thread',args)->'linkedToMe'='false','reingreso no vuelve a publicar al guardar');
 perform public.jornada_guardar(2,gen_random_uuid(),jsonb_set(doc,'{goals,0,activityLinks,0,linkId}','"nueva-intencion"'));
 perform pg_temp.ok(public.workance_team_people('thread',args)->'linkedToMe'='true','vinculación explícita de nuevo');
end;$t$;
rollback;
