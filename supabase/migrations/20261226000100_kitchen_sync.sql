-- Authenticated, account-bound RPCs. No client DML or private schema exposure.
begin;
set local search_path = pg_catalog, recipe_getter, pg_temp;

-- The original account files have independently generated IDs for these ten
-- rows. Each device maps its own seeds to these owner-scoped protocol IDs.
create function recipe_getter.seed_kitchen() returns void language plpgsql
set search_path = pg_catalog, recipe_getter, pg_temp as $$
declare
  names constant text[] := array['Base','Meat Dish','Veggie Dish','salt','black pepper',
    'sugar','cooking oil','cumin','turmeric','paprika'];
  keys jsonb := '[]';
  ids uuid[];
begin
  insert into sync_heads default values on conflict do nothing;
  perform 1 from sync_heads where owner_id = current_owner() and revision = 0 for update;
  if not found then return; end if;
  for i in 1..10 loop
    ids[i] := ('00000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid;
    keys := keys || jsonb_build_object('kind',case when i <= 3 then 'category' else 'ingredient' end,
      'key',ids[i],'action','create','expectedVersion',0);
    if i > 3 then
      keys := keys || jsonb_build_object('kind','staple','key',ids[i],'action','create','expectedVersion',0);
    end if;
  end loop;
  perform begin_operation(gen_random_uuid(),'initialize','{}',keys);
  for i in 1..10 loop
    if i <= 3 then
      insert into categories(id,name,is_default) values (ids[i],names[i],true);
    else
      insert into ingredients(id,name) values (ids[i],names[i]);
      insert into pantry_staples(ingredient_id) values (ids[i]);
    end if;
  end loop;
  perform finish_operation();
end $$;

-- STABLE pins the head, change index and every aggregate to the same statement snapshot.
create function recipe_getter.read_change(k entity_kind, item text) returns jsonb
language plpgsql stable set search_path = pg_catalog, recipe_getter, pg_temp as $$
declare
  u uuid := current_owner();
  id_key uuid := case when k <> 'feedback' then item::uuid end;
  result jsonb;
begin
  case k
    when 'category' then
      select jsonb_build_object('name',name,'isDefault',is_default) into result
        from categories where owner_id=u and id=id_key;
    when 'ingredient' then
      select jsonb_build_object('name',name) into result from ingredients where owner_id=u and id=id_key;
    when 'stock' then
      select jsonb_build_object('quantity',quantity::text,'unit',unit) into result
        from inventory where owner_id=u and ingredient_id=id_key;
    when 'staple' then
      select jsonb_build_object('enabled',enabled) into result from pantry_staples where owner_id=u and ingredient_id=id_key;
    when 'recipe' then
      select jsonb_build_object('name',name,'instructions',instructions,'categoryId',category_id,
        'ingredients',(select jsonb_agg(jsonb_build_object('ingredientId',ingredient_id,
          'quantity',quantity::text,'unit',unit) order by ingredient_id)
          from recipe_ingredients where owner_id=u and recipe_id=id_key))
        into result from recipes where owner_id=u and id=id_key;
    when 'favourite' then
      select jsonb_build_object('createdAt',created_at) into result
        from favourite_recipes where owner_id=u and recipe_id=id_key;
    when 'feedback' then
      select jsonb_build_object('rating',rating,'updatedAt',updated_at,
        'recipeIds',(select jsonb_agg(recipe_id order by recipe_id) from feedback_recipes
                     where owner_id=u and target_key=item))
        into result from recommendation_feedback where owner_id=u and target_key=item;
    when 'event' then
      select jsonb_build_object('requestId',request_id,'cookedAt',cooked_at,'kind',kind,'source',source,
        'surprise',surprise,'categoryFiltered',category_filtered,
        'dishes',(select jsonb_agg(jsonb_build_object('recipeId',recipe_id,'name',recipe_name,
          'categoryId',category_id,'categoryName',category_name) order by recipe_id)
          from cooking_event_recipes where owner_id=u and event_id=id_key),
        'deductions',coalesce((select jsonb_agg(jsonb_build_object('ingredientId',ingredient_id,
          'amount',used_amount::text,'unit',used_unit,'stockUnit',stock_unit,
          'before',quantity_before::text,'after',quantity_after::text) order by ingredient_id)
          from cooking_deductions where owner_id=u and event_id=id_key),'[]'))
        into result from cooking_events where owner_id=u and id=id_key;
    else raise exception 'Unsupported aggregate' using errcode='22023';
  end case;
  if result is null then raise exception 'Missing aggregate' using errcode='23514'; end if;
  return result;
end $$;

create function public.kitchen_pull(p_account uuid, p_cursor bigint) returns jsonb
language plpgsql security definer set search_path = pg_catalog, recipe_getter, pg_temp as $$
declare
  u uuid := current_owner();
  snapshot jsonb;
begin
  if u is null or u is distinct from p_account then raise insufficient_privilege; end if;
  if p_cursor = 0 then perform seed_kitchen(); end if;
  select jsonb_build_object('owner',u,'cursor',h.revision,'changes',coalesce((
    select jsonb_agg(jsonb_build_object('kind',kind,'key',entity_key,'version',revision,
      'value',case when not deleted then read_change(kind,entity_key) end)
      order by revision,kind,entity_key)
    from sync_changes where owner_id=u and revision>p_cursor and kind<>'photo'
  ),'[]')) into snapshot from sync_heads h where h.owner_id=u and p_cursor between 0 and h.revision;
  if snapshot is null then raise exception 'Invalid cursor' using errcode='22023'; end if;
  return snapshot;
end $$;

create function recipe_getter.need_key(keys jsonb, k text, item text, action text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if item is null or not (keys @> jsonb_build_array(jsonb_build_object('kind',k,'key',item,'action',action))) then
    raise exception 'Missing expected version' using errcode='22023';
  end if;
end $$;

create function recipe_getter.unit_factor(unit measure) returns numeric language sql immutable set search_path = '' as $$
  select case unit when 'kg' then 1000 when 'L' then 1000 when 'cup' then 250
    when 'tbsp' then 15 when 'tsp' then 5 else 1 end
$$;

create function recipe_getter.apply_cook(p jsonb, keys jsonb) returns void
language plpgsql set search_path = pg_catalog, recipe_getter, pg_temp as $$
declare
  u uuid := current_owner();
  event uuid := (p->>'eventId')::uuid;
  d jsonb;
  ingredient uuid;
  stock inventory%rowtype;
  used numeric;
  unit_used measure;
  remaining numeric;
begin
  perform need_key(keys,'event',event::text,'create');
  if (p->>'requestId')::uuid::text is distinct from p->>'requestId'
    or jsonb_typeof(p->'deductions') is distinct from 'array'
    or jsonb_typeof(p->'dishes') is distinct from 'array' then raise invalid_parameter_value; end if;
  insert into cooking_events(id,request_id,cooked_at,kind,source,surprise,category_filtered)
    values(event,p->>'requestId',(p->>'cookedAt')::bigint,p->>'kind',p->>'source',
           (p->>'surprise')::boolean,(p->>'categoryFiltered')::boolean);
  for d in select value from jsonb_array_elements(p->'dishes') loop
    perform need_key(keys,'recipe',d->>'recipeId','reference');
    insert into cooking_event_recipes(event_id,recipe_id,recipe_name,category_id,category_name)
      select event,r.id,r.name,c.id,c.name from recipes r
      join categories c on (c.owner_id,c.id)=(r.owner_id,r.category_id)
      where r.owner_id=u and r.id=(d->>'recipeId')::uuid and c.id=(d->>'categoryId')::uuid
        and r.name=d->>'name' and c.name=d->>'categoryName';
    if not found then raise exception 'Changed cooking snapshot'; end if;
  end loop;
  for d in select value from jsonb_array_elements(p->'deductions') loop
    ingredient := (d->>'ingredientId')::uuid;
    perform need_key(keys,'stock',ingredient::text,'update');
    select * into stock from inventory where owner_id=u and ingredient_id=ingredient;
    used := (d->>'amount')::amount;
    unit_used := (d->>'unit')::measure;
    if stock.quantity is null or stock.quantity is distinct from (d->>'before')::numeric
      or stock.unit is distinct from (d->>'stockUnit')::measure or not exists(
      select 1 from cooking_event_recipes c join recipe_ingredients l
        on (c.owner_id,c.recipe_id)=(l.owner_id,l.recipe_id)
      where c.owner_id=u and c.event_id=event and l.ingredient_id=ingredient and l.quantity is not null
        and (l.unit=unit_used::text or (l.unit in ('kg','g') and unit_used in ('kg','g'))
          or (l.unit in ('ml','L','cup','tbsp','tsp') and unit_used in ('ml','L','cup','tbsp','tsp')))
    ) then raise exception 'Changed cooking stock'; end if;
    -- Use decimal base units before the one SQLite REAL rounding step.
    remaining := (stock.quantity * unit_factor(stock.unit) - used * unit_factor(unit_used))
      * 1.0000000000000000000000000 / unit_factor(stock.unit);
    if remaining < 0 or remaining::float8 is distinct from (d->>'after')::float8
      or (remaining>0 and (d->>'after')::numeric=0) then raise check_violation; end if;
    insert into cooking_deductions(event_id,ingredient_id,used_amount,used_unit,stock_unit,quantity_before,quantity_after)
      values(event,ingredient,used,unit_used,stock.unit,stock.quantity,(remaining::float8)::text::numeric);
    update inventory set quantity=(remaining::float8)::text::numeric where owner_id=u and ingredient_id=ingredient;
  end loop;
end $$;

create function recipe_getter.apply_edit(command text, p jsonb, keys jsonb) returns void
language plpgsql set search_path = pg_catalog, recipe_getter, pg_temp as $$
declare
  k text := split_part(command,'.',1);
  op text := split_part(command,'.',2);
  item text := p->>'key';
  id_key uuid := case when k <> 'feedback' then item::uuid end;
  v jsonb := p->'value';
  u uuid := current_owner();
  line jsonb;
  old_id uuid;
begin
  if op='move' and k='stock' then
    select (x->>'key')::uuid into strict old_id from jsonb_array_elements(keys) x
      where x->>'kind'='stock' and x->>'action'='delete';
    delete from inventory where owner_id=u and ingredient_id=old_id;
    op := 'create';
  end if;
  perform need_key(keys,k,item,op);
  if op='delete' then
    case k
      when 'category' then delete from categories where owner_id=u and id=id_key and not is_default;
      when 'ingredient' then delete from ingredients where owner_id=u and id=id_key;
      when 'recipe' then delete from recipes where owner_id=u and id=id_key;
      when 'stock' then delete from inventory where owner_id=u and ingredient_id=id_key;
      when 'staple' then delete from pantry_staples where owner_id=u and ingredient_id=id_key;
      when 'favourite' then delete from favourite_recipes where owner_id=u and recipe_id=id_key;
      when 'feedback' then delete from recommendation_feedback where owner_id=u and target_key=item;
      when 'event' then delete from cooking_events where owner_id=u and id=id_key;
      else raise invalid_parameter_value;
    end case;
    return;
  end if;
  if jsonb_typeof(v) is distinct from 'object' then raise invalid_parameter_value; end if;
  case k
    when 'category' then
      insert into categories(id,name) values(id_key,v->>'name')
        on conflict (owner_id,id) do update set name=excluded.name where not categories.is_default;
    when 'ingredient' then
      if v->>'name' <> lower(v->>'name') then raise invalid_parameter_value; end if;
      insert into ingredients(id,name) values(id_key,v->>'name')
        on conflict (owner_id,id) do update set name=excluded.name;
    when 'recipe' then
      perform need_key(keys,'category',v->>'categoryId','reference');
      insert into recipes(id,name,category_id,instructions)
        values(id_key,v->>'name',(v->>'categoryId')::uuid,v->>'instructions')
        on conflict (owner_id,id) do update set name=excluded.name,category_id=excluded.category_id,
          instructions=excluded.instructions;
      delete from recipe_ingredients where owner_id=u and recipe_id=id_key;
      for line in select value from jsonb_array_elements(v->'ingredients') loop
        perform need_key(keys,'ingredient',line->>'ingredientId','reference');
        insert into recipe_ingredients(recipe_id,ingredient_id,quantity,unit)
          values(id_key,(line->>'ingredientId')::uuid,(line->>'quantity')::numeric,line->>'unit');
      end loop;
    when 'stock' then
      perform need_key(keys,'ingredient',item,'reference');
      insert into inventory(ingredient_id,quantity,unit)
        values(id_key,(v->>'quantity')::numeric,(v->>'unit')::measure)
        on conflict (owner_id,ingredient_id) do update set quantity=excluded.quantity,unit=excluded.unit;
    when 'staple' then
      perform need_key(keys,'ingredient',item,'reference');
      insert into pantry_staples(ingredient_id,enabled) values(id_key,(v->>'enabled')::boolean)
        on conflict (owner_id,ingredient_id) do update set enabled=excluded.enabled;
    when 'favourite' then
      perform need_key(keys,'recipe',item,'reference');
      insert into favourite_recipes(recipe_id,created_at) values(id_key,(v->>'createdAt')::bigint)
        on conflict (owner_id,recipe_id) do update set created_at=excluded.created_at;
    when 'feedback' then
      insert into recommendation_feedback(target_key,rating,updated_at)
        values(item,v->>'rating',(v->>'updatedAt')::bigint)
        on conflict (owner_id,target_key) do update set rating=excluded.rating,updated_at=excluded.updated_at;
      delete from feedback_recipes where owner_id=u and target_key=item;
      for line in select value from jsonb_array_elements(v->'recipeIds') loop
        perform need_key(keys,'recipe',line #>> '{}','reference');
        insert into feedback_recipes(target_key,recipe_id) values(item,(line #>> '{}')::uuid);
      end loop;
    else raise invalid_parameter_value;
  end case;
end $$;

create function public.kitchen_push(p_account uuid, p_id uuid, p_command text, p_payload jsonb, p_keys jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, recipe_getter, pg_temp as $$
declare
  u uuid := current_owner();
  versions jsonb;
begin
  -- p_account is only a session-switch guard. All writes derive their owner from Auth.
  if u is null or u is distinct from p_account then raise insufficient_privilege; end if;
  if p_command !~ '^(cook|event\.delete|stock\.move|(category|ingredient|stock|staple|recipe|favourite|feedback)\.(create|update|delete))$'
    or exists(select 1 from jsonb_array_elements(p_keys) k
      where k->>'kind'='photo' or (k->>'kind'<>'feedback' and
        k->>'key' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'))
    or not exists(select from sync_heads where owner_id=u and revision>0)
    then raise invalid_parameter_value; end if;
  versions := begin_operation(p_id,p_command,p_payload,p_keys);
  if versions is null then
    if p_command='cook' then perform apply_cook(p_payload,p_keys);
    else perform apply_edit(p_command,p_payload,p_keys); end if;
    versions := finish_operation();
  end if;
  return jsonb_build_object('owner',u,'id',p_id,'versions',versions);
end $$;

-- Changing a function owner requires CREATE during the transfer only.
grant create on schema public to recipe_getter_writer;
alter function public.kitchen_pull(uuid,bigint) owner to recipe_getter_writer;
alter function public.kitchen_push(uuid,uuid,text,jsonb,jsonb) owner to recipe_getter_writer;
revoke create on schema public from recipe_getter_writer;
revoke execute on function seed_kitchen(), read_change(entity_kind,text), need_key(jsonb,text,text,text),
  unit_factor(measure), apply_edit(text,jsonb,jsonb), apply_cook(jsonb,jsonb) from public, anon, authenticated;
grant execute on function seed_kitchen(), read_change(entity_kind,text), need_key(jsonb,text,text,text),
  unit_factor(measure), apply_edit(text,jsonb,jsonb), apply_cook(jsonb,jsonb) to recipe_getter_writer;
revoke execute on function public.kitchen_pull(uuid,bigint), public.kitchen_push(uuid,uuid,text,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.kitchen_pull(uuid,bigint), public.kitchen_push(uuid,uuid,text,jsonb,jsonb)
  to authenticated;
notify pgrst, 'reload schema';
commit;
