import type { Label } from './datasets';

export interface LabelledRow {
  readonly features: readonly number[];
  readonly label: Label;
}

function finite(value: number) {
  if (!Number.isFinite(value)) throw new RangeError('Expected a finite number.');
  return value;
}

export function dotProduct(left: readonly number[], right: readonly number[]) {
  if (left.length !== right.length) throw new RangeError('Vector dimensions differ.');
  let sum = 0;
  for (let j = 0; j < left.length; j++) sum += finite(left[j]) * finite(right[j]);
  return finite(sum);
}

// The exponential's argument is always non-positive, even at extreme logits.
export function sigmoid(logit: number) {
  const tail = Math.exp(-Math.abs(finite(logit)));
  return logit >= 0 ? 1 / (1 + tail) : tail / (1 + tail);
}

export function binaryCrossEntropy(logit: number, label: Label) {
  if (label !== 0 && label !== 1) throw new RangeError('Expected a binary label.');
  const margin = finite(label === 1 ? -logit : logit);
  return Math.max(0, margin) + Math.log1p(Math.exp(-Math.abs(margin)));
}

// Mean cross-entropy plus (l2 / 2) * ||weights||². The intercept is unpenalized.
export function lossAndGradient(
  rows: readonly LabelledRow[], weights: readonly number[], bias: number, l2: number,
) {
  if (!rows.length || !weights.length || finite(l2) < 0) throw new RangeError('Invalid batch or penalty.');
  finite(bias);
  const weightGradient = weights.map(() => 0);
  let biasGradient = 0;
  let loss = 0;
  for (const { features, label } of rows) {
    const logit = dotProduct(weights, features) + bias;
    loss += binaryCrossEntropy(logit, label) / rows.length;
    // For a like this is sigmoid(logit) - 1 without cancellation near 1.
    const residual = label === 1 ? -sigmoid(-logit) : sigmoid(logit);
    biasGradient += residual;
    for (let j = 0; j < weights.length; j++) weightGradient[j] += residual * features[j];
  }
  for (let j = 0; j < weights.length; j++) {
    loss += (l2 / 2) * weights[j] * weights[j];
    weightGradient[j] = finite(weightGradient[j] / rows.length + l2 * weights[j]);
  }
  return { loss: finite(loss), weightGradient, biasGradient: biasGradient / rows.length };
}
