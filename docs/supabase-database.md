# RecipeGetter Supabase database

Sprint 7I creates the private kitchen schema. Sprint 7J adds authenticated RPCs for [offline-first account sync](synchronization.md). Installations with the first three migrations need **only the fourth migration**. Storage and Auth settings remain unchanged.

## Apply the migrations

Use a development project first. Choose one deployment method per environment. Apply each file once in order as the project database administrator (`postgres`). For a fresh install the schema and writer role must be new. If either name already exists, inspect migration history and permissions before continuing.

1. [20261225000100_kitchen_schema.sql](../supabase/migrations/20261225000100_kitchen_schema.sql) creates the private schema, relationships, checks, indexes and RLS. Access starts closed.
2. [20261225000200_operations_and_rls.sql](../supabase/migrations/20261225000200_operations_and_rls.sql) creates the restricted writer role, operation helpers, triggers, grants and policies.
3. [20261226000100_kitchen_sync.sql](../supabase/migrations/20261226000100_kitchen_sync.sql) adds the private command handlers and public `kitchen_push` and `kitchen_pull` RPCs. Leave the first two files unchanged.
4. [20261226000200_deferred_receipt_check.sql](../supabase/migrations/20261226000200_deferred_receipt_check.sql) runs the commit-time receipt check as the RLS-bound writer. No table data, client grants or policies change.

### Supabase CLI

