-- Workance · nombres de objetivos de equipo. Ejecutar después de spaces.sql.
-- Conserva los vínculos existentes y las otras acciones instaladas en el proyecto.
begin;

-- El nombre identifica un objetivo dentro de un equipo. Los homónimos anteriores conservan sus ID.
create or replace function workance_private.goal_name_key(value text)
returns text language sql immutable strict set search_path='' as $$
    select translate(lower(btrim(regexp_replace(normalize(value,NFC),
        U&'[\0009-\000D \00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g'))),
        'áéíóúü','aeiouu');
$$;
create index if not exists goals_by_team_name_key
    on workance_private.goals(team_id,workance_private.goal_name_key(title));

create or replace function workance_private.check_goal_name()
returns trigger language plpgsql set search_path='' as $$
declare key text:=workance_private.goal_name_key(new.title);
begin
    if tg_op='UPDATE' then
        if new.team_id=old.team_id and key=workance_private.goal_name_key(old.title) then return new; end if;
    end if;
    if key='' then raise exception using errcode='22023',message='Escribe el nombre del objetivo.'; end if;
    -- El mismo bloqueo que las RPC de alta y vinculación serializa escrituras de dos integrantes.
    perform 1 from workance_private.teams where id=new.team_id for update;
    if exists(select 1 from workance_private.goals g where g.team_id=new.team_id
        and g.id<>new.id and workance_private.goal_name_key(g.title)=key) then
        raise exception using errcode='PT409',message='Ya existe un objetivo con ese nombre en el equipo.';
    end if;
    return new;
end;
$$;
revoke all on function workance_private.goal_name_key(text),workance_private.check_goal_name() from public,anon,authenticated;
drop trigger if exists goal_name_checked on workance_private.goals;
create trigger goal_name_checked before insert or update of title,team_id on workance_private.goals
    for each row execute function workance_private.check_goal_name();

do $upgrade$
declare
    prior text:=$prior$    insert into workance_private.goals(team_id,title,space_color) values(tid,label,
      case when p_args->>'color' ~ '^#[a-fA-F0-9]{6}$' then upper(p_args->>'color') end) on conflict do nothing;
    select jsonb_build_object('id',g.id,'title',g.title) into res from workance_private.goals g where g.team_id=tid and lower(g.title)=lower(label);
    return res;$prior$;
    current_block text:=$current$    begin
      select jsonb_build_object('id',g.id,'title',g.title) into strict res
      from workance_private.goals g where g.team_id=tid and workance_private.goal_name_key(g.title)=workance_private.goal_name_key(label);
      return res;
    exception when no_data_found then
      insert into workance_private.goals(team_id,title,space_color) values(tid,label,
        case when p_args->>'color' ~ '^#[a-fA-F0-9]{6}$' then upper(p_args->>'color') end)
        returning jsonb_build_object('id',id,'title',title) into res;
      return res;
    when too_many_rows then
      raise exception using errcode='PT409',message='Hay objetivos anteriores con ese nombre. Selecciona el objetivo del equipo que deseas vincular.';
    end;$current$;
    catalog text:=$catalog$ if p_action='goal-names' then
   return jsonb_build_object('userId',actor,'goals',(
     select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'title',g.title,'color',g.space_color,
       'teamId',t.id,'teamName',t.name) order by t.name,t.id,g.title,g.id),'[]'::jsonb)
     from workance_private.members m join workance_private.teams t on t.id=m.team_id
     join workance_private.goals g on g.team_id=t.id where m.user_id=actor));
 end if;
$catalog$;
    catalog_anchor text:=$catalog_anchor$ if p_action='catalog' then$catalog_anchor$;
    definition text:=pg_get_functiondef('workance_private.space_action(text,jsonb)'::regprocedure);
    lf constant text:=chr(10);
    crlf constant text:=chr(13)||chr(10);
    pos integer; current_pos integer; catalog_pos integer;
    action_pos integer:=strpos(definition,'if p_action=''linkGoal'' then');
begin
    -- Git y el editor de Supabase pueden usar saltos distintos. Adaptar los fragmentos,
    -- nunca el cuerpo completo: las otras acciones se conservan byte por byte.
    prior:=replace(prior,crlf,lf);
    current_block:=replace(current_block,crlf,lf);
    catalog:=replace(catalog,crlf,lf);
    if strpos(definition,replace(prior,lf,crlf))>0 or strpos(definition,replace(current_block,lf,crlf))>0 then
        prior:=replace(prior,lf,crlf);
        current_block:=replace(current_block,lf,crlf);
    end if;
    pos:=strpos(definition,prior);
    current_pos:=strpos(definition,current_block);
    if action_pos=0 then raise exception 'No se reconoció la acción linkGoal.'; end if;
    if pos>action_pos and current_pos=0 and strpos(substr(definition,pos+length(prior)),prior)=0 then
        definition:=overlay(definition placing current_block from pos for length(prior));
    elsif pos<>0 or current_pos<=action_pos or strpos(substr(definition,current_pos+length(current_block)),current_block)<>0 then
        raise exception 'No se reconoció la versión de linkGoal. No se aplicaron cambios.';
    end if;
    catalog_pos:=strpos(definition,catalog_anchor);
    if strpos(definition,catalog)=0 and (strpos(definition,replace(catalog,lf,crlf))>0 or
            substr(definition,catalog_pos+length(catalog_anchor),2)=crlf) then
        catalog:=replace(catalog,lf,crlf);
    end if;
    if strpos(definition,catalog)=0 then
        if strpos(definition,'if p_action=''goal-names'' then')<>0 or catalog_pos=0 or
            strpos(substr(definition,catalog_pos+length(catalog_anchor)),catalog_anchor)<>0 then
            raise exception 'No se pudo identificar el catálogo de objetivos. No se aplicaron cambios.';
        end if;
        definition:=replace(definition,catalog_anchor,catalog||catalog_anchor);
    end if;
    if definition is distinct from pg_get_functiondef('workance_private.space_action(text,jsonb)'::regprocedure) then execute definition; end if;
end;
$upgrade$;
notify pgrst,'reload schema';
commit;
