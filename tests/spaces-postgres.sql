-- En una base de pruebas con schema.sql, teams.sql y spaces.sql instalados.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('b0000000-0000-4000-8000-000000000001','primera@workance.invalid',now()),
 ('b0000000-0000-4000-8000-000000000002','segunda@workance.invalid',now()),
 ('b0000000-0000-4000-8000-000000000003','externa@workance.invalid',now());
create function pg_temp.check_space(v boolean,reason text) returns void language plpgsql as $$
begin if v is distinct from true then raise exception 'Falla de espacio: %',reason;end if;end $$;
-- Reproduce una firma recibida antes del cambio a modo consulta.
create function pg_temp.activity_history(row_id uuid, author uuid, content text)
returns uuid language sql security definer set search_path='' as $$
    insert into workance_private.updates(record_id,author_id,author_name,body)
    values(row_id,author,'Integrante de prueba',content) returning id;
$$;

set local role authenticated;
do $tests$
declare
 me uuid:='b0000000-0000-4000-8000-000000000001';peer uuid:='b0000000-0000-4000-8000-000000000002';out_id uuid:='b0000000-0000-4000-8000-000000000003';
 t uuid;g uuid;rid uuid;uid uuid;inv uuid;meta jsonb; result jsonb;
 doc jsonb;
