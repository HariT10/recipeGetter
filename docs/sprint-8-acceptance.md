# Sprint 8 acceptance checklist

Use a fresh browser profile and a test phone or simulator. Use a disposable development project with the existing migrations and two synthetic accounts. Keep production disconnected. Never clear an existing kitchen for a test. Record build, OS, browser, step, expected and actual results. Redact identities, private photos and callback URLs from evidence.

## Local kitchen and recommendations

- [ ] Start as Guest with no network. Verify Home, My Kitchen and Recipes have useful empty states, and an unmatched search can be cleared. Add a custom category and try a duplicate with different spacing or case.
- [ ] Create Pilaf in Base with 150 g rice and Rice side in Veggie Dish with 0.15 kg rice. Leave instructions blank on one. Save, reload, edit instructions, then cancel a second edit. Verify both choices on the discard dialog. Try removing an occupied category and a spare category. Only the spare can be removed.
- [ ] On a test recipe, cancel the picker, deny permission, then add a local photo. Replace it and discard, then replace and save. Reopen offline. Remove the photo and check the other recipe. Cancel and then confirm deletion of the test recipe. Shared ingredients must remain.
- [ ] Try a blank name, negative stock, zero recipe amount, 1/0, ½, 1 1/2 and 0,2. Invalid entries should keep the draft. Adjust stock up and down, including zero, and reopen. Verify unknown quantity stays distinct from zero. Check 1 cup against 250 ml, then try an incompatible weight.
- [ ] Stock 0.2 kg rice. Each dish fits individually. Select only the two fixture categories for a complete meal. The combined need is 300 g, short by 100 g. Raise stock to 0.4 kg and check the meal qualifies. Try a missing item, an enabled and disabled pantry staple, and Surprise Me. Quick Select must never write stock.
- [ ] Cancel cooking and compare stock and history. Confirm the meal with deductions once, tapping rapidly. Expect one event and 0.1 kg remaining. Undo within eight seconds restores 0.4 kg and removes the event. Repeat and let the window close. Removing history leaves stock unchanged. Try editing or excluding a deduction and changing stock during a preview. Stale values must not overwrite later edits.
- [ ] Favourite and unfavourite a dish. Filter favourites, change and clear ratings, and check meal feedback stays separate. A fresh kitchen must give eligible suggestions with no ratings. Use at least ten distinct rated targets per model with both labels and varied prior cooking activity for [personalization checks](machine-learning-model.md). Check that ranking never changes eligibility and that Surprise Me works with and without a trained model.

## Accounts, failures and two devices

- [ ] Save a uniquely named guest dish. Enter demo mode in a development build, make changes and exit. Guest items must be intact. Confirm that neither guest nor demo items appear in either account or the pending queue.
- [ ] Follow [authentication checks](authentication.md) with test mail. Exercise invalid credentials, unconfirmed sign-in, resend, confirmation, sign-in, restart, recovery, expired or reused links and a new password. Verify recovery cannot reset another session. Test without configuration in a separate build and confirm Guest still works.
- [ ] Sign in as account A on both devices. Verify the last successful sync advances. Change a recipe, staple, favourite and feedback. Check the other device and reverse direction with an inventory edit. Photos stay local even when recipe text changes remotely.
- [ ] Take one device offline, save edits, close and reopen. Confirm edits and pending count survive. Reconnect in the foreground. Check automatic retry and Sync Now. Wait for zero pending changes and compare both devices.
- [ ] Use a test network to delay a request beyond 25 seconds, then drop a reply after a cook reaches the server. Local editing should remain available. Retry after reconnecting and verify one event and one deduction. Sign out during a slow request. Account B must show none of A’s data, drafts, feedback or pending changes. Return to A and check recovery.
- [ ] Edit the same stock on both devices offline. Reconnect one at a time. Inspect the conflict in Settings and test Keep My Edit where offered. Repeat with Use Cloud Version. Verify both devices agree and deleted recipes stay deleted. See the [two-device details](synchronization.md).
- [ ] Run the [standalone PostgreSQL checks](supabase-database.md#standalone-postgresql) on a disposable cluster. Verify anonymous and cross-owner writes fail, rollback leaves no partial deductions, and replay returns a single receipt. Verify logs omit user data, credentials and tokens.
- [ ] At 320 × 568 and with enlarged system text, use the keyboard and VoiceOver or TalkBack. Check focus order, field labels, validation announcements, selected filters, horizontal category navigation, password visibility, Undo and confirmation controls. Reach Save with the keyboard open and return to the same screen after cancelling.

## Outstanding risk by severity

| Severity | Remaining limitation or verification gap |
| --- | --- |
| Critical / High | No unresolved defect of this severity reproduced in the local suite. Hosted authentication, mail delivery, device key storage and real device network changes still require acceptance testing. |
| Medium | An unresolved conflict pauses later changes. Large kitchens still use a single pull response. A timed-out request can finish on the server, so retries must reuse its operation ID. Existing queued entries are preserved as written. |
| Low | Foreground retry can delay convergence while a device is backgrounded. Photo transfer is deferred. Camera permissions, large text and screen-reader behavior need physical device checks. |

The Jest suite uses mocked authentication HTTP and a simulated server by default. The optional PostgreSQL run uses the actual migrations and RPCs with synthetic claims over a local socket. Neither run verifies a hosted Supabase project or mail provider. Platform exports verify bundling. They do not exercise native hardware.
