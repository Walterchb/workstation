-- Ejecutar en una base de pruebas con schema.sql, teams.sql, spaces.sql y space-calendar.sql.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('b2e00000-0000-4000-8000-000000000001','organizer-admin@workance.invalid',now()),
 ('b2e00000-0000-4000-8000-000000000002','organizer-member@workance.invalid',now()),
 ('b2e00000-0000-4000-8000-000000000003','organizer-other@workance.invalid',now());
create function pg_temp.check_organizer(assertion boolean,reason text) returns void language plpgsql as $$
begin if assertion is distinct from true then raise exception 'Calendario: %',reason; end if; end $$;
create function pg_temp.organizer_actor(n integer) returns void language sql as $$
select set_config('request.jwt.claim.sub','b2e00000-0000-4000-8000-'||lpad(n::text,12,'0'),true)::text;
$$;
create function pg_temp.deny_calendar(op text,args jsonb,code text) returns void language plpgsql as $$
begin begin perform public.workance_calendar_space(op,args);
exception when others then if sqlstate=code then return; end if; raise; end;
raise exception 'Se esperaba % para %',code,op; end $$;
set local role authenticated;
do $tests$
declare
 team text; inv text; args jsonb; draft jsonb; saved jsonb; data jsonb; doc jsonb; n1 jsonb; n2 jsonb; rs jsonb;
 event_id text:='b2e00000-0000-4000-8000-000000000111';
begin
 perform pg_temp.organizer_actor(1);
 team:=public.workance_teams('create','{"name":"Calendario de prueba"}')->>'id';
 args:=jsonb_build_object('teamId',team);
 inv:=public.workance_teams('invite',args||'{"email":"organizer-member@workance.invalid","role":"member"}')->>'id';
 perform pg_temp.organizer_actor(2);
 perform public.workance_teams('accept',jsonb_build_object('id',inv));
 perform pg_temp.organizer_actor(1);
 draft:=jsonb_build_object('id',event_id,'title','Revisión semanal','kind','meeting','allDay',false,
     'startDate','2026-11-27','endDate','2026-11-30','startTime','15:30','endTime','16:30','categoryId','coordinacion',
     'description','Seguimiento de borradores','location','Sala 4','reminderMinutes',5);
 perform public.workance_calendar_space('save_event',args||jsonb_build_object('event',draft));
 data:=public.workance_calendar_space('range',args||'{"from":"2026-11-28","to":"2026-11-29"}');
 perform pg_temp.check_organizer(jsonb_array_length(data->'events')=1 and jsonb_array_length(data->'categories')=4,'solapamiento de varios días y categorías compartidas');
 saved:=data#>'{events,0}';
 perform pg_temp.check_organizer(saved->>'kind'='meeting' and saved->>'categoryName'='Coordinación' and saved->>'reminderMinutes'='5' and saved->>'startTime'='15:30','tipo, aviso y hora original de Lima');
 perform pg_temp.check_organizer(public.workance_calendar_space('range',args||'{"from":"2026-12-01","to":"2026-12-31"}')->'events'='[]','rango vacío');
 perform pg_temp.deny_calendar('range',args||'{"from":"2026-01-01","to":"2026-12-31"}','22023');
 perform pg_temp.check_organizer(jsonb_array_length(public.workance_calendar_space('search',args||'{"q":"semanal sala"}')->'events')=1,'buscar título y lugar en el mismo equipo');
 perform pg_temp.check_organizer(public.workance_calendar_space('search',args||'{"q":"nadie","memberId":"00000000-0000-4000-8000-000000000002"}')->'events'='[]','filtro vacío');
 perform pg_temp.deny_calendar('save_event',args||jsonb_build_object('event',draft),'PT409');
 perform public.workance_calendar_space('save_event',args||jsonb_build_object('event',draft||'{"title":"Coordinación semanal"}','expectedSequence',0));
 perform pg_temp.deny_calendar('delete_event',args||jsonb_build_object('id',event_id,'expectedSequence',0),'PT409');
 perform pg_temp.organizer_actor(2);
 perform pg_temp.check_organizer(public.workance_calendar_space('get',args||jsonb_build_object('id',event_id))#>>'{events,0,sequence}'='1','miembro abre ficha actual');
 perform pg_temp.deny_calendar('save_event',args||jsonb_build_object('event',draft,'expectedSequence',1),'42501');
 perform pg_temp.deny_calendar('delete_event',args||jsonb_build_object('id',event_id,'expectedSequence',1),'42501');
 perform pg_temp.deny_calendar('save_category',args||'{"category":{"id":"test","name":"Prueba","color":"#964431"}}','42501');
 perform pg_temp.organizer_actor(3);
 perform pg_temp.deny_calendar('range',args||'{"from":"2026-11-01","to":"2026-11-30"}','42501');
 perform pg_temp.deny_calendar('search',args||'{"q":"semanal"}','42501');
 perform pg_temp.deny_calendar('get',args||jsonb_build_object('id',event_id),'42501');
 perform pg_temp.organizer_actor(1);
 perform public.workance_calendar_space('save_category',args||'{"category":{"id":"interareas","name":"Interáreas","color":"#3355AB"}}');
 perform pg_temp.deny_calendar('delete_category',args||'{"category":{"id":"coordinacion"},"expectedVersion":1}','22023');
 perform public.workance_calendar_space('delete_event',args||jsonb_build_object('id',event_id,'expectedSequence',1));
 perform pg_temp.deny_calendar('get',args||jsonb_build_object('id',event_id),'PT404');
 doc:=jsonb_build_object('version',1,'goals','[]'::jsonb,'tasks','[]'::jsonb,'notes',
   jsonb_build_array(jsonb_build_object('id','n1','title','Primera','body','Una nota','lane','inbox','share',args),
                     jsonb_build_object('id','n2','title','Segunda','body','Otra nota','lane','inbox','share',args)));
 perform public.jornada_guardar(0,gen_random_uuid(),doc);
 data:=public.workance_space('notes',args);
 select r into n1 from jsonb_array_elements(data->'records') r where r->>'sourceId'='n1';
 select r into n2 from jsonb_array_elements(data->'records') r where r->>'sourceId'='n2';
 perform pg_temp.organizer_actor(2);
 rs:=args||jsonb_build_object('status','inbox','version',n2->'version','recordId',n2->>'id','beforeId',n1->>'id');
 perform public.workance_calendar_space('order_note',rs);
 perform pg_temp.check_organizer(public.workance_space('notes',args)#>>'{noteOrder,inbox,0}'=n2->>'id','orden dentro de la columna');
 perform pg_temp.deny_calendar('order_note',rs,'PT409');
 rs:=args||jsonb_build_object('status','waiting','version',n1->'version','recordId',n1->>'id');
 perform public.workance_calendar_space('order_note',rs);
 perform pg_temp.check_organizer(public.workance_space('notes',args)#>>'{noteOrder,waiting,0}'=n1->>'id','nueva columna de la tarjeta');
 perform pg_temp.organizer_actor(1);
 perform pg_temp.check_organizer(public.jornada_leer()#>>'{document,notes,0,lane}'='waiting','canónica en agenda de autor');
 perform pg_temp.check_organizer((public.jornada_leer()#>'{document,events}') is null,'calendario personal separado de eventos de equipo');
end $tests$;
rollback;
