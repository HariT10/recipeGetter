# Feature engineering for local recommendations

Feature engineering turns a cooking log into a fixed list of numbers that describes a candidate at a particular time. A training example pairs that list with a label supplied by the cook. At prediction time the same calculation produces the list without a label.

Sprint 6B prepares two datasets on demand, one for dishes and one for complete meals. All calculations run offline in TypeScript. The [recommendation engine](recommendation-engine.md) determines eligibility before applying preference scores.

## Training labels and time boundaries

The [Sprint 6A schema](personalization-data.md) retains one current rating per target. A thumbs-up (`like`) gives **1** and a thumbs-down (`dislike`) gives **0**. Cooking, favouriting, viewing or ignoring a recommendation creates no example. A meal rating never labels its members. A one-category meal and a dish with the same ID are separate targets.

The caller supplies a reference time `R` in integer Unix milliseconds. For each retained rating with `updatedAt <= R`, use its own `updatedAt` as the cutoff `t`. Only retained events with **`cookedAt < t`** contribute to that example. Ties are excluded because the device cannot establish which action came first within one millisecond.

For example, a dish liked on day 3 and cooked on day 4 has zero prior cooks in the day 3 example. If the cook changes the rating to dislike on day 5, the replacement example includes the day 4 cook. Asking for day 3 after the edit returns no rating for that dish. The previous label no longer exists.

- Saving the same rating preserves its timestamp. Clearing the rating drops the entire example.
- Undoing or deleting a cook removes its contributions to all subsequent builds, including pair counts and recency. Independently supplied ratings remain.
- Deleting a recipe clears ratings for that recipe and combinations containing it. Historical events still count for surviving members. Newly created recipes have distinct IDs.

## Feature definitions and order

The [feature schemas](../src/domain/ml/features.ts) specify the version, column names and tuple order. Positions below start at zero. A change to meaning, scaling or order requires a new version.

Let `L(x) = ln(1 + x)`, computed with `Math.log1p`. This compresses large counts and day gaps while retaining zero. All counts use the strict cutoff above. For any target with a previous cook, `D = floor((t − lastCookedAt) / 86,400,000)` counts completed 24-hour intervals. The recency column is zero when the last cook is unknown. The adjacent flag distinguishes that case from a cook within the past 24 hours.

### Individual dish · `dish-v1`

Let `C(i)` count retained events containing recipe ID `i`, once per event, whether cooked alone or as part of a meal.

| Index | Column | Value |
| --- | --- | --- |
| 0 | `logCookCount` | `L(C(i))` |
| 1 | `logDaysSinceCooked` | `L(D)` for the most recent event containing the dish, or 0 if unavailable |
| 2 | `everCooked` | 1 if `C(i) > 0`, otherwise 0 |

### Complete meal · `meal-v1`

For a set `S` of `k` distinct recipes, let `P(i,j)` count meal events containing both IDs, including larger meals. Let `E(S)` count meal events whose membership is exactly `S`, in any order. Two separate dish events cannot form a pair. There are `p = k(k − 1) / 2` unordered pairs.

| Index | Column | Value |
| --- | --- | --- |
| 0 | `logMeanComponentCount` | `L(Σ C(i) / k)` over all members |
| 1 | `logMeanPairCount` | `L(Σ P(i,j) / p)` over all unordered pairs, or 0 when `k = 1` |
| 2 | `logExactMealCount` | `L(E(S))` |
| 3 | `logDaysSinceExactMeal` | `L(D)` for the latest exact meal, or 0 if unavailable |
| 4 | `everCookedExactMeal` | 1 if `E(S) > 0`, otherwise 0 |
| 5 | `dishCount` | `k` in dishes |

Means include unseen members and pairs with count zero. Averaging before applying the log makes the counts comparable across meal sizes. Size stays available as its own raw feature. Empty meals, repeated IDs and invalid recipe IDs are rejected. The single-member rule avoids dividing by zero. Invalid timestamps and negative or non-finite inputs to the log transform are rejected before a vector can be returned.