begin
 perform set_config('request.jwt.claim.sub',me::text,true);
 t:=(public.workance_teams('create','{"name":"Coordinación"}')->>'id')::uuid;
 inv:=(public.workance_teams('invite',jsonb_build_object('teamId',t,'email','segunda@workance.invalid'))->>'id')::uuid;
 perform set_config('request.jwt.claim.sub',peer::text,true);
 perform public.workance_teams('accept',jsonb_build_object('id',inv));
 g:=(public.workance_space('linkGoal',jsonb_build_object('teamId',t,'title','Comité','color','#087F79')) ->>'id')::uuid;
 perform pg_temp.check_space((public.workance_space('linkGoal',jsonb_build_object('teamId',t,'title','COMITÉ')) ->>'id')::uuid=g,'vinculación repetible por miembro');
 perform set_config('request.jwt.claim.sub',me::text,true);
 doc:=jsonb_build_object('version',1,'goals','[]'::jsonb,'tasks',jsonb_build_array(
  jsonb_build_object('id','uno','kind','activity','title','Aprobación de saldos','context','Tesorería confirma el balance','segments','[]'::jsonb,
    'date','2026-08-01','status','En proceso','share',jsonb_build_object('teamId',t,'goalId',g)),
  jsonb_build_object('id','dos','kind','activity','title','Segunda fila','segments','[]'::jsonb,'date','2026-08-03','share',jsonb_build_object('teamId',t)),
  jsonb_build_object('id','privada','kind','activity','title','Privado','segments','[]'::jsonb,'date','2026-08-01')),
  'notes',jsonb_build_array(jsonb_build_object('id','nota','title','Nota del balance','reviewDate','2026-08-02','body','Tesorería','lane','followup','share',jsonb_build_object('teamId',t))));
 perform public.jornada_guardar(0,gen_random_uuid(),doc);
 perform pg_temp.check_space((public.workance_space('catalog','{}')#>>'{teams,0,revision}')::bigint>=1,'catálogo con revisión por espacio');
 meta:=public.workance_space('meta',jsonb_build_object('teamId',t));
 perform pg_temp.check_space(meta#>>'{goals,0,color}'='#087F79','color del objetivo compartido');
 perform pg_temp.check_space(jsonb_array_length(meta->'members')=2 and (meta->'records')='[]','meta sin historial');
 result:=public.workance_space('agenda',jsonb_build_object('teamId',t,'from','2026-08-01','to','2026-08-01'));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=1 and result#>>'{records,0,data,title}'='Aprobación de saldos','agenda por día y sin privados');
 rid:=(result#>>'{records,0,id}')::uuid;
 result:=public.workance_space('search',jsonb_build_object('teamId',t,'query','aprobacion tesoreria'));
 perform pg_temp.check_space(result->>'total'='1','buscador multitérmino sin tildes');
 result:=public.workance_space('notes',jsonb_build_object('teamId',t));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=1 and result?'noteOrder','proyección notas');
 result:=public.workance_space('reminders',jsonb_build_object('teamId',t,'to','2026-08-03'));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=1,'notas vencidas por revisar');
 result:=public.workance_space('threads',jsonb_build_object('teamId',t,'sourceId','uno','kind','activity'));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=1 and result#>>'{self,id}'=rid::text,'continuidad y estado de autor');
 perform set_config('request.jwt.claim.sub',peer::text,true);
 uid:=pg_temp.activity_history(rid,peer,'Se entregó el balance de agosto.');
 result:=public.workance_space('analysis',jsonb_build_object('teamId',t,'memberId',peer,'from',to_char(now() at time zone 'America/Lima','YYYY-MM-DD'),
    'to',to_char(now() at time zone 'America/Lima','YYYY-MM-DD')));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=1 and result#>>'{records,0,updates,0,id}'=uid::text,'actualización en período posterior al registro');
 result:=public.workance_space('chat',jsonb_build_object('teamId',t,'query','entrego agosto','kind','activity','memberId',peer));
 perform pg_temp.check_space(result->>'total'='1' and jsonb_array_length(result->'records')=1,'consulta por firma, tokens y autor');
 result:=public.workance_space('refs',jsonb_build_object('teamId',t,'references',jsonb_build_array(jsonb_build_object('type','task','id',rid),jsonb_build_object('type','update','id',uid)),'idsOnly',true));
 perform pg_temp.check_space(result->'records'='[]' and jsonb_array_length(result->'allowedKeys')=2,'validación liviana de fuentes exactas');
 result:=public.workance_space('goals',jsonb_build_object('teamId',t,'goalId',g));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=1,'registros de un objetivo');
 perform pg_temp.check_space(public.workance_space('meta',jsonb_build_object('teamId',t,'ifRevision',meta->'revision'))->>'unchanged'='true','caché en misma transacción');
 -- Otro integrante añade la continuación y una actividad pendiente sin horario al mismo objetivo.
 perform public.jornada_guardar(0,gen_random_uuid(),jsonb_build_object('version',1,'goals','[]'::jsonb,'tasks',jsonb_build_array(
   jsonb_build_object('id','cierre','kind','activity','title','Aprobación de saldos','date','2026-12-03','status','Culminado',
     'segments','[{"start":"09:00","end":"09:25"}]'::jsonb,'share',jsonb_build_object('teamId',t,'goalId',g)),
   jsonb_build_object('id','pendiente','kind','activity','title','Validar pagos','date','2026-12-04','status','Pendiente',
     'segments','[]'::jsonb,'share',jsonb_build_object('teamId',t,'goalId',g)))));
 perform set_config('request.jwt.claim.sub',me::text,true);
 result:=public.workance_space('goals',jsonb_build_object('teamId',t,'goalId',g));
 perform pg_temp.check_space(jsonb_array_length(result->'records')=3 and (result->'records') @> '[
   {"sourceId":"uno","data":{"date":"2026-08-01","status":"En proceso","segments":[]}},
   {"sourceId":"cierre","data":{"date":"2026-12-03","status":"Culminado","segments":[{"start":"09:00","end":"09:25"}]}},
   {"sourceId":"pendiente","data":{"title":"Validar pagos","status":"Pendiente","segments":[]}}
 ]'::jsonb and not exists(select 1 from jsonb_array_elements(result->'records') r
   where r->>'sourceId' in ('uno','pendiente') and r#>'{data,segments}' is distinct from '[]'::jsonb),
   'historial compartido completo con estado y actividades sin horario');
 perform set_config('request.jwt.claim.sub',out_id::text,true);
 begin perform public.workance_space('meta',jsonb_build_object('teamId',t,'ifRevision',meta->'revision'));
 raise exception 'Se permitió leer espacio ajeno'; exception when insufficient_privilege then null;end;
end $tests$;
rollback;
