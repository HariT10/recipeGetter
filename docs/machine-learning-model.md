# Local preference models

Sprint 6C fits two independent logistic regression models. One estimates the probability of a like for an individual dish and the other for an exact meal. Logistic regression suits this problem because the cook supplies a binary label, each model needs only a few coefficients and a training step requires a single pass through a small local dataset. A coefficient describes the direction of an association when the other inputs are held fixed.

Sprint 6D uses these models offline to [order eligible Home results](recommendation-engine.md). Scores stay internal. Surprise Me bypasses scoring.

## Inputs and training lifecycle

1. Call [`retrainPreferenceModels(db, referenceTime, options)`](../src/repositories/mlDatasets.ts) to read the currently retained cooking history and feedback. The reference time is supplied in Unix milliseconds. This operation performs no database writes.
2. The [Sprint 6B dataset builder](feature-engineering.md) includes one current rating per target through that reference time. Like gives `y = 1` and dislike gives `y = 0`. Cooking, favouriting and ignoring a result do not label it. Only retained events strictly earlier than that rating contribute to its features. Ingredient availability, recipe IDs, timestamps and the label itself are excluded from the feature vector.
3. [`trainPreferenceModels(datasets, options)`](../src/domain/ml/training.ts) fits the two models independently. Use `trainPreferenceModel(kind, datasets, options)` for just one. Each checks the schema, rows and options, recalculates readiness, fits its own scaler, starts from zeros and runs full-batch updates. Neither model uses the other model's examples or coefficients.
4. Inspect each result. A trained result includes the readiness summary and model. An unavailable result includes a reason and, where calculated, readiness. A successful fit may reach its update limit without converging. Inspect `model.metadata.converged` separately.

| Target | Schema | Inputs in order |
| --- | --- | --- |
| Dish | `dish-v1` | Log cook count, log days since cooking, ever cooked |
| Meal | `meal-v1` | Log mean component count, log mean pair count, log exact count, log days since the exact meal, ever cooked as an exact meal, dish count |

The [feature guide](feature-engineering.md) defines the fixed log transforms and recency flags. Historical favourite changes are unavailable, so both training and scoring omit hearts. A one-dish meal has its own meal label.

### Configuration

| Option | Default | Validation and meaning |
| --- | --- | --- |
| `learningRate` | 0.2 | Finite and positive. Step size η. |
| `maxIterations` | 1,000 | Integer from 1 through 10,000. Caps full-batch updates. |
| `l2` | 0.1 | Finite and nonnegative. Penalty strength λ. Zero disables the penalty. |
| `tolerance` | 0.000001 | Finite and positive. Maximum absolute gradient component at convergence. |
| `minimumExamples` | 10 | Inherits the Sprint 6B dataset minimum unless overridden. Integer of at least two. |

These are initial engineering choices for small local datasets. The minimum is a screening rule. It gives no guarantee of predictive quality.

## Mathematics

Let `n` be the number of training rows and `d` the feature count. Row `i` has features `xᵢ` and binary label `yᵢ`. All logarithms are natural. The implementation uses [stable numerical primitives](../src/domain/ml/logisticRegression.ts).

### Training-only feature scaling

For each column `j`, compute its mean and population standard deviation using only rows supplied for training.

```text
μⱼ = (1/n) Σᵢ xᵢⱼ
sⱼ = sqrt((1/n) Σᵢ (xᵢⱼ − μⱼ)²)
aⱼ = sⱼ if sⱼ > 10⁻¹², otherwise 1
uᵢⱼ = (xᵢⱼ − μⱼ) / aⱼ
```

A running mean keeps identical entries centered exactly at zero. The scale floor prevents division by zero and amplification of tiny rounding differences. Constant columns have zero gradient from the data and retain zero weight. If every deviation is at or below the floor, training stops before optimization. The model stores `means` and effective `scales` and reuses them unchanged for scoring.

Home uses all retained examples through the reference time. Evaluation fits separate models on earlier examples only.

### Dot product and sigmoid

