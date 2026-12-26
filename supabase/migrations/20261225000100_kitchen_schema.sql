-- Apply once in a Supabase database. The schema stays outside the Data API.
begin;

create schema recipe_getter;
revoke all on schema recipe_getter from public, anon, authenticated;
set local search_path = recipe_getter, pg_catalog;

-- Supabase manages schema auth. Give the writer only the signed-in account
-- identity, without granting it access to that schema or any Auth tables.
create function current_owner() returns uuid language sql stable security definer
set search_path = '' as $$
  select case when coalesce(auth.jwt()->>'is_anonymous', 'false') = 'false' then auth.uid() end
$$;
revoke execute on function current_owner() from public, anon, authenticated;

-- One serialization point per owner. Revision zero means no accepted changes.
create table sync_heads (
  owner_id uuid primary key default recipe_getter.current_owner() references auth.users(id) on delete cascade,
  revision bigint not null default 0 check (revision between 0 and 9007199254740991)
);

create table operation_receipts (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  operation_id uuid not null,
  command text not null check (btrim(command) <> ''),
  fingerprint bytea not null check (octet_length(fingerprint) = 32),
  revision bigint not null check (revision > 0),
  versions jsonb not null check (jsonb_typeof(versions) = 'array' and jsonb_array_length(versions) > 0),
  complete boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  primary key (owner_id, operation_id),
  unique (owner_id, revision)
);
create unique index one_open_operation on operation_receipts(owner_id) where not complete;

create type entity_kind as enum
  ('category','ingredient','recipe','stock','staple','event','favourite','feedback','photo');

-- One current entry per logical key. No FK to the live row, so deletes survive.
create table sync_changes (
  owner_id uuid not null default recipe_getter.current_owner(),
  kind entity_kind not null,
  entity_key text not null,
  revision bigint not null,
  deleted boolean not null,
  primary key (owner_id, kind, entity_key),
  foreign key (owner_id, revision) references operation_receipts(owner_id, revision) on delete cascade
);
create index changes_by_revision on sync_changes(owner_id, revision, kind, entity_key);

-- The registry deliberately outlives history. v8 also retains non-UUID legacy request strings.
create table cooking_requests (
  owner_id uuid not null default recipe_getter.current_owner(),
  request_id text not null check (btrim(request_id) <> ''),
  event_id uuid not null,
  operation_id uuid not null,
  primary key (owner_id, request_id),
  unique (owner_id, event_id),
  unique (owner_id, operation_id),
  foreign key (owner_id, operation_id) references operation_receipts on delete cascade
);

create domain epoch_ms as bigint check (value between 0 and 8640000000000000);
create domain amount as numeric check (value = 0 or value between 5e-324 and 1.7976931348623157e308);
create type measure as enum ('g','kg','ml','L','count','cup','tbsp','tsp','pinch');

create function clean_name(input text) returns text language sql immutable strict
set search_path = '' as $$
  select btrim(regexp_replace(normalize(input, NFKC), '[[:space:]]+', ' ', 'g'))
$$;

create table categories (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  id uuid not null,
  name text not null check (name <> '' and name = clean_name(name)),
  name_key text generated always as (lower(name)) stored,
  is_default boolean not null default false,
  primary key (owner_id, id),
  unique (owner_id, name_key)
);

create table ingredients (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  id uuid not null,
  name text not null check (name <> '' and name = clean_name(name)),
  name_key text generated always as (lower(name)) stored,
  primary key (owner_id, id),
  unique (owner_id, name_key)
);

create table recipes (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  id uuid not null,
  category_id uuid not null,
  name text not null check (name <> '' and name = clean_name(name)),
  instructions text,
  primary key (owner_id, id),
  foreign key (owner_id, category_id) references categories deferrable initially immediate
);
create index recipes_by_category on recipes(owner_id, category_id);

create table recipe_ingredients (
  -- Remove these rows with the account before the ingredient FK is checked.
  -- Deleting a single in-use ingredient must still fail.
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  recipe_id uuid not null,
  ingredient_id uuid not null,
  quantity amount,
  unit text not null,
  primary key (owner_id, recipe_id, ingredient_id),
  foreign key (owner_id, recipe_id) references recipes on delete cascade,
  foreign key (owner_id, ingredient_id) references ingredients deferrable initially immediate,
  check ((quantity is null and unit in ('As needed','To taste')) or
         (quantity is not null and quantity > 0 and unit in ('g','kg','ml','L','count','cup','tbsp','tsp','pinch')))
);
create index recipes_by_ingredient on recipe_ingredients(owner_id, ingredient_id);

