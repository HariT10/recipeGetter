-- Run with psql -X -v ON_ERROR_STOP=1 as postgres on an isolated local database.
-- All user fixtures, test helpers and changes roll back, including on disconnect.
begin;
set local search_path = recipe_getter, pg_catalog;

create function pg_temp.check_that(ok boolean, label text) returns void
language plpgsql as $$
begin
  if ok is not true then raise exception 'Failed: %', label; end if;
end $$;

-- An exception block is a subtransaction. On failure PostgreSQL restores
-- everything done in the supplied block, including earlier valid statements.
create function pg_temp.expect_error(code text, statement text) returns void
language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate = code then return; end if;
    raise;
  end;
  raise exception 'Expected SQLSTATE % for %', code, statement;
end $$;

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.k(kind text, entity anyelement, action text default 'create', version integer default 0)
returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('kind',kind,'key',entity::text,'action',action,'expectedVersion',version))
$$;

insert into auth.users(id) values (pg_temp.id(1)), (pg_temp.id(2));
select pg_temp.check_that(
  (select count(*) = 17 and bool_and(rowsecurity) from pg_tables where schemaname = 'recipe_getter'),
  'all tables have RLS');
select pg_temp.check_that(
  (select not rolbypassrls and not rolcanlogin and not rolsuper from pg_roles where rolname = 'recipe_getter_writer')
  and not pg_has_role('authenticated','recipe_getter_writer','member')
  and not pg_has_role('anon','recipe_getter_writer','member'), 'private non-bypass role');
select pg_temp.check_that(not exists (
  select 1 from pg_class where relnamespace = 'recipe_getter'::regnamespace and relkind = 'r' and (
    has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated',oid,'INSERT,UPDATE,DELETE,TRUNCATE')
    or has_any_column_privilege('authenticated',oid,'INSERT,UPDATE'))
), 'no client mutation grants or anonymous reads');

set local role anon;
select pg_temp.expect_error('42501','select * from recipe_getter.categories');
select pg_temp.expect_error('42501','insert into recipe_getter.ingredients(name) values (''test'')');
select pg_temp.expect_error('42501','select recipe_getter.finish_operation()');
reset role;

-- A. One operation across multiple tables, with UUIDs supplied by the device.
set local role recipe_getter_writer;
set local request.jwt.claims = '{}';
select pg_temp.expect_error('42501',$q$select begin_operation(pg_temp.id(101),'fixture','{}','[]')$q$);
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","is_anonymous":true}';
select pg_temp.expect_error('42501',$q$select begin_operation(pg_temp.id(101),'fixture','{}','[]')$q$);
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
select pg_temp.check_that(recipe_getter.current_owner() = pg_temp.id(1), 'user A context');
select pg_temp.check_that(begin_operation(pg_temp.id(101),'fixture','{}',
  pg_temp.k('category',pg_temp.id(10)) || pg_temp.k('ingredient',pg_temp.id(11)) ||
  pg_temp.k('recipe',pg_temp.id(12)) || pg_temp.k('stock',pg_temp.id(11)) ||
  pg_temp.k('staple',pg_temp.id(11)) || pg_temp.k('photo',pg_temp.id(13)) ||
  pg_temp.k('favourite',pg_temp.id(12)) || pg_temp.k('feedback','meal:'||pg_temp.id(12))) is null,
  'fresh reservation');
insert into categories(id,name,is_default) values (pg_temp.id(10),'Base',true);
insert into ingredients(id,name) values (pg_temp.id(11),'rice');
insert into recipes(id,name,category_id) values (pg_temp.id(12),'Pilaf',pg_temp.id(10));
insert into recipe_ingredients(recipe_id,ingredient_id,quantity,unit)
  values (pg_temp.id(12),pg_temp.id(11),1.25,'cup');
insert into inventory(ingredient_id,quantity,unit) values (pg_temp.id(11),3.25,'cup');
insert into pantry_staples(ingredient_id,enabled) values (pg_temp.id(11),false);
insert into recipe_photos(id,recipe_id,sha256,byte_size) values (pg_temp.id(13),pg_temp.id(12),sha256('test'),700);
insert into favourite_recipes(recipe_id,created_at) values (pg_temp.id(12),100);
insert into recommendation_feedback(target_key,rating,updated_at) values ('meal:'||pg_temp.id(12),'like',110);
insert into feedback_recipes(target_key,recipe_id) values ('meal:'||pg_temp.id(12),pg_temp.id(12));
select pg_temp.check_that(jsonb_array_length(finish_operation()) = 8, 'one receipt per written aggregate');
select pg_temp.check_that((select count(*) = 8 and max(revision) = 1 from sync_changes), 'first revision');
select pg_temp.expect_error('23514','update inventory set quantity = 0');
select pg_temp.expect_error('42501','update categories set owner_id = pg_temp.id(2)');
select pg_temp.expect_error('42501','update recipes set id = pg_temp.id(88)');

