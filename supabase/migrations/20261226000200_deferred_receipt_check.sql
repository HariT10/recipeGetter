-- On PostgreSQL 17 the deferred trigger fires as the session role at commit,
-- after the security-definer RPC has returned. Keep receipts private and run
-- this single check under the same RLS-bound role that reserved the operation.
begin;

create or replace function recipe_getter.require_completion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Fail closed if the request identity was lost before deferred checks ran.
  if new.owner_id is distinct from recipe_getter.current_owner() then
    raise exception 'Account mismatch' using errcode = '42501';
  end if;
  if exists (select 1 from recipe_getter.operation_receipts
             where owner_id = new.owner_id and operation_id = new.operation_id and not complete) then
    raise exception 'Unfinished operation' using errcode = '23514';
  end if;
  return null;
end $$;

revoke execute on function recipe_getter.require_completion() from public, anon, authenticated;
-- PostgreSQL requires CREATE in the containing schema for an ownership transfer.
grant create on schema recipe_getter to recipe_getter_writer;
alter function recipe_getter.require_completion() owner to recipe_getter_writer;
revoke create on schema recipe_getter from recipe_getter_writer;

commit;
