# Sprint 4 device checklist

Run on iOS and Android when available. Record the device, OS, build and any steps that fail. Use a test kitchen or unique temporary names. Leave existing recipes, stock and staple settings intact. New ingredient names remain in the shared catalogue after removing stock or a staple.

## Start and navigate

- [ ] Use the Node version in `.nvmrc`. Run `npm start`, then load the app on the phone. For an offline cold start, use an installed build with its JavaScript bundle included.
- [ ] Confirm Home, My Kitchen and Recipes are the only tabs. Check that previous recipes and categories still open. In My Kitchen, verify the count matches the tracked entries. With no stock, check the invitation to add ingredients.
- [ ] Open Pantry Staples. Confirm there are no bottom tabs on this screen. Note the current state of salt and cumin. Go back to My Kitchen without changing anything.

## Add, edit and search

- [ ] In Recipes, make a temporary recipe called “Test porridge” in Base with 50 g of “test oats”. Return to My Kitchen. Tap Add Ingredient and check the bottom tabs disappear.
- [ ] Save with a blank name. Check the inline error. Enter “oat”, select “test oats” from the suggestions and save with no quantity or unit. Check the success message, increased count and “Quantity unknown”.
- [ ] Try adding “ TEST   OATS ” again. Verify the duplicate warning. Change the name to “test milk” and select L without a quantity. Check that saving is blocked. Try a negative number, letters and multiple decimal separators by pasting them. None should save.
- [ ] Save test milk with 1.25 L. Repeat with a decimal comma while editing. Try g, kg, ml, L, count and No unit. Verify each saved selection when reopening the entry. Confirm zero displays as zero, a number without a unit stays unitless, and clearing both quantity and unit restores “Quantity unknown”.
- [ ] Edit test oats to 0.5 kg. Try renaming it to test milk. Check the warning and verify both entries survive. Rename it to “test rolled oats” instead. Check Test porridge still uses 50 g of test oats. Change the stock name back to test oats.
- [ ] Search for “ TEST   Oa ”. Confirm the filtered count, then try an unmatched name. Clear search to restore the list. Check the full count again.
- [ ] Start editing a quantity. Tap Cancel and choose Keep editing. Try Android Back or the iOS back gesture. Confirm the draft cannot silently disappear. Use Cancel and Discard to leave and verify the saved value is unchanged.

## Configure the pantry

- [ ] In Pantry Staples, check the built-in list on a fresh installation. Salt, black pepper, sugar, cooking oil, cumin, turmeric and paprika have switches and no remove actions.
- [ ] Toggle salt and cumin. Verify the switches and feedback. Go back and check the stock count and quantities are unchanged.
- [ ] Try a blank staple and “ SALT ”. Both should show errors. Use autocomplete to add test oats as a custom staple. Disable it and try to add it again. Confirm the duplicate is blocked and it remains off.
- [ ] Type “test ginger” as a new staple, press Back, choose Keep editing and save. Check it starts enabled and does not create inventory. Cancel its removal once, then confirm removal.
- [ ] Return to My Kitchen. Cancel the removal of test oats and check its amount. Then confirm removal. Check the recipe and disabled custom staple are both intact. Add test oats again using autocomplete.

## Persistence, offline use and regression

- [ ] Reload the app. Verify the inventory, disabled custom staple, changed defaults and removal of test ginger persist. Check the recipe again.
- [ ] With the app loaded, switch on airplane mode. Add, edit, search for and remove a temporary ingredient. Change a pantry switch and save a recipe edit. Check that these actions work offline.
- [ ] With an installed standalone build, force-close and reopen offline. Verify the changes persisted and removed entries stay removed. Expo Go may need Metro for a cold start.
- [ ] Check that recipe search, category filtering and ingredient autocomplete still work. Remove the custom test oats staple. Verify the stock and recipe survive. Restore the original settings for salt and cumin. Delete only the temporary inventory entries and recipe.

## Accessibility and layout

- [ ] Increase system text size and use a narrow screen. Check long names wrap, amounts are readable, and edit, switch and remove controls are easy to tap separately.
- [ ] With the keyboard open, tap suggestions, select a unit and save. Verify fields, validation messages and buttons stay reachable. Check decimal input on both platforms.
- [ ] With VoiceOver or TalkBack, verify ingredient names and amounts, unit selection, toggle states, validation and success messages, confirmation actions and Back navigation.