-- Test actual constraints under the non-owner role, inside a pending command.
select begin_operation(pg_temp.id(102),'cook','{"event":"A"}',
  pg_temp.k('event',pg_temp.id(14)) || pg_temp.k('recipe',pg_temp.id(12),'reference',1) ||
  pg_temp.k('stock',pg_temp.id(11),'update',1));
select pg_temp.expect_error('23505',$q$insert into ingredients(id,name) values (pg_temp.id(99),'RICE')$q$);
select pg_temp.expect_error('23514',$q$insert into ingredients(id,name) values (pg_temp.id(99),'   ')$q$);
select pg_temp.expect_error('23514',$q$update recipe_ingredients set quantity = null$q$);
select pg_temp.expect_error('23514',$q$update recipe_ingredients set unit = 'To taste'$q$);
select pg_temp.expect_error('23514',$q$update recipe_ingredients set quantity = 0$q$);
select pg_temp.expect_error('23514',$q$update inventory set quantity = -1$q$);
select pg_temp.expect_error('23514',$q$update inventory set quantity = 'NaN'$q$);
select pg_temp.expect_error('23514',$q$update inventory set quantity = null$q$);
select pg_temp.expect_error('22P02',$q$update inventory set unit = 'To taste'$q$);
select pg_temp.expect_error('23503',$q$delete from ingredients where id = pg_temp.id(11)$q$);
select pg_temp.expect_error('23514',$q$update recommendation_feedback set rating = 'maybe'$q$);
select pg_temp.expect_error('23514',$q$update favourite_recipes set created_at = -1$q$);
insert into cooking_events(id,request_id,cooked_at,kind,source,surprise,category_filtered)
  values (pg_temp.id(14),pg_temp.id(15)::text,120,'dish','kitchen',false,false);
insert into cooking_event_recipes(event_id,recipe_id,recipe_name,category_id,category_name)
  values (pg_temp.id(14),pg_temp.id(12),'Pilaf',pg_temp.id(10),'Base');
select pg_temp.expect_error('23514',$q$
  insert into cooking_deductions(event_id,ingredient_id,used_amount,used_unit,stock_unit,quantity_before,quantity_after)
    values (pg_temp.id(14),pg_temp.id(11),0,'cup','cup',3.25,2)
$q$);
select pg_temp.expect_error('23514',$q$
  insert into cooking_deductions(event_id,ingredient_id,used_amount,used_unit,stock_unit,quantity_before,quantity_after)
    values (pg_temp.id(14),pg_temp.id(11),1,'g','cup',3.25,2)
$q$);
insert into cooking_deductions(event_id,ingredient_id,used_amount,used_unit,stock_unit,quantity_before,quantity_after)
  values (pg_temp.id(14),pg_temp.id(11),'1.25','cup','cup',3.25,2);
select pg_temp.expect_error('23505','insert into cooking_deductions select * from cooking_deductions');
update inventory set quantity = 2 where ingredient_id = pg_temp.id(11);
select pg_temp.check_that(jsonb_array_length(finish_operation()) = 2, 'cook changes stock and history only');
select pg_temp.expect_error('23514','insert into cooking_deductions select * from cooking_deductions');

-- Lost reply. Original expected versions are now stale but the receipt wins.
select pg_temp.check_that(begin_operation(pg_temp.id(102),'cook','{"event":"A"}',
  pg_temp.k('event',pg_temp.id(14)) || pg_temp.k('recipe',pg_temp.id(12),'reference',1) ||
  pg_temp.k('stock',pg_temp.id(11),'update',1)) =
  (select versions from operation_receipts where operation_id = pg_temp.id(102)), 'exact retry');
select pg_temp.expect_error('23505',$q$
  select begin_operation(pg_temp.id(102),'cook','{"event":"B"}', '[]')
$q$);
select pg_temp.expect_error('P0001',$q$
  select begin_operation(pg_temp.id(103),'stock.update','{}',pg_temp.k('stock',pg_temp.id(11),'update',1))
$q$);
select pg_temp.check_that((select revision = 2 from sync_heads) and (select quantity = 2 from inventory),
  'retry or stale operation cannot advance revision or deduct again');
