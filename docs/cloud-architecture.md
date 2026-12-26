# RecipeGetter cloud architecture

Sprint 7J · SQLite v9, optional Supabase Auth and [offline-first synchronization](synchronization.md)

## Implemented locally

The app opens the original guest kitchen or restores a previously signed-in account. [Authentication](authentication.md) is optional. A signed-in account runs a foreground worker using [private PostgreSQL tables and authenticated RPCs](supabase-database.md). [SQLite v8](database-design.md#local-synchronization-in-v8) keeps existing records as a baseline and never schedules a guest upload. The in-memory demo has no pending operations or photo transfers.

Each confirmed account uses [initializeAccountDatabase](../src/database/migrations.ts) with a separate file and a project and owner pair. Reopening requires the same binding. The binding guards against mixing profiles and assumes a trusted caller. The PostgreSQL migrations provide owner-scoped keys, RLS and private transaction helpers. Explicit guest import remains future work.

Account repository writes include the [outbox](../src/repositories/syncChanges.ts) in the same immediate transaction. Commands contain UUID references, decimal strings, original event or rating times and the affected generations. The local [queue API](../src/repositories/syncQueue.ts) leases one command at a time in sequence order. After interruption it can return the same bytes and operation ID. Acknowledgement validates the attempt and versions without advancing the pull cursor. Incoming writes use direct SQL inside [accountTransaction](../src/database/syncProfile.ts) to avoid re-enqueuing changes.

The queue currently waits behind a held, failed or conflicted head operation. That keeps later stock writes behind the cooking undo deadline. The worker pushes queued commands against their original base versions before pulling a consistent delta. A rejected command pauses the queue for review in Settings. The [implementation notes and two-device checklist](synchronization.md) describe shipped behavior. The target design below also covers future enhancements such as staged imports, photo storage and more granular scheduling.

## Recommendation

Keep SQLite as the database every screen reads and writes. Offer **Continue as guest** and **Sign in to sync**. A guest needs no network, Supabase identity or upload. One authenticated account owns one private kitchen across devices. Shared households are outside this design.

Use Supabase Auth for identity, PostgreSQL for accepted account state and private Storage for compressed JPEGs. Add a small sync worker around the existing repositories. Supabase hosts the data. RecipeGetter must implement offline queuing, reconciliation and retries. Start with foreground sync, no permanent server, subscription stream or remote inference.

```text
Screens → repositories → SQLite transaction (user data + pending operation)
                                ↕
                         account sync worker → authenticated Postgres functions
                                ↕
                      local photo copies ↔ private Storage
```

A save succeeds when the local transaction commits. Show pending changes, last successful sync, photo transfers and conflicts separately. Explain that losing the device before upload can lose pending changes. Never show “Synced” while work remains.

## Local boundaries and identity

The [account provider](../src/components/auth/AccountProvider.tsx) keeps `recipe-getter.db` as the original guest profile. Separate database files, file directories, transfer queues and in-memory caches belong to each authenticated user and Supabase project. The [demo provider](../src/demo/DemoKitchen.tsx) stays in memory with no sync worker, guest import or personal photo access.

Keep local integer keys and joins. Do not send them as identities. Generate random UUIDv4 values offline with a platform cryptographic random generator. Persist once before exposing a new record to sync. Keep operation IDs separate from entity IDs. A device ID is useful for diagnostics only.

The [v8 migration](../src/database/syncMigration.ts) follows the unchanged versions 1–7 in the [migration runner](../src/database/migrations.ts).

| Local addition | Purpose |
| --- | --- |
| Unique sync UUID on categories, ingredients, recipes, photos and cooking events | Translate remote references at the repository boundary. Backfill existing rows once. Preserve numeric IDs, foreign keys and recipe/event AUTOINCREMENT. |
| Snapshot UUIDs on cooking event members and deductions | Preserve historical identities even when the live recipe, category or ingredient disappears. Keep snapshot names. |
| Profile sync state | Bound account, protocol version, import ID and phase, last fully applied server cursor, last success and local training-data generation. |
| Entity state keyed by kind and logical key | Last acknowledged server version, local generation and deleted marker. Survives local hard deletes and cascades. |
| Ordered outbox | Local sequence, operation UUID, command, affected keys, expected versions, dependency IDs, immutable payload, retry state and next attempt. Include a unique cooking request identity. |
| Conflict inbox | Local proposal, current remote value or tombstone, blocking operation and reason. Preserve both until resolved. |
| Photo transfer state | Photo UUID, recipe UUID, local file key, expected digest, transfer direction, state and retries. Keep image bytes outside the outbox. |

Use the ingredient UUID as the logical key for stock and separately for pantry membership. Use the recipe UUID for a favourite. Identify feedback by kind plus sorted distinct recipe UUIDs, including one-category meals. Rebuild the current numeric [target key](../src/domain/personalization.ts) after translation. Aggregate children use their parent and member keys. Each immutable photo gets its own UUID.

Local IDs for categories and ingredients can be reused. Never infer historical identity from a reused number alone. For legacy snapshots use a proven live association where available, otherwise reserve a historical-only UUID and a non-colliding local mapping. Deleted recipe IDs in history must never resolve to a newly restored recipe. Allocate live and historical recipe IDs together on restore and reserve the historical range against future inserts.

## PostgreSQL layout

Use versioned SQL migrations. Mirror the [local relationships](database-design.md) in a private schema. Every account row carries `owner_id uuid` tied to Auth, including joins, sync metadata and staging data. Use composite keys and foreign keys including owner ID so a valid UUID from another account cannot be linked. Index owner plus change version, active normalized names and relationship lookups.

| Sync unit | Server representation and invariants |
| --- | --- |
| Categories and ingredients | Stable IDs, display and normalized names, unique active names per owner and kind. Preserve default category flags and disabled staples. Match normalization with shared fixtures. |
| Recipe | Recipe, complete ingredient set and optional photo reference replace atomically. At least one distinct ingredient. Preserve instructions, v7 unit checks and positive quantities. Only “As needed” and “To taste” permit null amounts. |
| Inventory and staples | One stock row per ingredient with nullable amount and unit, nonnegative known quantities, separate enabled staple flag. Zero, unknown and absent remain distinct. A stock rename that moves its key touches both keys atomically. |
| Cooking event | Immutable event UUID, request ID, source, flags, original time, dish/category snapshots and actual deductions. One deduction per event and ingredient. Snapshots survive catalogue deletion. |
| Favourites and feedback | Desired favourite state and saved time. One current rating per canonical target with complete membership and original rating time. Removing a member recipe invalidates the entire target. |
| Photo manifest | Immutable photo ID, owner, object key, digest, size and lifecycle state. Local paths and web base64 stay local. |

Transport decimal quantities as canonical decimal strings and use PostgreSQL numeric values with bounds compatible with SQLite REAL. Test round trips against [measurement arithmetic](../src/domain/measurements.ts), including repeating conversions. Keep original millisecond event and feedback times for ML. Server timestamps are for audit and deletion retention, never conflict ordering.

Add an account head with a monotonically increasing revision, a current change index keyed by owner, kind and logical key, and an operation receipt table unique on owner and operation UUID. Index entries hold the latest revision and a tombstone for removed keys. Receipts hold a server-computed payload fingerprint and compact outcome, including assigned versions. Keep a unique owner/request ID registry for cooking even after history deletion. These small records prevent old retries from recreating deleted data. Avoid storing a permanent log of recipe bodies or photos.

## Automatic synchronization

1. The repositories use the [serialized transaction helper](../src/database/connection.ts) for all mutations, including favourite changes and history deletion. They capture affected keys before cascades. Remote applies use a separate internal write path that never queues an echo. Never wait on network inside SQLite transactions.
2. Start one worker per active profile on sign-in, launch, foreground, reconnect, manual retry and shortly after a write. Check periodically while active with backoff when idle. Coordinate browser tabs with an expiring local lease. Assume mobile background execution can stop at any point.
3. Authenticate and resolve previously sent requests with unknown outcomes first. Pull changes since the committed cursor. A read function takes a consistent snapshot of the account head and latest changed aggregates through that head. Include tombstones. For household volumes return one bounded delta. If too large, use the staged snapshot path below. Never advance past unapplied rows or use device clocks, offset pagination or an independently allocated sequence as a commit cursor.
4. Apply clean changes in dependency order and deletions in reverse. Preserve dirty proposals. Save competing server versions in the conflict inbox and block dependent commands. Commit changes, conflicts and cursor together. Reapplying a revision is harmless. A failed apply rolls back the cursor too.
5. Push ready commands in local order, allowing independent work around a conflict. The write function locks the owner's head row, checks receipts **before** version checks, validates all expected revisions, references and business rules, then commits changes, index entries, head increment and receipt together. Same ID and payload returns the prior outcome. Same ID with different content is rejected. Serialize only that account's writes.
6. Acknowledge the exact local generation sent. Later edits stay queued. For successive offline edits to the same item, bind the next expected version to the predecessor's receipt before first transmission. Never silently rebase onto another device's edit. Pull again to catch concurrent changes. A push acknowledgement alone cannot advance the pull cursor.

A lost response leads to retry with identical bytes and ID. Retry network failures, rate limits and transient server errors with capped exponential backoff and jitter. Refresh expired sessions once, then pause for sign-in. Quarantine invalid data, unsupported protocol versions and authorization errors for review. Keep local data usable. Report disk-full and quota failures explicitly. Do not clear the queue to repair sync.

### Conflict rules

| Situation | Resolution |
| --- | --- |
| Different records or identical desired states | Apply independently or acknowledge the existing state. |
| Same recipe edited twice | Treat ingredients, photo and recipe as one version. Offer **Keep mine**, **Use synced recipe** or **Save as copy** with a fresh UUID. Avoid field merges that mix instructions and amounts. |
| Edit against deletion | Tombstone prevents resurrection. Retain the draft for explicit recovery as a new item. Reject deleting a category or ingredient still in use. |
| Duplicate normalized catalogue names | Link to an existing item only after confirming equivalence. Rewrite dependent pending references before first send, or rename. Never sum two stock balances automatically. |
| Stock or staple conflict | Show both amounts, units or settings. Require review against the current version. Never average, clamp or infer a mass-to-volume conversion. |
| Favourite or rating conflict | Send explicit desired state, never a toggle. On stale divergence use the accepted server value and offer reapplying the local choice. Preserve original rating time on retries. |
| History | Distinct cooking IDs append independently. Deletion removes history and related training evidence only. |

A resolution is a new command against the reviewed version. Keep tombstones and compact receipts for the account lifetime initially. If retention later requires pruning, publish a minimum cursor and force older devices through full reconciliation with pending work preserved. Never discard cooking replay protection while old requests can return.

## Cooking and undo

Preserve [local confirmation](../src/repositories/cookingHistory.ts), [stock revalidation](../src/repositories/deductions.ts) and [meal aggregation](../src/domain/deductions.ts). The local cooking request registry retains IDs through undo and history deletion. The trigger-generated stock revision is local to one SQLite file. The outbox records the last acknowledged server version separately.

- One explicit confirmation creates one event UUID and durable request ID. Atomically queue **one cook command** with snapshots, actual included amounts, stock identities, expected recipe and inventory versions, units and before/after balances. Never queue separate stock edits for those same changes. Record-only and Quick Select commands contain no deductions. Reject deductions for Quick Select on the server too.
- Hold the command and dependent stock writes locally through the existing eight-second undo window. Undo uses the current local time and revision guards. On success restore exact prior balances, remove the event and cancel the unsent command atomically. Serialize release with undo and persist the deadline across restart. Once released, forbid local cancellation. A lost acknowledgement requires checking the receipt. Older history deletion never reverses stock.
- On the server validate all touched rows under the account lock. Recompute the effect of confirmed usage, respecting edited amounts, compatible units, combined ingredients and saved stock units. Reject negative balances, duplicate ingredient deductions, missing or unknown stock and unspecified usage. A measured line shared with a flexible line contributes only its measured amount. Insert the event, deductions, balances and receipt in one transaction or none. Preserve the actual resulting balances for restore.
- If stock or recipes changed, retain the local event and proposed changes in review. Block dependent stock edits. Reconcile the provisional balances against authoritative stock before retrying. Offer a fresh preview or **Just Record Cooking**. Only supersede a definitively rejected command. Reuse the logical event identity, issue a new operation ID and enforce one accepted cook per request/event. Restore and remote pulls install resulting balances directly.

For example, two offline phones each see three onions and cook with two. The first accepted command leaves one. The second conflicts and requires review. Retrying the first after a timeout returns its receipt and still leaves one. Two independently entered reports of the same real-world meal cannot reliably be detected by matching timestamps.

## Private photography

Keep the [current local workflow](../src/repositories/photos.ts) with native app-owned files, SQLite JPEGs on web and in-memory demo images. Only sync the resized JPEG. Strip metadata and validate size, format and dimensions. Never upload the original library file or store a public URL.

Use a [private bucket](https://supabase.com/docs/guides/storage/buckets/fundamentals) with immutable paths `<owner UUID>/<recipe UUID>/<photo UUID>.jpg`. Reserve a pending manifest, upload without overwrite, verify the object and then attach its ID in the version-checked recipe command. Retry an interrupted upload against the same reservation, checking the existing content before accepting a duplicate. Keep the previous reference until commit. A failed transfer leaves the local recipe usable and marked pending.

Download authenticated copies into the correct profile, verify before switching local references and show category icons if unavailable. Prioritize visible photos, then cache the remainder for offline use. Never delete files pinned by a draft, queued command or conflict. Storage and Postgres cannot commit together. A scheduled maintenance function can mark unreferenced, expired reservations as retiring under lock, prevent reattachment, then delete through the [Storage API](https://supabase.com/docs/guides/storage/management/delete-objects). Retry cleanup failures. Database [backups omit object bytes](https://supabase.com/docs/guides/platform/backups), so test separate photo recovery before promising backup protection.

## Authentication and isolation

Start with verified email accounts and password recovery. Require connectivity for initial sign-in, recovery and switching to an uncached account. Do not gate local startup on token refresh. A previously unlocked profile can work offline under device protection. Remote revocation cannot instantly lock a disconnected copy.

- Use a client [publishable key](https://supabase.com/docs/guides/getting-started/api-keys) and the active user's JWT over TLS. Never ship a secret or service-role key. Store native [session credentials](https://supabase.com/docs/guides/auth/sessions) in platform-protected credential storage. Use one refresh coordinator. On web limit script sources, avoid third-party scripts and explain persistent browser data on shared machines. A browser profile and ordinary SQLite files are not encrypted account vaults.
- On sign-out stop workers, invalidate outstanding callbacks, close databases, clear credentials, previews and models, and lock the profile. Warn about pending changes before offering local removal. Never upload another user's queue. Verify the profile binding again before applying each response. Explicit account deletion must also purge private objects, metadata and local copies on connected devices.
- Enable [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) on every account table. Deny anonymous access. For owner reads and deletes use `USING (owner_id = (select auth.uid()))`. For inserts use the equivalent `WITH CHECK`, and for updates require both. Derive ownership from the session. Apply the same constraints to child rows, receipts, imports and tombstones.
- Prevent clients bypassing receipts or editing account revisions. Revoke direct table writes and default public function execution. Expose only narrow authenticated [database functions](https://supabase.com/docs/guides/database/functions). Where elevated execution is required, use a dedicated non-owner role without RLS bypass, policies applicable to that role, fixed empty search path, qualified names and explicit non-null caller checks. Keep privileged helpers outside exposed schemas. Test actual grants and RLS together.
- On [Storage objects](https://supabase.com/docs/guides/storage/security/access-control) require the exact bucket, authenticated owner path and matching manifest for reads and reserved inserts. Deny client overwrites, cross-owner listing and direct deletion. Restrict file size and MIME types. Log operation IDs and error codes only. Exclude tokens, photos, recipe text and feedback from logs.

## First upload and cross-device restoration

1. Offer an explicit choice after sign-in. Show the destination account and counts including photos, history and feedback. Never silently claim guest data. For an existing remote kitchen default to restoring it separately. Defer combining populated kitchens to an explicit reviewed import.
2. For an empty account, make a consistent SQLite backup using a supported snapshot mechanism and copy referenced app-owned photos into the new profile. Check free space, integrity, foreign keys and counts. Keep the guest original independent. Capture a baseline and queue later edits separately. Do not copy a live database file without its pending writes.
3. Claim initialization under the account lock. A second device waits or restores the completed account. Stage resumable batches under one import UUID with stable IDs and checksums. Import parents, recipes, current stock and staples, snapshots, favourites, feedback and photo manifests. Preserve existing request IDs and assign stable import identities to older events. **Import history as facts. Never replay deductions against current stock.** Avoid reseeding defaults on another device.
4. Validate membership, counts, balances, timestamps, references and photo digests. Identify missing files explicitly. Publish the validated baseline atomically, save the cursor and resume queued edits. A failed or abandoned import stays invisible and can resume or be discarded without changing the guest original. After a lost publish response query the import receipt.
5. On another device, authenticate and obtain an owner-scoped consistent snapshot and its head revision. For larger accounts materialize a temporary immutable export at one revision and page by key. Build a fresh staging database with the current schema, replace its initial seeds, translate IDs, verify relationships and switch the profile pointer only after validation. Resume deltas from that revision. Download photos separately with progress.
6. For repair on an existing device, retain the previous database, pending operations and pinned files until reconciliation succeeds. Resolve ambiguous receipts before replaying unsent proposals. Never replace dirty local state with a blank or partial download. Sync propagates deletions, so it cannot substitute for independent backups.

## Recommendations and ML

Keep eligibility, Surprise Me, scoring and [evaluation](machine-learning-model.md) on device. Sync current feedback, favourites and retained history only as user data. Do not upload model weights, training vectors, predictions or fabricated labels.

After a committed apply, notify mounted screens once. Refresh inventory and recipe eligibility independently of ML. On changed history, feedback, undo, history removal or cascaded rating deletion, increment a profile generation and invalidate stale predictions. Read a consistent local dataset and reuse the [existing ranker](../src/domain/ml/ranking.ts) to refit only changed dish or meal examples on the next ranked request. Discard late results for another generation or account. A photo or stock update alone must not retrain. Preserve strict event-before-rating cutoffs, cold-start ranking and failure fallback. Device clock skew can affect chronology even after convergence. Never substitute upload time for cooking time.

## Delivery and cost controls

| Phase | Deliverable and release gate |
| --- | --- |
| 1. Local groundwork | Sprint 7G adds SQLite v8 and file-based tests for upgrades, deleted IDs, photos, flexible amounts, legacy events, queue atomicity, rollback and isolation. Device upgrade and restart rehearsals remain. |
| 2. Auth and cloud contract | Build isolated test accounts, grants, RLS, private storage and command receipts. Test cross-account reads, forged ownership, foreign keys, storage paths, revoked sessions and direct write denial. |
| 3. Import and restore | Round-trip a populated kitchen to a second device. Interrupt every stage, retry publication and compare records, balances and image digests. Test simultaneous first login. |
| 4. Incremental sync | Exercise offline CRUD, name conflicts, delete versus edit, reordered responses, duplicate delivery, multi-tab races, token expiry, quota errors and interrupted photo replacements. |
| 5. Cooking and personalization | Simulate two offline cooks, lost acknowledgements, undo boundaries, record-only, Quick Select, stale previews and history deletion. Verify stock convergence, ML invalidation, chronological evaluation and fallback. |
| 6. Opt-in pilot | Enable only after all mutation types pass. Test native and web offline restarts, account switching and backup recovery. Provide a switch to pause sync without disabling local writes. |

Use one Supabase project per necessary environment. Start with small indexed deltas, bounded batches, compressed photos, authenticated local caching and one periodic cleanup job. Track database growth, object storage, download traffic, auth email delivery and failed retries before adding infrastructure. The main trade-offs are custom sync testing, brief foreground sync delays, retained replay metadata and manual conflict review. Reconsider managed sync or Realtime wake-ups only if household-scale measurements justify the ongoing cost and complexity.