From the repository root, run `supabase init` once if no Supabase CLI configuration exists. For a hosted deployment, sign in, link the intended project and review the target and **all** pending migrations before authorizing the final push. Use interactive credential prompts. The [Supabase deployment guide](https://supabase.com/docs/guides/deployment/database-migrations) uses the following remote commands.

```sh
supabase login
supabase link
supabase db push --remote --dry-run
# Only after confirming the target and migration list
supabase db push --remote
```

Check `supabase db push --help` for your installed version. Older releases use `--linked` in place of `--remote`. Keep credentials out of commands, source files and app configuration.

### SQL Editor

Open the intended project in Dashboard → SQL Editor. Use one new query per pending migration. Paste the entire file and confirm success before continuing. For an existing 7I project with both migrations verified, run files three and four in order. Stop on any error. Never paste the local test fixtures into the dashboard.

The SQL Editor bypasses [CLI migration history](https://supabase.com/docs/guides/deployment/database-migrations). Record which versions succeeded. Before switching to CLI deployment, compare the installed objects with the files and reconcile the applied versions in migration history to avoid replaying either file.

## Dashboard verification

In the project's Data API settings, keep `recipe_getter` out of the exposed schemas. No Auth changes are required. Select the schema in Table Editor to inspect its tables. Run these read-only checks in SQL Editor.

```sql
select count(*) as tables, bool_and(rowsecurity) as all_rls
from pg_tables where schemaname = 'recipe_getter';

select cmd, count(*) as policies
from pg_policies where schemaname = 'recipe_getter' group by cmd order by cmd;

select rolcanlogin, rolsuper, rolbypassrls
from pg_roles where rolname = 'recipe_getter_writer';

select has_schema_privilege('anon','recipe_getter','usage') as anonymous_access,
       has_table_privilege('authenticated','recipe_getter.recipes','select') as owner_reads,
       has_table_privilege('authenticated','recipe_getter.recipes','insert,update,delete') as direct_writes,
       has_table_privilege('authenticated','recipe_getter.operation_receipts','select') as receipt_reads,
       has_function_privilege('authenticated','recipe_getter.finish_operation()','execute') as can_finish;

select proname, pg_get_userbyid(proowner) as owner, prosecdef,
       has_function_privilege('authenticated',oid,'execute') as signed_in,
       has_function_privilege('anon',oid,'execute') as anonymous
from pg_proc where pronamespace='public'::regnamespace
  and proname in ('kitchen_pull','kitchen_push');

-- Expect recipe_getter_writer, true, false, false.
select pg_get_userbyid(proowner) as owner, prosecdef,
       has_function_privilege('authenticated',oid,'execute') as client_execution,
       has_schema_privilege('recipe_getter_writer','recipe_getter','create') as writer_create
from pg_proc where oid='recipe_getter.require_completion()'::regprocedure;
```

Expect 17 tables, all with RLS. Policy counts are 11 DELETE, 17 INSERT, 17 SELECT and 11 UPDATE. All three writer flags should be false. Only `owner_reads` should be true in the privilege check. Both RPCs should show `recipe_getter_writer`, true for `prosecdef` and `signed_in`, and false for `anonymous`. SQL Editor normally runs as an administrator. Use the role-switching tests below to verify isolation.

## Data model

One database belongs to one Supabase project. Each account starts at `sync_heads.owner_id`, a foreign key to `auth.users.id`. Removing that Auth user cascades through their kitchen. All application keys and relationships include the owner. [PostgreSQL's referential integrity checks bypass RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), so composite foreign keys are essential even with correct policies.

| Tables | Mapping from SQLite |
| --- | --- |
| `categories`, `ingredients` | Preserve sync UUIDs, normalized names unique per account and default category flags. |
| `recipes`, `recipe_ingredients`, `recipe_photos` | Each recipe belongs to a category and requires at least one distinct ingredient. Only “As needed” and “To taste” allow a missing quantity. One optional photo manifest holds a UUID, generated owner path, digest and byte count. |
| `inventory`, `pantry_staples` | Separate keys by ingredient UUID. Unknown, zero and absent stock are distinct. Disabled staple rows survive. |
| `cooking_events`, `cooking_event_recipes`, `cooking_deductions` | Immutable events own the dish snapshots and per-ingredient deductions. Historical UUIDs and names survive catalogue removal. Quick Select cannot deduct. Removing history leaves current stock unchanged. |
| `favourite_recipes`, `recommendation_feedback`, `feedback_recipes` | A favourite uses its recipe UUID. Ratings use `dish:` or `meal:` plus sorted comma-separated UUIDs. Deleting a member recipe removes the whole rating. |
| `sync_heads`, `sync_changes` | One revision counter per account and the latest revision and deletion marker per logical key. |
| `operation_receipts`, `cooking_requests` | Compact outcomes and fingerprints keyed by operation UUID. Unique cooking request, event and operation identities survive history deletion. Request IDs use text to preserve pre-v8 values. |

Use existing SQLite sync UUIDs unchanged. Local integer IDs, device generations, undo revisions, pending operations and pull cursors stay on device. Quantities use bounded PostgreSQL numeric values transported as decimal strings. Original cooking and rating times use milliseconds. Server timestamps are for auditing only.

## Access control

- Every table has [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security). The private security-definer helper, `current_owner()`, reads `auth.uid()` and rejects anonymous Auth sessions by returning null. It has an empty search path and restricted execution. This follows [Supabase guidance for custom roles](https://supabase.com/kb/troubleshooting/permission-errors-when-granting-custom-roles-access-to-the-auth-schema-9e32e7) without granting access to the managed Auth schema.
- `anon` has no access. `authenticated` can read only its own kitchen, head and change index at the SQL level. Clients cannot read replay records, mutate tables directly or execute private operation helpers. The two [public functions](https://supabase.com/docs/guides/database/functions) run as the restricted writer. Their fixed [search path](https://www.postgresql.org/docs/current/sql-createfunction.html) uses `pg_catalog`, the private schema and `pg_temp` last. The owner comes exclusively from Auth.
- `recipe_getter_writer` is a non-login role without table ownership or RLS bypass. Only trusted server code should use it. The policies check old rows on reads and deletes, proposed rows on inserts and both on updates. Column grants exclude ownership and primary keys. Immutable records have no update policy. Never grant the writer role to clients.
- Keep private keys out of the app. Session claims must come from Supabase's verified request context. Never accept an owner ID from a request body or expose an endpoint that sets claims or runs arbitrary SQL.

## Local integration tests

Use a disposable **local** environment. [kitchen.sql](../tests/postgres/kitchen.sql) creates two synthetic Auth rows and exercises actual grants, policies, constraints, triggers, receipt retries, stale edits, atomic rollback, account deletion and tombstones. It switches roles and simulates JWT claims. The transaction rolls back. This tests SQL authorization independently of JWT verification, email, network requests and PostgREST.

### Local Supabase

With Docker running and the CLI initialized, start a fresh local stack with `supabase start`. Keep its credential output private. For an existing local stack apply pending migrations with `supabase migration up --local`. Use the local database port from the project configuration (default 54322).

```sh
psql -X -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f tests/postgres/kitchen.sql -f tests/postgres/sync.sql
```

### Standalone PostgreSQL

If Supabase is unavailable, use a new UTF-8 cluster with PostgreSQL binaries on PATH. [standalone-auth.sql](../tests/postgres/standalone-auth.sql) supplies only the missing roles, Auth user table and claim functions. **Never run it on Supabase or an existing cluster.** This example uses a private Unix socket with TCP disabled.

```sh
(
  set -eu
  dir=$(mktemp -d)
  initdb -D "$dir/db" -U postgres --encoding=UTF8 --locale=C --auth-local=trust --auth-host=reject
  pg_ctl -D "$dir/db" -l "$dir/server.log" -o "-k $dir -p 55477 -c listen_addresses='' -c unix_socket_permissions=0700" -w start
  trap 'pg_ctl -D "$dir/db" -m fast -w stop' EXIT
  psql -X -h "$dir" -p 55477 -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -f tests/postgres/standalone-auth.sql \
    -f supabase/migrations/20261225000100_kitchen_schema.sql \
    -f supabase/migrations/20261225000200_operations_and_rls.sql \
    -f supabase/migrations/20261226000100_kitchen_sync.sql \
    -f supabase/migrations/20261226000200_deferred_receipt_check.sql \
    -f tests/postgres/kitchen.sql -f tests/postgres/sync.sql
)
```

The SQL results should report successful kitchen and authenticated RPC checks. The [device tests](synchronization.md#automated-checks) can also run against the temporary cluster before it stops. The stopped cluster remains in the temporary directory.

## Synchronization integration

`kitchen_push` checks required write and reference keys, and `finish_operation()` compares actual writes to the declared set. `kitchen_pull` returns a consistent owner-scoped snapshot or incremental delta. See [the two-device checklist](synchronization.md#two-device-checklist).

1. Call `begin_operation(operation_id, command, payload, keys)` once per transaction. Supply v8 keys with `kind`, `key`, `action` and `expectedVersion`. The helper locks the owner's head and checks a server-computed fingerprint before checking versions. On replay, **return the saved outcome immediately**. A changed request using the same ID fails. A fresh reservation returns SQL null.
2. Check references and apply the entire operation under the lock. Version zero means no prior change. A stale version or incompatible presence fails. For cooking, verify the canonical request ID, live recipes and stock, recompute deductions and write balances, event and snapshots together. Do not trust balances supplied by a device.
3. Call `finish_operation()` before commit. Triggers record affected keys including cascades. The helper checks the write set and aggregate membership, then returns `{kind, key, version}` entries for changed keys. A deferred constraint rejects an unfinished receipt. Propagate errors so the entire operation rolls back.
4. Pull the account head, changed aggregates and tombstones since the last cursor in one consistent snapshot. Persist the cursor only after applying that snapshot locally. A push receipt acknowledges a specific queued change. It cannot advance the pull cursor.

Keep tombstones, receipts and cooking reservations for the account lifetime. The [cloud design](cloud-architecture.md) covers explicit baseline import, restore, conflict resolution, private photo transfers and device workers. Never auto-import a guest kitchen or replay historical deductions during restore.
