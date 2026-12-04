-- Requiere schema.sql, teams.sql y spaces.sql. La agenda personal sigue siendo el origen.
begin;

-- Algunas actividades históricas admitían aportes firmados por otros miembros.
-- Conserva esos aportes con su contexto original, fuera de los índices de consulta del equipo.
create table if not exists workance_private.withdrawn_activity_history (
    record_id uuid primary key,
    team_id uuid not null references workance_private.teams on delete cascade,
    snapshot jsonb not null,
    withdrawn_at timestamptz not null default now()
);
alter table workance_private.withdrawn_activity_history enable row level security;
revoke all on workance_private.withdrawn_activity_history from public, anon, authenticated;

-- Quien vincula un objetivo personal sin actividades también debe participar en el
-- bloqueo. Así el último autor no retira una copia que otro está vinculando a la vez.
create or replace function workance_private.check_new_goal_links()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous jsonb := '[]'; link record;
begin
    if tg_op='UPDATE' then
        previous:=old.document->'goals';
        if previous is not distinct from new.document->'goals' then return new; end if;
    end if;
    for link in
        with prior as (
            select g->>'id' source_id,k.key team_id,k.value goal_id
            from jsonb_array_elements(previous) g cross join lateral
            jsonb_each_text(case when jsonb_typeof(g->'workspaceLinks')='object' then g->'workspaceLinks' else '{}' end) k
        )
        select changes.* from (
            select g->>'id' source_id,k.key team_id,k.value goal_id
            from jsonb_array_elements(new.document->'goals') g cross join lateral
            jsonb_each_text(case when jsonb_typeof(g->'workspaceLinks')='object' then g->'workspaceLinks' else '{}' end) k
            except select * from prior
        ) changes order by team_id,goal_id
    loop
        perform g.id from workance_private.goals g
        join workance_private.members m on m.team_id=g.team_id and m.user_id=new.user_id
        where (g.team_id,g.id)=(link.team_id::uuid,link.goal_id::uuid) for key share of g;
        if not found then raise exception using errcode='PT409',message='El objetivo del equipo cambió. Vuelve a elegirlo al compartir.'; end if;
    end loop;
    return new;
end;
$$;
drop trigger if exists workance_z_check_goal_links on jornada_private.agendas;
create trigger workance_z_check_goal_links after insert or update of document on jornada_private.agendas
for each row execute function workance_private.check_new_goal_links();

