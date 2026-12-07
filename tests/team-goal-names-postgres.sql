-- Tras instalar schema.sql, teams.sql y spaces.sql. Todos los datos son de prueba.
begin;
insert into auth.users(id,email,email_confirmed_at) values
('bc000000-0000-4000-8000-000000000001','admin-goals@workance.invalid',now()),
('bc000000-0000-4000-8000-000000000002','member-goals@workance.invalid',now()),
('bc000000-0000-4000-8000-000000000003','other-goals@workance.invalid',now());
insert into workance_private.teams(id,name) values
('bc100000-0000-4000-8000-000000000001','Uno'),('bc100000-0000-4000-8000-000000000002','Dos');
insert into workance_private.members(team_id,user_id,role) values
('bc100000-0000-4000-8000-000000000001','bc000000-0000-4000-8000-000000000001','admin'),
('bc100000-0000-4000-8000-000000000001','bc000000-0000-4000-8000-000000000002','member'),
('bc100000-0000-4000-8000-000000000002','bc000000-0000-4000-8000-000000000001','admin');

-- Simula dos objetivos guardados antes de la regla nueva.
alter table workance_private.goals disable trigger goal_name_checked;
insert into workance_private.goals(team_id,title) values
('bc100000-0000-4000-8000-000000000001','Histórico ALM'),
('bc100000-0000-4000-8000-000000000001','Historico   ALM');
alter table workance_private.goals enable trigger goal_name_checked;
update workance_private.goals set space_color='#445566' where title='Histórico ALM';

set local role authenticated;
do $$
declare a jsonb:='{"teamId":"bc100000-0000-4000-8000-000000000001"}';
        b jsonb:='{"teamId":"bc100000-0000-4000-8000-000000000002"}';
        goal jsonb; other_id text; moved jsonb;
begin
    perform set_config('request.jwt.claim.sub','bc000000-0000-4000-8000-000000000001',true);
    goal:=public.workance_teams('goal',a||jsonb_build_object('title','Comité del año'));
    begin
        perform public.workance_teams('goal',a||jsonb_build_object('title',U&'  COMITE\00a0 DEL   AÑO '));
        raise exception 'Se creó una copia normalizada en el mismo equipo';
    exception when sqlstate 'PT409' then null; end;
    other_id:=public.workance_teams('goal',b||jsonb_build_object('title','Comité del año'))->>'id';
    if goal->>'id'=other_id then raise exception 'Se confundieron los equipos'; end if;

    perform set_config('request.jwt.claim.sub','bc000000-0000-4000-8000-000000000002',true);
    moved:=public.workance_space('goal-names',b);
    if moved->>'userId' is distinct from auth.uid()::text or jsonb_array_length(moved->'goals')<>3
        or exists(select 1 from jsonb_array_elements(moved->'goals') g where g->>'teamId'<>a->>'teamId'
            or g->>'teamName'<>'Uno' or g ?| array['tasks','records','history']) then
        raise exception 'El catálogo de objetivos no se acota a la membresía del consultante'; end if;
    moved:=public.workance_space('linkGoal',a||jsonb_build_object('title',U&'Comite\0301   DEL\00a0año'));
    if moved->>'id' is distinct from goal->>'id' or moved->>'title' is distinct from 'Comité del año'
    then raise exception 'No se recuperó identidad y nombre del objetivo compartido'; end if;
    moved:=public.workance_space('linkGoal',a||jsonb_build_object('title','Comité del ano'));
    if moved->>'id' is not distinct from goal->>'id' then raise exception 'Se confundieron ñ y n'; end if;
    begin
        perform public.workance_space('linkGoal',a||jsonb_build_object('title','Histórico ALM'));
        raise exception 'Se eligió un homónimo histórico sin ID explícito';
    exception when sqlstate 'PT409' then null; end;

    perform set_config('request.jwt.claim.sub','bc000000-0000-4000-8000-000000000003',true);
    if public.workance_space('goal-names',a)->'goals'<>'[]'::jsonb then raise exception 'Catálogo visible sin membresía'; end if;
    begin
        perform public.workance_space('linkGoal',a||jsonb_build_object('title','Comité del año'));
        raise exception 'Se reveló un objetivo al usuario externo';
    exception when insufficient_privilege then null; end;
end;
$$;
reset role;
do $$
begin
    if (select count(*) from workance_private.goals where team_id='bc100000-0000-4000-8000-000000000001' and workance_private.goal_name_key(title)='historico alm')<>2 then
        raise exception 'Se perdieron objetivos históricos';
    end if;
    begin
        update workance_private.goals set title='Comite del año'
        where team_id='bc100000-0000-4000-8000-000000000001' and title='Comité del ano';
        raise exception 'Se permitió renombrar a un objetivo ya existente';
    exception when sqlstate 'PT409' then null; end;
end;
$$;
rollback;
