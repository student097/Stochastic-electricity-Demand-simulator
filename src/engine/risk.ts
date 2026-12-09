import {
  CalibrationResult,
  DatasetContainer,
  DemandRiskQuantiles,
  MeasurementUnit,
  ModelParameters,
  PeakTailCurvePoint,
  RiskAnalysisConfig,
  RiskConfidenceLevel,
  RiskHeatmapCell,
  RiskMetrics,
  RiskScenarioId,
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
import {
  applyNonNegativeDemandConstraint,
  computeExactOUCoefficients,
  DEFAULT_PARAMETERS,
  evaluateSeasonalDemand,
  validateParameters,
} from './stochastic';

interface InternalRiskSimOutput {
  simulation: SimulationResult;
  warningPeakExceedCount: number;
  warningStepProb: number[];
  pathExceedSteps: number[];
  pathTotalExcess: number[];
  pathMaxExcess: number[];
}

export const QUANTILE_METHOD_LABEL =
  'Hyndman-Fan Type 7 Linear Interpolation (p_k = k/(N-1))';

export function convertEnergyToMWh(energyNativeUnitHours: number, unit: MeasurementUnit): number {
  switch (unit) {
    case 'GW':
      return energyNativeUnitHours * 1000;
    case 'MW':
    case 'MWh':
      return energyNativeUnitHours;
    case 'kW':
    case 'kWh':
      return energyNativeUnitHours / 1000;
    case 'Wh':
      return energyNativeUnitHours / 1_000_000;
    default:
      return energyNativeUnitHours;
  }
}

export function formatEnergyUnitLabel(unit: MeasurementUnit): string {
  switch (unit) {
    case 'kW':
      return 'kWh';
    case 'MW':
      return 'MWh';
    case 'GW':
      return 'GWh';
    default:
      return `${unit}·h`;
  }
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
 * Exact Monte Carlo risk trajectory engine mirroring `runMonteCarloSimulation`
 * bit-for-bit while additionally capturing warning-threshold exceedance statistics
 * and per-path exceedance counts/durations in a single pass.
 */
function simulateRiskPaths(
  params: ModelParameters,
  warningThreshold: number
): InternalRiskSimOutput {
  const tStart = performance.now();
  const check = validateParameters(params);
  if (!check.valid) {
    throw new Error(check.errors[0]);
  }

  const numPaths = params.numPaths;
  const dt = params.timeStepHours;
  const numSteps = Math.round(params.horizonHours / dt);
  const sqrtDt = Math.sqrt(dt);
  const { decay, condStd } = computeExactOUCoefficients(params.theta, params.sigma, dt);
  const rng = createPRNG(params.seed);
  const nextNormal = createNormalSampler(rng);
  const sampleCount = Math.min(24, numPaths);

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

  const m0 = evaluateSeasonalDemand(0, params);
  for (let p = 0; p < numPaths; p++) {
    xCurrent[p] = params.initialDeviation;
    const constrained = applyNonNegativeDemandConstraint(m0 + xCurrent[p]);
    if (constrained.wasClipped) zeroClippedPoints++;
    totalSimulatedPoints++;
    const val = constrained.value;
    stepBuffer[p] = val;
    pathMax[p] = val;
    if (val > params.capacityThreshold) {
      const exc = val - params.capacityThreshold;
      pathExceedSteps[p]++;
      pathTotalExcess[p] += exc;
      if (exc > pathMaxExcess[p]) pathMaxExcess[p] = exc;
    }
    if (val > maxSimulatedDemand) maxSimulatedDemand = val;
    if (val < minSimulatedDemand) minSimulatedDemand = val;
  }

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
  const warningStepProb: number[] = [];

  const recordStepStats = (stepIdx: number, tHours: number, seasonalMean: number) => {
    sortedBuffer.set(stepBuffer);
    sortedBuffer.sort();

    let sum = 0;
    let exceedCount = 0;
    let warnCount = 0;
    let exceedAmountSum = 0;
    for (let p = 0; p < numPaths; p++) {
      const val = stepBuffer[p];
      sum += val;
      if (val > params.capacityThreshold) {
        exceedCount++;
        exceedAmountSum += val - params.capacityThreshold;
      }
      if (val > warningThreshold) {
        warnCount++;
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

    warningStepProb.push(warnCount / numPaths);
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

  const terminalValues = Array.from(stepBuffer);
  const finalStepStats = timeSteps[timeSteps.length - 1];
  const pathMaxValues = Array.from(pathMax);
  const pathMaxSorted = Float64Array.from(pathMax).sort();
  const expectedMaxDemand = mean(pathMaxValues);
  const peakDemandP95 = quantileSorted(pathMaxSorted, 0.95);
  const peakDemandP99 = quantileSorted(pathMaxSorted, 0.99);

  let peakExceedCount = 0;
  let warningPeakExceedCount = 0;
  for (let p = 0; p < numPaths; p++) {
    if (pathMax[p] > params.capacityThreshold) peakExceedCount++;
    if (pathMax[p] > warningThreshold) warningPeakExceedCount++;
  }

  let stepwiseProbSum = 0;
  for (let i = 0; i < timeSteps.length; i++) {
    stepwiseProbSum += timeSteps[i].exceedanceProb;
  }

  const overallMean = pooledCount > 0 ? pooledMean : 0;
  const overallStdDev =
    totalSimulatedPoints < 2 || maxSimulatedDemand === minSimulatedDemand
      ? 0
      : Math.sqrt(Math.max(0, pooledM2) / (totalSimulatedPoints - 1));
  const terminalHistogram = buildHistogram(terminalValues, 24);
  const peakHistogram = buildHistogram(pathMaxValues, 24);
  const executionTimeMs = Math.max(1, Math.round(performance.now() - tStart));

  const pathExceedStepsArr = Array.from(pathExceedSteps);
  const pathTotalExcessArr = Array.from(pathTotalExcess);
  const pathMaxExcessArr = Array.from(pathMaxExcess);

  const simulation: SimulationResult = {
    id: `risk-sim-${Date.now()}-${params.seed}`,
    timestampIso: new Date().toISOString(),
    parameters: {
      ...params,
      additionalHarmonics: params.additionalHarmonics.map((h) => ({ ...h })),
    },
    timeSteps,
    terminalValues,
    pathMaxValues,
    pathExceedanceSteps: pathExceedStepsArr,
    pathTotalExcess: pathTotalExcessArr,
    pathMaxExcess: pathMaxExcessArr,
    terminalHistogram,
    peakHistogram,
    summary: {
      overallMean,
      overallStdDev,
      terminalMean: finalStepStats.mean,
      terminalMedian: finalStepStats.median,
      terminalStdDev: finalStepStats.stdDev,
      maxSimulatedDemand,
      minSimulatedDemand,
      expectedMaxDemand,
      peakDemandP95,
      peakDemandP99,
      peakExceedanceProbability: peakExceedCount / numPaths,
      stepwiseExceedanceProbability: stepwiseProbSum / timeSteps.length,
      zeroClippedPoints,
      totalSimulatedPoints,
      zeroClippedRatio: zeroClippedPoints / Math.max(1, totalSimulatedPoints),
      executionTimeMs,
    },
    brownianSamplePath,
  };

  return {
    simulation,
    warningPeakExceedCount,
    warningStepProb,
    pathExceedSteps: pathExceedStepsArr,
    pathTotalExcess: pathTotalExcessArr,
    pathMaxExcess: pathMaxExcessArr,
  };
}

/**
 * Lightweight exact path evaluator for Stress Scenario comparison.
 * Runs the EXACT active path count `params.numPaths` and shared `params.seed`
 * without per-step quantile array sorting so 10,000+ path stress tests execute in milliseconds
 * with zero silent path-count downsampling.
 */
function evaluateScenarioExactPaths(params: ModelParameters): {
  pathMaxValues: Float64Array;
  pathExceedSteps: Int32Array;
  pathTotalExcess: Float64Array;
  expectedMaxDemand: number;
} {
  const numPaths = params.numPaths;
  const dt = params.timeStepHours;
  const numSteps = Math.round(params.horizonHours / dt);
  const { decay, condStd } = computeExactOUCoefficients(params.theta, params.sigma, dt);
  const rng = createPRNG(params.seed);
  const nextNormal = createNormalSampler(rng);

  const xCurrent = new Float64Array(numPaths);
  const pathMax = new Float64Array(numPaths);
  const pathExceedSteps = new Int32Array(numPaths);
  const pathTotalExcess = new Float64Array(numPaths);

  const m0 = evaluateSeasonalDemand(0, params);
  for (let p = 0; p < numPaths; p++) {
    xCurrent[p] = params.initialDeviation;
    const d0 = applyNonNegativeDemandConstraint(m0 + xCurrent[p]).value;
    pathMax[p] = d0;
    if (d0 > params.capacityThreshold) {
      pathExceedSteps[p]++;
      pathTotalExcess[p] += d0 - params.capacityThreshold;
    }
  }

  for (let step = 1; step <= numSteps; step++) {
    const mT = evaluateSeasonalDemand(step * dt, params);
    for (let p = 0; p < numPaths; p++) {
      const z = nextNormal();
      const xNext = params.mu + (xCurrent[p] - params.mu) * decay + condStd * z;
      xCurrent[p] = xNext;
      const dVal = applyNonNegativeDemandConstraint(mT + xNext).value;
      if (dVal > pathMax[p]) pathMax[p] = dVal;
      if (dVal > params.capacityThreshold) {
        pathExceedSteps[p]++;
        pathTotalExcess[p] += dVal - params.capacityThreshold;
      }
    }
  }

  let peakSum = 0;
  for (let p = 0; p < numPaths; p++) {
    peakSum += pathMax[p];
  }

  return {
    pathMaxValues: pathMax,
    pathExceedSteps,
    pathTotalExcess,
    expectedMaxDemand: peakSum / Math.max(1, numPaths),
  };
}

/**
 * Computes Peak Demand Quantiles (Q90, Q95, Q99) and strict Upper-Tail Expected Shortfall:
 *   ES_alpha = E[M | M > Q_alpha]
 * plus Expected Tail Excess = ES_alpha - Q_alpha.
 *
 * Explicitly handles the edge case where 0 observations strictly exceed Q_alpha
 * (e.g., zero volatility sigma = 0 or discrete upper-boundary tie) by returning
 * ES_alpha = Q_alpha, tailExcess = 0, and tailCount = 0.
 */
export function computeDemandRiskQuantiles(
  sortedPeaks: ArrayLike<number>,
  capacity: number
): DemandRiskQuantiles {
  const n = sortedPeaks.length;
  if (n === 0) {
    return {
      quantileMethod: QUANTILE_METHOD_LABEL,
      q90: 0,
      q95: 0,
      q99: 0,
      es90: 0,
      es95: 0,
      es99: 0,
      esTailExcess90: 0,
      esTailExcess95: 0,
      esTailExcess99: 0,
      esExcess90: 0,
      esExcess95: 0,
      esExcess99: 0,
      tailCount90: 0,
      tailCount95: 0,
      tailCount99: 0,
    };
  }

  const q90 = quantileSorted(sortedPeaks, 0.9);
  const q95 = quantileSorted(sortedPeaks, 0.95);
  const q99 = quantileSorted(sortedPeaks, 0.99);

  const computeStrictTailAvg = (threshold: number) => {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const v = sortedPeaks[i];
      if (v > threshold + 1e-12) {
        sum += v;
        count++;
      }
    }
    if (count === 0) {
      return {
        es: threshold,
        tailExcess: 0,
        count: 0,
      };
    }
    const es = sum / count;
    return {
      es,
      tailExcess: Math.max(0, es - threshold),
      count,
    };
  };

  const t90 = computeStrictTailAvg(q90);
  const t95 = computeStrictTailAvg(q95);
  const t99 = computeStrictTailAvg(q99);

  return {
    quantileMethod: QUANTILE_METHOD_LABEL,
    q90,
    q95,
    q99,
    es90: t90.es,
    es95: t95.es,
    es99: t99.es,
    esTailExcess90: t90.tailExcess,
    esTailExcess95: t95.tailExcess,
    esTailExcess99: t99.tailExcess,
    esExcess90: Math.max(0, t90.es - capacity),
    esExcess95: Math.max(0, t95.es - capacity),
    esExcess99: Math.max(0, t99.es - capacity),
    tailCount90: t90.count,
    tailCount95: t95.count,
    tailCount99: t99.count,
  };
}

function buildPeakTailCurve(sortedPeaks: Float64Array, capacity: number): PeakTailCurvePoint[] {
  const levels = [50, 60, 70, 75, 80, 85, 90, 92.5, 95, 97.5, 99, 99.5];
  return levels.map((pct) => ({
    quantilePct: pct,
    quantileLabel: `P${pct}`,
    demand: Number(quantileSorted(sortedPeaks, pct / 100).toFixed(3)),
    exceedanceProbPct: Number((100 - pct).toFixed(1)),
    capacity,
  }));
}

function buildRiskHeatmap(
  timeSteps: TimeStepStats[],
  warningStepProb: number[],
  capacity: number,
  startHourOfDay: number,
  horizonHours: number
): { rows: string[]; cols: string[]; cells: RiskHeatmapCell[] } {
  if (timeSteps.length === 0) {
    return { rows: [], cols: [], cells: [] };
  }

  const colBlocks = [
    '00–03h',
    '03–06h',
    '06–09h',
    '09–12h',
    '12–15h',
    '15–18h',
    '18–21h',
    '21–24h',
  ];

  const totalDays = Math.max(1, Math.ceil((startHourOfDay + horizonHours) / 24));
  const daysPerRow = Math.max(1, Math.ceil(totalDays / 10));
  const numRows = Math.ceil(totalDays / daysPerRow);

  const rows: string[] = [];
  for (let r = 0; r < numRows; r++) {
    const dStart = r * daysPerRow + 1;
    const dEnd = Math.min(totalDays, (r + 1) * daysPerRow);
    rows.push(dStart === dEnd ? `Day ${dStart}` : `Days ${dStart}–${dEnd}`);
  }

  interface BucketAgg {
    count: number;
    probSum: number;
    warnSum: number;
    meanSum: number;
    excessSum: number;
  }

  const grid: BucketAgg[][] = Array.from({ length: numRows }, () =>
    Array.from({ length: 8 }, () => ({
      count: 0,
      probSum: 0,
      warnSum: 0,
      meanSum: 0,
      excessSum: 0,
    }))
  );

  for (let i = 0; i < timeSteps.length; i++) {
    const ts = timeSteps[i];
    const absHour = startHourOfDay + ts.timeHours;
    const dayIdx = Math.floor(absHour / 24);
    const rowIdx = Math.min(numRows - 1, Math.floor(dayIdx / daysPerRow));
    const hourOfDay = ((absHour % 24) + 24) % 24;
    const colIdx = Math.min(7, Math.floor(hourOfDay / 3));

    const b = grid[rowIdx][colIdx];
    b.count++;
    b.probSum += ts.exceedanceProb * 100;
    b.warnSum += (warningStepProb[i] ?? 0) * 100;
    b.meanSum += ts.mean;
    b.excessSum += ts.expectedExceedance;
  }

  const cells: RiskHeatmapCell[] = [];
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < 8; c++) {
      const b = grid[r][c];
      const meanDemand = b.count > 0 ? b.meanSum / b.count : 0;
      const exceedanceProbPct = b.count > 0 ? b.probSum / b.count : 0;
      const warningProbPct = b.count > 0 ? b.warnSum / b.count : 0;
      const meanExcess = b.count > 0 ? b.excessSum / b.count : 0;
      const marginPct =
        b.count > 0 && capacity > 0 ? ((capacity - meanDemand) / capacity) * 100 : 0;
      cells.push({
        rowLabel: rows[r],
        colLabel: colBlocks[c],
        rowIndex: r,
        colIndex: c,
        exceedanceProbPct,
        warningProbPct,
        meanDemand,
        meanExcess,
        marginPct,
      });
    }
  }

  return { rows, cols: colBlocks, cells };
}

function resolveScenarioLabel(id: RiskScenarioId): { label: string; isStressTest: boolean } {
  switch (id) {
    case 'calibrated':
      return { label: 'Empirically Calibrated Baseline', isStressTest: false };
    case 'high-demand':
      return { label: 'High-Demand Stress Scenario (+12% L)', isStressTest: true };
    case 'low-demand':
      return { label: 'Low-Demand Stress Scenario (−12% L)', isStressTest: true };
    case 'high-vol':
      return { label: 'High-Volatility Stress Scenario (+40% σ)', isStressTest: true };
    case 'low-vol':
      return { label: 'Low-Volatility Stress Scenario (−35% σ)', isStressTest: true };
    case 'custom':
      return { label: 'Custom Hypothetical Stress Scenario', isStressTest: true };
    case 'active':
    default:
      return { label: 'Active Simulation Configuration', isStressTest: false };
  }
}

export function buildRiskReportMarkdown(params: {
  metrics: Omit<RiskMetrics, 'riskReportMarkdown'>;
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
}): string {
  const { metrics: m, activeDataset, calibration } = params;
  const q = m.demandRiskQuantiles;
  const confLabel = `${Math.round(m.confidenceLevel * 100)}%`;
  const activeEs =
    m.confidenceLevel === 0.99 ? q.es99 : m.confidenceLevel === 0.95 ? q.es95 : q.es90;
  const activeQ =
    m.confidenceLevel === 0.99 ? q.q99 : m.confidenceLevel === 0.95 ? q.q95 : q.q90;
  const activeTailExcess =
    m.confidenceLevel === 0.99
      ? q.esTailExcess99
      : m.confidenceLevel === 0.95
      ? q.esTailExcess95
      : q.esTailExcess90;
  const activeTailCount =
    m.confidenceLevel === 0.99
      ? q.tailCount99
      : m.confidenceLevel === 0.95
      ? q.tailCount95
      : q.tailCount90;

  const lines: string[] = [];
  lines.push('# Stochastic Electricity Demand Risk Analysis Report');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('## 1. Dataset Status & Calibration Provenance');
  lines.push(
    `- **Parameter Source Mode**: ${
      m.isEmpiricallyCalibrated
        ? 'Empirically Calibrated from Uploaded Historical Data'
        : m.isStressTest
        ? 'Hypothetical Stress-Test Perturbation of Simulation Parameters'
        : 'Simulated from Active Configured Parameters'
    }`
  );
  if (activeDataset) {
    lines.push(`- **Dataset Status**: Loaded — ${activeDataset.name}`);
    lines.push(
      `- **Dataset Classification**: ${activeDataset.sourceType} (${
        activeDataset.isSyntheticDemo ? 'Synthetic Demonstration Data' : 'Empirical Historical Data'
      })`
    );
    lines.push(
      `- **Observations**: ${activeDataset.cleaning.validRowsKept.toLocaleString()} valid rows (${activeDataset.unit})`
    );
  } else {
    lines.push('- **Dataset Status**: No historical dataset uploaded (running purely on configured stochastic parameters).');
  }
  if (calibration) {
    lines.push(
      `- **Empirical Calibration Snapshot**: ${calibration.datasetName} (θ=${calibration.ou.theta.value.toFixed(
        4
      )} h⁻¹, μ=${calibration.ou.mu.value.toFixed(3)}, σ=${calibration.ou.sigma.value.toFixed(
        3
      )} ${calibration.unit}/√h)`
    );
  }
  lines.push('');
  lines.push('## 2. Active Simulation & Capacity Configuration');
  lines.push(`- **Active Monte Carlo Path Count (N)**: ${m.numPaths.toLocaleString()} paths`);
  lines.push(`- **Random Seed**: ${m.seed}`);
  lines.push(`- **Forecast Horizon (T)**: ${m.horizonHours} hours`);
  lines.push(`- **Time Step (Δt)**: ${m.dtHours} hours`);
  lines.push(`- **Available Capacity Threshold (C)**: ${m.capacityThreshold.toFixed(2)} ${m.unit}`);
  lines.push(`- **Operational Demand Threshold**: ${m.warningThreshold.toFixed(2)} ${m.unit}`);
  lines.push(`- **Initial Electricity Demand D(0)**: ${m.initialDemandUsed.toFixed(2)} ${m.unit}`);
  lines.push(`- **Selected Confidence Level**: ${confLabel}`);
  lines.push(`- **Scenario Mode**: ${m.scenarioLabel} (${m.isStressTest ? 'Hypothetical Stress Test' : 'Baseline'})`);
  lines.push('');
  lines.push('## 3. Stochastic Model & Parameters');
  lines.push('$$D_t = \\max\\left(0,\\; m(t) + X_t\\right), \\quad dX_t = \\theta(\\mu - X_t)\\,dt + \\sigma\\,dW_t$$');
  lines.push('');
  lines.push(`- Baseline Mean ($L$): ${m.effectiveParameters.L.toFixed(3)} ${m.unit}`);
  lines.push(`- Seasonal Amplitude ($A$): ${m.effectiveParameters.A.toFixed(3)} ${m.unit}`);
  lines.push(`- Seasonal Phase ($\\phi$): ${m.effectiveParameters.phi.toFixed(4)} rad`);
  lines.push(`- Mean-Reversion Speed ($\\theta$): ${m.effectiveParameters.theta.toFixed(4)} h⁻¹`);
  lines.push(`- Long-Run Deviation Mean ($\\mu$): ${m.effectiveParameters.mu.toFixed(4)} ${m.unit}`);
  lines.push(`- Volatility ($\\sigma$): ${m.effectiveParameters.sigma.toFixed(4)} ${m.unit}/√h`);
  lines.push('');
  lines.push('## 4. Risk Metric Definitions');
  lines.push('- **Path Maximum Peak Demand ($M_i$)**: $M_i = \\max_{t \\in [0,T]} D_{i,t}$ for path $i = 1,\\dots,N$.');
  lines.push('- **Horizon Capacity Exceedance Probability $P(M > C)$**: $\\frac{1}{N} \\sum_{i=1}^N \\mathbb{I}(M_i > C)$ — probability of at least one capacity exceedance during the horizon.');
  lines.push('- **Stepwise Exceedance Probability $P(D_t > C)$**: $\\frac{1}{N} \\sum_{i=1}^N \\mathbb{I}(D_{i,t} > C)$ — exceedance probability at each individual discrete time step $t$.');
  lines.push(`- **Peak Quantiles ($Q_{90}, Q_{95}, Q_{99}$)**: Computed via ${q.quantileMethod} over all $N=${m.numPaths.toLocaleString()}$ active paths.`);
  lines.push('- **Expected Shortfall ($\\text{ES}_\\alpha$)**: $\\text{ES}_\\alpha = \\mathbb{E}[M \\mid M > Q_\\alpha]$, conditional mean peak demand in the upper tail (physical electricity load risk, not financial portfolio loss).');
  lines.push('- **Expected Tail Excess**: $\\text{ES}_\\alpha - Q_\\alpha$ (equals $0$ when 0 paths strictly exceed $Q_\\alpha$).');
  lines.push('- **Expected Energy Above Capacity (MWh)**: $\\mathbb{E}[\\sum_t \\max(D_t - C, 0)\\,\\Delta t]$ integrated over $\\Delta t$ hours and converted strictly to MWh.');
  lines.push('');
  lines.push('## 5. Calculated Risk Metrics');
  lines.push('| Metric | Value | Unit / Basis |');
  lines.push('|---|---:|---|');
  lines.push(`| Horizon Exceedance Probability P(M > C) (≥1 step > C) | ${(m.peakExceedanceProbability * 100).toFixed(2)}% | Risk Tier: ${m.riskLevel} |`);
  lines.push(`| Max / Mean Individual Time-Step P(D_t > C) | ${(m.maxStepwiseExceedanceProb * 100).toFixed(2)}% / ${(m.avgStepwiseExceedanceProb * 100).toFixed(2)}% | Across ${m.horizonHours}h steps |`);
  lines.push(`| Terminal Step Exceedance P(D_T > C) | ${(m.terminalExceedanceProbability * 100).toFixed(2)}% | At t = ${m.horizonHours}h |`);
  lines.push(`| Expected Maximum Demand E[M] | ${m.expectedMaxDemand.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Median Maximum Demand Q50(M) | ${m.medianMaxDemand.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Maximum Simulated Demand max_i M_i | ${m.maxSimulatedDemand.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Peak Quantiles (Q90 / Q95 / Q99) | ${q.q90.toFixed(2)} / ${q.q95.toFixed(2)} / ${q.q99.toFixed(2)} | ${m.unit} |`);
  lines.push(`| Expected Shortfall ES_${Math.round(m.confidenceLevel * 100)} = E[M \\| M > Q_${Math.round(m.confidenceLevel * 100)}] | ${activeEs.toFixed(3)} | ${m.unit} (${activeTailCount} tail paths) |`);
  lines.push(`| Expected Tail Excess (ES_${Math.round(m.confidenceLevel * 100)} − Q_${Math.round(m.confidenceLevel * 100)}) | ${activeTailExcess.toFixed(3)} | ${m.unit} |`);
  lines.push(`| All-Level Expected Shortfall (ES90 / ES95 / ES99) | ${q.es90.toFixed(2)} / ${q.es95.toFixed(2)} / ${q.es99.toFixed(2)} | ${m.unit} |`);
  lines.push(`| Expected Exceedance Time Steps | ${m.expectedExceedanceEvents.toFixed(2)} | steps (Δt=${m.dtHours}h) |`);
  lines.push(`| Expected Exceedance Duration | ${m.expectedExceedanceDurationHours.toFixed(2)} | hours (max ${m.maxExceedanceDurationHours.toFixed(2)} h) |`);
  lines.push(`| Average Conditional Excess E[D_t − C \\| D_t > C] | ${m.avgExceedanceAmountWhenPositive.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Maximum Exceedance Amount max(D_t − C) | ${m.maxSimulatedExceedanceAmount.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Expected Maximum Excess per Horizon E[max(M − C, 0)] | ${m.expectedMaxExcessPerHorizon.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Conditional Peak Excess E[M − C \\| M > C] | ${m.expectedExceedanceGivenExceedance.toFixed(3)} | ${m.unit} |`);
  lines.push(`| Expected Energy Above Capacity (Native / MWh) | ${m.expectedEnergyAtRiskHours.toFixed(3)} ${formatEnergyUnitLabel(m.unit)} / ${m.expectedEnergyAboveCapacityMWh.toFixed(4)} MWh | Energy (MWh) |`);
  lines.push('');
  lines.push(`## 6. Stress Testing Results (All Scenarios Run on N=${m.numPaths.toLocaleString()} Paths, Seed=${m.seed})`);
  lines.push('| Scenario | Classification | Paths | L | σ | Exp. Peak | P(M > C) | Q95 | ES95 | Tail Excess (ES95−Q95) | Energy (MWh) |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const row of m.scenarioComparison) {
    lines.push(
      `| ${row.name} | ${row.isStressTest ? 'Hypothetical Stress' : 'Active Baseline'} | ${row.numPaths.toLocaleString()} | ${row.averageDemand.toFixed(1)} | ${row.sigma.toFixed(2)} | ${row.expectedMax.toFixed(2)} | ${row.peakExceedanceProbPct.toFixed(2)}% | ${row.p95Peak.toFixed(2)} | ${row.es95.toFixed(2)} | ${row.esTailExcess95.toFixed(2)} | ${row.expectedEnergyMWh.toFixed(3)} |`
    );
  }
  lines.push('');
  lines.push('## 7. Methodological Limitations');
  lines.push(
    '- Stress scenarios evaluate hypothetical parameter perturbations rather than historical observations. Single-factor Gaussian OU deviations assume homoscedastic volatility and exclude forced generator outages or abrupt heatwave jump regimes.'
  );
  return lines.join('\n');
}

function finalizeRiskMetricsFromSim(args: {
  sim: SimulationResult;
  capacity: number;
  warningThreshold: number;
  confidenceLevel: RiskConfidenceLevel;
  scenarioId: RiskScenarioId;
  scenarioLabel: string;
  isStressTest: boolean;
  isEmpiricallyCalibrated: boolean;
  hasActiveSimulation: boolean;
  initialDemandUsed: number;
  warningPeakExceedCount: number;
  warningStepProb: number[];
  pathExceedSteps: number[];
  pathTotalExcess: number[];
  pathMaxExcess: number[];
  validationWarnings: string[];
  scenarioComparison: RiskMetrics['scenarioComparison'];
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
}): RiskMetrics {
  const {
    sim,
    capacity,
    warningThreshold,
    confidenceLevel,
    scenarioId,
    scenarioLabel,
    isStressTest,
    isEmpiricallyCalibrated,
    hasActiveSimulation,
    initialDemandUsed,
    warningPeakExceedCount,
    warningStepProb,
    pathExceedSteps,
    pathTotalExcess,
    pathMaxExcess,
    validationWarnings,
    scenarioComparison,
    activeDataset,
    calibration,
  } = args;

  const p = sim.parameters;
  const numPaths = Math.max(1, sim.pathMaxValues.length);
  const dt = p.timeStepHours;

  const sortedPeaks = Float64Array.from(sim.pathMaxValues).sort();
  const sortedTerminal = Float64Array.from(sim.terminalValues).sort();

  let peakExceedCount = 0;
  let peakExceedSum = 0;
  let peakMaxSum = 0;
  let totalExceedEventsAllPaths = 0;
  let maxExceedStepsOnePath = 0;
  let totalExcessAcrossAllPathSteps = 0;
  let maxSimulatedExceedanceAmount = 0;

  for (let i = 0; i < numPaths; i++) {
    const pk = sim.pathMaxValues[i];
    peakMaxSum += pk;
    if (pk > capacity) {
      peakExceedCount++;
      peakExceedSum += pk - capacity;
    }
    const exSteps = pathExceedSteps[i] ?? 0;
    totalExceedEventsAllPaths += exSteps;
    if (exSteps > maxExceedStepsOnePath) maxExceedStepsOnePath = exSteps;
    totalExcessAcrossAllPathSteps += pathTotalExcess[i] ?? 0;
    const pMaxEx = pathMaxExcess[i] ?? Math.max(0, pk - capacity);
    if (pMaxEx > maxSimulatedExceedanceAmount) maxSimulatedExceedanceAmount = pMaxEx;
  }

  let terminalExceedCount = 0;
  for (let i = 0; i < sortedTerminal.length; i++) {
    if (sortedTerminal[i] > capacity) terminalExceedCount++;
  }

  const peakExceedanceProbability = peakExceedCount / numPaths;
  const terminalExceedanceProbability = terminalExceedCount / Math.max(1, sortedTerminal.length);
  const expectedMaxDemand = peakMaxSum / numPaths;
  const expectedExceedanceGivenExceedance =
    peakExceedCount > 0 ? peakExceedSum / peakExceedCount : 0;
  const expectedUnconditionalExceedance = peakExceedSum / numPaths;

  const expectedExceedanceEvents = totalExceedEventsAllPaths / numPaths;
  const expectedExceedanceDurationHours = expectedExceedanceEvents * dt;
  const maxExceedanceDurationHours = maxExceedStepsOnePath * dt;
  const avgExceedanceAmountWhenPositive =
    totalExceedEventsAllPaths > 0 ? totalExcessAcrossAllPathSteps / totalExceedEventsAllPaths : 0;
  const expectedEnergyAtRiskHours = (totalExcessAcrossAllPathSteps * dt) / numPaths;
  const expectedEnergyAboveCapacityMWh = convertEnergyToMWh(expectedEnergyAtRiskHours, p.unit);

  let stepwiseExcessSum = 0;
  let maxStepwiseExceedanceProb = 0;
  let stepwiseProbSum = 0;
  const hourlyExceedanceCurve = sim.timeSteps.map((ts, idx) => {
    stepwiseExcessSum += ts.expectedExceedance;
    stepwiseProbSum += ts.exceedanceProb;
    if (ts.exceedanceProb > maxStepwiseExceedanceProb) {
      maxStepwiseExceedanceProb = ts.exceedanceProb;
    }
    return {
      timeHours: ts.timeHours,
      clockLabel: ts.clockLabel,
      exceedanceProbPct: ts.exceedanceProb * 100,
      warningProbPct: (warningStepProb[idx] ?? 0) * 100,
      p05: ts.p05,
      p95: ts.p95,
      mean: ts.mean,
      capacity,
      warningThreshold,
      expectedExceedance: ts.expectedExceedance,
    };
  });
  const avgStepwiseExceedanceAllSteps =
    sim.timeSteps.length > 0 ? stepwiseExcessSum / sim.timeSteps.length : 0;
  const avgStepwiseExceedanceProb =
    sim.timeSteps.length > 0 ? stepwiseProbSum / sim.timeSteps.length : 0;

  let riskLevel: RiskMetrics['riskLevel'] = 'Low';
  if (peakExceedanceProbability >= 0.5) riskLevel = 'Critical';
  else if (peakExceedanceProbability >= 0.2) riskLevel = 'Elevated';
  else if (peakExceedanceProbability >= 0.05) riskLevel = 'Moderate';

  const demandRiskQuantiles = computeDemandRiskQuantiles(sortedPeaks, capacity);
  const medianMaxDemand = quantileSorted(sortedPeaks, 0.5);
  const quantiles = {
    p05: quantileSorted(sortedPeaks, 0.05),
    p25: quantileSorted(sortedPeaks, 0.25),
    p50: medianMaxDemand,
    p75: quantileSorted(sortedPeaks, 0.75),
    p95: demandRiskQuantiles.q95,
    p99: demandRiskQuantiles.q99,
  };

  const peakTailCurve = buildPeakTailCurve(sortedPeaks, capacity);
  const heatmap = buildRiskHeatmap(
    sim.timeSteps,
    warningStepProb,
    capacity,
    p.startHourOfDay,
    p.horizonHours
  );

  const partial: Omit<RiskMetrics, 'riskReportMarkdown'> = {
    capacityThreshold: capacity,
    warningThreshold,
    confidenceLevel,
    scenarioId,
    scenarioLabel,
    isStressTest,
    isEmpiricallyCalibrated,
    hasActiveSimulation,
    initialDemandUsed,
    horizonHours: p.horizonHours,
    numPaths,
    seed: p.seed,
    dtHours: dt,
    unit: p.unit,
    peakExceedanceProbability,
    terminalExceedanceProbability,
    maxStepwiseExceedanceProb,
    avgStepwiseExceedanceProb,
    pctPathsWithExceedance: peakExceedanceProbability * 100,
    pctPathsWithWarningExceedance: (warningPeakExceedCount / numPaths) * 100,
    expectedExceedanceEvents,
    expectedExceedanceDurationHours,
    maxExceedanceDurationHours,
    expectedMaxDemand,
    medianMaxDemand,
    maxSimulatedDemand: sim.summary.maxSimulatedDemand,
    expectedExceedanceGivenExceedance,
    expectedUnconditionalExceedance,
    expectedMaxExcessPerHorizon: expectedUnconditionalExceedance,
    avgExceedanceAmountWhenPositive,
    avgStepwiseExceedanceAllSteps,
    maxSimulatedExceedanceAmount,
    expectedEnergyAtRiskHours,
    expectedEnergyAboveCapacityMWh,
    quantiles,
    demandRiskQuantiles,
    riskLevel,
    hourlyExceedanceCurve,
    peakHistogram: sim.peakHistogram,
    peakTailCurve,
    heatmapRows: heatmap.rows,
    heatmapCols: heatmap.cols,
    heatmapCells: heatmap.cells,
    effectiveParameters: {
      L: p.averageDemand,
      A: p.seasonalAmplitude,
      phi: p.seasonalPhase,
      theta: p.theta,
      mu: p.mu,
      sigma: p.sigma,
      seed: p.seed,
    },
    validationWarnings,
    scenarioComparison,
  };

  return {
    ...partial,
    riskReportMarkdown: buildRiskReportMarkdown({
      metrics: partial,
      activeDataset,
      calibration,
    }),
  };
}

/**
 * Computes RiskMetrics directly from an existing SimulationResult without silently changing path count or seed.
 */
export function computeRiskMetrics(
  sim: SimulationResult,
  overrideCapacity?: number,
  includeScenarios = true
): RiskMetrics {
  const capacity =
    overrideCapacity !== undefined && Number.isFinite(overrideCapacity) && overrideCapacity > 0
      ? overrideCapacity
      : sim.parameters.capacityThreshold;
  const warningThreshold = Number((capacity * 0.9).toFixed(3));
  const simParamsMatch = Math.abs(capacity - sim.parameters.capacityThreshold) < 1e-9;

  let workingSim = sim;
  let pathExceedSteps = sim.pathExceedanceSteps ?? [];
  let pathTotalExcess = sim.pathTotalExcess ?? [];
  let pathMaxExcess = sim.pathMaxExcess ?? [];
  let warningPeakExceedCount = 0;
  let warningStepProb = sim.timeSteps.map(() => 0);

  if (!simParamsMatch || pathExceedSteps.length !== sim.pathMaxValues.length) {
    const evalOut = simulateRiskPaths(
      { ...sim.parameters, capacityThreshold: capacity },
      warningThreshold
    );
    workingSim = evalOut.simulation;
    pathExceedSteps = evalOut.pathExceedSteps;
    pathTotalExcess = evalOut.pathTotalExcess;
    pathMaxExcess = evalOut.pathMaxExcess;
    warningPeakExceedCount = evalOut.warningPeakExceedCount;
    warningStepProb = evalOut.warningStepProb;
  } else {
    for (let i = 0; i < workingSim.pathMaxValues.length; i++) {
      if (workingSim.pathMaxValues[i] > warningThreshold) warningPeakExceedCount++;
    }
  }

  let scenarioComparison: RiskMetrics['scenarioComparison'] = [];
  if (includeScenarios) {
    const base = { ...workingSim.parameters, capacityThreshold: capacity };
    scenarioComparison = evaluateScenarioSuite(base, workingSim, {
      pathExceedSteps,
      pathTotalExcess,
    });
  }

  const d0 =
    workingSim.timeSteps[0]?.mean ??
    evaluateSeasonalDemand(0, workingSim.parameters) + workingSim.parameters.initialDeviation;

  return finalizeRiskMetricsFromSim({
    sim: workingSim,
    capacity,
    warningThreshold,
    confidenceLevel: 0.95,
    scenarioId: 'active',
    scenarioLabel: 'Active Simulation Configuration',
    isStressTest: false,
    isEmpiricallyCalibrated: false,
    hasActiveSimulation: true,
    initialDemandUsed: d0,
    warningPeakExceedCount,
    warningStepProb,
    pathExceedSteps,
    pathTotalExcess,
    pathMaxExcess,
    validationWarnings: [],
    scenarioComparison,
    activeDataset: null,
    calibration: null,
  });
}

/**
 * Evaluates all 5 required Stress Testing scenarios using the EXACT active `numPaths`
 * and shared PRNG `seed` (Common Random Numbers) — never silently downsampling paths.
 */
function evaluateScenarioSuite(
  baseParams: ModelParameters,
  alreadySimulatedBase?: SimulationResult,
  alreadySimulatedPathStats?: { pathExceedSteps: number[]; pathTotalExcess: number[] }
): RiskMetrics['scenarioComparison'] {
  const configs: {
    id: RiskScenarioId;
    name: string;
    isStressTest: boolean;
    assumptionNote: string;
    params: ModelParameters;
  }[] = [
    {
      id: 'active',
      name: 'Base Scenario',
      isStressTest: false,
      assumptionNote: 'Active baseline parameters (1.0× L, 1.0× σ)',
      params: { ...baseParams },
    },
    {
      id: 'high-demand',
      name: 'High-Demand Scenario (+12% L)',
      isStressTest: true,
      assumptionNote: 'Hypothetical stress: baseline demand L × 1.12',
      params: {
        ...baseParams,
        averageDemand: Number((baseParams.averageDemand * 1.12).toFixed(3)),
      },
    },
    {
      id: 'low-demand',
      name: 'Low-Demand Scenario (−12% L)',
      isStressTest: true,
      assumptionNote: 'Hypothetical stress: baseline demand L × 0.88',
      params: {
        ...baseParams,
        averageDemand: Math.max(0.01, Number((baseParams.averageDemand * 0.88).toFixed(3))),
      },
    },
    {
      id: 'high-vol',
      name: 'High-Volatility Scenario (+40% σ)',
      isStressTest: true,
      assumptionNote: 'Hypothetical stress: volatility σ × 1.40',
      params: {
        ...baseParams,
        sigma: Number((baseParams.sigma * 1.4).toFixed(4)),
      },
    },
    {
      id: 'low-vol',
      name: 'Low-Volatility Scenario (−35% σ)',
      isStressTest: true,
      assumptionNote: 'Hypothetical stress: volatility σ × 0.65',
      params: {
        ...baseParams,
        sigma: Number((baseParams.sigma * 0.65).toFixed(4)),
      },
    },
  ];

  return configs.map((cfg, idx) => {
    let peaks: ArrayLike<number>;
    let exStepsArr: ArrayLike<number>;
    let exTotalArr: ArrayLike<number>;
    let expectedMaxDemand: number;

    if (
      idx === 0 &&
      alreadySimulatedBase &&
      alreadySimulatedBase.pathMaxValues.length === cfg.params.numPaths &&
      alreadySimulatedPathStats &&
      alreadySimulatedPathStats.pathExceedSteps.length === cfg.params.numPaths
    ) {
      peaks = alreadySimulatedBase.pathMaxValues;
      exStepsArr = alreadySimulatedPathStats.pathExceedSteps;
      exTotalArr = alreadySimulatedPathStats.pathTotalExcess;
      expectedMaxDemand = alreadySimulatedBase.summary.expectedMaxDemand;
    } else {
      const fast = evaluateScenarioExactPaths(cfg.params);
      peaks = fast.pathMaxValues;
      exStepsArr = fast.pathExceedSteps;
      exTotalArr = fast.pathTotalExcess;
      expectedMaxDemand = fast.expectedMaxDemand;
    }

    const n = peaks.length;
    const sorted = Float64Array.from(peaks).sort();
    const qInfo = computeDemandRiskQuantiles(sorted, cfg.params.capacityThreshold);
    const dt = cfg.params.timeStepHours;

    let exCount = 0;
    let exSum = 0;
    let stepsSum = 0;
    let totalStepExcess = 0;
    for (let i = 0; i < n; i++) {
      if (peaks[i] > cfg.params.capacityThreshold) {
        exCount++;
        exSum += peaks[i] - cfg.params.capacityThreshold;
      }
      stepsSum += exStepsArr[i] ?? 0;
      totalStepExcess += exTotalArr[i] ?? 0;
    }

    const expectedEnergyNative = (totalStepExcess * dt) / Math.max(1, n);
    const expectedEnergyMWh = convertEnergyToMWh(expectedEnergyNative, cfg.params.unit);

    return {
      id: cfg.id,
      name: cfg.name,
      isStressTest: cfg.isStressTest,
      assumptionNote: cfg.assumptionNote,
      numPaths: n,
      averageDemand: cfg.params.averageDemand,
      sigma: cfg.params.sigma,
      theta: cfg.params.theta,
      capacity: cfg.params.capacityThreshold,
      peakExceedanceProbPct: (exCount / Math.max(1, n)) * 100,
      expectedMax: expectedMaxDemand,
      q90: qInfo.q90,
      p95Peak: qInfo.q95,
      q99: qInfo.q99,
      es95: qInfo.es95,
      esTailExcess95: qInfo.esTailExcess95,
      expectedShortfall: exCount > 0 ? exSum / exCount : 0,
      expectedDurationHours: (stepsSum / Math.max(1, n)) * dt,
      expectedEnergyMWh,
      avgExcessWhenPositive: stepsSum > 0 ? totalStepExcess / stepsSum : 0,
    };
  });
}

export function validateRiskConfig(
  config: RiskAnalysisConfig,
  fallbackCapacity: number
): { sanitized: RiskAnalysisConfig; warnings: string[] } {
  const warnings: string[] = [];

  let capacityThreshold = config.capacityThreshold;
  if (!Number.isFinite(capacityThreshold) || capacityThreshold <= 0 || capacityThreshold > 1e12) {
    warnings.push(
      `Invalid capacity threshold supplied; safely defaulted to ${fallbackCapacity.toFixed(2)}.`
    );
    capacityThreshold = Math.min(1e12, Math.max(1, Number.isFinite(fallbackCapacity) ? fallbackCapacity : 100));
  }

  let warningThreshold = config.warningThreshold;
  if (!Number.isFinite(warningThreshold) || warningThreshold <= 0 || warningThreshold > 1e12) {
    warnings.push('Demand warning threshold must be positive and up to 1e12; reset to 90% of capacity.');
    warningThreshold = Number((capacityThreshold * 0.9).toFixed(2));
  } else if (warningThreshold > capacityThreshold) {
    warnings.push(
      'Demand warning threshold exceeds critical capacity C; operational alerts will trigger above capacity.'
    );
  }

  let horizonHours = Math.round(config.horizonHours);
  if (!Number.isFinite(horizonHours) || horizonHours < 1 || horizonHours > 720) {
    warnings.push('Forecast horizon must be between 1 and 720 hours; clamped to valid range.');
    horizonHours = Math.min(720, Math.max(1, Number.isFinite(horizonHours) ? horizonHours : 72));
  }

  let numPaths = Math.round(config.numPaths);
  if (!Number.isFinite(numPaths) || numPaths < 10 || numPaths > 25000) {
    warnings.push('Monte Carlo path count must be between 10 and 25,000; clamped to valid range.');
    numPaths = Math.min(25000, Math.max(10, Number.isFinite(numPaths) ? numPaths : 1000));
  }

  let initialDemand = config.initialDemand;
  if (!Number.isFinite(initialDemand) || initialDemand < 0 || initialDemand > 1e12) {
    warnings.push('Initial demand D(0) must be finite between 0 and 1e12; clamped to valid bounds.');
    initialDemand = Number.isFinite(initialDemand) ? Math.min(1e12, Math.max(0, initialDemand)) : 0;
  }

  const confidenceLevel: RiskConfidenceLevel =
    config.confidenceLevel === 0.9 || config.confidenceLevel === 0.95 || config.confidenceLevel === 0.99
      ? config.confidenceLevel
      : 0.95;

  return {
    sanitized: {
      ...config,
      capacityThreshold,
      warningThreshold,
      horizonHours,
      numPaths,
      initialDemand,
      confidenceLevel,
    },
    warnings,
  };
}

/**
 * Resolves effective ModelParameters for the requested Phase 6 risk configuration & scenario,
 * connecting Historical Calibration and Initial Demand D(0) cleanly without breaking units.
 */
export function buildEffectiveParametersForRisk(args: {
  baseParams: ModelParameters;
  calibration: CalibrationResult | null;
  config: RiskAnalysisConfig;
}): {
  params: ModelParameters;
  scenarioLabel: string;
  isStressTest: boolean;
  isEmpiricallyCalibrated: boolean;
  warnings: string[];
} {
  const { baseParams, calibration, config } = args;
  const warnings: string[] = [];
  let isEmpiricallyCalibrated = false;

  let working: ModelParameters = {
    ...baseParams,
    additionalHarmonics: baseParams.additionalHarmonics.map((h) => ({ ...h })),
  };

  if (config.scenarioId === 'calibrated') {
    if (calibration) {
      isEmpiricallyCalibrated = true;
      const cal12h = calibration.seasonal.additionalHarmonics.find((h) => h.periodHours === 12);
      const cal168h = calibration.seasonal.additionalHarmonics.find((h) => h.periodHours === 168);
      working = {
        ...working,
        averageDemand: calibration.seasonal.L,
        seasonalAmplitude: calibration.seasonal.A,
        seasonalPhase: calibration.seasonal.phi,
        theta: calibration.ou.theta.value,
        mu: calibration.ou.mu.value,
        sigma: calibration.ou.sigma.value,
        unit: calibration.unit as MeasurementUnit,
        additionalHarmonics: DEFAULT_PARAMETERS.additionalHarmonics.map((h) => {
          if (h.periodHours === 12 && cal12h) {
            return {
              ...h,
              amplitude: cal12h.amplitude,
              phaseRadians: cal12h.phaseRadians,
              enabled: cal12h.amplitude > 1e-6,
            };
          }
          if (h.periodHours === 168 && cal168h) {
            return {
              ...h,
              amplitude: cal168h.amplitude,
              phaseRadians: cal168h.phaseRadians,
              enabled: cal168h.amplitude > 1e-6,
            };
          }
          return { ...h, amplitude: 0, enabled: false };
        }),
      };
    } else {
      warnings.push(
        'Empirical calibration has not been run yet; using active simulator parameters instead.'
      );
    }
  } else if (config.scenarioId === 'high-demand') {
    working.averageDemand = Number((working.averageDemand * 1.12).toFixed(3));
  } else if (config.scenarioId === 'low-demand') {
    working.averageDemand = Math.max(0.01, Number((working.averageDemand * 0.88).toFixed(3)));
  } else if (config.scenarioId === 'high-vol') {
    working.sigma = Number((working.sigma * 1.4).toFixed(4));
  } else if (config.scenarioId === 'low-vol') {
    working.sigma = Number((working.sigma * 0.65).toFixed(4));
  } else if (config.scenarioId === 'custom') {
    const sMult =
      config.customSigmaMultiplier !== undefined &&
      Number.isFinite(config.customSigmaMultiplier) &&
      config.customSigmaMultiplier >= 0
        ? config.customSigmaMultiplier
        : 1.0;
    const tMult =
      config.customThetaMultiplier !== undefined &&
      Number.isFinite(config.customThetaMultiplier) &&
      config.customThetaMultiplier >= 0
        ? config.customThetaMultiplier
        : 1.0;
    const lShiftPct =
      config.customDemandShiftPct !== undefined && Number.isFinite(config.customDemandShiftPct)
        ? Math.max(-50, Math.min(100, config.customDemandShiftPct))
        : 0;
    working.sigma = Number((working.sigma * sMult).toFixed(4));
    working.theta = Number((working.theta * tMult).toFixed(4));
    working.averageDemand = Math.max(
      0.01,
      Number((working.averageDemand * (1 + lShiftPct / 100)).toFixed(3))
    );
  }

  let dt = working.timeStepHours;
  if (config.horizonHours / dt > 2000) {
    dt = Math.max(dt, Math.ceil((config.horizonHours / 2000) * 100) / 100);
    warnings.push(
      `Time step adjusted to ${dt.toFixed(2)}h for ${config.horizonHours}h horizon stability.`
    );
  }

  working.horizonHours = config.horizonHours;
  working.timeStepHours = dt;
  working.numPaths = config.numPaths;
  working.capacityThreshold = config.capacityThreshold;

  // Map user's initial electricity demand D(0) to X(0) = D(0) - m(0)
  const m0 = evaluateSeasonalDemand(0, working);
  working.initialDeviation = Number((config.initialDemand - m0).toFixed(4));

  const meta = resolveScenarioLabel(config.scenarioId);
  return {
    params: working,
    scenarioLabel: meta.label,
    isStressTest: meta.isStressTest,
    isEmpiricallyCalibrated,
    warnings,
  };
}

function parametersMatchSimulation(
  eff: ModelParameters,
  sim: SimulationResult | null | undefined
): boolean {
  if (!sim) return false;
  const sp = sim.parameters;
  if (sim.pathMaxValues.length !== eff.numPaths) return false;
  if (sp.seed !== eff.seed) return false;
  if (sp.horizonHours !== eff.horizonHours) return false;
  if (Math.abs(sp.timeStepHours - eff.timeStepHours) > 1e-9) return false;
  if (Math.abs(sp.capacityThreshold - eff.capacityThreshold) > 1e-6) return false;
  if (Math.abs(sp.averageDemand - eff.averageDemand) > 1e-6) return false;
  if (Math.abs(sp.seasonalAmplitude - eff.seasonalAmplitude) > 1e-6) return false;
  if (Math.abs(sp.seasonalPhase - eff.seasonalPhase) > 1e-6) return false;
  if (Math.abs(sp.theta - eff.theta) > 1e-6) return false;
  if (Math.abs(sp.mu - eff.mu) > 1e-6) return false;
  if (Math.abs(sp.sigma - eff.sigma) > 1e-6) return false;
  if (Math.abs(sp.initialDeviation - eff.initialDeviation) > 1e-3) return false;
  if (sp.startHourOfDay !== eff.startHourOfDay) return false;
  if (sp.unit !== eff.unit) return false;
  return true;
}

/**
 * Full Phase 6 Stochastic Risk Analysis entry point connecting directly to the active
 * Monte Carlo Simulation, Empirical Calibration, Historical Dataset Provenance,
 * and Stress Testing suite — always using the shared active path count and random seed.
 */
export function computeAdvancedRiskAnalysis(args: {
  baseParams: ModelParameters;
  activeSimulation?: SimulationResult | null;
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
  config: RiskAnalysisConfig;
}): { metrics: RiskMetrics; effectiveParams: ModelParameters } {
  const { baseParams, activeSimulation, activeDataset, calibration, config } = args;
  const { sanitized, warnings: configWarnings } = validateRiskConfig(
    config,
    baseParams.capacityThreshold
  );

  const resolved = buildEffectiveParametersForRisk({
    baseParams,
    calibration,
    config: sanitized,
  });

  // Check if active simulation matches resolved effective parameters bit-for-bit
  let sim: SimulationResult;
  let pathExceedSteps: number[];
  let pathTotalExcess: number[];
  let pathMaxExcess: number[];
  let warningPeakExceedCount = 0;
  let warningStepProb: number[];

  if (
    activeSimulation &&
    parametersMatchSimulation(resolved.params, activeSimulation) &&
    Math.abs(sanitized.warningThreshold - sanitized.capacityThreshold) < 1e-6 &&
    activeSimulation.pathExceedanceSteps &&
    activeSimulation.pathTotalExcess &&
    activeSimulation.pathMaxExcess
  ) {
    sim = activeSimulation;
    pathExceedSteps = activeSimulation.pathExceedanceSteps;
    pathTotalExcess = activeSimulation.pathTotalExcess;
    pathMaxExcess = activeSimulation.pathMaxExcess;
    warningStepProb = sim.timeSteps.map((ts) => ts.exceedanceProb);
    for (let i = 0; i < sim.pathMaxValues.length; i++) {
      if (sim.pathMaxValues[i] > sanitized.warningThreshold) warningPeakExceedCount++;
    }
  } else {
    const simOut = simulateRiskPaths(resolved.params, sanitized.warningThreshold);
    sim = simOut.simulation;
    pathExceedSteps = simOut.pathExceedSteps;
    pathTotalExcess = simOut.pathTotalExcess;
    pathMaxExcess = simOut.pathMaxExcess;
    warningPeakExceedCount = simOut.warningPeakExceedCount;
    warningStepProb = simOut.warningStepProb;
  }

  // Stress comparison baseline shares exact active numPaths and seed
  const scenarioBase: ModelParameters = {
    ...resolved.params,
    averageDemand:
      sanitized.scenarioId === 'high-demand' ||
      sanitized.scenarioId === 'low-demand' ||
      sanitized.scenarioId === 'custom'
        ? baseParams.averageDemand
        : resolved.params.averageDemand,
    sigma:
      sanitized.scenarioId === 'high-vol' ||
      sanitized.scenarioId === 'low-vol' ||
      sanitized.scenarioId === 'custom'
        ? baseParams.sigma
        : resolved.params.sigma,
    theta: sanitized.scenarioId === 'custom' ? baseParams.theta : resolved.params.theta,
  };

  const scenarioComparison = evaluateScenarioSuite(
    scenarioBase,
    sanitized.scenarioId === 'active' || sanitized.scenarioId === 'calibrated' ? sim : undefined,
    sanitized.scenarioId === 'active' || sanitized.scenarioId === 'calibrated'
      ? { pathExceedSteps, pathTotalExcess }
      : undefined
  );

  if (sanitized.scenarioId === 'custom') {
    const peaks = sim.pathMaxValues;
    const sorted = Float64Array.from(peaks).sort();
    const qInfo = computeDemandRiskQuantiles(sorted, resolved.params.capacityThreshold);
    let exCount = 0;
    let exSum = 0;
    let stepsSum = 0;
    let totalExcess = 0;
    for (let i = 0; i < peaks.length; i++) {
      if (peaks[i] > resolved.params.capacityThreshold) {
        exCount++;
        exSum += peaks[i] - resolved.params.capacityThreshold;
      }
      stepsSum += pathExceedSteps[i] ?? 0;
      totalExcess += pathTotalExcess[i] ?? 0;
    }
    const expectedEnergyNative =
      (totalExcess * resolved.params.timeStepHours) / Math.max(1, peaks.length);
    scenarioComparison.push({
      id: 'custom',
      name: 'Custom Stress Scenario',
      isStressTest: true,
      assumptionNote: `σ×${(sanitized.customSigmaMultiplier ?? 1).toFixed(2)}, θ×${(
        sanitized.customThetaMultiplier ?? 1
      ).toFixed(2)}, L${(sanitized.customDemandShiftPct ?? 0) >= 0 ? '+' : ''}${(
        sanitized.customDemandShiftPct ?? 0
      ).toFixed(0)}%`,
      numPaths: peaks.length,
      averageDemand: resolved.params.averageDemand,
      sigma: resolved.params.sigma,
      theta: resolved.params.theta,
      capacity: resolved.params.capacityThreshold,
      peakExceedanceProbPct: (exCount / Math.max(1, peaks.length)) * 100,
      expectedMax: sim.summary.expectedMaxDemand,
      q90: qInfo.q90,
      p95Peak: qInfo.q95,
      q99: qInfo.q99,
      es95: qInfo.es95,
      esTailExcess95: qInfo.esTailExcess95,
      expectedShortfall: exCount > 0 ? exSum / exCount : 0,
      expectedDurationHours:
        (stepsSum / Math.max(1, peaks.length)) * resolved.params.timeStepHours,
      expectedEnergyMWh: convertEnergyToMWh(expectedEnergyNative, resolved.params.unit),
      avgExcessWhenPositive: stepsSum > 0 ? totalExcess / stepsSum : 0,
    });
  }

  // Also check if active calibration matches baseParams even in 'active' mode
  const calibratedMatch =
    Boolean(calibration) &&
    Math.abs(resolved.params.theta - (calibration?.ou.theta.value ?? -999)) < 1e-3 &&
    Math.abs(resolved.params.sigma - (calibration?.ou.sigma.value ?? -999)) < 1e-3 &&
    Math.abs(resolved.params.averageDemand - (calibration?.seasonal.L ?? -999)) < 1e-2;

  const metrics = finalizeRiskMetricsFromSim({
    sim,
    capacity: sanitized.capacityThreshold,
    warningThreshold: sanitized.warningThreshold,
    confidenceLevel: sanitized.confidenceLevel,
    scenarioId: sanitized.scenarioId,
    scenarioLabel: resolved.scenarioLabel,
    isStressTest: resolved.isStressTest,
    isEmpiricallyCalibrated: resolved.isEmpiricallyCalibrated || calibratedMatch,
    hasActiveSimulation: Boolean(activeSimulation),
    initialDemandUsed: sanitized.initialDemand,
    warningPeakExceedCount,
    warningStepProb,
    pathExceedSteps,
    pathTotalExcess,
    pathMaxExcess,
    validationWarnings: [...configWarnings, ...resolved.warnings],
    scenarioComparison,
    activeDataset,
    calibration,
  });

  return { metrics, effectiveParams: resolved.params };
}