## Worked example

Evaluate at the start of day 10. All four events occurred at the start of their respective days.

| Day | Logged event |
| --- | --- |
| 1 | Dish A |
| 4 | Meal A + B |
| 6 | Meal A + B + C |
| 8 | Dish A |

A has four cooks and was last cooked two days ago. Its vector is `[ln(5), ln(3), 1]`, approximately **[1.609438, 1.098612, 1]**.

For A + B the mean component count is `(4 + 2) / 2 = 3`. The pair occurred twice, but the exact meal occurred only on day 4, six days ago. The meal vector is `[ln(4), ln(3), ln(2), ln(7), 1, 2]`, approximately **[1.386294, 1.098612, 0.693147, 1.945910, 1, 2]**.

The [domain tests](../tests/mlFeatures.test.ts) compare both vectors against hand-calculated values. The [SQLite tests](../tests/database/mlDatasets.test.node.ts) exercise real rating changes, deletions and agreement between training and prediction.

## Training versus inference

- [`createFeatureExtractor(history)`](../src/domain/ml/features.ts) sorts a copy of the events and indexes timestamps by recipe, unordered pair and exact meal. A binary search finds the count and last event strictly before each cutoff. The extractor reads no preferences, ratings, database or system clock.
- [`buildTrainingDatasets({ history, feedback, referenceTime, minimumExamples })`](../src/domain/ml/datasets.ts) applies the extractor to current ratings. Each dataset supplies its schema, examples and readiness. Rows are ordered by rating time, then canonical target key. Each example has `features`, `label`, sorted `recipeIds` and `ratedAt`. Only the feature tuple is model input.
- [`getTrainingDatasets(db, referenceTime, minimumExamples?)`](../src/repositories/mlDatasets.ts) reads the retained SQLite rows and builds both datasets in memory. For prediction, call `await getPredictionFeatures(db)` and use `.dish(id, predictionTime)` or `.meal(ids, predictionTime)` on the returned extractor. Rebuild after history changes. No feature copies or fitted parameters are stored on disk.

### Leakage prevention and limitations

Using today's cooking totals for a past rating would reveal future events. The [Sprint 6A summary](../src/domain/trainingData.ts) is for current aggregates. The time-aware extractor shares its day calculation and pair enumeration but derives each count from timestamped events. Ratings, including other targets' ratings, are never inputs.

**Favourite status is excluded from training and prediction.** Removing a heart deletes the row and marking it again records only the new time. A missing heart today cannot tell us whether the dish was a favourite when rated. Adding this feature would require reliable historical changes or prospective snapshots.

The cutoff represents the rating time. The database has no record of when a suggestion was first displayed, no archive of earlier votes, and no complete recipe revision history. Changes to device time can distort ordering. Unlogged or deleted cooks are indistinguishable from absent activity. The examples reflect only targets the household chose to rate, so they may be unrepresentative.

## Cold start and readiness

An unseen dish produces `[0, 0, 0]`. One cook within 24 hours produces `[ln(2), 0, 1]`. A meal of two unseen dishes produces `[0, 0, 0, 0, 0, 2]`. An unfamiliar combination can still have known components or pairs.

Readiness is independent for each dataset. It reports total, positive and negative counts, the configured minimum, whether any feature varies across examples, a status and a boolean `ready`. The first applicable status wins.

| Status | Condition |
| --- | --- |
| `no_feedback` | No retained labels by the reference time |
| `only_positive` or `only_negative` | Just one class is represented |
| `insufficient_examples` | Both classes exist but the example count is below the minimum |
| `constant_features` | The count meets the minimum but all feature vectors are identical |
| `ready` | Both classes, enough examples and at least one varying column |

The default minimum of **10** is a configurable preliminary check. The minimum must be an integer of at least two. Readiness cannot establish model quality or class balance. Examples remain available even when the checks fail.

## Local logistic regression

See [local preference models](machine-learning-model.md) for training, prediction and chronological evaluation. Each model fits its own means and scales using only its training rows and reuses them for prediction.
