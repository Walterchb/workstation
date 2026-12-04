-- Requiere spaces.sql y team-area-shares.sql. No copia datos de las agendas personales.
begin;
-- Misma identidad que Objetivos: NFC, espacios de ECMAScript y minúsculas, conservando tildes.
create or replace function workance_private.chat_activity_label(title text)
returns text language sql immutable strict parallel safe set search_path='' as $$
    select btrim(regexp_replace(normalize(title,NFC),
        U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g'));
$$;
create or replace function workance_private.chat_activity_key(title text)
returns text language sql immutable strict parallel safe set search_path='' as $$
    select lower(workance_private.chat_activity_label(title) collate pg_catalog."und-x-icu");
$$;

create or replace function workance_private.chat_mention_options(t uuid, m uuid, k text, term text, selected text)
returns table(id text,label text,detail text,day text) language sql stable set search_path='' as $$
    with activity_rows as (
        select r.id,r.goal_id,workance_private.chat_activity_key(r.data->>'title') as name_key,
            workance_private.chat_activity_label(r.data->>'title') as title,coalesce(r.data->>'date','') as day
        from workance_private.records r
        where k='activity' and r.team_id=t and (m is null or r.author_id=m)
          and r.kind='activity' and coalesce(r.data->>'kind','activity')='activity'
          and (selected is null or selected=r.id::text or selected='group:'||r.id::text)
    ), activity_groups as (
        select distinct on (goal_id,name_key) id,goal_id,name_key,title,
            max(day) over (partition by goal_id,name_key) as newest
        from activity_rows where selected is null and name_key<>''
        order by goal_id,name_key,day,id
    ), activity_choices as (
        select a.*,count(*) over (partition by name_key)>1 as needs_goal from activity_groups a
    ), candidates as (
        select 'member:'||p.user_id as id,coalesce(p.display_label,'Integrante') as label,'Integrante' as detail,'' as day
          from workance_private.members p where k='person' and p.team_id=t and (m is null or p.user_id=m)
        union all
        select 'contact:'||s.owner_id||':'||(p->>'id'),p->>'name',
            concat_ws(' · ','Contacto',nullif(p->>'role',''),d->'area'->>'name'),''
          from workance_private.area_shares s join jornada_private.agendas a on a.user_id=s.owner_id
          cross join lateral workance_private.area_projection(a.document->'team',s.area_id) d
          cross join lateral jsonb_array_elements(d->'people') p
          where k='person' and s.team_id=t and coalesce((d->'area'->>'archived')::boolean,false)=false
            and coalesce((p->>'archived')::boolean,false)=false
            and not exists(select 1 from jsonb_array_elements(d->'subareas') sa
                where sa->>'id'=p->>'subareaId' and (sa->>'archived')::boolean)
        union all
        select g.id::text,g.title,'Objetivo','' from workance_private.goals g where k='goal' and g.team_id=t
          and (m is null or exists(select 1 from workance_private.records r where r.goal_id=g.id and r.author_id=m))
        union all
        select 'group:'||a.id,a.title,case when a.needs_goal then coalesce(g.title,'Sin objetivo') else '' end,a.newest
          from activity_choices a left join workance_private.goals g on g.id=a.goal_id and g.team_id=t
        union all
        select selected,a.title,'',a.day from activity_rows a where selected is not null
    )
    select c.id,c.label,c.detail,c.day from candidates c
    where (selected is null or c.id=selected) and c.label is not null and c.label<>''
      and not exists(select 1 from regexp_split_to_table(term,'[[:space:]]+') q
          where strpos(workance_private.space_fold(c.label||' '||c.detail),q)=0)
    order by (workance_private.space_fold(c.label)=term) desc,starts_with(workance_private.space_fold(c.label),term) desc,
        c.day desc,c.label,c.id limit 12;
$$;

create or replace function workance_private.chat_mentions_action(p_action text,p_args jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
    t uuid:=(p_args->>'teamId')::uuid; m uuid:=nullif(p_args->>'memberId','')::uuid;
    term text:=workance_private.space_fold(coalesce(p_args->>'query','')); k text:=p_args->>'kind';
    revision bigint; selected text; ref jsonb; choice record; result jsonb:='[]'; evidence jsonb; total integer;
    start_day date:=nullif(p_args->>'from','')::date; end_day date:=nullif(p_args->>'to','')::date;
    group_name text; group_goal uuid;
    skip_n integer:=coalesce((p_args->>'offset')::integer,0);
begin
    if auth.uid() is null or not exists(select 1 from workance_private.members where team_id=t and user_id=auth.uid())
      then raise exception using errcode='42501',message='No tienes acceso a este equipo.'; end if;
    if skip_n<0 or length(term)>160 or start_day>end_day then raise exception using errcode='22023',message='Revisa los filtros.'; end if;
    if p_action='search' and k in ('activity','goal','person') then
        select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'label',s.label,'detail',s.detail)),'[]')
          into result from workance_private.chat_mention_options(t,m,k,term,null) s;
        return result;
    end if;
    if p_action is distinct from 'resolve' or jsonb_typeof(p_args->'mentions') is distinct from 'array' or jsonb_array_length(p_args->'mentions')>8
      then raise exception using errcode='22023',message='Revisa las menciones.'; end if;
    select teams.revision into revision from workance_private.teams teams where teams.id=t;
    for ref in select v from jsonb_array_elements(p_args->'mentions') v loop
        k:=ref->>'kind'; selected:=ref->>'id';
        if k is null or k not in ('person','goal','activity') or selected is null or length(selected) not between 1 and 240
          then raise exception using errcode='22023',message='Revisa la mención.'; end if;
        select * into choice from workance_private.chat_mention_options(t,m,k,'',selected);
        if not found then continue; end if;
        group_name:=null;
        if k='activity' and starts_with(selected,'group:') then
            select workance_private.chat_activity_key(r.data->>'title'),r.goal_id into group_name,group_goal
            from workance_private.records r where r.team_id=t and (m is null or r.author_id=m)
              and r.id::text=substr(selected,7) and r.kind='activity' and coalesce(r.data->>'kind','activity')='activity';
        end if;
        with candidates as (
            select r.id,case when r.kind='note' then 'note' else 'task' end as type,
                coalesce(r.data->>'date',r.data->>'reviewDate','') as day from workance_private.records r
            where r.team_id=t and (m is null or r.author_id=m) and (
                (k='activity' and r.kind='activity' and coalesce(r.data->>'kind','activity')='activity'
                    and (r.id::text=selected or (group_name is not null and r.goal_id is not distinct from group_goal
                        and workance_private.chat_activity_key(r.data->>'title')=group_name)))
                or (k='goal' and r.goal_id::text=selected)
                or (k='person' and selected in ('member:'||r.author_id,'member:'||r.assignee_id))
                or (k='person' and starts_with(selected,'contact:'||r.author_id||':') and exists(
                        select 1 from jsonb_array_elements(coalesce(r.data->'mentions','[]')) v
                        where v->>'kind'='person' and 'contact:'||r.author_id||':'||(v->>'id')=selected)))
        ), period as (
            select * from candidates where (start_day is null or day>=start_day::text) and (end_day is null or day<=end_day::text)
        ), page as (
            select * from period order by day desc,id limit 6 offset skip_n
        )
        select (select count(*) from period),coalesce(jsonb_agg(jsonb_build_object('type',type,'id',id) order by day desc,id),'[]')
         into total,evidence from page;
        result:=result||jsonb_build_array(jsonb_build_object('kind',k,'id',choice.id,'label',choice.label,'revision',revision,
            'detail',case when k='activity' then '' else choice.detail end,'total',total,'references',evidence));
    end loop;
    return result;
end;
$$;
create or replace function public.workance_chat_mentions(p_action text,p_args jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$select workance_private.chat_mentions_action(p_action,p_args)$$;
revoke all on function workance_private.chat_activity_label(text),workance_private.chat_activity_key(text),workance_private.chat_mention_options(uuid,uuid,text,text,text),
    workance_private.chat_mentions_action(text,jsonb),public.workance_chat_mentions(text,jsonb) from public,anon,authenticated;
grant execute on function workance_private.chat_mentions_action(text,jsonb),public.workance_chat_mentions(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