-- Metadata only. Storage provisioning and transfers belong to a later milestone.
create table recipe_photos (
  owner_id uuid not null default recipe_getter.current_owner(),
  id uuid not null,
  recipe_id uuid not null,
  object_key text generated always as (owner_id::text || '/' || recipe_id::text || '/' || id::text || '.jpg') stored,
  sha256 bytea not null check (octet_length(sha256) = 32),
  byte_size bigint not null check (byte_size > 0),
  primary key (owner_id, id),
  unique (owner_id, recipe_id),
  foreign key (owner_id, recipe_id) references recipes on delete cascade
);

create table inventory (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  ingredient_id uuid not null,
  quantity amount,
  unit measure,
  primary key (owner_id, ingredient_id),
  foreign key (owner_id, ingredient_id) references ingredients deferrable initially immediate,
  check (quantity is not null or unit is null)
);

create table pantry_staples (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  ingredient_id uuid not null,
  enabled boolean not null default true,
  primary key (owner_id, ingredient_id),
  foreign key (owner_id, ingredient_id) references ingredients deferrable initially immediate
);

create table cooking_events (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  id uuid not null,
  request_id text not null,
  cooked_at epoch_ms not null,
  kind text not null check (kind in ('dish','meal')),
  source text not null check (source in ('recipe','kitchen','quick')),
  surprise boolean not null,
  category_filtered boolean not null,
  primary key (owner_id, id),
  unique (owner_id, request_id),
  foreign key (owner_id, id) references cooking_requests(owner_id, event_id) deferrable initially immediate,
  check (source <> 'recipe' or (kind = 'dish' and not surprise and not category_filtered)),
  check (kind <> 'meal' or category_filtered)
);
create index history_by_time on cooking_events(owner_id, cooked_at desc, id desc);

-- Snapshot IDs describe historical facts. They must survive catalogue removal.
create table cooking_event_recipes (
  owner_id uuid not null default recipe_getter.current_owner(),
  event_id uuid not null,
  recipe_id uuid not null,
  recipe_name text not null check (clean_name(recipe_name) <> ''),
  category_id uuid not null,
  category_name text not null check (clean_name(category_name) <> ''),
  primary key (owner_id, event_id, recipe_id),
  unique (owner_id, event_id, category_id),
  foreign key (owner_id, event_id) references cooking_events on delete cascade
);
create index history_by_recipe on cooking_event_recipes(owner_id, recipe_id, event_id);

create table cooking_deductions (
  owner_id uuid not null default recipe_getter.current_owner(),
  event_id uuid not null,
  ingredient_id uuid not null,
  -- SQLite converts user-entered fractions to decimals before queuing.
  used_amount amount not null check (used_amount > 0),
  used_unit measure not null,
  stock_unit measure,
  quantity_before amount not null,
  quantity_after amount not null,
  primary key (owner_id, event_id, ingredient_id),
  foreign key (owner_id, event_id) references cooking_events on delete cascade,
  check (quantity_after < quantity_before),
  check (case
    when stock_unit in ('g','kg') then used_unit in ('g','kg')
    when stock_unit in ('ml','L','cup','tbsp','tsp') then used_unit in ('ml','L','cup','tbsp','tsp')
    else used_unit = coalesce(stock_unit, 'count')
  end)
);

create table favourite_recipes (
  owner_id uuid not null default recipe_getter.current_owner(),
  recipe_id uuid not null,
  created_at epoch_ms not null,
  primary key (owner_id, recipe_id),
  foreign key (owner_id, recipe_id) references recipes on delete cascade
);

create table recommendation_feedback (
  owner_id uuid not null default recipe_getter.current_owner() references sync_heads on delete cascade,
  target_key text not null check (left(target_key, 5) in ('dish:', 'meal:')),
  rating text not null check (rating in ('like','dislike')),
  updated_at epoch_ms not null,
  primary key (owner_id, target_key)
);

create table feedback_recipes (
  owner_id uuid not null default recipe_getter.current_owner(),
  target_key text not null,
  recipe_id uuid not null,
  primary key (owner_id, target_key, recipe_id),
  foreign key (owner_id, target_key) references recommendation_feedback on delete cascade,
  foreign key (owner_id, recipe_id) references recipes on delete cascade
);
create index feedback_by_recipe on feedback_recipes(owner_id, recipe_id);

-- Fail closed even if installation stops before the writer migration.
revoke all on all tables in schema recipe_getter from public, anon, authenticated;
revoke execute on all functions in schema recipe_getter from public, anon, authenticated;
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'recipe_getter' loop
    execute format('alter table recipe_getter.%I enable row level security', t);
  end loop;
end $$;

commit;