set constraints all immediate;
set constraints operation_complete deferred;

-- Account teardown can happen without a signed-in user or an open operation.
reset role;
savepoint account_removal;
set local request.jwt.claims = '{}';
delete from auth.users where id = pg_temp.id(1);
select pg_temp.check_that(not exists(select from recipes) and not exists(select from feedback_recipes)
  and not exists(select from cooking_deductions) and not exists(select from cooking_requests)
  and not exists(select from sync_changes) and not exists(select from operation_receipts), 'populated account teardown');
rollback to savepoint account_removal;
release savepoint account_removal;

-- SQL-level application access with simulated claims from each user.
set local role authenticated;
select pg_temp.check_that((select count(*) = 1 from recipes) and (select quantity = 2 from inventory), 'A can read own data');
select pg_temp.expect_error('42501','insert into categories(id,name) values (pg_temp.id(99),''Other'')');
select pg_temp.expect_error('42501','update inventory set quantity = 0');
select pg_temp.expect_error('42501','delete from cooking_events');
select pg_temp.expect_error('42501','update sync_heads set revision = 999');
select pg_temp.expect_error('42501','delete from sync_changes');
select pg_temp.expect_error('42501','select * from operation_receipts');
select pg_temp.expect_error('42501','delete from cooking_requests');
select pg_temp.expect_error('42501','select finish_operation()');
-- Even accidental SELECT grants must not expose private replay records.
reset role;
grant select on operation_receipts, cooking_requests to authenticated;
set local role authenticated;
select pg_temp.check_that(not exists(select from operation_receipts) and not exists(select from cooking_requests),
  'private metadata has no client read policy');
reset role;
revoke select on operation_receipts, cooking_requests from authenticated;
set local role authenticated;
set local request.jwt.claims = '{}';
select pg_temp.check_that(not exists(select from categories), 'missing subject');
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","is_anonymous":true}';
select pg_temp.check_that(not exists(select from categories), 'Supabase anonymous Auth session');
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}';
select pg_temp.check_that(not exists(select from recipes) and not exists(select from sync_changes)
  and not exists(select from recipe_ingredients) and not exists(select from cooking_events), 'B cannot read A');

reset role;
set local role recipe_getter_writer;
select pg_temp.check_that(not exists(select from operation_receipts) and not exists(select from cooking_requests), 'B cannot read A metadata');
select pg_temp.check_that(begin_operation(pg_temp.id(101),'category.create','{}',pg_temp.k('category',pg_temp.id(20))) is null,
  'B can reuse an operation ID independently');
select pg_temp.expect_error('42501',$q$
  insert into categories(owner_id,id,name) values (pg_temp.id(1),pg_temp.id(21),'Forged')
$q$);
select pg_temp.expect_error('23503',$q$
  insert into recipes(id,name,category_id) values (pg_temp.id(21),'Foreign category',pg_temp.id(10))
$q$);
select pg_temp.expect_error('23503',$q$
  insert into inventory(ingredient_id,quantity) values (pg_temp.id(11),1)
$q$);
select pg_temp.expect_error('23503',$q$
  insert into favourite_recipes(recipe_id,created_at) values (pg_temp.id(12),1)
$q$);
select pg_temp.expect_error('23503',$q$
  insert into recipe_ingredients(recipe_id,ingredient_id,unit) values (pg_temp.id(12),pg_temp.id(11),'As needed')
$q$);
with touched as (update categories set name = 'Forged' where id = pg_temp.id(10) returning *)
  select pg_temp.check_that(not exists(select from touched), 'cross-owner update hidden by RLS');
with touched as (delete from recipes where id = pg_temp.id(12) returning *)
  select pg_temp.check_that(not exists(select from touched), 'cross-owner delete hidden by RLS');
insert into categories(id,name) values (pg_temp.id(20),'Base');
select finish_operation();
select pg_temp.check_that((select count(*) = 1 and bool_and(owner_id = recipe_getter.current_owner()) from categories), 'owner scoped uniqueness');
-- Finish B's deferred checks before switching simulated request identities.
set constraints operation_complete immediate;
set constraints operation_complete deferred;
reset role;
set local role authenticated;
select pg_temp.check_that((select id = pg_temp.id(20) from categories), 'B can read B');
reset role;

-- Test WITH CHECK independently of the narrower normal column grant.
grant update(owner_id) on categories to recipe_getter_writer;
set local role recipe_getter_writer;
select pg_temp.expect_error('42501','update categories set owner_id = pg_temp.id(1)');
reset role;
revoke update(owner_id) on categories from recipe_getter_writer;

