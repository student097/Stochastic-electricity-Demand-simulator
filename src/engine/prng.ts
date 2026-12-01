import { HistogramBin } from './types';

/**
 * Deterministic 32-bit Mulberry32 PRNG for reproducible Monte Carlo simulations.
 */
export function createPRNG(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1;
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-Muller transform generating standard normal Z ~ N(0, 1)
 * using two uniform samples from the seeded PRNG.
 */
export function sampleStandardNormal(rng: () => number): number {
  let u1 = rng();
  while (u1 <= 1e-12) {
    u1 = rng();
  }
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * High-performance deterministic Box-Muller pair-caching sampler.
 * Generates two independent standard normal variates per log/sqrt/trig pair,
 * cutting transcendental operations in half without changing distribution exactness.
 */
export function createNormalSampler(rng: () => number): () => number {
  let hasSpare = false;
  let spare = 0;

  return function nextNormal(): number {
    if (hasSpare) {
      hasSpare = false;
      return spare;
    }
    let u1 = rng();
    while (u1 <= 1e-12) {
      u1 = rng();
    }
    const u2 = rng();
    const mag = Math.sqrt(-2.0 * Math.log(u1));
    const angle = 2.0 * Math.PI * u2;
    spare = mag * Math.sin(angle);
    hasSpare = true;
    return mag * Math.cos(angle);
  };
}

export function mean(values: ArrayLike<number>): number {
  const n = values.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
  }
  return sum / n;
}

export function variance(values: ArrayLike<number>, sample = true): number {
  const n = values.length;
  if (n < (sample ? 2 : 1)) return 0;
  const first = values[0];
  let allEqual = true;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v !== first) allEqual = false;
    sum += v;
  }
  if (allEqual) return 0;
  const m = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - m;
    ss += d * d;
  }
  return ss / (sample ? n - 1 : n);
}

export function stdDev(values: ArrayLike<number>, sample = true): number {
  return Math.sqrt(Math.max(0, variance(values, sample)));
}

/**
 * Linear-interpolated quantile on an already sorted numeric array.
 */
export function quantileSorted(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const clampedQ = Math.min(1, Math.max(0, q));
  const pos = clampedQ * (n - 1);
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sorted[lower];
  const weight = pos - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

export function skewness(values: ArrayLike<number>): number {
  const n = values.length;
  if (n < 3) return 0;
  const m = mean(values);
  const s = stdDev(values, false);
  if (s <= 1e-12) return 0;
  let m3 = 0;
  for (let i = 0; i < n; i++) {
    const z = (values[i] - m) / s;
    m3 += z * z * z;
  }
  return m3 / n;
}

export function excessKurtosis(values: ArrayLike<number>): number {
  const n = values.length;
  if (n < 4) return 0;
  const m = mean(values);
  const s = stdDev(values, false);
  if (s <= 1e-12) return 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const z = (values[i] - m) / s;
    const z2 = z * z;
    m4 += z2 * z2;
  }
  return m4 / n - 3;
}

export function buildHistogram(values: ArrayLike<number>, numBins = 24): HistogramBin[] {
  const n = values.length;
  if (n === 0) return [];
  let minVal = values[0];
  let maxVal = values[0];
  for (let i = 1; i < n; i++) {
    if (values[i] < minVal) minVal = values[i];
    if (values[i] > maxVal) maxVal = values[i];
  }

  if (Math.abs(maxVal - minVal) < 1e-9) {
    return [
      {
        binStart: minVal - 0.5,
        binEnd: maxVal + 0.5,
        binLabel: minVal.toFixed(2),
        midpoint: minVal,
        count: n,
        density: 1,
        frequencyPct: 100,
      },
    ];
  }

  const binWidth = (maxVal - minVal) / numBins;
  const counts = new Uint32Array(numBins);

  for (let i = 0; i < n; i++) {
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor((values[i] - minVal) / binWidth)));
    counts[idx]++;
  }

  const bins: HistogramBin[] = [];
  for (let b = 0; b < numBins; b++) {
    const binStart = minVal + b * binWidth;
    const binEnd = binStart + binWidth;
    const midpoint = (binStart + binEnd) / 2;
    const count = counts[b];
    bins.push({
      binStart,
      binEnd,
      binLabel: `${binStart.toFixed(1)}`,
      midpoint,
      count,
      density: count / (n * binWidth),
      frequencyPct: (count / n) * 100,
    });
  }
  return bins;
}

export function computeACF(values: number[], maxLag = 12): { lag: number; value: number }[] {
  const n = values.length;
  if (n < 4) return [];
  const m = mean(values);
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - m;
    denom += d * d;
  }
  if (denom <= 1e-12) return [];

  const result: { lag: number; value: number }[] = [];
  const limit = Math.min(maxLag, Math.floor(n / 3));
  for (let lag = 1; lag <= limit; lag++) {
    let num = 0;
    for (let i = 0; i < n - lag; i++) {
      num += (values[i] - m) * (values[i + lag] - m);
    }
    result.push({ lag, value: num / denom });
  }
  return result;
}
