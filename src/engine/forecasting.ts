import { jsPDF } from 'jspdf';
import {
  CalibrationResult,
  DatasetContainer,
  ForecastComparisonRow,
  ForecastConfig,
  ForecastHorizonPreset,
  ForecastResult,
  ForecastScenarioId,
  ForecastStepStats,
  HourlyForecastDistributionPoint,
  ModelParameters,
  PeakDemandAnalysis,
} from './types';
import {
  buildHistogram,
  createNormalSampler,
  createPRNG,
  mean,
  quantileSorted,
  stdDev,
} from './prng';
import {
  applyNonNegativeDemandConstraint,
  computeExactOUCoefficients,
  evaluateSeasonalDemand,
} from './stochastic';

const Z_90 = 1.6448536269514722;

export const FORECAST_HORIZON_HOURS: Record<Exclude<ForecastHorizonPreset, 'custom'>, number> = {
  '24h': 24,
  '48h': 48,
  '72h': 72,
  '7d': 168,
};

function toModelParams(config: ForecastConfig): ModelParameters {
  return {
    averageDemand: config.averageDemand,
    initialDeviation: 0,
    sigma: config.sigma,
    theta: config.theta,
    mu: config.mu,
    seasonalAmplitude: config.seasonalAmplitude,
    seasonalPhase: config.seasonalPhase,
    horizonHours: config.horizonHours,
    timeStepHours: config.timeStepHours,
    numPaths: config.numPaths,
    seed: config.seed,
    capacityThreshold: config.capacityThreshold,
    unit: config.unit,
    startHourOfDay: config.startHourOfDay,
    additionalHarmonics: config.additionalHarmonics.map((h) => ({ ...h })),
  };
}

