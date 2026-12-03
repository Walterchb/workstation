-- Modelo de permisos real con dos integrantes y una cuenta de otro equipo.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('d0000000-0000-4000-8000-000000000001','alfa@workance.invalid',now()),
 ('d0000000-0000-4000-8000-000000000002','beta@workance.invalid',now()),
 ('d0000000-0000-4000-8000-000000000003','gamma@workance.invalid',now());
insert into workance_private.teams(id,name) values
 ('d1000000-0000-4000-8000-000000000001','Compartido'),('d1000000-0000-4000-8000-000000000002','Otro');
insert into workance_private.members(team_id,user_id,role) values
 ('d1000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','admin'),
 ('d1000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000002','member'),
 ('d1000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000001','admin'),
 ('d1000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000003','member');
insert into workance_private.records(team_id,author_id,author_name,source_id,kind,data,linked)
select ('d1000000-0000-4000-8000-00000000000'||team)::uuid,
       ('d0000000-0000-4000-8000-00000000000'||author)::uuid,'Nombre reservado',id,kind,
       jsonb_build_object('title',title,'date',day,'kind',source_kind,'meeting',meeting,
         'context','Contexto reservado','comment','Comentario reservado'),linked
from (values
 ('1','1','a','activity','Revisión del cierre','2026-03-01','activity',false,true),
 ('1','1','b','activity','REVISIÓN  del cierre','2026-03-02','activity',false,true),
 ('1','1','c','activity','Revisión del reporte','2026-03-05','activity',false,true),
 ('1','1','d','activity','Revisión del comité','2026-03-09','activity',true,true),
 ('1','1','e','activity','Revisión del espacio','2026-03-09','space',false,true),
 ('1','1','f','activity','Revisión desvinculada','2026-03-09','activity',false,false),
 ('1','1','g','note','Revisión de una nota','2026-03-09','note',false,true),
 ('2','1','h','activity','Revisión del proyecto externo','2026-03-09','activity',false,true),
 ('1','2','i','activity','Balance propio','2026-03-09','activity',false,true),
 ('1','1','j','activity','Finalizar revisión','2026-04-23','activity',false,true)
) as data(team,author,id,kind,title,day,source_kind,meeting,linked);

set local role authenticated;
do $test$
declare
  titles jsonb;
begin
  perform set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000002',true);
  titles := public.workance_activity_suggestions('revision');
  if titles <> '["Revisión del reporte","REVISIÓN  del cierre","Finalizar revisión"]' then
      raise exception 'Una proyección indebida o repetida llegó al integrante: %',titles;
  end if;
  if public.workance_activity_suggestions('cierre revision') <> '["REVISIÓN  del cierre"]'
      or public.workance_activity_suggestions('balance') <> '[]'
      or public.workance_activity_suggestions(' ') <> '[]'
      or public.workance_activity_suggestions('reservado') <> '[]'
      or public.workance_activity_suggestions('%') <> '[]' then
      raise exception 'Falló la coincidencia literal por título o la exclusión del autor';
  end if;
  perform set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000001',true);
  if public.workance_activity_suggestions('revision') <> '[]'
      or public.workance_activity_suggestions('BALANCE') <> '["Balance propio"]' then
      raise exception 'El autor y su compañero reciben sugerencias fuera de alcance';
  end if;
  perform set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000003',true);
  if public.workance_activity_suggestions('revision') <> '["Revisión del proyecto externo"]'
      or public.workance_activity_suggestions('balance') <> '[]' then
      raise exception 'Se cruzaron los dos equipos';
  end if;
end $test$;
reset role;
delete from workance_private.members where user_id='d0000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000002',true);
do $test$
begin
    if public.workance_activity_suggestions('revision')<>'[]' then raise exception 'Persistió acceso tras revocar membresía'; end if;
    if has_function_privilege('anon','public.workance_activity_suggestions(text)','execute') then raise exception 'Acceso anónimo'; end if;
end $test$;
rollback;
