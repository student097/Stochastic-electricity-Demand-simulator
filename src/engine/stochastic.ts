import {
  ModelParameters,
  SimulationResult,
  TimeStepStats,
} from './types';
import {
  buildHistogram,
  createNormalSampler,
  createPRNG,
  mean,
  quantileSorted,
} from './prng';

export const DEFAULT_PARAMETERS: ModelParameters = {
  averageDemand: 420.0,
  initialDeviation: 12.0,
  sigma: 28.5,
  theta: 0.35,
  mu: 0.0,
  seasonalAmplitude: 95.0,
  seasonalPhase: -1.85,
  horizonHours: 72,
  timeStepHours: 1.0,
  numPaths: 1000,
  seed: 202604,
  capacityThreshold: 560.0,
  unit: 'MW',
  startHourOfDay: 0,
  additionalHarmonics: [
    {
      id: 'semi-diurnal',
      label: '12-Hour Semi-Diurnal Harmonic',
      periodHours: 12,
      amplitude: 0,
      phaseRadians: 0.4,
      enabled: false,
    },
    {
      id: 'weekly',
      label: '168-Hour Weekly Harmonic',
      periodHours: 168,
      amplitude: 0,
      phaseRadians: 0.0,
      enabled: false,
    },
  ],
};

export interface ParameterValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateParameters(params: ModelParameters): ParameterValidationResult {
  const errors: string[] = [];