The bias `b` is the intercept. The weighted sum of standardized inputs plus this intercept is the logit `z`. The sigmoid maps it to a score in [0, 1].

```text
w · u = Σⱼ wⱼ uⱼ
z = b + w · u
p = σ(z) = 1 / (1 + exp(−z))

q = exp(−|z|)
σ(z) = 1 / (1 + q)   for z ≥ 0
σ(z) = q / (1 + q)   for z < 0
```

Both branches exponentiate a nonpositive value. Even extremely large finite logits can be handled without overflowing the exponential. At machine precision the score may reach exactly zero or one.

### Binary cross-entropy and L2

For a single prediction the usual loss is `ℓ = −y ln(p) − (1 − y) ln(1 − p)`. Evaluating logs of rounded probabilities can fail at the endpoints. Compute the equivalent expression directly from a signed logit.

```text
m = (1 − 2y) z
ℓ(z, y) = ln(1 + exp(m))
        = max(0, m) + log1p(exp(−|m|))
J(w, b) = (1/n) Σᵢ ℓ(zᵢ, yᵢ) + (λ/2) Σⱼ wⱼ²
```

The L2 term discourages large weights on small or correlated samples. The bias remains unpenalized so the model can learn a general tendency toward one label. Initial and final loss both report the full objective `J`.

### Gradient derivation and updates

The sigmoid derivative is `dp/dz = p(1 − p)`. Applying the chain rule to cross-entropy gives the residual.

```text
dℓ/dp = −y/p + (1 − y)/(1 − p)
dℓ/dz = (dℓ/dp) p(1 − p) = p − y
∂zᵢ/∂wⱼ = uᵢⱼ                  ∂zᵢ/∂b = 1
∂J/∂wⱼ = (1/n) Σᵢ (pᵢ − yᵢ) uᵢⱼ + λwⱼ
∂J/∂b  = (1/n) Σᵢ (pᵢ − yᵢ)

wⱼ ← wⱼ − η ∂J/∂wⱼ
b  ← b  − η ∂J/∂b
```

For a like, the implementation uses `−σ(−z)` for `p − 1` to preserve small residuals near saturation. Every update uses gradients from the same complete batch and previous parameters. Initialization is `w = 0` and `b = 0`. There is no random sampling.

At initialization and after every update, stop as converged when `max(|∂J/∂b|, maxⱼ |∂J/∂wⱼ|) ≤ tolerance`. Otherwise stop at the iteration limit. Non-finite arithmetic or a loss increase greater than `10⁻¹²` in one step returns a numerical failure. A smaller learning rate can help when the step overshoots.

## Worked first update

Use two synthetic dish examples for this calculation, with the minimum lowered to two. Both dishes were cooked within the past day. The cook disliked the dish cooked once and liked the dish cooked three times.

| Row | Raw features | Standardized features | Label |
| --- | --- | --- | --- |
| A | [ln(2), 0, 1] | [−1, 0, 0] | 0 |
| B | [ln(4), 0, 1] | [1, 0, 0] | 1 |

The first column has mean `1.5 ln(2)` and deviation `0.5 ln(2)`. Both constant columns use scale 1. Zero weights and bias give two scores of 0.5 and initial loss `ln(2) ≈ 0.69314718`.

```text
First weight gradient = (0.5 × −1 + (−0.5) × 1) / 2 = −0.5
Bias gradient         = (0.5 − 0.5) / 2 = 0
With η = 0.2 and λ = 0.1, w = [0.1, 0, 0] and b = 0
p(A) = σ(−0.1) ≈ 0.47502081
p(B) = σ( 0.1) ≈ 0.52497919
J = ln(1 + exp(−0.1)) + (0.1 / 2) × 0.1² ≈ 0.64489666
```

The [model tests](../tests/preferenceModel.test.ts) verify these values. The [math tests](../tests/logisticRegression.test.ts) independently check every derivative with the central difference `[J(θ + h) − J(θ − h)] / (2h)`, varying one parameter at a time with `h = 10⁻⁵`. These tests verify arithmetic. They cannot establish real-world accuracy.

