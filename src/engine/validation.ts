import {
  DatasetContainer,
  HistoricalRecord,
  ValidationPoint,
  ValidationResult,
} from './types';
import { calibrateOUFromRecords } from './calibration';
import { computeExactOUCoefficients } from './stochastic';

function computeSampleAcf(series: number[], maxLag = 12): { lag: number; value: number }[] {
  const n = series.length;
  if (n < 3) return [];
  const meanVal = series.reduce((a, b) => a + b, 0) / n;
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const d = series[i] - meanVal;
    denom += d * d;
  }
  const lags = Math.min(maxLag, Math.floor(n / 2));
  const out: { lag: number; value: number }[] = [];
  for (let k = 1; k <= lags; k++) {
    if (denom <= 1e-12) {
      out.push({ lag: k, value: 0 });
      continue;
    }
    let num = 0;
    for (let t = k; t < n; t++) {
      num += (series[t] - meanVal) * (series[t - k] - meanVal);
    }
    out.push({ lag: k, value: num / denom });
  }
  return out;
}

function scoreChronologicalSegment(
  segment: HistoricalRecord[],
  anchorRecord: HistoricalRecord,
  params: { L: number; A: number; phi: number; theta: number; mu: number; sigma: number },
  forecastMode: 'one-step' | 'multi-step'
) {
  const { L, A, phi, theta, mu, sigma } = params;
  const evalSeasonal = (tsMs: number): number => {
    const d = new Date(tsMs);
    const hr = d.getUTCHours() + d.getUTCMinutes() / 60;
    return L + A * Math.sin((2 * Math.PI * hr) / 24 + phi);
  };

  let prevObservedResidual = anchorRecord.demand - evalSeasonal(anchorRecord.timestampMs);
  let prevTsMs = anchorRecord.timestampMs;
  const startMs = anchorRecord.timestampMs;
  const anchorResidual = prevObservedResidual;

  const z90 = 1.6448536; // 90% PI: [P05, P95]
  const z50 = 0.6744898; // 50% PI: [P25, P75]

  const points: ValidationPoint[] = [];
  const modelErrors: number[] = [];
  const baselineErrors: number[] = [];

  let sumAbsModel = 0;
  let sumSqModel = 0;
  let sumAbsBase = 0;
  let sumSqBase = 0;
  let sumActual = 0;
  let sumPI90Width = 0;
  let sumPI50Width = 0;
  let mapeSumModel = 0;
  let mapeSumBase = 0;
  let mapeValidCount = 0;
  let mapeExcludedCount = 0;
  let inside90Count = 0;
  let inside50Count = 0;

  for (let i = 0; i < segment.length; i++) {
    const rec = segment[i];
    const mHat = evalSeasonal(rec.timestampMs);

    let predX: number;
    let predStd: number;

    if (forecastMode === 'one-step') {
      const dt = Math.max(0.05, (rec.timestampMs - prevTsMs) / 3600000);
      const { decay, condStd } = computeExactOUCoefficients(theta, sigma, dt);
      predX = mu + (prevObservedResidual - mu) * decay;
      predStd = condStd;
    } else {
      const h = Math.max(0.05, (rec.timestampMs - startMs) / 3600000);
      const { decay, condStd } = computeExactOUCoefficients(theta, sigma, h);
      predX = mu + (anchorResidual - mu) * decay;
      predStd = condStd;
    }

    const stochasticMean = Math.max(0, mHat + predX);
    const seasonalBaseline = Math.max(0, mHat);

    const p05 = Math.max(0, stochasticMean - z90 * predStd);
    const p25 = Math.max(0, stochasticMean - z50 * predStd);
    const p75 = Math.max(0, stochasticMean + z50 * predStd);
    const p95 = Math.max(0, stochasticMean + z90 * predStd);

    sumPI90Width += Math.max(0, p95 - p05);
    sumPI50Width += Math.max(0, p75 - p25);

    const actual = rec.demand;
    sumActual += actual;
    const inside90 = actual >= p05 && actual <= p95;
    const inside50 = actual >= p25 && actual <= p75;

    if (inside90) inside90Count++;
    if (inside50) inside50Count++;

    const errModel = actual - stochasticMean;
    const errBase = actual - seasonalBaseline;
    modelErrors.push(errModel);
    baselineErrors.push(errBase);

    sumAbsModel += Math.abs(errModel);
    sumSqModel += errModel * errModel;
    sumAbsBase += Math.abs(errBase);
    sumSqBase += errBase * errBase;

    if (Math.abs(actual) > 1e-3) {
      mapeSumModel += Math.abs(errModel / actual) * 100;
      mapeSumBase += Math.abs(errBase / actual) * 100;
      mapeValidCount++;
    } else {
      mapeExcludedCount++;
    }

    points.push({
      index: i,
      timestampIso: rec.timestampIso,
      actual,
      seasonalBaseline,
      stochasticMean,
      p05,
      p25,
      p75,
      p95,
      inside90,
      inside50,
    });

    prevObservedResidual = actual - mHat;
    prevTsMs = rec.timestampMs;
  }

  const mCount = points.length;
  const maeModel = sumAbsModel / mCount;
  const rmseModel = Math.sqrt(sumSqModel / mCount);
  const maeBaseline = sumAbsBase / mCount;
  const rmseBaseline = Math.sqrt(sumSqBase / mCount);
  const meanActual = sumActual / mCount;
  const meanPI90Width = sumPI90Width / mCount;
  const meanPI50Width = sumPI50Width / mCount;
  const normalizedPI90WidthPct = meanActual > 1e-9 ? (meanPI90Width / meanActual) * 100 : 0;

  const modelAcfSeries = computeSampleAcf(modelErrors, 12);
  const baseAcfSeries = computeSampleAcf(baselineErrors, 12);
  const residualAcf = modelAcfSeries.map((pt, idx) => ({
    lag: pt.lag,
    modelAcf: pt.value,
    baselineAcf: baseAcfSeries[idx]?.value ?? 0,
  }));

  const mapeModel = mapeValidCount > 0 ? mapeSumModel / mapeValidCount : null;
  const mapeBaseline = mapeValidCount > 0 ? mapeSumBase / mapeValidCount : null;

  return {
    points,
    metrics: {
      maeModel,
      rmseModel,
      mapeModel,
      mapeValidCount,
      mapeExcludedCount,
      maeBaseline,
      rmseBaseline,
      mapeBaseline,
      rmseImprovementPct:
        rmseBaseline > 1e-9 ? ((rmseBaseline - rmseModel) / rmseBaseline) * 100 : 0,
      maeImprovementPct:
        maeBaseline > 1e-9 ? ((maeBaseline - maeModel) / maeBaseline) * 100 : 0,
      coverage90Pct: (inside90Count / mCount) * 100,
      coverage50Pct: (inside50Count / mCount) * 100,
      meanPI90Width,
      meanPI50Width,
      normalizedPI90WidthPct,
      residualLag1Autocorr: modelAcfSeries[0]?.value ?? 0,
      baselineLag1Autocorr: baseAcfSeries[0]?.value ?? 0,
      residualAcf,
    },
  };
}

