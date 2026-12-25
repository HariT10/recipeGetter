# Recommendation engine

Home answers two questions using the cook’s saved recipes. Which dishes work on their own? Which dishes can be cooked together with the stock on hand?

A rice bowl needs 150 g of rice and a side needs 0.15 kg. With 200 g in My Kitchen, either dish is ready alone. Together they need 300 g. The meal appears under **Near matches** with a **100 g** shortfall. At 300 g it is ready, provided every other requirement is verified.

## Data flow

| Code | Responsibility |
| --- | --- |
| [Recipe repository](../src/repositories/recipes.ts) | Read saved recipes and ingredient lines in one ordered join. Omit cooking instructions until a recipe opens. |
| [Home data hook](../src/hooks/useHomeData.ts) | Load categories, ingredient names, pantry settings and saved dishes on focus. Read inventory only in My Kitchen mode. Ignore late reads after navigating away. |
| [Ingredient matching](../src/domain/ingredientMatching.ts) | Prepare one stock lookup, normalize quantities and evaluate shared requirements. |
| [Recommendations](../src/domain/recommendations.ts) | Filter saved dishes, compose complete meals, rank results and select a surprise. |
| [Home](../src/app/(tabs)/index.tsx) | Hold temporary selections, request results and link to existing recipe details. Re-evaluate a submitted search when fresh data arrives. |

