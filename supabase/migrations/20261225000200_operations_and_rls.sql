begin;
set local search_path = recipe_getter, pg_catalog;

-- Only trusted server routines may use this role. It owns no tables and
-- receives no login, role creation, schema creation or RLS bypass privilege.
create role recipe_getter_writer nologin noinherit;
grant recipe_getter_writer to postgres;

-- One open receipt per account. Return the old outcome on a retry, NULL on a
-- fresh reservation. A future command function must return immediately on replay.
create function begin_operation(
  p_operation_id uuid, p_command text, p_payload jsonb, p_keys jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  caller uuid := recipe_getter.current_owner();
  prior recipe_getter.operation_receipts%rowtype;
  fingerprint bytea;
  next_revision bigint;
  requested record;
  previous recipe_getter.sync_changes%rowtype;
  versions jsonb := '[]';
begin
  if caller is null then
    raise exception 'Account required' using errcode = '42501';
  end if;
  if p_operation_id is null or p_command is null or jsonb_typeof(p_payload) is distinct from 'object'
     or jsonb_typeof(p_keys) is distinct from 'array' then
    raise exception 'Invalid operation' using errcode = '22023';
  end if;
  fingerprint := sha256(convert_to(jsonb_build_array(p_command, p_payload, p_keys)::text, 'UTF8'));
  insert into recipe_getter.sync_heads default values on conflict (owner_id) do nothing;
  perform 1 from recipe_getter.sync_heads where owner_id = caller for update;

  select * into prior from recipe_getter.operation_receipts
    where owner_id = caller and operation_id = p_operation_id;
  if found then
    if prior.fingerprint <> fingerprint or not prior.complete then
      raise exception 'Operation ID already reserved' using errcode = '23505';
    end if;
    return prior.versions;
  end if;

  if exists (select 1 from jsonb_array_elements(p_keys) k
             group by k->>'kind', k->>'key' having count(*) > 1) then
    raise exception 'Duplicate operation key' using errcode = '22023';
  end if;
  update recipe_getter.sync_heads set revision = revision + 1
    where owner_id = caller returning revision into next_revision;

  for requested in
    select * from jsonb_to_recordset(p_keys)
      as k(kind recipe_getter.entity_kind, key text, action text, "expectedVersion" bigint)
    order by kind, key
  loop
    if requested.kind is null or requested.key is null or requested."expectedVersion" is null
       or requested.action is null or requested.action not in ('create','update','delete','reference') then
      raise exception 'Invalid operation key' using errcode = '22023';
    end if;
    select * into previous from recipe_getter.sync_changes
      where owner_id = caller and kind = requested.kind and entity_key = requested.key;
    if coalesce(previous.revision, 0) <> requested."expectedVersion"
       or ((requested.action = 'create') <> coalesce(previous.deleted, true)) then
      raise exception 'Entity version or presence conflict' using errcode = 'P0001';
    end if;
    if requested.action <> 'reference' then
      versions := versions || jsonb_build_array(jsonb_build_object(
        'kind', requested.kind, 'key', requested.key, 'version', next_revision));
    end if;
  end loop;
  insert into recipe_getter.operation_receipts(operation_id, command, fingerprint, revision, versions)
    values (p_operation_id, p_command, fingerprint, next_revision, versions);
  return null;
end $$;

-- All business writes, including cascades, must participate in a command.
-- Aggregate member edits change the parent key. Parent deletes win over their
-- child cascades, even if trigger ordering differs across PostgreSQL versions.
create function record_change() returns trigger language plpgsql set search_path = '' as $$
declare
  owner uuid := coalesce(new.owner_id, old.owner_id);
  target text;
  rev bigint;
  removed boolean := tg_op = 'DELETE' and tg_nargs = 2;
begin
  if tg_op = 'DELETE' and not exists (select 1 from recipe_getter.sync_heads where owner_id = owner) then
    return null; -- Auth account teardown
  end if;
  if owner is distinct from recipe_getter.current_owner() then
    raise exception 'Account mismatch' using errcode = '42501';
  end if;
  select revision into rev from recipe_getter.operation_receipts where owner_id = owner and not complete;
  if not found then
    raise exception 'Write requires an open operation' using errcode = '23514';
  end if;
  target := (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> tg_argv[1];
  if tg_nargs = 3 and tg_op = 'DELETE' then
    if tg_argv[0] = 'recipe' and not exists (
      select 1 from recipe_getter.recipes where owner_id = owner and id::text = target
    ) then return null; end if;
    if tg_argv[0] = 'feedback' and not exists (
      select 1 from recipe_getter.recommendation_feedback where owner_id = owner and target_key = target
    ) then return null; end if;
  end if;
  insert into recipe_getter.sync_changes(owner_id, kind, entity_key, revision, deleted)
    values (owner, tg_argv[0]::recipe_getter.entity_kind, target, rev, removed)
    on conflict (owner_id, kind, entity_key) do update
    set revision = excluded.revision, deleted = excluded.deleted;
  return null;
end $$;

create trigger track after insert or update or delete on categories
  for each row execute function record_change('category','id');
create trigger track after insert or update or delete on ingredients
  for each row execute function record_change('ingredient','id');
create trigger track after insert or update or delete on recipes
  for each row execute function record_change('recipe','id');
create trigger track after insert or update or delete on recipe_ingredients
  for each row execute function record_change('recipe','recipe_id','member');
create trigger track after insert or delete on recipe_photos
  for each row execute function record_change('photo','id');
create trigger track_recipe after insert or delete on recipe_photos
  for each row execute function record_change('recipe','recipe_id','member');
create trigger track after insert or update or delete on inventory
  for each row execute function record_change('stock','ingredient_id');
create trigger track after insert or update or delete on pantry_staples
  for each row execute function record_change('staple','ingredient_id');
create trigger track after insert or delete on cooking_events
  for each row execute function record_change('event','id');
create trigger track after insert or update or delete on favourite_recipes
  for each row execute function record_change('favourite','recipe_id');
create trigger track after insert or update or delete on recommendation_feedback
  for each row execute function record_change('feedback','target_key');
create trigger track after insert or delete on feedback_recipes
  for each row execute function record_change('feedback','target_key','member');

create function remove_recipe_feedback() returns trigger language plpgsql set search_path = '' as $$
begin
  delete from recipe_getter.recommendation_feedback f
    using recipe_getter.feedback_recipes m
    where f.owner_id = old.owner_id and m.owner_id = f.owner_id and m.recipe_id = old.id
      and m.target_key = f.target_key;
  return old;
end $$;
create trigger invalidate_feedback before delete on recipes
  for each row execute function remove_recipe_feedback();

-- A second operation cannot replay a request, even after event deletion.
create function reserve_cooking() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from recipe_getter.current_owner() then
    raise exception 'Account mismatch' using errcode = '42501';
  end if;
  insert into recipe_getter.cooking_requests(request_id, event_id, operation_id)
    select new.request_id, new.id, operation_id from recipe_getter.operation_receipts
    where owner_id = new.owner_id and not complete and command = 'cook';
  if not found then
    raise exception 'Cooking requires a cook operation' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger reserve before insert on cooking_events for each row execute function reserve_cooking();

create function check_event_member() returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from recipe_getter.cooking_events e
      join recipe_getter.cooking_requests r on (r.owner_id,r.event_id) = (e.owner_id,e.id)
      join recipe_getter.operation_receipts o on (o.owner_id,o.operation_id) = (r.owner_id,r.operation_id)
      where e.owner_id = new.owner_id and e.id = new.event_id and not o.complete
        and (tg_table_name <> 'cooking_deductions' or e.source <> 'quick')
  ) then
    raise exception 'Cannot add this cooking snapshot' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger check_member before insert on cooking_event_recipes
  for each row execute function check_event_member();
create trigger check_member before insert on cooking_deductions
  for each row execute function check_event_member();

-- Validate final aggregates after all their rows have been written.
create function finish_operation() returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  caller uuid := recipe_getter.current_owner();
  receipt recipe_getter.operation_receipts%rowtype;
  actual jsonb;
  item record;
begin
  select * into strict receipt from recipe_getter.operation_receipts
    where owner_id = caller and not complete;
  select jsonb_agg(jsonb_build_object('kind',kind,'key',entity_key,'version',revision) order by kind, entity_key)
    into actual from recipe_getter.sync_changes where owner_id = caller and revision = receipt.revision;
  if actual is distinct from receipt.versions then
    raise exception 'Incomplete or unexpected write set' using errcode = '23514';
  end if;

  for item in select kind, entity_key from recipe_getter.sync_changes
    where owner_id = caller and revision = receipt.revision and not deleted
  loop
    if item.kind = 'recipe' and not exists (
      select 1 from recipe_getter.recipe_ingredients where owner_id = caller and recipe_id::text = item.entity_key
    ) then
      raise exception 'Recipe requires ingredients' using errcode = '23514';
    elsif item.kind = 'feedback' and not exists (
      select 1 from recipe_getter.feedback_recipes where owner_id = caller and target_key = item.entity_key
      having left(item.entity_key,5) || string_agg(recipe_id::text, ',' order by recipe_id) = item.entity_key
        and (left(item.entity_key,5) = 'meal:' or count(*) = 1)
    ) then
      raise exception 'Invalid feedback membership' using errcode = '23514';
    elsif item.kind = 'event' and not exists (
      select 1 from recipe_getter.cooking_events e join recipe_getter.cooking_event_recipes d
        on (d.owner_id,d.event_id) = (e.owner_id,e.id)
        where e.owner_id = caller and e.id::text = item.entity_key group by e.kind
        having e.kind = 'meal' or count(*) = 1
    ) then
      raise exception 'Invalid event membership' using errcode = '23514';
    end if;
  end loop;
  update recipe_getter.operation_receipts set complete = true
    where owner_id = caller and operation_id = receipt.operation_id;
  return actual;
end $$;

create function require_completion() returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from recipe_getter.operation_receipts
             where owner_id = new.owner_id and operation_id = new.operation_id and not complete) then
    raise exception 'Unfinished operation' using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger operation_complete after insert on operation_receipts
  deferrable initially deferred for each row execute function require_completion();