## Prediction, serialization and deletion

1. Obtain a fresh extractor from `getPredictionFeatures(db)` or use the pure `createFeatureExtractor(history)`. Call `.dish(id, predictionTime)` or `.meal(ids, predictionTime)`.
2. Supply the extractor's schema version and raw vector to [`predictPreference(model, schemaVersion, features)`](../src/domain/ml/preferenceModel.ts). It validates the model, version, dimensions and feature values, applies the stored scaling and returns the sigmoid score. It cannot grant ingredient eligibility.
3. `serializeModel` and `deserializeModel` support JSON round trips. Model version 1 records the target type, feature schema version, weights, bias, scaling, training options and metadata. Metadata contains the supplied reference time, total and positive examples, initial and final objective, update count and convergence flag. Incompatible versions, invalid dimensions, nonpositive scales, non-finite parameters and malformed metadata are rejected. Invalid prediction or JSON inputs raise errors. A future caller should discard the unusable model and retain standard recommendations.

[Home](../src/hooks/usePreferences.ts) reads retained ratings and history on ranked searches, return to the screen, feedback changes, cooking and Undo. The [ranker](../src/domain/ml/ranking.ts) compares the exact training rows for each kind and reuses a fit only while its rows match. It rebuilds prediction features each refresh, including completed cooks through the current millisecond. New cooks after the latest rating can change scores without changing training rows. No model, derived rows or scores are written to storage.

## Cold start and fallback

| Reason | Meaning |
| --- | --- |
| `no_feedback` | No current ratings for the target type |
| `only_positive`, `only_negative` | Only one label is present |
| `insufficient_examples` | Both labels exist but the minimum is unmet |
| `constant_features` | No column varies meaningfully |
| `incompatible_schema` | The dataset version or feature order differs |
| `invalid_input`, `invalid_config` | Invalid rows, timestamps or training options |
| `numerical_failure` | An unsafe calculation or increasing objective prevented a usable fit |
| `dataset_unavailable` | The local training data could not be loaded |

Each kind needs at least ten current ratings by default, both likes and dislikes, and varying features. A cold start, invalid data, failed fit or unusable prediction leaves the standard order in place. A kitchen can have a usable dish model and no meal model.

## Chronological evaluation

Run [`evaluatePreferenceModels(await getTrainingDatasets(db, Date.now()))`](../src/domain/ml/evaluation.ts) explicitly for local diagnostics. Each kind splits at the distinct rating-time boundary closest to 80% training with at least the training minimum and one later test row. Tied timestamps stay together. The split uses times alone. Each row counts cooks strictly before its own rating. Only training rows determine readiness, scaling, weights and the baseline proportion of likes.

An evaluated result gives `trainCount`, `testCount` and the same metrics for `model` and `baseline`. Lower mean held-out log loss is better. It excludes regularization. Accuracy is the fraction correct, counting scores of 0.5 or higher as likes. An unavailable result gives counts and a reason without metrics. A tiny holdout can be misleading. The [synthetic tests](../tests/modelEvaluation.test.ts) check arithmetic and leakage. Real-world accuracy requires actual later ratings.

## Cost and limitations

For `n` supplied examples, `d` columns and `T` updates, scaling costs O(nd) time. The initial evaluation and updates cost O((T + 1)nd) time. Training stores O(nd) standardized values, O(d) working parameters and O(n) target keys for fixed-size meals. Checking an unordered meal of `k` IDs also takes O(k log k) time and O(k) key space per example. A fitted model and one prediction each need O(d) space. Scoring takes O(d) time. This excludes database reads and Sprint 6B feature extraction.

The model learns associations in voluntarily rated examples. Few distinct ratings, class imbalance, correlated features, changing tastes and missing history can all limit generalization. Equal features produce equal scores even for different recipes. Logistic regression is linear in the standardized features on the log-odds scale. A lower training loss alone says little about future preference or calibration.

The evaluation measures like prediction on retained ratings. It cannot reconstruct replaced votes or measure how useful an entire recommendation list was. Training cost and calibration still need physical-device and household data.