  if (!Number.isFinite(params.averageDemand) || params.averageDemand <= 0 || params.averageDemand > 1e12) {
    errors.push('Average electricity demand (L) must be a positive finite number up to 1e12.');
  }
  if (!Number.isFinite(params.initialDeviation) || Math.abs(params.initialDeviation) > 1e12) {
    errors.push('Initial demand deviation X(0) must be a finite number within ±1e12.');
  }
  if (!Number.isFinite(params.sigma) || params.sigma < 0 || params.sigma > 1e12) {
    errors.push('Volatility (sigma) must be non-negative and up to 1e12.');
  }
  if (!Number.isFinite(params.theta) || params.theta < 0 || params.theta > 1e4) {
    errors.push('Mean-reversion speed (theta) must be between 0 and 10,000 h^-1.');
  }
  if (!Number.isFinite(params.mu) || Math.abs(params.mu) > 1e12) {
    errors.push('Long-run mean (mu) must be a finite number within ±1e12.');
  }
  if (!Number.isFinite(params.seasonalAmplitude) || params.seasonalAmplitude < 0 || params.seasonalAmplitude > 1e12) {
    errors.push('Seasonal amplitude (A) must be non-negative and up to 1e12.');
  }
  if (!Number.isFinite(params.seasonalPhase)) {
    errors.push('Seasonal phase (phi) must be finite.');
  }
  if (!Number.isFinite(params.horizonHours) || params.horizonHours <= 0 || params.horizonHours > 720) {
    errors.push('Simulation horizon must be between 1 and 720 hours.');
  }
  if (!Number.isFinite(params.timeStepHours) || params.timeStepHours < 0.05 || params.timeStepHours > 24) {
    errors.push('Time step (dt) must be between 0.05 and 24 hours.');
  }
  if (!Number.isInteger(params.numPaths) || params.numPaths < 10 || params.numPaths > 25000) {
    errors.push('Number of Monte Carlo paths must be an integer between 10 and 25,000.');
  }
  if (!Number.isFinite(params.seed)) {
    errors.push('Random seed must be a finite integer.');
  }
  if (!Number.isFinite(params.startHourOfDay) || params.startHourOfDay < 0 || params.startHourOfDay > 23) {
    errors.push('Start clock hour must be between 0 and 23.');
  }
  if (!Number.isFinite(params.capacityThreshold) || params.capacityThreshold <= 0 || params.capacityThreshold > 1e12) {
    errors.push('Capacity threshold (C) must be positive and up to 1e12.');
  }
  if (params.additionalHarmonics && params.additionalHarmonics.length > 0) {
    for (const h of params.additionalHarmonics) {
      if (h.enabled) {
        if (!Number.isFinite(h.periodHours) || h.periodHours <= 0) {
          errors.push(`Harmonic "${h.label}" must have a positive finite period.`);
        }
        if (!Number.isFinite(h.amplitude) || h.amplitude < 0 || h.amplitude > 1e12) {
          errors.push(`Harmonic "${h.label}" amplitude must be non-negative and finite.`);
        }
        if (!Number.isFinite(h.phaseRadians)) {
          errors.push(`Harmonic "${h.label}" phase must be finite.`);
        }
      }
    }
  }
  const steps = Math.round(params.horizonHours / params.timeStepHours);
  if (!Number.isFinite(steps) || steps < 2 || steps > 2000) {
    errors.push('Total time steps (Horizon / dt) must be between 2 and 2,000 for stable computation.');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Evaluates deterministic seasonal baseline m(t) at time tHours.
 * Primary diurnal component:
 *   m(t) = L + A * sin(2 * pi * (t + startHourOfDay) / 24 + phi)
 * Plus any enabled extensible harmonic components.
 */
export function evaluateSeasonalDemand(tHours: number, params: ModelParameters): number {
  const effectiveHour = tHours + params.startHourOfDay;
  let m =
    params.averageDemand +
    params.seasonalAmplitude * Math.sin((2 * Math.PI * effectiveHour) / 24 + params.seasonalPhase);

  if (params.additionalHarmonics && params.additionalHarmonics.length > 0) {
    for (let i = 0; i < params.additionalHarmonics.length; i++) {
      const h = params.additionalHarmonics[i];
      if (h.enabled && h.periodHours > 0 && h.amplitude !== 0) {
        m += h.amplitude * Math.sin((2 * Math.PI * effectiveHour) / h.periodHours + h.phaseRadians);
      }
    }
  }
  return m;
}

/**
 * Computes exact Ornstein-Uhlenbeck transition coefficients:
 *   X(t+dt) = mu + (X(t) - mu) * exp(-theta * dt) + condStd * Z
 * where condStd = sigma * sqrt((1 - exp(-2 * theta * dt)) / (2 * theta)).
 *
 * Uses a 3rd-order Taylor series expansion when theta * dt < 1e-6 so
 * theta -> 0 smoothly reduces to scaled Brownian motion without 0/0 division.
 */
export function computeExactOUCoefficients(
  theta: number,
  sigma: number,
  dt: number
): { decay: number; condStd: number } {
  const x = theta * dt;
  if (x < 1e-6) {
    const decay = 1 - x + 0.5 * x * x;
    // (1 - exp(-2x)) / (2 * theta) = dt * (1 - x + 2/3 x^2 - 1/3 x^3 + ...)
    const varianceFactor = dt * (1 - x + (2 / 3) * x * x - (1 / 3) * x * x * x);
    const condStd = sigma * Math.sqrt(Math.max(0, varianceFactor));
    return { decay, condStd };
  }
  const decay = Math.exp(-x);
  const expMinus2x = Math.exp(-2 * x);
  const varianceFactor = (1 - expMinus2x) / (2 * theta);
  return {
    decay,
    condStd: sigma * Math.sqrt(Math.max(0, varianceFactor)),
  };
}

/**
 * Documented non-negative physical demand constraint:
 * Electricity load cannot be strictly negative in grid/residential demand modelling.
 * Returns clamped value and whether clipping occurred at the zero boundary.
 */
export function applyNonNegativeDemandConstraint(rawDemand: number): {
  value: number;
  wasClipped: boolean;
} {
  if (rawDemand < 0) {
    return { value: 0, wasClipped: true };
  }
  return { value: rawDemand, wasClipped: false };
}

function formatClockLabel(tHours: number, startHourOfDay: number): string {
  const totalHours = startHourOfDay + tHours;
  const day = Math.floor(totalHours / 24) + 1;
  const remHours = totalHours % 24;
  const hh = Math.floor(remHours);
  const mm = Math.round((remHours - hh) * 60);
  const hhStr = String(hh).padStart(2, '0');
  const mmStr = String(mm % 60).padStart(2, '0');
  return `D${day} ${hhStr}:${mmStr}`;
}

/**
 * Executes a full Monte Carlo simulation of the Stochastic Electricity Demand model:
 *   D(t) = max(0, m(t) + X(t))
 * using exact OU discretization driven by standard Brownian increments.
 */
export function runMonteCarloSimulation(params: ModelParameters): SimulationResult {
  const tStart = performance.now();

  const validation = validateParameters(params);
  if (!validation.valid) {
    throw new Error(validation.errors[0]);
  }

  const numPaths = params.numPaths;
  const dt = params.timeStepHours;
  const numSteps = Math.round(params.horizonHours / dt);
  const sqrtDt = Math.sqrt(dt);
  const { decay, condStd } = computeExactOUCoefficients(params.theta, params.sigma, dt);
  const rng = createPRNG(params.seed);
  const nextNormal = createNormalSampler(rng);

  // Number of representative trajectories retained for line-plot overlays
  const sampleCount = Math.min(24, numPaths);

  // State arrays across all paths at current step
  const xCurrent = new Float64Array(numPaths);
  const pathMax = new Float64Array(numPaths);
  const pathExceedSteps = new Int32Array(numPaths);
  const pathTotalExcess = new Float64Array(numPaths);
  const pathMaxExcess = new Float64Array(numPaths);
  const stepBuffer = new Float64Array(numPaths);
  const sortedBuffer = new Float64Array(numPaths);

  let zeroClippedPoints = 0;
  let totalSimulatedPoints = 0;
  let maxSimulatedDemand = -Infinity;
  let minSimulatedDemand = Infinity;
  let pooledCount = 0;
  let pooledMean = 0;
  let pooledM2 = 0;

  // Step 0 initialization
  const m0 = evaluateSeasonalDemand(0, params);
  for (let p = 0; p < numPaths; p++) {
    xCurrent[p] = params.initialDeviation;
    const rawD0 = m0 + xCurrent[p];
    const constrained = applyNonNegativeDemandConstraint(rawD0);
    if (constrained.wasClipped) zeroClippedPoints++;
    totalSimulatedPoints++;
    stepBuffer[p] = constrained.value;
    pathMax[p] = constrained.value;
    if (constrained.value > params.capacityThreshold) {
      const exc = constrained.value - params.capacityThreshold;
      pathExceedSteps[p]++;
      pathTotalExcess[p] += exc;
      if (exc > pathMaxExcess[p]) pathMaxExcess[p] = exc;
    }
    if (constrained.value > maxSimulatedDemand) maxSimulatedDemand = constrained.value;
    if (constrained.value < minSimulatedDemand) minSimulatedDemand = constrained.value;
  }

  // Also track a dedicated path 0 Brownian motion decomposition for Educational / Math Explorer
  const brownianSamplePath: {
    step: number;
    timeHours: number;
    w: number;
    x: number;
    m: number;
    d: number;
  }[] = [
    {
      step: 0,
      timeHours: 0,
      w: 0,
      x: params.initialDeviation,
      m: m0,
      d: stepBuffer[0],
    },
  ];
  let wPath0 = 0;

  const timeSteps: TimeStepStats[] = [];

  const recordStepStats = (stepIdx: number, tHours: number, seasonalMean: number) => {
    sortedBuffer.set(stepBuffer);
    sortedBuffer.sort();

    let sum = 0;
    let exceedCount = 0;
    let exceedAmountSum = 0;
    for (let p = 0; p < numPaths; p++) {
      const val = stepBuffer[p];
      sum += val;
      if (val > params.capacityThreshold) {
        exceedCount++;
        exceedAmountSum += val - params.capacityThreshold;
      }
    }
    const allEqual = sortedBuffer[numPaths - 1] === sortedBuffer[0];
    let stepMean: number;
    let stepStd: number;
    let stepSS = 0;

    if (allEqual) {
      stepMean = sortedBuffer[0];
      stepStd = 0;
    } else {
      stepMean = sum / numPaths;
      for (let p = 0; p < numPaths; p++) {
        const d = stepBuffer[p] - stepMean;
        stepSS += d * d;
      }
      stepStd = Math.sqrt(stepSS / Math.max(1, numPaths - 1));
    }

    // Numerically stable Chan's parallel variance merge including between-time-step variation
    if (pooledCount === 0) {
      pooledCount = numPaths;
      pooledMean = stepMean;
      pooledM2 = stepSS;
    } else {
      const delta = stepMean - pooledMean;
      const nextCount = pooledCount + numPaths;
      pooledMean += delta * (numPaths / nextCount);
      pooledM2 += stepSS + delta * delta * ((pooledCount * numPaths) / nextCount);
      pooledCount = nextCount;
    }

    const samplePaths: number[] = [];
    for (let s = 0; s < sampleCount; s++) {
      samplePaths.push(stepBuffer[s]);
    }

    timeSteps.push({
      step: stepIdx,
      timeHours: Number(tHours.toFixed(4)),
      clockLabel: formatClockLabel(tHours, params.startHourOfDay),
      seasonalMean,
      mean: stepMean,
      median: quantileSorted(sortedBuffer, 0.5),
      stdDev: stepStd,
      p05: quantileSorted(sortedBuffer, 0.05),
      p10: quantileSorted(sortedBuffer, 0.1),
      p25: quantileSorted(sortedBuffer, 0.25),
      p75: quantileSorted(sortedBuffer, 0.75),
      p90: quantileSorted(sortedBuffer, 0.9),
      p95: quantileSorted(sortedBuffer, 0.95),
      exceedanceProb: exceedCount / numPaths,
      expectedExceedance: exceedAmountSum / numPaths,
      samplePaths,
    });
  };

  recordStepStats(0, 0, m0);

  // Propagate through steps 1..numSteps
  for (let step = 1; step <= numSteps; step++) {
    const tHours = step * dt;
    const mT = evaluateSeasonalDemand(tHours, params);

    for (let p = 0; p < numPaths; p++) {
      const z = nextNormal();
      if (p === 0) {
        wPath0 += sqrtDt * z;
      }

      const xNext = params.mu + (xCurrent[p] - params.mu) * decay + condStd * z;
      xCurrent[p] = xNext;

      const constrained = applyNonNegativeDemandConstraint(mT + xNext);
      if (constrained.wasClipped) zeroClippedPoints++;
      totalSimulatedPoints++;

      const dVal = constrained.value;
      stepBuffer[p] = dVal;
      if (dVal > pathMax[p]) pathMax[p] = dVal;
      if (dVal > params.capacityThreshold) {
        const exc = dVal - params.capacityThreshold;
        pathExceedSteps[p]++;
        pathTotalExcess[p] += exc;
        if (exc > pathMaxExcess[p]) pathMaxExcess[p] = exc;
      }
      if (dVal > maxSimulatedDemand) maxSimulatedDemand = dVal;
      if (dVal < minSimulatedDemand) minSimulatedDemand = dVal;
    }

    brownianSamplePath.push({
      step,
      timeHours: Number(tHours.toFixed(4)),
      w: wPath0,
      x: xCurrent[0],
      m: mT,
      d: stepBuffer[0],
    });

    recordStepStats(step, tHours, mT);
  }

  // Terminal distribution (final stepBuffer — reuse already-sorted final time step stats)
  const terminalValues = Array.from(stepBuffer);
  const finalStepStats = timeSteps[timeSteps.length - 1];
  const terminalMean = finalStepStats.mean;
  const terminalMedian = finalStepStats.median;
  const terminalStdDev = finalStepStats.stdDev;

  // Peak distribution across paths
  const pathMaxValues = Array.from(pathMax);
  const pathMaxSorted = Float64Array.from(pathMax).sort();
  const expectedMaxDemand = mean(pathMaxValues);
  const peakDemandP95 = quantileSorted(pathMaxSorted, 0.95);
  const peakDemandP99 = quantileSorted(pathMaxSorted, 0.99);

  let peakExceedCount = 0;
  for (let p = 0; p < numPaths; p++) {
    if (pathMax[p] > params.capacityThreshold) {
      peakExceedCount++;
    }
  }
  const peakExceedanceProbability = peakExceedCount / numPaths;

  let stepwiseProbSum = 0;
  for (let i = 0; i < timeSteps.length; i++) {
    stepwiseProbSum += timeSteps[i].exceedanceProb;
  }
  const stepwiseExceedanceProbability = stepwiseProbSum / timeSteps.length;

  const overallMean = pooledCount > 0 ? pooledMean : 0;
  const overallStdDev =
    totalSimulatedPoints < 2 || maxSimulatedDemand === minSimulatedDemand
      ? 0
      : Math.sqrt(Math.max(0, pooledM2) / (totalSimulatedPoints - 1));

  const terminalHistogram = buildHistogram(terminalValues, 24);
  const peakHistogram = buildHistogram(pathMaxValues, 24);

  const executionTimeMs = Math.max(1, Math.round(performance.now() - tStart));

  return {
    id: `sim-${Date.now()}-${params.seed}`,
    timestampIso: new Date().toISOString(),
    parameters: {
      ...params,
      additionalHarmonics: params.additionalHarmonics.map((h) => ({ ...h })),
    },
    timeSteps,
    terminalValues,
    pathMaxValues,
    pathExceedanceSteps: Array.from(pathExceedSteps),
    pathTotalExcess: Array.from(pathTotalExcess),
    pathMaxExcess: Array.from(pathMaxExcess),
    terminalHistogram,
    peakHistogram,
    summary: {
      overallMean,
      overallStdDev,
      terminalMean,
      terminalMedian,
      terminalStdDev,
      maxSimulatedDemand,
      minSimulatedDemand,
      expectedMaxDemand,
      peakDemandP95,
      peakDemandP99,
      peakExceedanceProbability,
      stepwiseExceedanceProbability,
      zeroClippedPoints,
      totalSimulatedPoints,
      zeroClippedRatio: zeroClippedPoints / Math.max(1, totalSimulatedPoints),
      executionTimeMs,
    },
    brownianSamplePath,
  };
}
