-- Fijaciones sintéticas con permisos reales. Ejecutar solo en una base de prueba.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('b0100000-0000-4000-8000-000000000001','autora@workance.invalid',now()),
 ('b0100000-0000-4000-8000-000000000002','admin@workance.invalid',now()),
 ('b0100000-0000-4000-8000-000000000003','externa@workance.invalid',now());
insert into workance_private.teams(id,name) values ('b0200000-0000-4000-8000-000000000001','Equipo');
insert into workance_private.members(team_id,user_id,role)
select 'b0200000-0000-4000-8000-000000000001',id,role from (values
 ('b0100000-0000-4000-8000-000000000001'::uuid,'member'),('b0100000-0000-4000-8000-000000000002','admin')) m(id,role);
insert into workance_private.goals(id,team_id,title,space_color)
select ('b0300000-0000-4000-8000-00000000000'||n)::uuid,'b0200000-0000-4000-8000-000000000001',title,color from
(values (1,'Compartido','#145ABF'),(2,'De una autora','#22AB44'),(3,'De equipo',null),(4,'Otro objetivo','#AB4513')) labels(n,title,color);

create function pg_temp.verify(ok boolean,reason text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Desvinculación: %',reason; end if; end;
$$;
set local role authenticated;
do $$
declare
 t text:='b0200000-0000-4000-8000-000000000001'; a text:='b0100000-0000-4000-8000-000000000001'; b text:='b0100000-0000-4000-8000-000000000002';
 g text:='b0300000-0000-4000-8000-000000000001'; s text:='b0300000-0000-4000-8000-000000000002';
 m text:='b0300000-0000-4000-8000-000000000003'; q text:='b0300000-0000-4000-8000-000000000004';
 doc jsonb:='{"version":1,"tasks":[],"goals":[]}'; ar jsonb; shown jsonb;
begin
 perform set_config('request.jwt.claim.sub',a,true);
 select jsonb_agg(jsonb_build_object('id',n,'title',n,'workspaceLinks',jsonb_build_object(t,gid)) order by n) into ar
 from (values ('p1',g),('p2',s),('p3',m),('p4',q)) ids(n,gid); doc:=jsonb_set(doc,'{goals}',ar);
 select jsonb_agg(jsonb_build_object('id',n,'title',n,'date','2026-05-03','comment','Detalle personal','extra','Privado',
    'goalId',local_id,'share',jsonb_build_object('teamId',t,'goalId',gid)) order by n) into ar from
 (values ('a1','p1',g),('a2','p1',g),('a3','p2',s),('a4','p3',m),('a5','p4',q)) rows(n,local_id,gid);
 doc:=jsonb_set(doc,'{tasks}',ar); perform public.jornada_guardar(0,gen_random_uuid(),doc);
 shown:=public.workance_space('goals',jsonb_build_object('teamId',t,'goalId',g));
 perform set_config('qa.owned',(select r->>'id' from jsonb_array_elements(shown->'records') r where r->>'sourceId'='a1'),true);
 perform set_config('request.jwt.claim.sub',b,true);
 -- Incluso la misma identidad local en dos agendas personales representa aportes diferentes.
 doc:=jsonb_build_object('version',1,'goals',jsonb_build_array(jsonb_build_object('id','p1','workspaceLinks',jsonb_build_object(t,g)),
     jsonb_build_object('id','p4','workspaceLinks',jsonb_build_object(t,q))),'tasks',
     jsonb_build_array(jsonb_build_object('id','a1','title','De la otra persona','date','2026-05-03','share',jsonb_build_object('teamId',t,'goalId',g))));
 perform public.jornada_guardar(0,gen_random_uuid(),doc);
end;
$$;
reset role;
insert into workance_private.updates(record_id,author_id,author_name,body) values
 (current_setting('qa.owned')::uuid,'b0100000-0000-4000-8000-000000000002','Persona firmante','Firma original');
set local role authenticated;
do $$
declare
 t text:='b0200000-0000-4000-8000-000000000001'; a text:='b0100000-0000-4000-8000-000000000001'; b text:='b0100000-0000-4000-8000-000000000002';
 g text:='b0300000-0000-4000-8000-000000000001'; s text:='b0300000-0000-4000-8000-000000000002';
 m text:='b0300000-0000-4000-8000-000000000003'; q text:='b0300000-0000-4000-8000-000000000004'; doc jsonb; changed jsonb; info jsonb; goal text;
 args jsonb:=jsonb_build_object('teamId',t,'recordId',current_setting('qa.owned'),'kind','activity','sourceId','a2');
 preview jsonb; res jsonb; req jsonb; 
begin
 begin perform public.workance_unlink('unlinkPreview',args); raise exception 'El admin pudo retirar un registro ajeno'; exception when insufficient_privilege then null; end;
 begin perform public.workance_unlink('unlink',args||jsonb_build_object('snapshot','falso','operationId',gen_random_uuid())); raise exception 'El admin envió un retiro ajeno'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','b0100000-0000-4000-8000-000000000003',true);
 begin perform public.workance_unlink('unlinkPreview',args); raise exception 'Consultó sin membresía'; exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',a,true);
 begin perform 1 from workance_private.withdrawn_activity_history; raise exception 'Se accedió al archivo'; exception when insufficient_privilege then null; end;
 preview:=public.workance_unlink('unlinkPreview',args);
 doc:=public.jornada_leer()->'document';
 changed:=jsonb_set(doc,'{tasks,0,comment}','"Anotación posterior"');
 perform public.jornada_guardar(1,gen_random_uuid(),changed);
 begin perform public.workance_unlink('unlink',args||jsonb_build_object('snapshot',preview->>'snapshot','operationId',gen_random_uuid()));
   raise exception 'Se aceptó una vista previa obsoleta'; exception when sqlstate 'PT409' then null; end;
 preview:=public.workance_unlink('unlinkPreview',args);
 req:=args||jsonb_build_object('operationId',gen_random_uuid(),'snapshot',preview->>'snapshot');
 res:=public.workance_unlink('unlink',req);
 perform pg_temp.verify(res=public.workance_unlink('unlink',req),'reintento idempotente');
 perform pg_temp.verify((public.jornada_leer()->>'revision')::int=3,'una única revisión nueva');
 doc:=public.jornada_leer()->'document';
 perform pg_temp.verify(doc=(changed #- '{tasks,0,share}'),'solo cambia share (sourceId del cliente ignorado)');
 info:=public.workance_space('goals',jsonb_build_object('teamId',t,'goalId',g));
 perform pg_temp.verify(jsonb_array_length(info->'records')=2,'desaparece solo su propia actividad');
 -- Retirar la copia de un objetivo no toca registros ni otros objetivos personales.
 foreach goal in array array[g,s,m,q] loop
   args:=jsonb_build_object('teamId',t,'kind','goal','goalId',goal);
   preview:=public.workance_unlink('unlinkPreview',args);
   perform pg_temp.verify(preview->>'records'='1','conteo de aportes propios');
   res:=public.workance_unlink('unlink',args||jsonb_build_object('operationId',gen_random_uuid(),'snapshot',preview->>'snapshot'));
   perform pg_temp.verify((res->>'goalRemoved')::boolean=(goal=s),'retira solo la copia vacía de origen personal');
 end loop;
 doc:=public.jornada_leer()->'document';
 perform pg_temp.verify(jsonb_array_length(doc->'tasks')=5 and jsonb_array_length(doc->'goals')=4,'todas las filas personales sobreviven');
 perform pg_temp.verify(not exists(select 1 from jsonb_array_elements(doc->'tasks') row_item where row_item?'share'),'se retiran las marcas propias');
 begin perform public.jornada_guardar((public.jornada_leer()->>'revision')::int,gen_random_uuid(),jsonb_set(doc,array['goals','1','workspaceLinks',t],to_jsonb(s)));
    raise exception 'Se reintrodujo una referencia a un objetivo retirado'; exception when sqlstate 'PT409' then null; end;
 perform set_config('request.jwt.claim.sub',b,true);
 doc:=public.jornada_leer()->'document';
 perform pg_temp.verify((public.jornada_leer()->>'revision')::int=1 and doc#>>'{tasks,0,title}'='De la otra persona' and doc#>>'{tasks,0,share,teamId}'=t,'agenda y vínculo originales del colega');
 info:=public.workance_space('goals',jsonb_build_object('teamId',t,'goalId',g));
 perform pg_temp.verify(jsonb_array_length(info->'records')=1 and info#>>'{records,0,authorId}'=b,'el aporte ajeno sigue visible');
end;
$$;
reset role;
select pg_temp.verify((select snapshot#>>'{updates,0,text}'='Firma original' from workance_private.withdrawn_activity_history where record_id=current_setting('qa.owned')::uuid),'conserva el texto íntegro del aporte histórico');
rollback;