The domain modules operate on TypeScript data. They perform no I/O and do not import React, SQLite or an AI client. Searching leaves all stored data unchanged. After a [confirmed deduction or Undo](personalization-data.md#confirming-cooking), Home refreshes eligibility and preference scores.

## Matching rules

### Ingredient source

The catalogue assigns each normalized ingredient a stable ID. The engine matches IDs, so a recipe and inventory entry that share an ID refer to the same food. Names and category labels are for display.

| Source | Starting availability | Override |
| --- | --- | --- |
| My Kitchen | Enabled pantry staples with unknown quantities | Each recorded inventory entry takes precedence, including unknown quantities and explicit zero. |
| Quick Select | Enabled pantry staples with unknown quantities | Each selected ID adds presence only. Saved inventory, including zero, is ignored. |

A disabled staple supplies no default. The cook can still stock or select that ingredient. Quick selections live in Home’s memory until cleared or the screen unmounts. A fresh app launch starts with My Kitchen.

### Units and decimals

| Input | Comparison unit | Rule |
| --- | --- | --- |
| g, kg | g | Multiply kilograms by 1,000. |
| ml, L, cup, tbsp, tsp | ml | Use 1,000 ml per litre, 250 ml per cup, 15 ml per tablespoon and 5 ml per teaspoon. |
| pinch | pinch | Compare only with other pinches. |
| count, known inventory quantity without a unit | count | Compare directly with counts for the same ingredient. |
| Unknown quantity | None | Presence only. |

The database retains the original quantity and unit. For a search, the matcher expands the decimal representation of each finite stored number, finds the maximum fractional length and shifts all amounts by that many places. It uses TypeScript `bigint` for conversion, comparisons, addition and subtraction. The returned amounts are decimal strings in the comparison unit. This avoids an extra floating-point rounding error when summing 0.1 and 0.2. SQLite REAL still limits the precision of the original saved values.

Group requirements by **ingredient ID and comparison unit**. The same stock amount is compared once with the sum of all compatible requirements. When one recipe measures an ingredient in grams and another measures it in millilitres, keep both checks. No density, portion size or count-to-weight conversion is inferred.

The [deduction preview](../src/domain/deductions.ts) shares [these measurements](../src/domain/measurements.ts). It converts the remainder back to the original inventory unit before saving. A repeating fraction such as one teaspoon expressed in tablespoons is limited by SQLite REAL precision. Undo restores the saved original balance directly.

### Ingredient and result states

Apply these checks in order for every group of requirements.

| Condition | Ingredient state | What the cook sees |
| --- | --- | --- |
| No entry in the active source or defaults | `MISSING` | Ingredient name and full amount needed |
| Available with no recorded quantity | `UNKNOWN` | Amount to check |
| Recorded zero | `INSUFFICIENT` | Full requirement as the shortfall, even if the recorded zero has another unit |
| Positive quantity in a different dimension | `INCOMPATIBLE` | Required amount and the recorded comparison unit, without an invented shortfall |
| Comparable stock below total | `INSUFFICIENT` | Exact difference in the comparison unit |
| Comparable stock equal to or above total | `VERIFIED` | Verified amount in the expandable list |

| Recommendation | Rule | Eligible for Surprise Me |
| --- | --- | --- |
| `READY` | All requirements verified | Yes |
| `CHECK_QUANTITIES` | At least one unknown or incompatible amount and no known blocker | Yes |
| `NEAR_MATCH` | Any missing ingredient or known shortfall, even if other amounts are uncertain | No |

Ready results come first. For both My Kitchen and Quick Select, the [local dish or meal model](machine-learning-model.md) can sort each eligible group by descending preference after all checks. Ties and unavailable predictions preserve the standard order, which is by recipe name and ID for dishes. Home shows **Personalized** only when the order changes. Near matches stay separate, ordered by the number of missing or insufficient requirements.

## Finding dishes and meals

Individual searches evaluate each distinct saved recipe in the optional category. The dish list shows four at a time. Home preselects the three built-in categories for meals using the category flags. Custom categories are selectable. No numeric category IDs are assumed.

A meal needs one distinct dish per requested category. Deduplicate recipe IDs and category IDs before forming groups. A recipe belongs to exactly one category. If a category is empty, return its ID for an explanation and never present a partial meal.

1. Assess individual dishes. A known shortage can only stay the same or increase when adding a positive requirement. Exclude those dishes from the eligible combination search.
2. Try combinations of individually ready dishes first. Then allow dishes with unknown or incompatible quantities if more results are needed. Check the **whole meal** in both passes. The same ordered recipe IDs are evaluated only once.
3. Cycle through the largest category. In the first round, advance the other categories with it so early results vary. On later rounds, divide the round number into offsets using each other category’s length. Carry shifts forward to vary later pairings early. For a fixed largest-category choice, each offset can be recovered from the preceding offsets and the current choice. This visits every tuple once if a pass runs to completion.
4. Stop a pass after 256 candidate tuples or once eight eligible meals are found. Keep up to three near-match examples. When combined failures supply fewer than three, try an individually blocked dish alongside the best companion from each other category.

**Trade-off.** Search time and memory stay bounded as the number of possible combinations grows. A large search can miss valid combinations. Home says “No match in the meals checked” when the budget runs out without a match. Near matches are examples, and the engine makes no claim that they are the closest possible meals.

### Surprise Me

The caller supplies a function returning a number in `[0, 1)`. The engine chooses from the eligible results for the current request. All matching individual dishes participate, including those beyond the visible page. For meals the pool is the bounded shortlist. The draw is uniform over this pool when the supplied random numbers are uniform.

A reroll excludes the previous candidate if an alternative exists. A sole result may repeat. An empty pool returns `null` and retains the constraints. Home skips preference scoring, holds the random draw stable across renders and rechecks the choices on refresh. A near match is never drawn.

## Pseudocode

```text
recommend(savedRecipes, source, staples, request)
    candidates = distinct nonempty recipes matching request categories
    stock = map enabled staple IDs to unknown
    if source is Quick Select
        mark selected IDs as unknown
    otherwise
        overlay inventory amounts including zero
    normalize recipe lines and stock to a common decimal scale
    singles = assess each candidate separately
    if request is for dishes
        return rank(singles)

    groups = partition singles by requested category
    if no requested categories or any group is empty
        return no meals and the missing category IDs
    for pools in [verified dishes, all eligible dishes]
        skip empty or repeated pools
        visit at most 256 rotating combinations
            skip recipe ID sequences already checked
            store assess(combination)
            stop when eight eligible meals have been found
    supplement near-match examples with individually blocked dishes
    return rank(checked meals) with at most three near matches

assess(dishes)
    totals = sum normalized quantities by ingredient ID and dimension
    checks = compare each total with the corresponding stock entry
    if any missing or insufficient return NEAR_MATCH with checks
    if any unknown or incompatible return CHECK_QUANTITIES with checks
    return READY with checks

surprise(results, random, previous)
    pool = eligible candidates, skipping previous when possible
    if pool is empty return null
    return pool[floor(random() * size(pool))]
```

## Time and space complexity

Let **R** be the saved recipe count, **L** the number of candidate ingredient lines, **S** the source and pantry entry count, **K** the requested category count and **D** the maximum lines in one dish. Let **B** be the number of candidate visits across both passes and the extra examples. There are at most 512 pass visits and three additional distinct examples. **M** is the largest number of lines in a meal, at most K × D.

The estimates assume average constant-time map access and treat the bounded decimal width of a stored SQLite number as constant. They describe the domain computation, excluding SQLite query ordering and UI rendering.

| Stage | Time | Additional space |
| --- | --- | --- |
| Filter, normalize and evaluate dishes | O(R + L + S + K) | O(L + S + K) |
| Rank dishes or category groups | O(R log(R + 1) × D + R) worst case | O(R) |
| Generate, check and rank meal samples | O(B × (K + M) + B log(B + 1) × M) worst case | O(B × (K + M)) |
| Surprise draw over E eligible results | O(E × K) for meal keys, O(E) for dishes | O(E + K) |

The sorting bounds include counting blockers in the near-match comparator. The engine never allocates the full Cartesian product. The repository reads all saved lines once per refresh, which trades a predictable number of database reads for memory proportional to the local cookbook.

## Edge cases and verification

- Empty recipe collection offers recipe creation. A dish without ingredient lines is excluded.
- Empty inventory still allows enabled defaults. With no usable source, missing ingredients appear under near matches.
- Deselecting every meal category disables submission. A single selected category is allowed.
- Deleting a selected category on another screen pauses results until the cook submits the displayed choices again. An old search cannot silently return a smaller meal.
- A missing category and insufficient stock produce different explanations. An empty eligible pool never relaxes a filter.
- A failed read offers a retry. Changing the source or filter clears the previous result. Returning from My Kitchen or recipe details refreshes it.
- [Domain tests](../tests/recommendations.test.ts) partition ingredient and result states, check both sides of equality, compare compatible units, exercise rotation and inject deterministic random draws.
- [Home integration tests](../tests/home.test.tsx) use the iOS and Android Jest presets and real Node SQLite. They verify navigation, read failure recovery, inventory refresh, pantry changes and Quick Select isolation using SQLite’s change counter.
- Follow the [physical-device checklist](sprint-5-device-checklist.md) for native behaviour, accessibility and offline testing.