function formatClockLabel(tHours: number, startHourOfDay: number): string {
  const totalHours = startHourOfDay + tHours;
  const day = Math.floor(totalHours / 24) + 1;
  const remHours = ((totalHours % 24) + 24) % 24;
  const hh = Math.floor(remHours);
  const mm = Math.round((remHours - hh) * 60) % 60;
  return `D${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function buildForecastConfigFromContext(
  simParams: ModelParameters,
  activeDataset: DatasetContainer | null,
  calibration: CalibrationResult | null
): ForecastConfig {
  const horizonPreset: ForecastHorizonPreset =
    simParams.horizonHours === 24
      ? '24h'
      : simParams.horizonHours === 48
      ? '48h'
      : simParams.horizonHours === 72
      ? '72h'
      : simParams.horizonHours === 168
      ? '7d'
      : 'custom';

  if (calibration) {
    let startHourOfDay = simParams.startHourOfDay;
    let initialDemand = Math.max(0, calibration.seasonal.L);
    let lastDayOffsetHours = 0;

    if (activeDataset && activeDataset.records.length > 0) {
      const lastRec = activeDataset.records[activeDataset.records.length - 1];
      const d = new Date(lastRec.timestampMs);
      const lastHr = d.getUTCHours() + d.getUTCMinutes() / 60;
      lastDayOffsetHours = d.getUTCDay() * 24;
      startHourOfDay = Math.round(lastHr) % 24;
      initialDemand = Math.max(0, Number(lastRec.demand.toFixed(3)));
    } else {
      const m0 =
        calibration.seasonal.L +
        calibration.seasonal.A *
          Math.sin((2 * Math.PI * startHourOfDay) / 24 + calibration.seasonal.phi);
      initialDemand = Math.max(0, Number((m0 + calibration.ou.mu.value).toFixed(3)));
    }

    const cal12h = calibration.seasonal.additionalHarmonics.find((h) => h.periodHours === 12);
    const cal168h = calibration.seasonal.additionalHarmonics.find((h) => h.periodHours === 168);

    const harmonics = simParams.additionalHarmonics.map((h) => {
      if (h.periodHours === 12 && cal12h) {
        return {
          ...h,
          amplitude: Number(cal12h.amplitude.toFixed(3)),
          phaseRadians: Number(cal12h.phaseRadians.toFixed(4)),
          enabled: cal12h.amplitude > 1e-6,
        };
      }
      if (h.periodHours === 168 && cal168h) {
        const alignedPhase = cal168h.phaseRadians + (2 * Math.PI * lastDayOffsetHours) / 168;
        return {
          ...h,
          amplitude: Number(cal168h.amplitude.toFixed(3)),
          phaseRadians: Number(alignedPhase.toFixed(4)),
          enabled: cal168h.amplitude > 1e-6,
        };
      }
      return { ...h, amplitude: 0, enabled: false };
    });

    return {
      horizonPreset,
      horizonHours: simParams.horizonHours,
      timeStepHours: calibration.dtHours > 0 ? Math.min(24, Math.max(0.25, calibration.dtHours)) : simParams.timeStepHours,
      numPaths: simParams.numPaths,
      initialDemand,
      averageDemand: Number(calibration.seasonal.L.toFixed(3)),
      sigma: Number(calibration.ou.sigma.value.toFixed(4)),
      theta: Number(calibration.ou.theta.value.toFixed(4)),
      mu: Number(calibration.ou.mu.value.toFixed(4)),
      seasonalAmplitude: Number(calibration.seasonal.A.toFixed(3)),
      seasonalPhase: Number(calibration.seasonal.phi.toFixed(4)),
      capacityThreshold: Number(
        (calibration.seasonal.L + calibration.seasonal.A + 2.2 * calibration.ou.sigma.value).toFixed(2)
      ),
      seed: simParams.seed,
      startHourOfDay,
      unit: calibration.unit,
      scenario: 'normal',
      parameterSource: 'calibrated',
      additionalHarmonics: harmonics,
    };
  }

  const m0 = evaluateSeasonalDemand(0, simParams);
  const defaultInitial =
    activeDataset && activeDataset.records.length > 0
      ? Math.max(0, Number(activeDataset.records[activeDataset.records.length - 1].demand.toFixed(3)))
      : Math.max(0, Number((m0 + simParams.initialDeviation).toFixed(3)));

  return {
    horizonPreset,
    horizonHours: simParams.horizonHours,
    timeStepHours: simParams.timeStepHours,
    numPaths: simParams.numPaths,
    initialDemand: defaultInitial,
    averageDemand: simParams.averageDemand,
    sigma: simParams.sigma,
    theta: simParams.theta,
    mu: simParams.mu,
    seasonalAmplitude: simParams.seasonalAmplitude,
    seasonalPhase: simParams.seasonalPhase,
    capacityThreshold: simParams.capacityThreshold,
    seed: simParams.seed,
    startHourOfDay: simParams.startHourOfDay,
    unit: activeDataset?.unit ?? simParams.unit,
    scenario: 'normal',
    parameterSource: 'illustrative-manual',
    additionalHarmonics: simParams.additionalHarmonics.map((h) => ({ ...h })),
  };
}

export function applyForecastScenarioPreset(
  baseline: ForecastConfig,
  scenario: ForecastScenarioId
): ForecastConfig {
  if (scenario === 'normal') {
    return { ...baseline, scenario: 'normal' };
  }
  if (scenario === 'high-volatility') {
    return {
      ...baseline,
      scenario: 'high-volatility',
      sigma: Number((Math.max(0.01, baseline.sigma) * 1.45).toFixed(4)),
      parameterSource: 'illustrative-manual',
    };
  }
  if (scenario === 'low-volatility') {
    return {
      ...baseline,
      scenario: 'low-volatility',
      sigma: Number((baseline.sigma * 0.55).toFixed(4)),
      parameterSource: 'illustrative-manual',
    };
  }
  if (scenario === 'high-demand') {
    return {
      ...baseline,
      scenario: 'high-demand',
      averageDemand: Number((baseline.averageDemand * 1.15).toFixed(3)),
      initialDemand: Number((baseline.initialDemand * 1.15).toFixed(3)),
      seasonalAmplitude: Number((baseline.seasonalAmplitude * 1.1).toFixed(3)),
      parameterSource: 'illustrative-manual',
    };
  }
  return { ...baseline, scenario: 'custom' };
}

export function validateForecastConfig(config: ForecastConfig): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!Number.isFinite(config.horizonHours) || config.horizonHours < 1 || config.horizonHours > 720) {
    errors.push('Forecast horizon must be between 1 and 720 hours.');
  }
  if (!Number.isFinite(config.timeStepHours) || config.timeStepHours < 0.05 || config.timeStepHours > 24) {
    errors.push('Time step (dt) must be between 0.05 and 24 hours.');
  }
  if (!Number.isInteger(config.numPaths) || config.numPaths < 10 || config.numPaths > 25000) {
    errors.push('Number of Monte Carlo forecast paths must be an integer between 10 and 25,000.');
  }
  if (!Number.isFinite(config.initialDemand) || config.initialDemand < 0 || config.initialDemand > 1e12) {
    errors.push('Initial electricity demand D(0) must be a finite non-negative number up to 1e12.');
  }
  if (!Number.isFinite(config.averageDemand) || config.averageDemand <= 0 || config.averageDemand > 1e12) {
    errors.push('Baseline demand level (L) must be positive and up to 1e12.');
  }
  if (!Number.isFinite(config.sigma) || config.sigma < 0 || config.sigma > 1e12) {
    errors.push('Volatility (sigma) must be non-negative and up to 1e12.');
  }
  if (!Number.isFinite(config.theta) || config.theta < 0 || config.theta > 1e4) {
    errors.push('Mean-reversion speed (theta) must be between 0 and 10,000 h^-1.');
  }
  if (!Number.isFinite(config.mu) || Math.abs(config.mu) > 1e12) {
    errors.push('Long-run residual mean (mu) must be finite within ±1e12.');
  }
  if (!Number.isFinite(config.seasonalAmplitude) || config.seasonalAmplitude < 0 || config.seasonalAmplitude > 1e12) {
    errors.push('Seasonal amplitude (A) must be non-negative and up to 1e12.');
  }
  if (!Number.isFinite(config.seasonalPhase)) {
    errors.push('Seasonal phase (phi) must be finite.');
  }
  if (!Number.isFinite(config.seed)) {
    errors.push('Random seed must be finite.');
  }
  if (!Number.isFinite(config.startHourOfDay) || config.startHourOfDay < 0 || config.startHourOfDay > 23) {
    errors.push('Start clock hour must be between 0 and 23.');
  }
  if (!Number.isFinite(config.capacityThreshold) || config.capacityThreshold <= 0 || config.capacityThreshold > 1e12) {
    errors.push('Capacity threshold (C) must be positive and up to 1e12.');
  }
  if (config.additionalHarmonics && config.additionalHarmonics.length > 0) {
    for (const h of config.additionalHarmonics) {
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
  const steps = Math.round(config.horizonHours / config.timeStepHours);
  if (!Number.isFinite(steps) || steps < 2 || steps > 2000) {
    errors.push('Forecast step count (Horizon / dt) must be between 2 and 2,000.');
  }
  return { valid: errors.length === 0, errors };
}

function evaluateAnalyticalOUStd(theta: number, sigma: number, tHours: number): number {
  if (tHours <= 0 || sigma <= 0) return 0;
  const x = theta * tHours;
  if (x < 1e-6) {
    const factor = tHours * (1 - x + (2 / 3) * x * x - (1 / 3) * x * x * x);
    return sigma * Math.sqrt(Math.max(0, factor));
  }
  return sigma * Math.sqrt(Math.max(0, (1 - Math.exp(-2 * x)) / (2 * theta)));
}

export function runStochasticForecast(
  config: ForecastConfig,
  activeDataset: DatasetContainer | null = null,
  calibration: CalibrationResult | null = null
): ForecastResult {
  const tStart = performance.now();
  const validation = validateForecastConfig(config);
  if (!validation.valid) {
    throw new Error(validation.errors[0]);
  }

  const modelParams = toModelParams(config);
  const dt = config.timeStepHours;
  const numPaths = config.numPaths;
  const numSteps = Math.round(config.horizonHours / dt);
  const { decay, condStd } = computeExactOUCoefficients(config.theta, config.sigma, dt);
  const rng = createPRNG(config.seed);
  const nextNormal = createNormalSampler(rng);

  const m0 = evaluateSeasonalDemand(0, modelParams);
  const initialDeviationX0 = config.initialDemand - m0;

  const samplePathCount = Math.min(20, numPaths);
  const xCurrent = new Float64Array(numPaths);
  const stepBuffer = new Float64Array(numPaths);
  const sortedBuffer = new Float64Array(numPaths);
  const pathMax = new Float64Array(numPaths);
  const pathPeakTimeHours = new Float64Array(numPaths);

  let zeroClippedPoints = 0;
  let totalSimulatedPoints = 0;

  // Initialize step t = 0
  for (let p = 0; p < numPaths; p++) {
    xCurrent[p] = initialDeviationX0;
    const constrained = applyNonNegativeDemandConstraint(m0 + xCurrent[p]);
    if (constrained.wasClipped) zeroClippedPoints++;
    totalSimulatedPoints++;
    stepBuffer[p] = constrained.value;
    pathMax[p] = constrained.value;
    pathPeakTimeHours[p] = 0;
  }

  // Track values by clock hour-of-day (0..23) across forecast horizon
  const hourlyBuckets: number[][] = Array.from({ length: 24 }, () => []);

  const steps: ForecastStepStats[] = [];

  const pushStepStats = (stepIdx: number, tHours: number, seasonalBaseline: number) => {
    sortedBuffer.set(stepBuffer);
    sortedBuffer.sort();

    let sum = 0;
    let exceedCount = 0;
    for (let p = 0; p < numPaths; p++) {
      const val = stepBuffer[p];
      sum += val;
      if (val > config.capacityThreshold) exceedCount++;
    }

    const stepMean = sum / numPaths;
    let stepStd = 0;
    if (sortedBuffer[numPaths - 1] !== sortedBuffer[0]) {
      let ss = 0;
      for (let p = 0; p < numPaths; p++) {
        const d = stepBuffer[p] - stepMean;
        ss += d * d;
      }
      stepStd = Math.sqrt(ss / Math.max(1, numPaths - 1));
    }

    const p02_5 = quantileSorted(sortedBuffer, 0.025);
    const p05 = quantileSorted(sortedBuffer, 0.05);
    const p25 = quantileSorted(sortedBuffer, 0.25);
    const median = quantileSorted(sortedBuffer, 0.5);
    const p75 = quantileSorted(sortedBuffer, 0.75);
    const p95 = quantileSorted(sortedBuffer, 0.95);
    const p97_5 = quantileSorted(sortedBuffer, 0.975);

    const decayT =
      config.theta * tHours < 1e-6
        ? 1 - config.theta * tHours + 0.5 * Math.pow(config.theta * tHours, 2)
        : Math.exp(-config.theta * tHours);
    const expectedX = config.mu + (initialDeviationX0 - config.mu) * decayT;
    const analyticalRawMean = seasonalBaseline + expectedX;
    const analyticalOuStd = evaluateAnalyticalOUStd(config.theta, config.sigma, tHours);
    const analyticalOuMean = Math.max(0, analyticalRawMean);
    const analyticalOuP05 = Math.max(0, analyticalRawMean - Z_90 * analyticalOuStd);
    const analyticalOuP95 = Math.max(0, analyticalRawMean + Z_90 * analyticalOuStd);

    const samplePaths: number[] = [];
    for (let s = 0; s < samplePathCount; s++) {
      samplePaths.push(stepBuffer[s]);
    }

    const hourOfDay = Math.floor(((config.startHourOfDay + tHours) % 24 + 24) % 24);
    // Store subsampled step values (up to 400 per step) to build hour-of-day distributions without excessive memory
    const bucketStride = Math.max(1, Math.floor(numPaths / 400));
    const bucket = hourlyBuckets[hourOfDay];
    for (let p = 0; p < numPaths; p += bucketStride) {
      bucket.push(stepBuffer[p]);
    }

    steps.push({
      step: stepIdx,
      timeHours: Number(tHours.toFixed(4)),
      clockLabel: formatClockLabel(tHours, config.startHourOfDay),
      hourOfDay,
      seasonalBaseline,
      analyticalOuMean,
      analyticalOuStd,
      analyticalOuP05,
      analyticalOuP95,
      mean: stepMean,
      median,
      stdDev: stepStd,
      p02_5,
      p05,
      p25,
      p75,
      p95,
      p97_5,
      pi90Width: Math.max(0, p95 - p05),
      pi95Width: Math.max(0, p97_5 - p02_5),
      exceedanceProb: exceedCount / numPaths,
      samplePaths,
    });
  };

  pushStepStats(0, 0, m0);

  for (let step = 1; step <= numSteps; step++) {
    const tHours = step * dt;
    const mT = evaluateSeasonalDemand(tHours, modelParams);

    for (let p = 0; p < numPaths; p++) {
      const z = nextNormal();
      const xNext = config.mu + (xCurrent[p] - config.mu) * decay + condStd * z;
      xCurrent[p] = xNext;

      const constrained = applyNonNegativeDemandConstraint(mT + xNext);
      if (constrained.wasClipped) zeroClippedPoints++;
      totalSimulatedPoints++;

      const dVal = constrained.value;
      stepBuffer[p] = dVal;
      if (dVal > pathMax[p]) {
        pathMax[p] = dVal;
        pathPeakTimeHours[p] = tHours;
      }
    }

    pushStepStats(step, tHours, mT);
  }

  // Hourly distribution aggregated by hour-of-day
  const hourlyDistribution: HourlyForecastDistributionPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const arr = hourlyBuckets[h];
    if (arr.length === 0) {
      hourlyDistribution.push({
        hour: h,
        hourLabel: `${String(h).padStart(2, '0')}:00`,
        mean: 0,
        median: 0,
        p05: 0,
        p25: 0,
        p75: 0,
        p95: 0,
        count: 0,
      });
      continue;
    }
    const sorted = Float64Array.from(arr).sort();
    hourlyDistribution.push({
      hour: h,
      hourLabel: `${String(h).padStart(2, '0')}:00`,
      mean: mean(arr),
      median: quantileSorted(sorted, 0.5),
      p05: quantileSorted(sorted, 0.05),
      p25: quantileSorted(sorted, 0.25),
      p75: quantileSorted(sorted, 0.75),
      p95: quantileSorted(sorted, 0.95),
      count: arr.length,
    });
  }

  // Peak demand analysis computed strictly from simulated paths
  const pathMaxArray = Array.from(pathMax);
  const pathMaxSorted = Float64Array.from(pathMax).sort();
  const expectedPeakDemand = mean(pathMaxArray);
  const medianPeakDemand = quantileSorted(pathMaxSorted, 0.5);
  const peakP05 = quantileSorted(pathMaxSorted, 0.05);
  const peakP95 = quantileSorted(pathMaxSorted, 0.95);
  const peakP99 = quantileSorted(pathMaxSorted, 0.99);
  const peakStdDev = stdDev(pathMaxArray, true);
  const maxSimulatedPeak = pathMaxSorted[pathMaxSorted.length - 1] ?? 0;

  let exceedPeakCount = 0;
  let peakTimeSum = 0;
  const peakHourCounts = new Uint32Array(24);
  for (let p = 0; p < numPaths; p++) {
    if (pathMax[p] > config.capacityThreshold) exceedPeakCount++;
    const pkT = pathPeakTimeHours[p];
    peakTimeSum += pkT;
    const hr = Math.floor(((config.startHourOfDay + pkT) % 24 + 24) % 24);
    peakHourCounts[hr]++;
  }
  const expectedTimeOfPeakHours = peakTimeSum / numPaths;

  let modalHour = 0;
  let modalCount = -1;
  for (let h = 0; h < 24; h++) {
    if (peakHourCounts[h] > modalCount) {
      modalCount = peakHourCounts[h];
      modalHour = h;
    }
  }
  const modalPeakClockLabel = `${String(modalHour).padStart(2, '0')}:00`;
  const peakHourHistogram = Array.from({ length: 24 }, (_, h) => ({
    hourLabel: `${String(h).padStart(2, '0')}:00`,
    count: peakHourCounts[h],
    pct: (peakHourCounts[h] / numPaths) * 100,
  }));

  const peakAnalysis: PeakDemandAnalysis = {
    expectedPeakDemand,
    medianPeakDemand,
    peakP05,
    peakP95,
    peakP99,
    peakStdDev,
    peakUncertaintyWidth90: Math.max(0, peakP95 - peakP05),
    maxSimulatedPeak,
    capacityExceedanceProb: exceedPeakCount / numPaths,
    expectedTimeOfPeakHours,
    modalPeakClockLabel,
    peakHistogram: buildHistogram(pathMaxArray, 22),
    peakHourHistogram,
  };

  // Forecast Comparison Table across Seasonal Baseline, Analytical OU, and Monte Carlo
  const summarizeHorizonSlice = (sliceLabel: string, sliceSteps: ForecastStepStats[]): ForecastComparisonRow[] => {
    const seasonalVals = sliceSteps.map((s) => s.seasonalBaseline);
    const anaMeans = sliceSteps.map((s) => s.analyticalOuMean);
    const mcMeans = sliceSteps.map((s) => s.mean);
    const lastStep = sliceSteps[sliceSteps.length - 1];

    return [
      {
        horizonLabel: sliceLabel,
        modelName: 'Seasonal Baseline m(t)',
        meanDemand: mean(seasonalVals),
        maxDemand: Math.max(...seasonalVals),
        stdDev: 0,
        interval90Lower: lastStep.seasonalBaseline,
        interval90Upper: lastStep.seasonalBaseline,
      },
      {
        horizonLabel: sliceLabel,
        modelName: 'Analytical OU Expected Forecast',
        meanDemand: mean(anaMeans),
        maxDemand: Math.max(...anaMeans),
        stdDev: lastStep.analyticalOuStd,
        interval90Lower: lastStep.analyticalOuP05,
        interval90Upper: lastStep.analyticalOuP95,
      },
      {
        horizonLabel: sliceLabel,
        modelName: 'Monte Carlo Expected Forecast',
        meanDemand: mean(mcMeans),
        maxDemand: Math.max(...mcMeans),
        stdDev: lastStep.stdDev,
        interval90Lower: lastStep.p05,
        interval90Upper: lastStep.p95,
      },
    ];
  };

  const comparisonTable: ForecastComparisonRow[] = [];
  const subHorizons = [24, 48, 72].filter((h) => h < config.horizonHours);
  for (const subH of subHorizons) {
    const slice = steps.filter((s) => s.timeHours <= subH + 1e-6);
    if (slice.length >= 2) {
      comparisonTable.push(...summarizeHorizonSlice(`${subH}h`, slice));
    }
  }
  comparisonTable.push(...summarizeHorizonSlice(`${config.horizonHours}h (Full)`, steps));

  const overallMeanDemand = mean(steps.map((s) => s.mean));
  const overallMaxMeanDemand = Math.max(...steps.map((s) => s.mean));
  const finalStepStdDev = steps[steps.length - 1]?.stdDev ?? 0;

  const limitations: string[] = [
    'Future electricity demand trajectories are probabilistic simulations conditional on the Ornstein-Uhlenbeck transition model and chosen parameters — not realized observations.',
    'Do not compute out-of-sample error metrics (MAE/RMSE) against future forecasts because future ground-truth observations do not yet exist; historical accuracy is evaluated strictly in the Model Validation module.',
  ];
  if (config.parameterSource === 'illustrative-manual') {
    limitations.push(
      'Active forecast parameters include manual or stress-scenario assumptions and must be interpreted as scenario projections rather than empirically calibrated estimates.'
    );
  }
  if (!activeDataset) {
    limitations.push(
      'No historical empirical dataset is currently loaded; forecast starting demand and seasonal baseline rely on manual simulator configuration.'
    );
  } else if (!calibration) {
    limitations.push(
      'Historical dataset is loaded, but OU parameters have not been calibrated via MLE in Parameter Calibration yet.'
    );
  }

  return {
    id: `fc-${Date.now()}-${config.seed}`,
    generatedAtIso: new Date().toISOString(),
    config: {
      ...config,
      additionalHarmonics: config.additionalHarmonics.map((h) => ({ ...h })),
    },
    initialDeviationX0,
    steps,
    hourlyDistribution,
    comparisonTable,
    peakAnalysis,
    overallMeanDemand,
    overallMaxMeanDemand,
    finalStepStdDev,
    zeroClippedRatio: zeroClippedPoints / Math.max(1, totalSimulatedPoints),
    executionTimeMs: Math.max(1, Math.round(performance.now() - tStart)),
    datasetMeta: {
      hasDataset: Boolean(activeDataset),
      datasetName: activeDataset?.name ?? null,
      dataCategory: activeDataset?.dataCategory ?? null,
      unit: config.unit,
      observations: activeDataset?.records.length ?? 0,
      hasCalibration: Boolean(calibration),
      calibratedDatasetName: calibration?.datasetName ?? null,
    },
    limitations,
  };
}

export function exportForecastCSV(forecast: ForecastResult): string {
  const c = forecast.config;
  const lines: string[] = [];
  lines.push('# STOCHASTIC ELECTRICITY DEMAND SIMULATOR - PROBABILISTIC FORECAST EXPORT');
  lines.push(`# Generated: ${forecast.generatedAtIso}`);
  lines.push(`# Parameter Source: ${c.parameterSource} | Scenario: ${c.scenario}`);
  lines.push(
    `# Dataset: ${forecast.datasetMeta.datasetName ?? 'None (Manual Config)'} | Unit: ${c.unit} | Paths: ${c.numPaths} | Horizon: ${c.horizonHours}h | dt: ${c.timeStepHours}h | Seed: ${c.seed}`
  );
  lines.push(
    `# Parameters: D0=${c.initialDemand}, L=${c.averageDemand}, A=${c.seasonalAmplitude}, phi=${c.seasonalPhase}, theta=${c.theta}, mu=${c.mu}, sigma=${c.sigma}, C=${c.capacityThreshold}`
  );
  lines.push('');
  lines.push(
    'step,time_hours,clock_label,seasonal_baseline,analytical_ou_mean,mc_expected_demand,mc_median,mc_std_dev,p02_5,p05,p25,p75,p95,p97_5,pi90_width,pi95_width,exceedance_prob_pct'
  );

  for (const s of forecast.steps) {
    lines.push(
      [
        s.step,
        s.timeHours.toFixed(4),
        s.clockLabel,
        s.seasonalBaseline.toFixed(4),
        s.analyticalOuMean.toFixed(4),
        s.mean.toFixed(4),
        s.median.toFixed(4),
        s.stdDev.toFixed(4),
        s.p02_5.toFixed(4),
        s.p05.toFixed(4),
        s.p25.toFixed(4),
        s.p75.toFixed(4),
        s.p95.toFixed(4),
        s.p97_5.toFixed(4),
        s.pi90Width.toFixed(4),
        s.pi95Width.toFixed(4),
        (s.exceedanceProb * 100).toFixed(3),
      ].join(',')
    );
  }
  return lines.join('\n');
}

