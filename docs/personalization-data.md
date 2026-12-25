# Local cooking history and feedback

Sprint 6A brings cooking history and favourites forward from the longer-term [SRS](requirements.md). Sprint 7B adds optional inventory updates. The [recommendation engine](recommendation-engine.md) uses local history and explicit ratings to order eligible results. All processing stays on the device.

## Confirming cooking

**I Cooked This** opens a preview. **Cancel** changes nothing. **Just Record Cooking** creates one event and leaves stock alone. Quick Select offers only those two actions, including when opening a recipe from a quick result.

For My Kitchen and saved recipes, **Edit Amounts Used** accepts positive decimals in the displayed unit. **Skip** excludes an ingredient. Compatible amounts for a meal are combined before comparison. Missing, unknown and incompatible quantities are skipped with an explanation, including unmeasured pantry staples. A shortage must be edited or skipped. **Deduct Ingredients** applies the reviewed changes and retains zero balances in the original stock units.

**Undo** is available for eight seconds on the recording screen, even if the dish or meal stops matching. It restores the exact previous balances and removes the event in one transaction. If any affected entry has been edited, removed or replaced, Undo leaves the whole event and inventory intact. Unrelated changes remain untouched. Deleting an entry in History never restores stock.

## Data collection

| Action | Data retained | How to reverse it |
| --- | --- | --- |
| Confirm cooking in a saved recipe | One dish event with its original ID, name, category ID and category name | Undo within eight seconds |
| Confirm cooking on a recommendation | One event for the entire card, including all members of a meal, the active source and whether Surprise Me supplied it | Undo the whole event within eight seconds |
| Tap a heart | One current favourite per recipe and the time it was marked | Tap the heart again |
| Tap a thumb | One current like or dislike for the dish or exact meal, with the latest change time | Tap the opposite thumb to replace it, or the selected thumb to remove it |

The recipe detail screen records only the dish on screen, even if opened from a meal. It retains the originating source and Surprise Me flag. A direct cookbook action uses `recipe`. Recommendations use `kitchen` or `quick`. Quick Select ingredient choices stay in memory. An event stores the source label only.

Each event records the category of each cooked dish. The `category_filtered` flag distinguishes an individual filtered search from All or a direct cookbook entry. Meals always have a selected category for each member. An individual action opened from a meal records the category of that dish, without attributing the other dishes to the event.

Viewing, searching, dismissing or ignoring recommendations creates no event or rating. Only an explicit thumbs-down is a negative label. A favourite and a rating are independent. Logging a dish makes no assertion about whether the cook liked it.

All stored times are integer milliseconds since the Unix epoch, using the device clock. History uses local time for display and orders events newest first, with event ID breaking timestamp ties.

## Database relationships

[Migration 3](../src/database/personalizationMigration.ts) runs inside the existing versioned migration transaction. It copies recipes and ingredient lines into replacement tables with the same IDs, quantities, instructions, constraints and indexes. The recipe primary key now uses SQLite AUTOINCREMENT. An automatically assigned ID can no longer reuse that of a deleted recipe recorded in history. This also applies to event IDs, so an old Undo cannot remove a later event. The migration checks foreign keys before the transaction commits. A failed upgrade rolls back the copied data, schema changes and version number together.

```mermaid
erDiagram
    cooking_events ||--|{ cooking_event_recipes : contains
    cooking_events ||--o{ cooking_deductions : updates
    recipes ||--o| favourite_recipes : marked
    recipes ||--o{ feedback_recipes : participates
    recommendation_feedback ||--|{ feedback_recipes : targets

    cooking_events {
        INTEGER id PK
        TEXT request_id UK
        INTEGER cooked_at
        TEXT kind
        TEXT source
        INTEGER surprise
        INTEGER category_filtered
    }
    cooking_deductions {
        INTEGER event_id PK, FK
        INTEGER ingredient_id PK
        TEXT used_amount
        TEXT used_unit
        TEXT stock_unit
        REAL quantity_before
        REAL quantity_after
        TEXT stock_revision
    }
    cooking_event_recipes {
        INTEGER event_id PK,FK
        INTEGER recipe_id PK
        TEXT recipe_name
        INTEGER category_id
        TEXT category_name
    }
    recipes {
        INTEGER id PK
    }
    favourite_recipes {
        INTEGER recipe_id PK,FK
        INTEGER created_at
    }
    recommendation_feedback {
        TEXT target_key PK
        TEXT rating
        INTEGER updated_at
    }
    feedback_recipes {
        TEXT target_key PK,FK
        INTEGER recipe_id PK,FK
    }
```

