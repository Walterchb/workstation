-- PostgreSQL local con schema.sql, teams.sql, spaces.sql y team-absences.sql instalados.
begin;
create function pg_temp.a(n int) returns uuid language sql immutable as
$$select ('a8f00000-0000-4000-a000-'||lpad(n::text,12,'0'))::uuid$$;
create function pg_temp.expect_absence(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'Disponibilidad: %',label; end if; end; $$;
insert into auth.users(id,email,email_confirmed_at)
select pg_temp.a(n),'absencia-'||n||'@example.invalid',now() from generate_series(1,4) n;
insert into workance_private.teams(id,name) values(pg_temp.a(10),'Tesorería de prueba'),(pg_temp.a(11),'Equipo separado');
insert into workance_private.members(team_id,user_id,role) values
(pg_temp.a(10),pg_temp.a(1),'admin'),(pg_temp.a(10),pg_temp.a(2),'member'),(pg_temp.a(11),pg_temp.a(3),'admin');
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.a(2)::text,true);
select public.jornada_guardar(0,gen_random_uuid(),'{"version":1,"goals":[],"tasks":[],"notes":[],"private":"texto privado"}'::jsonb);
reset role;
-- El fixture es transaccional; simular el comienzo de una nueva solicitud de guardado.
update workance_private.teams set revision_tx=null where id=pg_temp.a(10);
set local role authenticated;
do $t$
declare team uuid:=pg_temp.a(10); owner_id uuid:=pg_temp.a(2); viewer uuid:=pg_temp.a(1);
    d jsonb:='{"version":1,"goals":[],"tasks":[],"notes":[],"private":"texto privado"}'; result jsonb; rev bigint;
begin
    perform set_config('request.jwt.claim.sub',owner_id::text,true);
    select (public.workance_space('revision',jsonb_build_object('teamId',team))->>'revision')::bigint into rev;
    d:=d||'{"vacations":[{"id":"v","from":"2026-12-28","to":"2027-01-08","private":"NO VER"},
        {"id":"m","from":"2027-01-11","to":"2027-01-11","kind":"half","slot":"am","reason":"Tampoco se comparte"},
        {"id":"l","from":"2027-01-13","to":"2027-01-14","kind":"leave"},
        {"id":"x","from":"2027-02-30","to":"2027-03-01","kind":"leave"},
        {"id":"q","from":"2027-01-12","to":"2027-01-12","kind":"unknown"},
        {"id":"z","from":"2027-01-12","to":"2027-01-12","kind":"half"}]}'::jsonb;
    perform public.jornada_guardar(1,gen_random_uuid(),d);
    perform pg_temp.expect_absence((public.workance_space('revision',jsonb_build_object('teamId',team))->>'revision')::bigint>rev,'notifica el cambio de disponibilidad');
    perform set_config('request.jwt.claim.sub',viewer::text,true);
    result:=public.workance_absences(team,'2027-01-08','2027-01-14',owner_id);
    perform pg_temp.expect_absence(jsonb_array_length(result->'absences')=3 and result#>>'{absences,0,kind}'='vacation' and
        result#>>'{absences,0,from}'='2026-12-28' and result#>>'{absences,0,to}'='2027-01-08' and
        result#>>'{absences,1,kind}'='half' and result#>>'{absences,1,slot}'='am' and result#>>'{absences,2,kind}'='leave' and
        result#>>'{absences,2,userId}'=owner_id::text,'vacaciones históricas, licencias y medio día conservan el intervalo civil');
    perform pg_temp.expect_absence(result::text not like '%NO VER%' and result::text not like '%Tampoco%' and
        result::text not like '%reason%' and result::text not like '%private%' and not (result#>'{absences,0}' ? 'id'),'solo disponibilidad, nombre y cuenta');
    perform pg_temp.expect_absence(public.workance_absences(team,'0001-01-01','9999-12-31')->'absences'=result->'absences',
        'rango largo sin contabilizar valores mal formados ni expandir días');
    perform pg_temp.expect_absence(public.workance_absences(team,'2027-02-01','2027-03-01')->'absences'='[]','descarta fechas inexistentes');
    begin perform public.workance_absences(team,'2027-01-10','2027-01-08'); raise exception 'Aceptó un rango inverso';
    exception when invalid_parameter_value then null; end;
    begin perform public.workance_absences(pg_temp.a(11),'2027-01-01','2027-01-31'); raise exception 'Lector ajeno';
    exception when insufficient_privilege then null; end;
    begin perform public.workance_absences(team,'2027-01-01','2027-01-31',pg_temp.a(3)); raise exception 'Pidió perfil externo';
    exception when insufficient_privilege then null; end;
end; $t$;
reset role;
delete from workance_private.members where team_id=pg_temp.a(10) and user_id=pg_temp.a(2);
set local role authenticated;
do $t$
begin
    perform set_config('request.jwt.claim.sub',pg_temp.a(1)::text,true);
    perform pg_temp.expect_absence(public.workance_absences(pg_temp.a(10),'2027-01-01','2027-01-31')->'absences'='[]','exmiembro desaparece de la consulta agregada');
    begin perform public.workance_absences(pg_temp.a(10),'2027-01-01','2027-01-31',pg_temp.a(2)); raise exception 'Ve al exmiembro';
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claim.sub',pg_temp.a(2)::text,true);
    begin perform public.workance_absences(pg_temp.a(10),'2027-01-01','2027-01-31'); raise exception 'Exmiembro lector';
    exception when insufficient_privilege then null; end;
    perform pg_temp.expect_absence(not has_function_privilege('anon','public.workance_absences(uuid,date,date,uuid)','EXECUTE'),
       'sin permiso anónimo');
end; $t$;
rollback;