-- Rollback and complete aggregate checks.
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role recipe_getter_writer;
select pg_temp.check_that((select name = 'Base' from categories) and (select count(*) = 1 from recipes), 'A remains unchanged');
select pg_temp.expect_error('23514',$q$
  select begin_operation(pg_temp.id(103),'recipe.update','{}',pg_temp.k('recipe',pg_temp.id(12),'update',1));
  update recipes set name = 'Rolled back';
  delete from recipe_ingredients;
  select finish_operation()
$q$);
select pg_temp.expect_error('23514',$q$
  select begin_operation(pg_temp.id(103),'feedback.update','{}',pg_temp.k('feedback','meal:'||pg_temp.id(12),'update',1));
  delete from feedback_recipes;
  select finish_operation()
$q$);
select pg_temp.expect_error('23514',$q$
  select begin_operation(pg_temp.id(103),'cook','{}',pg_temp.k('event',pg_temp.id(17)));
  insert into cooking_events(id,request_id,cooked_at,kind,source,surprise,category_filtered)
    values (pg_temp.id(17),pg_temp.id(18)::text,150,'dish','quick',false,false);
  insert into cooking_deductions select owner_id,pg_temp.id(17),ingredient_id,used_amount,used_unit,
    stock_unit,quantity_before,quantity_after from cooking_deductions
$q$);
select pg_temp.expect_error('23514',$q$
  select begin_operation(pg_temp.id(103),'category.update','{}',pg_temp.k('category',pg_temp.id(10),'update',1));
  update inventory set quantity = 1;
  select finish_operation()
$q$);
select pg_temp.expect_error('23514',$q$
  select begin_operation(pg_temp.id(103),'category.update','{}',pg_temp.k('category',pg_temp.id(10),'update',1));
  set constraints all immediate
$q$);
select pg_temp.check_that((select name = 'Pilaf' from recipes) and (select quantity = 2 from inventory)
  and (select count(*) = 1 from recipe_ingredients) and (select count(*) = 1 from feedback_recipes)
  and (select count(*) = 1 from cooking_requests) and (select revision = 2 from sync_heads)
  and (select count(*) = 2 from operation_receipts), 'failed commands leave no partial writes or receipts');

-- Confirm child changes, tombstones, historical snapshots and durable replay prevention.
select begin_operation(pg_temp.id(103),'recipe.update','{}',pg_temp.k('recipe',pg_temp.id(12),'update',1));
update recipe_ingredients set quantity = null, unit = 'As needed';
select finish_operation();
select begin_operation(pg_temp.id(104),'recipe.delete','{}',
  pg_temp.k('recipe',pg_temp.id(12),'delete',3) || pg_temp.k('favourite',pg_temp.id(12),'delete',1) ||
  pg_temp.k('feedback','meal:'||pg_temp.id(12),'delete',1) || pg_temp.k('photo',pg_temp.id(13),'delete',1));
delete from recipes;
select finish_operation();
select pg_temp.check_that((select count(*) = 4 and bool_and(deleted) from sync_changes where revision > 3)
  and not exists(select from recommendation_feedback) and not exists(select from favourite_recipes)
  and (select recipe_name = 'Pilaf' from cooking_event_recipes), 'cascade tombstones and historical snapshot');
select begin_operation(pg_temp.id(105),'event.delete','{}',pg_temp.k('event',pg_temp.id(14),'delete',2));
delete from cooking_events;
select finish_operation();
select pg_temp.expect_error('23505',$q$
  select begin_operation(pg_temp.id(106),'cook','{}',pg_temp.k('event',pg_temp.id(17)));
  insert into cooking_events(id,request_id,cooked_at,kind,source,surprise,category_filtered)
    values (pg_temp.id(17),pg_temp.id(15)::text,170,'dish','recipe',false,false)
$q$);
select pg_temp.check_that((select count(*) = 1 from cooking_requests)
  and not exists(select from cooking_deductions) and (select quantity = 2 from inventory)
  and (select revision = 5 from sync_heads), 'history deletion never replays or undoes stock');
set constraints all immediate;
reset role;

delete from auth.users where id = pg_temp.id(1);
select pg_temp.check_that(not exists(select from sync_heads where owner_id = pg_temp.id(1))
  and (select count(*) = 1 from categories where owner_id = pg_temp.id(2)), 'account cascade is isolated');
rollback;
select 'Kitchen schema, RLS, receipts, cooking and rollback checks passed' as result;
