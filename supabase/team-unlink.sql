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

create or replace function workance_private.unlink_action(p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    acting_user uuid:=auth.uid(); team uuid:=(p_args->>'teamId')::uuid; subject text:=p_args->>'kind';
    rid uuid:=(p_args->>'recordId')::uuid; gid uuid:=(p_args->>'goalId')::uuid;
    op uuid:=(p_args->>'operationId')::uuid; prev workance_private.operations%rowtype; digest bytea;
    doc jsonb; revised jsonb; affected uuid[]; versions text[]; source_id text; snapshot text; result jsonb;
    personal_links text[]; original_title text; imported boolean:=false; goal_removed boolean:=false;
begin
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
