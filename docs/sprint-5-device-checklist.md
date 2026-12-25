# Sprint 5 physical-device checklist

Use an iPhone and an Android phone when available. Record the device, OS version, build, source, selected categories and any unexpected result. Use a test kitchen or distinctive temporary names. Preserve existing stock and recipes.

## Start and prepare

- [ ] With the Node version from `.nvmrc`, run `npm start` and open the app. Confirm Home opens with “What are we cooking today?” and the tabs remain Home, My Kitchen and Recipes.
- [ ] In an empty test kitchen, check the invitation to save the first recipe. Skip this check on a device with saved recipes.
- [ ] Create a temporary category called Test Side. Save the four recipes below with just the listed ingredients. Add a short instruction to each. The first three should use the **same** test rice ingredient from autocomplete.

| Recipe | Category | Ingredient | Amount |
| --- | --- | --- | --- |
| Test rice bowl | Base | test rice | 150 g |
| Test rice salad | Veggie Dish | test rice | 0.15 kg |
| Test rice cakes | Test Side | test rice | 50 g |
| Test broth | Meat Dish | test water | 0.5 L |

## Individual dishes and refresh

- [ ] With no test stock or corresponding staples, use My Kitchen, Individual Dishes and Find Recipes. Check the test recipes appear under Near matches with the missing ingredients. Use Show more if necessary.
- [ ] In My Kitchen, add 200 g of test rice and 500 ml of test water. Return to Home. Confirm results refresh without tapping Find Recipes again.
- [ ] Choose Base and find recipes again. Verify Test rice bowl is Ready and Test rice salad is filtered out. Expand the verified amount, tap the dish, expand How to Make, then go back. Choose All.
- [ ] Remove the amount and unit for test water. Check Test broth moves to Check quantities. Save 500 g instead and confirm the check explains the incompatible unit without calculating a shortage.
- [ ] Record 0.49 L of test water. Confirm a 10 ml shortage. With 0.5 L and 0.51 L, verify the recipe is Ready. Check that Ready cards appear before Check quantities when both exist.

## Combined stock regression

- [ ] With 200 g of test rice, confirm the bowl and salad are each Ready as individual dishes.
- [ ] Choose Complete Meals. Confirm Base, Meat Dish and Veggie Dish start selected. Deselect Meat Dish and tap Find Meals. The bowl and salad together must only appear under Near matches, short by **100 g** of test rice.
- [ ] Change test rice to 0.3 kg and return. The combined meal should now be Ready with one 300 g requirement. Tap both dishes in turn and verify each opens its own details.
- [ ] Deselect Veggie Dish and choose Test Side. Check a meal groups the bowl with the cakes. No dish may appear twice.
- [ ] Deselect all categories. Check the hint and disabled actions. Create a new empty category, select it with Base and request a meal. Verify it is named in the explanation and no partial meal is offered.
- [ ] Delete that empty category from Recipes. Return to Home and check for the removal notice. A Base-only meal should appear only after you submit the remaining choice again.

## Quick Select and staples

- [ ] Note the inventory values. Enable test rice as a custom pantry staple and set inventory test rice to zero. In My Kitchen mode, confirm the rice bowl is short by 150 g.
- [ ] Switch to Quick Select. With no manual selections the enabled test rice staple should put the bowl under Check quantities. Confirm test water is missing despite its saved stock.
- [ ] Turn off the test rice staple and return. Check that test rice is now missing. Search for “TEST RICE”, select it, deselect it and select it again. Select test water too. No amounts should be requested.
- [ ] Request a complete meal using the three original categories. Confirm the test meal needs quantity checks. Clear the selection and search again. Check stock and pantry settings remain untouched.

## Surprise Me, offline use and accessibility

- [ ] Select only Test Side with no selected ingredients and the test staple disabled. Tap Surprise Me. No near match may be drawn. Select test rice, try again and verify the sole dish is shown with an amount warning.
- [ ] With several eligible dishes or meals, try Surprise Me and Try Another. Confirm each respects the active source and categories, avoids an immediate repeat when alternatives exist and excludes known shortages.
- [ ] Rename a test recipe and return to Home. Verify the updated name and correct details. Delete it and confirm it no longer appears after refresh.
- [ ] Switch on airplane mode after loading the app. Repeat both sources, both search types and Surprise Me. For a cold-start test, use an installed build with its own bundle. Expo Go may need Metro to launch. Check that temporary selections clear after a full restart and saved stock remains unchanged.
- [ ] Check large system text, narrow screens, keyboard dismissal, horizontal chip scrolling, long ingredient lists and both screen readers. Verify selected states, quantity messages and dish links are understandable without relying on colour.
- [ ] Remove only the temporary recipes, categories, custom staple and inventory entries. The shared ingredient catalogue retains previously used names.