export function exportForecastPathsCSV(forecast: ForecastResult): string {
  const c = forecast.config;
  const sampleCount = forecast.steps[0]?.samplePaths.length ?? 0;
  const lines: string[] = [];
  lines.push('# STOCHASTIC ELECTRICITY DEMAND SIMULATOR - SAMPLE SCENARIO TRAJECTORIES');
  lines.push(`# Generated: ${forecast.generatedAtIso} | Seed: ${c.seed} | Scenario: ${c.scenario} | Unit: ${c.unit}`);
  const pathHeaders = Array.from({ length: sampleCount }, (_, i) => `path_${i + 1}`);
  lines.push(['step', 'time_hours', 'clock_label', 'expected_mean', ...pathHeaders].join(','));

  for (const s of forecast.steps) {
    lines.push(
      [
        s.step,
        s.timeHours.toFixed(4),
        s.clockLabel,
        s.mean.toFixed(4),
        ...s.samplePaths.map((v) => v.toFixed(4)),
      ].join(',')
    );
  }
  return lines.join('\n');
}

export function exportForecastSummaryMarkdown(forecast: ForecastResult): string {
  const c = forecast.config;
  const p = forecast.peakAnalysis;
  const rows = forecast.comparisonTable
    .map(
      (r) =>
        `| ${r.horizonLabel} | ${r.modelName} | ${r.meanDemand.toFixed(2)} | ${r.maxDemand.toFixed(2)} | ${r.stdDev.toFixed(2)} | [${r.interval90Lower.toFixed(2)}, ${r.interval90Upper.toFixed(2)}] |`
    )
    .join('\n');

  return [
    '# Probabilistic Electricity Demand Forecast Summary',
    '',
    `- **Generated**: ${forecast.generatedAtIso}`,
    `- **Active Historical Dataset**: ${forecast.datasetMeta.datasetName ?? 'None (Manual Simulator Parameters)'}`,
    `- **Parameter Provenance**: ${c.parameterSource} (Scenario: \`${c.scenario}\`)`,
    `- **Horizon**: ${c.horizonHours} hours (dt = ${c.timeStepHours}h, ${forecast.steps.length - 1} steps)`,
    `- **Monte Carlo Paths**: ${c.numPaths.toLocaleString()} (Seed ${c.seed})`,
    `- **Unit**: ${c.unit}`,
    '',
    '## Model Parameters',
    `- Initial Demand $D(0)$: ${c.initialDemand.toFixed(3)} ${c.unit} (Initial Deviation $X(0)$: ${forecast.initialDeviationX0.toFixed(3)} ${c.unit})`,
    `- Seasonal Baseline: $L=${c.averageDemand.toFixed(3)}$, $A=${c.seasonalAmplitude.toFixed(3)}$, $\\phi=${c.seasonalPhase.toFixed(4)}$ rad`,
    `- Ornstein-Uhlenbeck: $\\theta=${c.theta.toFixed(4)}\\text{ h}^{-1}$, $\\mu=${c.mu.toFixed(4)}$, $\\sigma=${c.sigma.toFixed(4)}$`,
    `- Capacity Threshold: $C=${c.capacityThreshold.toFixed(2)}$ ${c.unit}`,
    '',
    '## Peak Demand Forecast Summary',
    `- **Expected Peak Demand**: ${p.expectedPeakDemand.toFixed(2)} ${c.unit} (Median: ${p.medianPeakDemand.toFixed(2)} ${c.unit})`,
    `- **Peak 90% Interval [P05, P95]**: [${p.peakP05.toFixed(2)}, ${p.peakP95.toFixed(2)}] ${c.unit} (Width: ${p.peakUncertaintyWidth90.toFixed(2)} ${c.unit})`,
    `- **Peak P99 / Max Simulated**: ${p.peakP99.toFixed(2)} / ${p.maxSimulatedPeak.toFixed(2)} ${c.unit}`,
    `- **Expected Time of Peak**: +${p.expectedTimeOfPeakHours.toFixed(1)}h (Modal Clock Hour: ${p.modalPeakClockLabel})`,
    `- **P(Peak > Capacity C)**: ${(p.capacityExceedanceProb * 100).toFixed(2)}%`,
    '',
    '## Forecast Model Comparison Table',
    '| Forecast Horizon | Model | Mean Demand | Maximum Demand | Standard Deviation | 90% Interval |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
    rows,
    '',
    '## Methodological Notes & Limitations',
    ...forecast.limitations.map((l) => `- ${l}`),
  ].join('\n');
}

