-- Run only in a disposable local database after all migrations.
begin;
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');

do $$
begin
  if (select count(*) from pg_proc where pronamespace='public'::regnamespace
    and proname in ('kitchen_pull','kitchen_push') and prosecdef
    and proowner='recipe_getter_writer'::regrole and has_function_privilege('authenticated',oid,'execute')
    and not has_function_privilege('anon',oid,'execute')) <> 2
    or exists(select from pg_proc where pronamespace='recipe_getter'::regnamespace
      and proname <> 'current_owner' and has_function_privilege('authenticated',oid,'execute'))
  then raise exception 'Unsafe RPC permissions'; end if;

  -- PG18 queues the triggering role, so behavior alone on PG18 would miss
  -- a regression on PG17, which fires the deferred check as authenticated.
  if not exists(select from pg_proc where oid='recipe_getter.require_completion()'::regprocedure
      and prosecdef and proowner='recipe_getter_writer'::regrole
      and not has_function_privilege('authenticated',oid,'execute')
      and not has_function_privilege('anon',oid,'execute'))
    or has_table_privilege('authenticated','recipe_getter.operation_receipts','select')
    or has_schema_privilege('recipe_getter_writer','recipe_getter','create')
  then raise exception 'Unsafe deferred receipt permissions'; end if;
end $$;

set local role anon;
do $$
begin
  perform public.kitchen_pull('10000000-0000-4000-8000-000000000001',0);
  raise exception 'Anonymous pull succeeded';
exception when insufficient_privilege then null;
end $$;

set local role authenticated;
set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000001","is_anonymous":true}';
do $$
begin
  perform public.kitchen_pull(auth.uid(),0);
  raise exception 'Anonymous Auth user succeeded';
exception when insufficient_privilege then null;
end $$;

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
declare
  a uuid := auth.uid();
  b uuid := '10000000-0000-4000-8000-000000000002';
  op uuid := gen_random_uuid();
  item uuid := gen_random_uuid();
  payload jsonb := jsonb_build_object('key',item,'owner_id',b,'value',jsonb_build_object('name','saffron'));
  keys jsonb := jsonb_build_array(jsonb_build_object('kind','ingredient','key',item,'action','create','expectedVersion',0));
  result jsonb;
begin
  if jsonb_array_length(public.kitchen_pull(a,0)->'changes')<>17 then raise exception 'Incomplete baseline'; end if;
  -- Force the first pull's commit-time check outside the definer RPC.
  set constraints recipe_getter.operation_complete immediate;
  set constraints recipe_getter.operation_complete deferred;
  begin
    perform public.kitchen_push(b,op,'ingredient.create',payload,keys);
    raise exception 'Account switch not detected';
  exception when insufficient_privilege then null;
  end;
  result := public.kitchen_push(a,op,'ingredient.create',payload,keys);
  if public.kitchen_push(a,op,'ingredient.create',payload,keys) is distinct from result
    or (public.kitchen_pull(a,1)->>'cursor')::int <> 2
    or not exists(select from recipe_getter.ingredients where owner_id=a and id=item)
    then raise exception 'Replay or derived owner failed'; end if;
  begin
    perform public.kitchen_push(a,op,'ingredient.create',payload-'owner_id',keys);
    raise exception 'Operation reuse succeeded';
  exception when unique_violation then null;
  end;
  begin
    perform public.kitchen_push(a,gen_random_uuid(),'stock.create',
      jsonb_build_object('key',item,'value',jsonb_build_object('quantity','5','unit','kg')),
      jsonb_set(keys,'{0,kind}','"stock"'));
    raise exception 'Missing reference succeeded';
  exception when invalid_parameter_value then null;
  end;
  -- Try to bypass versioning with a write set that omits a child cascade
  -- or declares an extra write. finish_operation must undo the entire command.
  begin
    perform public.kitchen_push(a,gen_random_uuid(),'ingredient.delete',jsonb_build_object('key',item),
      jsonb_build_array(jsonb_build_object('key',item,'kind','ingredient','action','delete','expectedVersion',2),
        jsonb_build_object('key',gen_random_uuid(),'kind','category','action','create','expectedVersion',0)));
    raise exception 'Partial operation accepted';
  exception when check_violation then null;
  end;
  if public.kitchen_pull(a,2)->'changes' <> '[]'::jsonb
    or not exists(select from recipe_getter.ingredients where id=item)
    then raise exception 'Failed operation changed data'; end if;
end $$;
set constraints all immediate;
set constraints all deferred;

set local request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
begin
  begin
    perform public.kitchen_pull('10000000-0000-4000-8000-000000000001',0);
    raise exception 'Cross-account pull succeeded';
  exception when insufficient_privilege then null;
  end;
  if jsonb_array_length(public.kitchen_pull(auth.uid(),0)->'changes')<>17
    or exists(select from recipe_getter.ingredients where name='saffron')
    then raise exception 'Second account saw first account data'; end if;
end $$;
set constraints all immediate;
rollback;
select 'Authenticated RPC grants, isolation, replay and rollback passed' as result;
