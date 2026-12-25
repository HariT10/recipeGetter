import { expect, test } from '@jest/globals';

import { binaryCrossEntropy, dotProduct, lossAndGradient, sigmoid } from '@/domain/ml/logisticRegression';

test('sigmoid stays bounded for extreme finite logits and is symmetric at zero', () => {
  expect(sigmoid(0)).toBe(0.5);
  expect(sigmoid(-Math.log(3))).toBeCloseTo(0.25, 14);
  expect(sigmoid(Math.log(3))).toBeCloseTo(0.75, 14);
  for (const value of [1_000, Number.MAX_VALUE]) {
    expect(sigmoid(value)).toBe(1);
    expect(sigmoid(-value)).toBe(0);
  }
});

test('dot product pairs matching coordinates and rejects bad dimensions or arithmetic', () => {
  expect(dotProduct([2, -3, 4], [5, 3, 0.5])).toBe(3);
  expect(() => dotProduct([1], [1, 2])).toThrow();
  expect(() => dotProduct([Number.MAX_VALUE], [2])).toThrow();
  expect(() => dotProduct([NaN], [1])).toThrow();
});

test('cross-entropy is computed directly from the signed logit, including saturated predictions', () => {
  expect(binaryCrossEntropy(0, 0)).toBe(Math.LN2);
  expect(binaryCrossEntropy(0, 1)).toBe(Math.LN2);
  expect(binaryCrossEntropy(Math.log(3), 1)).toBeCloseTo(-Math.log(0.75), 14);
  expect(binaryCrossEntropy(Math.log(3), 0)).toBeCloseTo(-Math.log(0.25), 14);
  expect(binaryCrossEntropy(40, 1)).toBeGreaterThan(0);
  for (const value of [1_000, Number.MAX_VALUE]) {
    expect(binaryCrossEntropy(value, 1)).toBe(0);
    expect(binaryCrossEntropy(-value, 0)).toBe(0);
    expect(binaryCrossEntropy(-value, 1)).toBe(value);
    expect(binaryCrossEntropy(value, 0)).toBe(value);
  }
});

const rows = [
  { features: [-1, 0.4, 0], label: 0 },
  { features: [2, -0.5, 1], label: 1 },
  { features: [1, 1, 1], label: 0 },
] as const;

test.each([0, 0.2])('every analytic derivative matches a central finite difference at L2 = %p', (l2) => {
  const weights = [0.3, -0.4, 0.05];
  const bias = 0.17;
  const h = 1e-5;
  const batch = lossAndGradient(rows, weights, bias, l2);
  weights.forEach((_, index) => {
    const loss = (delta: number) => lossAndGradient(rows,
      weights.map((w, j) => j === index ? w + delta : w), bias, l2).loss;
    expect(batch.weightGradient[index]).toBeCloseTo((loss(h) - loss(-h)) / (2 * h), 9);
  });
  const high = lossAndGradient(rows, weights, bias + h, l2);
  const low = lossAndGradient(rows, weights, bias - h, l2);
  expect(batch.biasGradient).toBeCloseTo((high.loss - low.loss) / (2 * h), 9);
});

test('L2 adds half the squared weight norm to loss and never penalizes the bias', () => {
  const base = lossAndGradient(rows, [3, -4, 0], 7, 0);
  const penalized = lossAndGradient(rows, [3, -4, 0], 7, 0.2);
  expect(penalized.loss - base.loss).toBeCloseTo(2.5, 12);
  expect(penalized.weightGradient[0] - base.weightGradient[0]).toBeCloseTo(0.6, 12);
  expect(penalized.weightGradient[1] - base.weightGradient[1]).toBeCloseTo(-0.8, 12);
  expect(penalized.weightGradient[2]).toBe(base.weightGradient[2]);
  expect(penalized.biasGradient).toBe(base.biasGradient);
});

test('the batch gradient is an average and retains small residuals near saturation', () => {
  const pair = [{ features: [-1], label: 0 }, { features: [1], label: 1 }] as const;
  expect(lossAndGradient(pair, [0], 0, 0.1)).toEqual({
    loss: Math.LN2, weightGradient: [-0.5], biasGradient: 0,
  });
  expect(lossAndGradient([...pair, ...pair], [0], 0, 0.1)).toEqual(lossAndGradient(pair, [0], 0, 0.1));
  expect(lossAndGradient([pair[1]], [40], 0, 0).biasGradient).toBeLessThan(0);
});

test('invalid numeric inputs and empty batches fail before returning invalid results', () => {
  expect(() => sigmoid(Infinity)).toThrow();
  expect(() => binaryCrossEntropy(-Infinity, 0)).toThrow();
  expect(() => binaryCrossEntropy(1, 2 as 0)).toThrow();
  expect(() => lossAndGradient([], [1], 0, 0)).toThrow();
  expect(() => lossAndGradient(rows, [1, 2, 3], 0, -1)).toThrow();
  expect(() => lossAndGradient(rows, [1, 2, 3], NaN, 0)).toThrow();
});
