# Sprint 6A physical-device checklist

Run on an iPhone and an Android phone when available. Record the OS, device and app build for any issue. Use a test kitchen or unique temporary names. Do not clear app storage or uninstall the app during the upgrade test.

On Sprint 7B builds, choose **Just Record Cooking** after **I Cooked This** for the history-only checks below.

## Upgrade and setup

- [ ] Before upgrading a version 2 kitchen, note an existing recipe, its instructions and ingredient amounts, a stock quantity, a custom category and an enabled or disabled pantry preference. Leave these records intact.
- [ ] Use the Node version from `.nvmrc` and run `npm start`. Open the project in the same app installation and fully reload it so the SQLite provider runs the new migration. Confirm the old records match your notes and the three original tabs remain.
- [ ] Open Recipes → History. Check the empty message on a new profile. Return to Recipes and check Favourites without any marked recipes.
- [ ] Create “Test rice” in Base with 100 g of “test grain” and “Test side” in Veggie Dish with 50 g of the same ingredient. Record 150 g of test grain in My Kitchen.

## Hearts and manual cooking

- [ ] Tap the heart on Test rice. Check the recipe stays on the list and the heart on its detail screen reflects the change. Return, select Favourites and test category filtering and search together.
- [ ] Unmark the favourite in details and return. Verify it disappears from Favourites. Tap All and mark it again.
- [ ] Open Test rice through Recipes and tap I Cooked This. Tap Undo within eight seconds. Check that no new entry appears in History.
- [ ] Repeat without undoing. Verify the new record contains the correct local date, time, dish and category. Check the inventory still contains exactly 150 g.
- [ ] Tap the trash icon on that history entry and cancel. Repeat and confirm. Verify the recipe, stock and favourite remain.

## Individual and complete recommendations

- [ ] On Home choose My Kitchen, Individual Dishes and Base. Find Recipes. Open and leave a card without rating it. Confirm it has neither thumb selected.
- [ ] Like Test rice, switch to dislike, then tap the selected thumb to clear it. Try several quick taps. Verify there is at most one selected thumb. Give Test rice a like and leave it selected.
- [ ] Use I Cooked This on the individual recommendation. Check History displays My Kitchen. Ensure it is still Ready after recording and its stock is unchanged.
- [ ] Switch to Quick Select. Select test grain and choose Complete Meals. Request Base and Veggie Dish only. Verify the two test dishes are grouped with a Check quantities indicator.
- [ ] Dislike the combination. Return to individual results and verify Test rice keeps its separate like. Return to the meal, change the rating and try clearing it. Save a meal rating for the restart check.
- [ ] Tap I Cooked This on the meal. Confirm one Quick Select meal entry with both dish names and category names. Verify the amount in My Kitchen remains 150 g.
- [ ] Try Surprise Me and record the displayed result. Verify the Surprise Me label and source. Open a member of a meal and record from its details. Verify that entry contains only the selected dish.
- [ ] In Recipes → History, expand Review feedback. Verify dish and meal ratings are listed separately. Change one and verify its updated state on Home.

## Sprint 7B inventory confirmation

- [ ] From My Kitchen results, preview the two-dish meal. Verify one combined 150 g line. Cancel and confirm stock and history are unchanged.
- [ ] Edit the amount to 151 g. Verify deduction is blocked. Enter 125 g, confirm and check the meal no longer qualifies. Undo within eight seconds and verify the meal returns with 150 g available.
- [ ] Deduct the full 150 g. Check the inventory entry remains at zero. Delete this event from History and verify stock stays at zero.
- [ ] Open the same meal through Quick Select. Confirm only recording and cancellation are available, including in a member's details.

## Persistence, history and accessibility

- [ ] Fully close and reopen the app. Confirm events, hearts and feedback persist. Verify the most recent events appear first.
- [ ] Rename Test side and move it to Base. Check that the old event still shows Test side and Veggie Dish. Open Review feedback and remove the old combination rating even though the two dishes now share a category.
- [ ] Delete only the renamed temporary recipe. Create another temporary recipe. Verify old events keep the original name and the new recipe has no inherited heart or rating.
- [ ] Delete the test meal event. Confirm both members disappear together from that event while separately recorded dishes remain. Check that ratings for surviving recipes do not change.
- [ ] With the app already loaded, enable airplane mode. Repeat recording, undo, favouriting and feedback changes. Test an offline cold launch using an installed build with its own bundle. Expo Go may require Metro to load the JavaScript.
- [ ] Use large system text, VoiceOver or TalkBack. Confirm dish names, hearts, selected thumbs, cooking actions, Undo and history delete confirmations are distinguishable and reachable.
- [ ] Remove temporary events, ratings, recipes and stock. Restore any original settings you changed.