-- authenticated is read-only. Only the private writer may run command helpers.
-- Keep the same owner checks even for the non-owner server role.
revoke execute on all functions in schema recipe_getter from public, anon, authenticated;
grant usage on schema recipe_getter to authenticated, recipe_getter_writer;
grant execute on function current_owner() to authenticated, recipe_getter_writer;
grant execute on function clean_name(text), begin_operation(uuid,text,jsonb,jsonb), finish_operation()
  to recipe_getter_writer;
grant select on categories, ingredients, recipes, recipe_ingredients, recipe_photos,
  inventory, pantry_staples, cooking_events, cooking_event_recipes, cooking_deductions,
  favourite_recipes, recommendation_feedback, feedback_recipes, sync_heads, sync_changes to authenticated;

grant select, insert on all tables in schema recipe_getter to recipe_getter_writer;
grant update (revision) on sync_heads to recipe_getter_writer;
grant update (complete) on operation_receipts to recipe_getter_writer;
grant update (revision, deleted) on sync_changes to recipe_getter_writer;
grant update (name) on categories, ingredients to recipe_getter_writer;
grant update (name, category_id, instructions) on recipes to recipe_getter_writer;
grant update (quantity, unit) on recipe_ingredients, inventory to recipe_getter_writer;
grant update (enabled) on pantry_staples to recipe_getter_writer;
grant update (created_at) on favourite_recipes to recipe_getter_writer;
grant update (rating, updated_at) on recommendation_feedback to recipe_getter_writer;
grant delete on categories, ingredients, recipes, recipe_ingredients, recipe_photos,
  inventory, pantry_staples, cooking_events, favourite_recipes, recommendation_feedback,
  feedback_recipes to recipe_getter_writer;

do $$
declare
  t text;
  owns constant text := 'owner_id = (select recipe_getter.current_owner())';
begin
  for t in select tablename from pg_tables where schemaname = 'recipe_getter' loop
    execute format('create policy read_own on recipe_getter.%I for select
      to %s using (%s)', t,
      case when t in ('operation_receipts','cooking_requests') then 'recipe_getter_writer'
           else 'authenticated, recipe_getter_writer' end, owns);
    execute format('create policy add_own on recipe_getter.%I for insert
      to recipe_getter_writer with check (%s)', t, owns);
    if t in ('sync_heads','operation_receipts','sync_changes','categories','ingredients','recipes',
             'recipe_ingredients','inventory','pantry_staples','favourite_recipes','recommendation_feedback') then
      execute format('create policy edit_own on recipe_getter.%I for update
        to recipe_getter_writer using (%s) with check (%s)', t, owns, owns);
    end if;
    if t not in ('sync_heads','operation_receipts','sync_changes','cooking_requests',
                 'cooking_event_recipes','cooking_deductions') then
      execute format('create policy delete_own on recipe_getter.%I for delete
        to recipe_getter_writer using (%s)', t, owns);
    end if;
  end loop;
end $$;
commit;
