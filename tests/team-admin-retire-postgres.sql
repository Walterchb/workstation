-- Solo para una base de pruebas. Todas las operaciones se revierten.
begin;
create function pg_temp.u(n int) returns uuid language sql immutable as
$$select ('aad00000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid$$;
create function pg_temp.login(n int) returns void language sql as
$$select set_config('request.jwt.claim.sub',pg_temp.u(n)::text,true)$$;
create function pg_temp.ok(v boolean,msg text) returns void language plpgsql as
$$begin if v is distinct from true then raise exception 'Retiro administrativo: %',msg; end if; end$$;
create function pg_temp.sign(rid uuid) returns void language sql security definer set search_path='' as $$
    insert into workance_private.updates(record_id,author_id,author_name,body)
        values(rid,pg_temp.u(3),'Colega','Comentario firmado anterior a la baja');
$$;
create function pg_temp.denied(a jsonb) returns void language plpgsql as $$
begin perform public.workance_unlink('unlinkPreview',a);
raise exception 'Se permitió una lectura fuera de alcance'; exception when insufficient_privilege then null; end$$;
create function pg_temp.retire(a jsonb,preview jsonb) returns jsonb language plpgsql as $$
declare req jsonb:=a||jsonb_build_object('snapshot',preview->>'snapshot','operationId',gen_random_uuid()); answer jsonb;
begin
    answer:=public.workance_unlink('unlink',req);
    perform pg_temp.ok(answer=public.workance_unlink('unlink',req),'reintento exacto');
    return answer;
end$$;

insert into auth.users(id,email,email_confirmed_at)
select pg_temp.u(n),'admin-test-'||n||'@workance.invalid',now() from generate_series(1,4) n;
insert into workance_private.teams(id,name) values(pg_temp.u(100),'Antes y después');
insert into workance_private.members(team_id,user_id,role)
select pg_temp.u(100),pg_temp.u(n),role from (values(1,'admin'),(2,'member'),(3,'member')) m(n,role);
insert into workance_private.goals(id,team_id,title)
select pg_temp.u(n),pg_temp.u(100),'Objetivo '||n from generate_series(10,14) n;
set local role authenticated;
do $test$
declare
 tid text:=pg_temp.u(100)::text; doc jsonb; mixed jsonb; only_ex jsonb; empty_goal jsonb; live_goal jsonb;
 expected_doc jsonb; fixture jsonb; retired jsonb; active jsonb;
 activity jsonb; preview jsonb; answer jsonb; silent_goal jsonb;
begin
 perform pg_temp.login(2);
 select jsonb_build_object('version',1,'goals',(select jsonb_agg(jsonb_build_object('id','g'||i,'workspaceLinks',jsonb_build_object(tid,pg_temp.u(i)))) from (values (10),(11),(13)) gs(i)),
  'tasks',(select jsonb_agg(jsonb_build_object('id',source,'title',title,'date','2026-03-05','comment','Su comentario',
   'context','Contexto personal','share',jsonb_build_object('teamId',tid,'goalId',pg_temp.u(g))) order by source)
     from (values('a','Igual',10),('b','Igual',11),('c','Otra',10)) r(source,title,g))) into doc;
 perform public.jornada_guardar(0,gen_random_uuid(),doc);
 perform set_config('qa.retire_orig',doc::text,true);
 perform pg_temp.login(3);
 doc:=jsonb_build_object('version',1,'goals',jsonb_build_array(jsonb_build_object('id','g14','workspaceLinks',jsonb_build_object(tid,pg_temp.u(14)))),
   'tasks',jsonb_build_array(jsonb_build_object('id','a','title','Igual','date','2026-03-05','share',jsonb_build_object('teamId',tid,'goalId',pg_temp.u(10)))));
 perform public.jornada_guardar(0,gen_random_uuid(),doc);
 perform set_config('qa.stays',doc::text,true);
 perform pg_temp.login(1);
 fixture:=public.workance_space('goals',jsonb_build_object('teamId',tid,'goalId',pg_temp.u(10)));
 select r into retired from jsonb_array_elements(fixture->'records') r where r->>'sourceId'='a' and r->>'authorId'=pg_temp.u(2)::text;
 select r into active from jsonb_array_elements(fixture->'records') r where r->>'authorId'=pg_temp.u(3)::text;
 activity:=jsonb_build_object('kind','activity','scope','departed','teamId',tid,'recordId',retired->>'id');
 mixed:=jsonb_build_object('kind','goal','scope','departed','teamId',tid,'goalId',pg_temp.u(10));
 only_ex:=mixed||jsonb_build_object('goalId',pg_temp.u(11)); empty_goal:=mixed||jsonb_build_object('goalId',pg_temp.u(12)); live_goal:=mixed||jsonb_build_object('goalId',pg_temp.u(14));
 silent_goal:=mixed||jsonb_build_object('goalId',pg_temp.u(13));
 perform pg_temp.sign((retired->>'id')::uuid); perform set_config('qa.retired_id',retired->>'id',true);
 perform pg_temp.denied(activity); -- Aún está en el equipo.
 perform public.workance_teams('remove',jsonb_build_object('teamId',tid,'userId',pg_temp.u(2)));
 perform pg_temp.denied(activity||jsonb_build_object('recordId',active->>'id'));
 perform pg_temp.login(3); perform pg_temp.denied(activity); perform pg_temp.denied(empty_goal);
 perform pg_temp.login(2); perform pg_temp.denied(activity);
 perform pg_temp.login(4); perform pg_temp.denied(only_ex);
 perform pg_temp.login(1);
 preview:=public.workance_unlink('unlinkPreview',mixed);
 perform pg_temp.ok(preview->>'goalRemoved'='false' and preview->>'records'='2' and preview->>'remainingRecords'='1','previsualiza aportes activos');
 perform pg_temp.retire(activity,public.workance_unlink('unlinkPreview',activity));
 begin perform pg_temp.retire(mixed,preview); raise exception 'Usó la previsualización obsoleta'; exception when sqlstate 'PT409' then null; end;
 answer:=pg_temp.retire(mixed,public.workance_unlink('unlinkPreview',mixed));
 perform pg_temp.ok(answer->>'goalRemoved'='false' and answer->>'records'='1','mantiene el objetivo mixto');
 perform pg_temp.ok((pg_temp.retire(only_ex,public.workance_unlink('unlinkPreview',only_ex))->>'goalRemoved')::boolean,'retira objetivo del exintegrante');
 perform pg_temp.ok((pg_temp.retire(empty_goal,public.workance_unlink('unlinkPreview',empty_goal))->>'goalRemoved')::boolean,'retira objetivo manual vacío');
 perform pg_temp.ok((pg_temp.retire(silent_goal,public.workance_unlink('unlinkPreview',silent_goal))->>'goalRemoved')::boolean,'retira objetivo con vínculo inactivo sin registros');
 preview:=public.workance_unlink('unlinkPreview',live_goal);
 perform pg_temp.ok(preview->>'activeLink'='true' and preview->>'canRetire'='false','protege objetivo vinculado sin actividades');
 begin perform pg_temp.retire(live_goal,preview); raise exception 'Eliminó vínculo activo'; exception when sqlstate 'PT409' then null; end;
 fixture:=public.workance_space('goals',jsonb_build_object('teamId',tid,'goalId',pg_temp.u(10)));
 perform pg_temp.ok(jsonb_array_length(fixture->'records')=1 and fixture#>>'{records,0,authorId}'=pg_temp.u(3)::text,'mantiene registro activo incluso con mismo título e ID de origen');
 perform pg_temp.login(3); perform pg_temp.ok((public.jornada_leer()->'document')=current_setting('qa.stays')::jsonb,'agenda activa intacta');
 perform pg_temp.login(2); doc:=public.jornada_leer()->'document';
 expected_doc:=current_setting('qa.retire_orig')::jsonb #- '{tasks,0,share}' #- '{tasks,1,share}' #- '{tasks,2,share}';
 expected_doc:=expected_doc #- array['goals','0','workspaceLinks',tid] #- array['goals','1','workspaceLinks',tid] #- array['goals','2','workspaceLinks',tid];
 perform pg_temp.ok(doc=expected_doc,'preserva todas las actividades personales y solo retira las marcas antiguas');
end $test$;
reset role;
select pg_temp.ok((select snapshot#>>'{updates,0,text}'='Comentario firmado anterior a la baja'
  from workance_private.withdrawn_activity_history where record_id=current_setting('qa.retired_id')::uuid),'conserva el aporte histórico firmado');
-- Si vuelve a ingresar, editar la fila personal no la publica por segunda vez.
insert into workance_private.members(team_id,user_id,role) values(pg_temp.u(100),pg_temp.u(2),'member');
set local role authenticated;
do $$declare d jsonb:=public.jornada_leer(); begin
 perform public.jornada_guardar((d->>'revision')::bigint,gen_random_uuid(),jsonb_set(d->'document','{tasks,0,comment}','"Edición privada"'));
 perform pg_temp.ok((public.workance_space('goals',jsonb_build_object('teamId',pg_temp.u(100),'goalId',pg_temp.u(10)))#>>'{records,0,authorId}')=pg_temp.u(3)::text,'reincorporación mantiene solo el aporte activo');
end $$;
rollback;
