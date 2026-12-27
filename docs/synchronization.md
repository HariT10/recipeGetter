# Offline-first kitchen sync

Sprint 7J adds automatic sync for signed-in account kitchens. SQLite remains the source for every screen. A successful local save survives restart without a network connection. Guest kitchens, demo records, images and trained models stay on the device.

## Deployment

If the first three migrations are installed, apply only [20261226000200_deferred_receipt_check.sql](../supabase/migrations/20261226000200_deferred_receipt_check.sql) in Supabase SQL Editor. Then use **Settings → Sync Now** on one device and verify the pending count, last successful sync time and other device. Leave local data and sessions intact. No Auth, Storage, Realtime or key changes are needed.

For a 7I project, install [the RPCs](../supabase/migrations/20261226000100_kitchen_sync.sql) followed by the receipt fix. See the [migration instructions and checks](supabase-database.md). Keep the private schema out of the Data API. A missing RPC leaves local edits queued.

### Signed in but unable to sync

On PostgreSQL 17 the first pull could roll back at commit when the deferred check tried to read private receipts as the signed-in client. The fourth migration runs just that check as the restricted writer, verifies the request owner and keeps RLS enabled. [PostgreSQL 18 changed the execution role for deferred triggers](https://www.postgresql.org/docs/18/release-18.html), which explains why tests on 18 alone missed the failure.

Older clients labeled every HTTP 401 or 403 as “Waiting for sign-in.” The updated client treats [PostgREST SQLSTATE 42501](https://docs.postgrest.org/en/stable/references/errors.html) as a permission problem. The SDK restores and refreshes sessions. A rejected JWT gets one renewal attempt. Development warnings show only the RPC, failure stage, HTTP status and recognized code. Check server permissions if access remains denied. Never clear the local database to resolve a server error.

## How it works

1. The [account provider](../src/components/auth/AccountProvider.tsx) mounts [one worker](../src/components/auth/SyncProvider.tsx) on the account SQLite connection, outside the temporary demo database. A profile switch aborts its requests. The transport pins the active session and the server compares the requested account to the verified caller. The worker checks the project and owner inside each SQLite transaction.
2. [SQLite v9](../src/database/cloudMigration.ts) preserves the v8 outbox and UUIDs. Because the original default rows have random local IDs, the transport maps three starter categories and seven starter ingredients to shared UUIDs. The first pull initializes those rows and the seven staple settings at revision one under the account lock. Existing account edits already have v8 commands. No other local baseline or guest data is scanned for upload.
3. [Local repositories](../src/repositories/syncChanges.ts) save changes and their outbox entries in one transaction. A save wakes the worker after 450 ms. Startup, login, foregrounding, the browser online event and **Settings → Sync Now** also trigger a pass. Native reconnection uses foreground polling and retries. An idle foreground kitchen polls every 30 seconds. No background service runs.
4. [The worker](../src/sync/worker.ts) delivers up to 50 commands in FIFO order per pass, then continues if needed. It checks the previous outcome before applying further changes by resending the same command and operation ID. A lost reply can safely retry. Expected versions include references and the previous accepted operation on that key. One transaction on the server checks versions, applies writes, records changes and saves the receipt. A successful push never advances the pull cursor.
5. After the queue drains, **kitchen_pull** returns the latest version of each changed aggregate or a deletion marker through a consistent head revision. [The importer](../src/sync/apply.ts) translates UUIDs into local integer IDs, applies related rows in dependency order and saves the cursor and last success atomically. A queued edit appearing during the request defers the apply. Recipe, inventory, category and pantry forms defer incoming changes until the user leaves the form. Direct SQL avoids re-queuing the imported rows.
6. Mounted screens refresh after an incoming change. History and feedback advance the local training generation. The existing ranker compares its training rows locally. Recipe updates retain device photos. Photo IDs, files and JPEG data stay out of the RPCs until Sprint 7K.

## Interruptions and conflicts

- Each RPC has a 25-second deadline including session lookup, refresh and any JWT retry. If a lookup finishes after cancellation, it cannot start another request. An in-flight push may have committed before a timeout, so retries reuse the original operation ID.
- A failed network request retains the operation and schedules retry with exponential backoff and jitter capped at one minute. The 60-second lease lets another worker recover an interrupted attempt. A manual retry respects leases and the eight-second cook undo window. Signing out leaves the queue in that account's database.
- The server checks a cook against live dish snapshots, quantities and compatible units. The server recomputes the balance and reserves the request and event IDs. Restoring history never deducts inventory. Deleting history never reverses stock. A lost response cannot create another deduction.
- A definitive database conflict pauses the FIFO queue and stores a cloud snapshot with the rejected local proposal. **Settings** shows the competing values. **Keep My Edit** is available for an existing updated record with unchanged references. It submits a new operation against the reviewed version. A newer competing edit triggers review again.
- **Use Cloud Version** requires confirmation. It archives the rejected command and later dependent edits in local drafts, restores the affected cloud state and preserves unrelated queued work. **View Local Drafts** shows the archived payloads for manual recovery. Recreate a deleted item with a fresh identity. Review a stale cook against current stock before confirming it again. There is no automatic stock merge.
- While a conflict, undo hold or failure blocks the head, incoming changes wait. Each pull uses a single response sized for household kitchens. Large snapshots may hit server or network limits. Resumable paging, automatic draft replay, guest import and cloud photo storage remain outside this sprint.

## Automated checks

Run `npm test`, `npm run typecheck` and `npm run lint`. [The device tests](../tests/database/cloudSync.test.node.ts) use separate SQLite databases with a mock cloud by default. [The SQL tests](../tests/postgres/sync.sql) exercise actual grants, RPCs and RLS under simulated Auth claims on a disposable local database.

To run the same device suite against PostgreSQL, use the private standalone cluster in [the database guide](supabase-database.md#standalone-postgresql). After the migrations and before the cluster stops, run the following command in that subshell.

```sh
RG_TEST_SOCKET="$dir" EXPO_NO_DOTENV=1 npm test -- --selectProjects SQLite --runTestsByPath tests/database/cloudSync.test.node.ts
```

The [test adapter](../tests/postgres/localRpc.ts) requires a local Unix socket, port 55477, disabled TCP and the standalone Auth fixture. It creates synthetic fixture rows in that disposable cluster. It exercises the SQL functions through psql. Live JWT verification, HTTP through PostgREST and platform connectivity need the manual checks below.

## Two-device checklist

Use two separate installations or browser profiles A and B, a dedicated test account and a second account for isolation. Use a development project with all four migrations. Wait for **Up to date** after each pass unless testing a delay.

- [ ] Create different guest recipes on A and B. Sign both into the same test account. Neither guest recipe appears. Starter categories and staples appear once. Check that demo edits never appear on the other device.
- [ ] On A add a category, a dish with measured and optional ingredients, instructions, a photo, a favourite, stock and a disabled staple. On B use **Sync Now**. Verify the records and original quantities. The photo remains exclusive to A.
- [ ] On B edit the dish, move a stock entry to a different ingredient and rate a recommendation. On A verify the changes, retained photo and recommendation results.
- [ ] Disconnect A. Edit the kitchen, restart the app offline and verify the edits and pending count. Reconnect and keep the app in the foreground. Verify automatic delivery on A and automatic refresh on B.
- [ ] Edit the same stock offline on both devices. Bring A online first, then B. Confirm B shows a conflict without summing amounts. Try each resolution in separate runs. Check both devices converge and archived edits remain available on B.
- [ ] On A confirm a cook with deductions, then undo immediately. B must see no event or stock change. Repeat without undo. Interrupt the connection during delivery, restart and retry. Both devices should show one event and one deduction. Delete the history entry and verify stock remains unchanged.
- [ ] Try Quick Select and record-only cooking. Check that neither changes inventory. Delete a recipe with feedback, favourites and retained cooking history. Check the other device removes the recipe and preferences while retaining historical dish names.
- [ ] Sign out with an unsent edit. Sign into the second account and confirm no records, pending work or drafts leak. Return to the first account and reconnect. Confirm its pending work resumes and the original guest kitchens still open independently.
- [ ] Reopen both devices. Confirm the last successful time survives restart and another manual pass does not add rows or repeat deductions.