-- El administrador retira copias del equipo después de una baja. La membresía se
-- consulta en la base tanto para previsualizar como para aplicar la operación.
create or replace function workance_private.retire_departed(p_action text,p_args jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
    acting_admin uuid:=auth.uid(); team uuid:=(p_args->>'teamId')::uuid; subject text:=p_args->>'kind';
    rid uuid:=(p_args->>'recordId')::uuid; gid uuid:=(p_args->>'goalId')::uuid; op uuid:=(p_args->>'operationId')::uuid;
    prior workance_private.operations%rowtype; digest bytea; ids uuid[]; owners uuid[]; versions text[];
    idle_links uuid[]; active_link boolean:=false; remaining integer:=0; remove_goal boolean:=false;
    title text; receipt jsonb; snapshot text; personal record; revised jsonb;
begin
    if not exists(select 1 from workance_private.members where team_id=team and user_id=acting_admin and role='admin') then
        raise exception using errcode='42501',message='Solo un administrador del equipo puede retirar estos registros.';
    end if;
    if p_action is null or p_action not in ('unlinkPreview','unlink') or subject is null or subject not in ('activity','goal')
        or (subject='activity' and rid is null) or (subject='goal' and gid is null)
        or (p_action='unlink' and (op is null or p_args->>'snapshot' is null)) then
        raise exception using errcode='22023',message='Indica la actividad o el objetivo que deseas retirar.';
    end if;
    if p_action='unlink' then
        digest:=sha256(convert_to(p_args::text,'UTF8'));
        perform pg_advisory_xact_lock(hashtextextended(acting_admin::text||op::text,0));
        perform 1 from workance_private.teams where id=team for update;
        if not exists(select 1 from workance_private.members where team_id=team and user_id=acting_admin and role='admin') then
            raise exception using errcode='42501',message='Ya no administras este equipo.';
        end if;
        select * into prior from workance_private.operations where actor=acting_admin and operation_id=op;
        if found then
            if prior.action<>'retire_departed' or prior.args_hash is distinct from digest then
                raise exception using errcode='PT409',message='La operación ya se utilizó para otro cambio.';
            end if;
            return prior.result;
        end if;
        if subject='goal' then perform 1 from workance_private.goals where team_id=team and id=gid for update; end if;
    end if;

    select array_agg(r.id order by r.id),array_agg(distinct r.author_id),array_agg(r.id::text||'/'||r.version::text order by r.id),min(r.data->>'title')
      into ids,owners,versions,title from workance_private.records r
      where r.team_id=team and r.kind='activity' and
        ((subject='activity' and r.id=rid) or (subject='goal' and r.goal_id=gid))
        and not exists(select 1 from workance_private.members m where m.team_id=team and m.user_id=r.author_id);
    if subject='activity' and ids is null then
        raise exception using errcode='42501',message='Solo se pueden retirar actividades de personas que ya salieron de este equipo.';
    end if;
    if subject='goal' then
        select g.title into title from workance_private.goals g where g.id=gid and g.team_id=team;
        if not found then raise exception using errcode='PT404',message='El objetivo ya no está en este equipo.'; end if;
        select count(*) into remaining from workance_private.records r where r.goal_id=gid and r.team_id=team
          and not (r.id=any(coalesce(ids,'{}'::uuid[])));
        select array_agg(a.user_id order by a.user_id) filter(where m.user_id is null),coalesce(bool_or(m.user_id is not null),false)
          into idle_links,active_link from jornada_private.agendas a left join workance_private.members m on m.user_id=a.user_id and m.team_id=team
          where exists(select 1 from jsonb_array_elements(a.document->'goals') g where g->'workspaceLinks'->>team::text=gid::text);
        remove_goal:=remaining=0 and not active_link;
    end if;
    snapshot:=md5(jsonb_build_array(team,subject,rid,gid,title,versions,idle_links,remaining,active_link)::text);
    receipt:=jsonb_build_object('records',coalesce(cardinality(ids),0),'title',title,'snapshot',snapshot,
        'goalRemoved',remove_goal,'remainingRecords',remaining,'activeLink',active_link,
        'canRetire',ids is not null or idle_links is not null or remove_goal);
    if p_action='unlinkPreview' then return receipt; end if;
    if p_args->>'snapshot'<>snapshot then
        raise exception using errcode='PT409',message='El objetivo o sus aportes cambiaron. Revisa el alcance antes de confirmar.';
    end if;
    if not (receipt->>'canRetire')::boolean then
        raise exception using errcode='PT409',message='El objetivo conserva registros o vínculos de integrantes activos.';
    end if;
    -- Sincronizar solo los punteros antiguos: si se reincorpora la persona, una
    -- edición de su contenido privado no volverá a crear la copia que se retiró.
    -- NOWAIT evita invertir el orden de bloqueos de un guardado personal simultáneo.
    for personal in select a.user_id,a.document from jornada_private.agendas a
        where a.user_id=any(coalesce(owners,'{}'::uuid[])||coalesce(idle_links,'{}'::uuid[]))
        order by a.user_id for update nowait
    loop
        select jsonb_set(personal.document,'{tasks}',coalesce(jsonb_agg(
            case when t#>>'{share,teamId}'=team::text and exists (
                  select 1 from workance_private.records r where r.id=any(ids)
                  and r.author_id=personal.user_id and r.source_id=t->>'id')
              then t-'share' else t end order by pos),'[]'::jsonb))
          into revised from jsonb_array_elements(personal.document->'tasks') with ordinality arr(t,pos);
        if personal.user_id=any(idle_links) then
            select jsonb_set(revised,'{goals}',coalesce(jsonb_agg(case when g->'workspaceLinks'->>team::text=gid::text
                then g #- array['workspaceLinks',team::text] else g end order by pos),'[]'::jsonb))
              into revised from jsonb_array_elements(revised->'goals') with ordinality arr(g,pos);
        end if;
        if revised is distinct from personal.document then
            update jornada_private.agendas set document=revised,revision=revision+1,updated_at=now(),last_operation=op where user_id=personal.user_id;
        end if;
    end loop;
    insert into workance_private.withdrawn_activity_history(record_id,team_id,snapshot)
      select r.id,r.team_id,workance_private.record_json(r) from workance_private.records r where r.id=any(ids)
        and exists(select 1 from workance_private.updates u where u.record_id=r.id);
    delete from workance_private.records where id=any(ids);
    if remove_goal then delete from workance_private.goals where id=gid and team_id=team; end if;
    perform workance_private.bump_space_revision(team);
    receipt:=jsonb_build_object('records',coalesce(cardinality(ids),0),'goalRemoved',remove_goal);
    insert into workance_private.operations values(acting_admin,op,'retire_departed',digest,receipt);
    return receipt;
exception when lock_not_available then
    raise exception using errcode='PT409',message='Se está guardando otro cambio. Revisa el alcance y vuelve a confirmar.';
end;
$$;
revoke all on function workance_private.retire_departed(text,jsonb) from public,anon,authenticated;

create or replace function workance_private.unlink_action(p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    acting_user uuid:=auth.uid(); team uuid:=(p_args->>'teamId')::uuid; subject text:=p_args->>'kind';
    rid uuid:=(p_args->>'recordId')::uuid; gid uuid:=(p_args->>'goalId')::uuid;
    op uuid:=(p_args->>'operationId')::uuid; prev workance_private.operations%rowtype; digest bytea;
    doc jsonb; revised jsonb; affected uuid[]; versions text[]; source_id text; snapshot text; result jsonb;
    personal_links text[]; original_title text; imported boolean:=false; goal_removed boolean:=false;
begin
    if p_args->>'scope'='departed' then return workance_private.retire_departed(p_action,p_args); end if;
    if acting_user is null or not exists(select 1 from workance_private.members where team_id=team and user_id=acting_user)
        then raise exception using errcode='42501',message='No tienes acceso a ese equipo.'; end if;
    if p_action is null or p_action not in ('unlinkPreview','unlink') or subject is null or subject not in ('activity','goal')
        or (subject='activity' and rid is null) or (subject='goal' and gid is null)
        or (p_action='unlink' and (op is null or p_args->>'snapshot' is null))
        then raise exception using errcode='22023',message='Indica qué vínculo deseas retirar.'; end if;

    if p_action='unlink' then
        digest:=sha256(convert_to(p_args::text,'UTF8'));
        perform pg_advisory_xact_lock(hashtextextended(acting_user::text||op::text,0));
        -- Mismo orden que una escritura normal del documento: agenda, equipo y objetivo.
        select document into doc from jornada_private.agendas where user_id=acting_user for update;
        perform 1 from workance_private.teams where id=team for update;
        if not exists(select 1 from workance_private.members where team_id=team and user_id=acting_user)
            then raise exception using errcode='42501',message='Ya no tienes acceso a ese equipo.'; end if;
        select * into prev from workance_private.operations where actor=acting_user and operation_id=op;
        if found then
            if prev.action<>'unlink' or prev.args_hash is distinct from digest then
                raise exception using errcode='PT409',message='La operación ya se utilizó para otro cambio.';
            end if;
            return prev.result;
        end if;
        if subject='goal' then perform 1 from workance_private.goals where team_id=team and id=gid for update; end if;
    else
        select document into doc from jornada_private.agendas where user_id=acting_user;
    end if;

    select array_agg(r.id order by r.id),array_agg(r.id::text||'/'||r.version::text order by r.id),min(r.source_id),min(r.data->>'title')
        into affected,versions,source_id,original_title from workance_private.records r
        where r.team_id=team and r.author_id=acting_user and r.kind='activity'
          and ((subject='activity' and r.id=rid) or (subject='goal' and r.goal_id=gid));
    if subject='goal' then
        select g.title,g.space_color is not null into original_title,imported from workance_private.goals g where g.team_id=team and g.id=gid;
        select array_agg(g->>'id' order by g->>'id') into personal_links from jsonb_array_elements(doc->'goals') g
            where g->'workspaceLinks'->>team::text=gid::text;
    end if;
    if affected is null and personal_links is null then
        raise exception using errcode='42501',message='Solo puedes desvincular las actividades u objetivos que compartiste.';
    end if;
    snapshot:=md5(jsonb_build_array(team,subject,rid,gid,to_jsonb(versions),to_jsonb(personal_links))::text);
    result:=jsonb_build_object('records',coalesce(cardinality(affected),0),'title',original_title,'snapshot',snapshot);
    if p_action='unlinkPreview' then return result; end if;
    if snapshot<>p_args->>'snapshot' then
        raise exception using errcode='PT409',message='Tus aportes cambiaron. Revisa de nuevo los registros antes de confirmar.';
    end if;

    insert into workance_private.withdrawn_activity_history(record_id,team_id,snapshot)
        select r.id,r.team_id,workance_private.record_json(r) from workance_private.records r
        where r.id=any(affected) and exists(select 1 from workance_private.updates u where u.record_id=r.id);
    delete from workance_private.records where id=any(affected);

    if doc is not null then
        select jsonb_set(doc,'{tasks}',coalesce(jsonb_agg(
          case when t->'share'->>'teamId'=team::text and
              ((subject='activity' and t->>'id'=source_id) or
               (subject='goal' and t->'share'->>'goalId'=gid::text))
            then t-'share' else t end order by n),'[]'::jsonb))
            into revised from jsonb_array_elements(doc->'tasks') with ordinality x(t,n);
        if personal_links is not null then
            select jsonb_set(revised,'{goals}',jsonb_agg(
                case when g->'workspaceLinks'->>team::text=gid::text then
                    g #- array['workspaceLinks',team::text] else g end order by n))
                into revised from jsonb_array_elements(doc->'goals') with ordinality x(g,n);
        end if;
        if revised is distinct from doc then
            update jornada_private.agendas set document=revised,revision=revision+1,last_operation=op,updated_at=now() where user_id=acting_user;
        end if;
    end if;

    -- space_color solo se asigna al crear una copia desde Personal (linkGoal).
    -- Los objetivos manuales, sin esa procedencia verificable, permanecen en el equipo.
    if subject='goal' and imported and personal_links is not null
        and not exists(select 1 from workance_private.records where goal_id=gid)
        and not exists(
            select 1 from jornada_private.agendas a
            cross join lateral jsonb_array_elements(a.document->'goals') g
            where g->'workspaceLinks'->>team::text=gid::text
        ) then
        delete from workance_private.goals where id=gid and team_id=team;
        goal_removed:=found;
    end if;
    perform workance_private.bump_space_revision(team);
    result:=jsonb_build_object('records',coalesce(cardinality(affected),0),'goalRemoved',goal_removed);
    insert into workance_private.operations values(acting_user,op,'unlink',digest,result);
    return result;
end;
$$;

create or replace function public.workance_unlink(p_action text,p_args jsonb)
returns jsonb language sql security invoker set search_path='' as $$
    select workance_private.unlink_action(p_action,p_args);
$$;
revoke all on function workance_private.check_new_goal_links(),
    workance_private.unlink_action(text,jsonb),public.workance_unlink(text,jsonb) from public,anon,authenticated;
grant execute on function workance_private.unlink_action(text,jsonb),public.workance_unlink(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