- **Events.** The event ID determines time, kind, source and flags. The [history repository](../src/repositories/cookingHistory.ts) takes each snapshot directly from the current recipe and category in the same transaction as the event. A missing member aborts the entire write. The event and recipe ID together determine one snapshot. A unique event and category pair enforces one dish per meal category.
- **Snapshots.** Historical recipe and category IDs are values at the time of cooking. Their names may differ between events. They intentionally have no foreign key to a mutable catalogue row. Editing or deleting a recipe or category leaves history intact. Deleting an event cascades to its snapshots.
- **Favourites.** Membership in the favourite table represents the current state. The recipe foreign key is also the primary key. Repeating the same save is harmless. Deleting the recipe clears the heart.
- **Ratings.** A canonical key identifies one subject. For example, `meal:2,10` refers to the same combination in either order. `dish:2` and `meal:2` remain distinct. [Target validation](../src/domain/personalization.ts) requires positive, distinct recipe IDs and exactly one member for a dish. The key enforces uniqueness. Normalized membership rows provide the recipe foreign keys and support joins without parsing an ID list.
- **Feedback changes.** The [preference repository](../src/repositories/preferences.ts) stores the rating and membership atomically. Saving an unchanged value keeps its timestamp. Removing feedback deletes all membership rows. A recipe deletion trigger removes every rating that included the deleted recipe, preventing a meal rating from being transferred to its remaining members. Renames retain ratings. Recipes → History → Review feedback lets the cook revise or remove a rating even when a combination no longer appears on Home.

## Feature definitions

Call [getTrainingData(db, now)](../src/repositories/trainingData.ts) for one current snapshot. The optional time is a reference for recency calculations. It does not reconstruct the database as it was on that date. [buildTrainingData](../src/domain/trainingData.ts) is a pure calculation over plain typed inputs and can be tested independently of React Native and SQLite.

For labelled examples, use the [Sprint 6B feature extractor and datasets](feature-engineering.md). They count only events before each rating and omit favourite status because earlier heart changes cannot be recovered.

| Output | Definition |
| --- | --- |
| `recipes[].timesCooked` | Count of retained events containing that recipe ID. A meal contributes once to each member. |
| `recipes[].lastCookedAt` | Greatest retained cooking timestamp for the recipe, or null. |
| `recipes[].daysSinceLastCooked` | Completed 24-hour intervals since the latest event. Negative differences from clock changes clamp to zero. Never-cooked dishes have null recency. |
| `recipes[].isSaved` | True for current recipes. Historical IDs still in events remain visible with false after recipe deletion. Use only saved IDs as candidates. |
| `recipes[].favourite` | Current membership in the favourite table. An unmarked heart is neutral. |
| `recipes[].rating` | Current individual like, dislike or null. A meal vote never changes this value. |
| `positiveFeedback`, `negativeFeedback` | Explicit current ratings for both subject types, including their member IDs and timestamps. |
| `pairs` | For each unordered pair in a recorded meal, the number of retained events containing both IDs. Each pair is emitted once per event, smaller ID first. |
| `meals` | Frequency and most recent cooking time for each exact unordered meal membership. A one-category meal contributes a meal but no pairs. |
| `mealFeedback` | Current meal ratings, including combinations never marked as cooked. |

For example, cooking A+B twice and A+B+C once gives A and B three cooks apiece, C one cook and the A+B pair three appearances. The exact two-dish meal has frequency two. Logging A and B independently on the same day never creates a pair.

The feature calculation reads retained records on demand. There are no cached counters or hidden training copies. Removing a cooking event changes the next calculation immediately, including recency, pairs and exact meal frequencies. Clearing a rating removes its label. Deleting history leaves separately chosen favourites and ratings intact.

## Privacy and limitations

- Data stays in the app’s local SQLite database. The feature adds no analytics, uploads, external identifiers, subscription or account. Anyone able to use the same local profile can see its history.
- Dish names, meal patterns and times may reveal sensitive household habits. The app has no separate database encryption or cloud backup feature. Device security and operating-system backups are outside this feature. Logical deletion is not a guarantee of secure erasure from the device or earlier backups.
- Deleting a recipe retains its historic names. Remove the corresponding events from History to remove those snapshots. Old ingredient amounts, instructions and recipe revisions are not stored.
- Events are self-reported. The app cannot distinguish an unrecorded meal from one that was never cooked. Each deliberate new submission is a separate cooking event. Feedback is current state, so earlier ratings cannot be reconstructed after a change.
- Source and category data describe logged cooking. There is no impression log or historical feature store. The device clock can be wrong. All IDs are local to one kitchen.

## Model integration

The [local models](machine-learning-model.md) use only retained examples. Removing feedback or cooking history updates the next ranking. Favourites remain separate.

See the [device checklist](sprint-6a-device-checklist.md), [SQLite tests](../tests/database/personalization.test.node.ts), [domain tests](../tests/trainingData.test.ts) and [screen tests](../tests/personalization.test.tsx).