/**
 * Performs strict chronological Train (70%) / Validation (15%) / Test (15%) evaluation
 * preventing any future data leakage.
 */
export function runChronologicalValidation(
  dataset: DatasetContainer,
  options?: {
    trainPct?: number;
    valPct?: number;
    forecastMode?: 'one-step' | 'multi-step';
  }
): ValidationResult {
  const records = dataset.records;
  if (records.length < 48) {
    throw new Error(
      'At least 48 chronological observations are required for 70% / 15% / 15% Train/Validation/Test splitting.'
    );
  }

  const trainPct = options?.trainPct ?? 0.7;
  const valPct = options?.valPct ?? 0.15;
  const forecastMode = options?.forecastMode ?? 'one-step';

  const n = records.length;
  const trainEnd = Math.max(24, Math.floor(n * trainPct));
  const valEnd = Math.max(trainEnd + 6, Math.floor(n * (trainPct + valPct)));
  if (valEnd >= n - 5) {
    throw new Error(
      'Dataset too short to maintain at least 6 observations in the held-out Test set.'
    );
  }

  const trainRecords = records.slice(0, trainEnd);
  const valRecords = records.slice(trainEnd, valEnd);
  const testRecords = records.slice(valEnd);

  // Calibrate ONLY on training records (zero future leakage)
  const cal = calibrateOUFromRecords(
    trainRecords,
    { id: dataset.id, name: dataset.name },
    1.0
  );

  const modelParams = {
    L: cal.seasonal.L,
    A: cal.seasonal.A,
    phi: cal.seasonal.phi,
    theta: cal.ou.theta.value,
    mu: cal.ou.mu.value,
    sigma: cal.ou.sigma.value,
  };

  const valScored = scoreChronologicalSegment(
    valRecords,
    trainRecords[trainRecords.length - 1],
    modelParams,
    forecastMode
  );

  const testScored = scoreChronologicalSegment(
    testRecords,
    valRecords[valRecords.length - 1],
    modelParams,
    forecastMode
  );

  return {
    datasetId: dataset.id,
    datasetName: dataset.name,
    isSyntheticDemo: dataset.isSyntheticDemo,
    forecastMode,
    trainCount: trainRecords.length,
    valCount: valRecords.length,
    testCount: testRecords.length,
    trainRange: `${trainRecords[0].timestampIso.slice(0, 16)} → ${trainRecords[trainRecords.length - 1].timestampIso.slice(0, 16)}`,
    valRange: `${valRecords[0].timestampIso.slice(0, 16)} → ${valRecords[valRecords.length - 1].timestampIso.slice(0, 16)}`,
    testRange: `${testRecords[0].timestampIso.slice(0, 16)} → ${testRecords[testRecords.length - 1].timestampIso.slice(0, 16)}`,
    calibratedTheta: modelParams.theta,
    calibratedMu: modelParams.mu,
    calibratedSigma: modelParams.sigma,
    validationSplitMetrics: {
      maeModel: valScored.metrics.maeModel,
      rmseModel: valScored.metrics.rmseModel,
      coverage90Pct: valScored.metrics.coverage90Pct,
      meanPI90Width: valScored.metrics.meanPI90Width,
      residualLag1Autocorr: valScored.metrics.residualLag1Autocorr,
    },
    metrics: testScored.metrics,
    testSeries: testScored.points,
  };
}
