# Sprint 3 device checklist

Record the phone model, OS version and app build with any issues. Use a temporary recipe and category so that existing data stays intact. If running in Expo Go, load the current project from Metro before disconnecting from the network. Test a cold launch offline with a build that has its own JavaScript bundle.

## Navigation and first use

- [ ] Launch the app. Confirm the bottom tabs are Home, My Kitchen and Recipes in that order.
- [ ] Open Recipes. Check the My Recipes heading, search field, All chip, categories and Add Recipe button. Swipe the chip row horizontally.
- [ ] On a profile with no recipes, check the invitation to start a cookbook. Skip this step if the profile already contains recipes.
- [ ] Open Categories. The bottom tabs disappear. Verify Base, Meat Dish and Veggie Dish have no rename or delete actions.
- [ ] Try a blank category and then “ base ”. Check the inline errors. Create “Weekend test” and return to Recipes. Check the new filter appears immediately.

## Create and validate

- [ ] Open Add Recipe and press Save Recipe without filling anything in. Check that the first error is visible and that every missing field has a message.
- [ ] Name the dish “Weekend rice”, select Weekend test and enter “brown rice” with 150 g. A new name should work without a separate creation screen.
- [ ] Add another ingredient. Enter “ BROWN   RICE ” with 1 kg and save. Check that the duplicate is identified and the first row is intact.
- [ ] Change the second name to “sal” and tap the salt suggestion. Try zero, a blank and a negative quantity if the keyboard allows it. Confirm invalid amounts block saving. Set the amount to 0.5 g.
- [ ] Add and remove an extra row. Check that the remaining values stay with their ingredients. Check the unit choices include g, kg, ml, L and count.
- [ ] Add enough rows to scroll. Focus a lower name, quantity and the instructions in turn. Check the keyboard and Save button leave the focused text visible. Remove the extra rows.
- [ ] Enter two lines of instructions. Tap Cancel and choose Keep editing. Confirm the entire draft is intact, then save.
- [ ] Check the details show the category and both amounts. Expand and collapse How to Make. Go back and check the card shows two ingredients.

## Find, change and protect data

- [ ] Search for “WEEKEND”. Select a different category, check the no-match message, then choose All. Confirm the search still applies. Try a nonsense query and tap Clear filters.
- [ ] Open the recipe and tap Edit. Change its name, then try the system Back action on Android or the back swipe on iOS. Verify the draft cannot silently disappear. Use Cancel and Discard if the gesture is blocked. Confirm the saved name is unchanged.
- [ ] Open Categories, rename Weekend test to “Weekend meals” and try to delete it. Check the explanation about moving the assigned recipe. Return and verify the card and filter reflect the rename.
- [ ] Edit the recipe, change the rice amount to 200 g, move it to Base and remove the instructions. Save and confirm the details refresh, How to Make disappears and the Base filter includes it.
- [ ] Delete the now-unused Weekend meals category. First cancel, then confirm. Verify it disappears from the filters and the recipe survives.
- [ ] Close and reopen the app. Verify the updated recipe persists. With the app loaded, disconnect the network and repeat a small edit.
- [ ] Delete only the temporary recipe. First cancel and check it remains. Then confirm and verify it disappears from search and the list.

## Accessibility and layout

- [ ] Increase the device’s text size. Check that headings, category chips, ingredient rows and buttons remain readable and reachable on a narrow screen.
- [ ] With VoiceOver or TalkBack, check selected chips, card summaries, numbered ingredient inputs, units, remove buttons, validation messages and the How to Make disclosure.
- [ ] Check search and form input with the keyboard open, including the decimal keypad. Verify taps on autocomplete suggestions and Save work without an extra dismissal tap.