function renderForecastFanChartDataUrl(forecast: ForecastResult): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const padL = 72;
    const padR = 24;
    const padT = 32;
    const padB = 46;
    const w = canvas.width - padL - padR;
    const h = canvas.height - padT - padB;

    const steps = forecast.steps;
    const maxT = Math.max(1, steps[steps.length - 1]?.timeHours ?? 1);
    let minY = forecast.config.capacityThreshold;
    let maxY = forecast.config.capacityThreshold;
    for (const s of steps) {
      if (s.p02_5 < minY) minY = s.p02_5;
      if (s.p97_5 > maxY) maxY = s.p97_5;
      if (s.seasonalBaseline < minY) minY = s.seasonalBaseline;
      if (s.seasonalBaseline > maxY) maxY = s.seasonalBaseline;
    }
    const spanY = Math.max(1e-3, maxY - minY);
    minY = Math.max(0, minY - spanY * 0.08);
    maxY = maxY + spanY * 0.08;

    const toX = (t: number) => padL + (t / maxT) * w;
    const toY = (v: number) => padT + h - ((v - minY) / Math.max(1e-6, maxY - minY)) * h;

    // Gridlines
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#475569';
    for (let i = 0; i <= 4; i++) {
      const val = minY + ((maxY - minY) * i) / 4;
      const y = toY(val);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + w, y);
      ctx.stroke();
      ctx.fillText(val.toFixed(1), 10, y + 4);
    }

    // 95% PI Band
    ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = toX(s.timeHours);
      const y = toY(s.p97_5);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = steps.length - 1; i >= 0; i--) {
      ctx.lineTo(toX(steps[i].timeHours), toY(steps[i].p02_5));
    }
    ctx.closePath();
    ctx.fill();

    // 90% PI Band
    ctx.fillStyle = 'rgba(6, 182, 212, 0.22)';
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = toX(s.timeHours);
      const y = toY(s.p95);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = steps.length - 1; i >= 0; i--) {
      ctx.lineTo(toX(steps[i].timeHours), toY(steps[i].p05));
    }
    ctx.closePath();
    ctx.fill();

    // Capacity line
    const capY = toY(forecast.config.capacityThreshold);
    ctx.strokeStyle = '#E11D48';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(padL, capY);
    ctx.lineTo(padL + w, capY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Seasonal baseline
    ctx.strokeStyle = '#64748B';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = toX(s.timeHours);
      const y = toY(s.seasonalBaseline);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Expected Demand Mean
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = toX(s.timeHours);
      const y = toY(s.mean);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Title & legend
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(
      `Stochastic Forecast Fan Chart (${forecast.config.horizonHours}h, ${forecast.config.numPaths.toLocaleString()} paths, ${forecast.config.unit})`,
      padL,
      20
    );

    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText('Blue: Expected Mean | Shaded: 90% & 95% Prediction Intervals | Gray Dashed: m(t) | Red Dashed: Capacity C', padL, canvas.height - 14);

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function exportForecastPDF(forecast: ForecastResult): void {
  const c = forecast.config;
  const p = forecast.peakAnalysis;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const maxWidth = pageWidth - margin * 2;
  let y = 16;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 14) {
      doc.addPage();
      y = 16;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text('Stochastic Electricity Demand Forecast Report', margin, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Generated: ${forecast.generatedAtIso.slice(0, 19).replace('T', ' ')} UTC | Scenario: ${c.scenario} | Provenance: ${c.parameterSource}`,
    margin,
    y
  );
  y += 6;

  const chartUrl = renderForecastFanChartDataUrl(forecast);
  if (chartUrl) {
    ensureSpace(68);
    doc.addImage(chartUrl, 'PNG', margin, y, maxWidth, 64);
    y += 68;
  }

  const addSection = (title: string, lines: string[]) => {
    ensureSpace(16 + lines.length * 4.6);
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pageWidth - margin, y);
    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(14, 116, 144);
    doc.text(title, margin, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    for (const line of lines) {
      const wrapped = doc.splitTextToSize(line, maxWidth);
      ensureSpace(wrapped.length * 4.3 + 1);
      doc.text(wrapped, margin, y);
      y += wrapped.length * 4.3 + 1;
    }
    y += 2;
  };

  addSection('1. Dataset & Simulation Configuration', [
    `Historical Dataset: ${forecast.datasetMeta.datasetName ?? 'None loaded (manual simulator settings)'} (${forecast.datasetMeta.observations} obs)`,
    `Horizon: ${c.horizonHours} hours | dt: ${c.timeStepHours}h | Paths: ${c.numPaths.toLocaleString()} | Seed: ${c.seed} | Unit: ${c.unit}`,
    `Initial Demand D(0): ${c.initialDemand.toFixed(2)} ${c.unit} (Initial deviation X(0): ${forecast.initialDeviationX0.toFixed(2)} ${c.unit})`,
    `Seasonal m(t): L = ${c.averageDemand.toFixed(2)}, A = ${c.seasonalAmplitude.toFixed(2)}, phi = ${c.seasonalPhase.toFixed(4)} rad`,
    `OU Dynamics: theta = ${c.theta.toFixed(4)} /h, mu = ${c.mu.toFixed(4)}, sigma = ${c.sigma.toFixed(4)} | Capacity C = ${c.capacityThreshold.toFixed(2)} ${c.unit}`,
  ]);

  addSection('2. Peak Demand & Capacity Exceedance Analysis', [
    `Expected Peak Demand: ${p.expectedPeakDemand.toFixed(2)} ${c.unit} (Median: ${p.medianPeakDemand.toFixed(2)} ${c.unit}, Std: ${p.peakStdDev.toFixed(2)} ${c.unit})`,
    `Peak 90% Interval [P05, P95]: [${p.peakP05.toFixed(2)}, ${p.peakP95.toFixed(2)}] ${c.unit} | P99: ${p.peakP99.toFixed(2)} ${c.unit}`,
    `Expected Time of Peak: +${p.expectedTimeOfPeakHours.toFixed(1)}h | Modal Peak Clock Hour: ${p.modalPeakClockLabel}`,
    `Probability of Peak Exceeding Capacity C: ${(p.capacityExceedanceProb * 100).toFixed(2)}%`,
  ]);

  addSection(
    '3. Model Comparison Summary',
    forecast.comparisonTable.map(
      (r) =>
        `${r.horizonLabel} | ${r.modelName}: Mean=${r.meanDemand.toFixed(2)} ${c.unit}, Max=${r.maxDemand.toFixed(2)} ${c.unit}, Std=${r.stdDev.toFixed(2)}, 90% PI=[${r.interval90Lower.toFixed(2)}, ${r.interval90Upper.toFixed(2)}]`
    )
  );

  addSection('4. Methodological Scope & Limitations', forecast.limitations);

  doc.save(`stochastic-forecast-${c.horizonHours}h-seed${c.seed}.pdf`);
}
