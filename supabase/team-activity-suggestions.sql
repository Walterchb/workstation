-- Instalar después de teams.sql. Solo consulta títulos de actividades compartidas.
begin;

create or replace function workance_private.activity_title_key(p_title text)
returns text language sql immutable strict set search_path='' as $fn$
    select btrim(regexp_replace(lower(regexp_replace(
        normalize(p_title, NFD), U&'[\0300-\036f]', '', 'g')),
        '[[:space:]]+', ' ', 'g'));
$fn$;

create or replace function workance_private.activity_suggestions(p_query text)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare
    actor uuid := auth.uid();
    query_key text;
    words text[];
    titles jsonb;
begin
    if actor is null then
        raise exception using errcode='42501',message='Inicia sesión para consultar actividades compartidas.';
    end if;
    if p_query is null or length(p_query)>256 then return '[]'; end if;
    query_key := workance_private.activity_title_key(p_query);
    if query_key='' then return '[]'; end if;
    words := string_to_array(query_key,' ');

    with last_use as (
        select btrim(r.data->>'title') as title, max(r.data->>'date') as activity_date
        from workance_private.members m
        join workance_private.records r on r.team_id=m.team_id
        where m.user_id=actor and r.author_id<>actor and r.kind='activity' and r.linked
          and coalesce(r.data->>'kind','activity')='activity'
          and coalesce(r.data->>'meeting','false')<>'true'
        group by btrim(r.data->>'title')
    ), available as materialized (
        select title, activity_date, workance_private.activity_title_key(title) as title_key from last_use
    ), unique_titles as (
        select distinct on (title_key) title, title_key, activity_date
        from available a
        where title_key<>'' and not exists (
            select 1 from unnest(words) w(word) where strpos(a.title_key,w.word)=0
        )
        order by title_key, activity_date desc nulls last, title
    ), top_titles as (
        select title, (title_key=query_key) as is_exact, starts_with(title_key,query_key) as is_prefix, activity_date, title_key
        from unique_titles
        order by is_exact desc,is_prefix desc, activity_date desc nulls last, title_key
        limit 24
    )
    select coalesce(jsonb_agg(title order by is_exact desc,is_prefix desc,activity_date desc nulls last,title_key),'[]')
      into titles from top_titles;
    return titles;
end;
$fn$;

create or replace function public.workance_activity_suggestions(p_query text)
returns jsonb language sql stable security invoker set search_path='' as $fn$
    select workance_private.activity_suggestions(p_query);
$fn$;

revoke all on function workance_private.activity_title_key(text),workance_private.activity_suggestions(text),
    public.workance_activity_suggestions(text) from public,anon,authenticated;
grant execute on function workance_private.activity_suggestions(text),public.workance_activity_suggestions(text) to authenticated;
notify pgrst,'reload schema';
commit;
