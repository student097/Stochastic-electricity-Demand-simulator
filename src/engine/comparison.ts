import {
  ComparativeAnalysisResult,
  DatasetContainer,
  NormalizedDatasetProfile,
} from './types';
import { mean, stdDev } from './prng';
import { analyzeSeasonality } from './seasonality';
import { calibrateFromDataset } from './calibration';
import { runChronologicalValidation } from './validation';
import { runMonteCarloSimulation, DEFAULT_PARAMETERS } from './stochastic';

function buildNormalizedProfile(dataset: DatasetContainer, label: string): NormalizedDatasetProfile {
  const demands = dataset.records.map((r) => r.demand);
  const rawMean = Math.max(1e-9, mean(demands));
  const rawStd = Math.max(1e-9, stdDev(demands));
  const cv = (rawStd / rawMean) * 100;

  const seasonal = analyzeSeasonality(dataset.records);
  const cal = calibrateFromDataset(dataset, 0.7);

  let valRmseNorm: number | null = null;
  let valCov90: number | null = null;
  if (dataset.records.length >= 48) {
    try {
      const val = runChronologicalValidation(dataset, { forecastMode: 'one-step' });
      valRmseNorm = (val.metrics.rmseModel / rawMean) * 100;
      valCov90 = val.metrics.coverage90Pct;
    } catch {
      valRmseNorm = null;
      valCov90 = null;
    }
  }

  // Run 500-path normalized Monte Carlo interval check using calibrated parameters
  const sim = runMonteCarloSimulation({
    ...DEFAULT_PARAMETERS,
    averageDemand: cal.seasonal.L,
    seasonalAmplitude: cal.seasonal.A,
    seasonalPhase: cal.seasonal.phi,
    theta: cal.ou.theta.value,
    mu: cal.ou.mu.value,
    sigma: cal.ou.sigma.value,
    initialDeviation: 0,
    horizonHours: 48,
    timeStepHours: 1,
    numPaths: 500,
    capacityThreshold: cal.seasonal.L + cal.seasonal.A + 2 * cal.ou.sigma.value,
    unit: dataset.unit,
  });

  const lastStep = sim.timeSteps[sim.timeSteps.length - 1];
  const relativePI90WidthPct =
    lastStep && lastStep.median > 1e-9
      ? ((lastStep.p95 - lastStep.p05) / lastStep.median) * 100
      : 0;

  const normalizedHourlyProfile = seasonal.hourlyProfile.map((hp) => ({
    hour: hp.hour,
    hourLabel: hp.hourLabel,
    zScore: (hp.meanDemand - rawMean) / rawStd,
    pctOfMean: (hp.meanDemand / rawMean) * 100,
  }));

  const normalizedAmplitudeRatio = cal.seasonal.A / Math.max(1e-9, cal.seasonal.L);
  const normalizedVolatility = (cal.ou.sigma.value / rawMean) * 100;
  const standardizedResidualStd = cal.diagnostics.residualStd / rawStd;

  return {
    datasetId: dataset.id,
    label,
    sourceType: dataset.sourceType,
    originalUnit: dataset.unit,
    isSyntheticDemo: dataset.isSyntheticDemo,
    rawMean,
    rawStd,
    coefficientOfVariation: cv,
    normalizedHourlyProfile,
    normalizedAmplitudeRatio,
    thetaPerHour: cal.ou.theta.value,
    halfLifeHours: cal.diagnostics.halfLifeHours,
    normalizedVolatility,
    standardizedResidualStd,
    relativePI90WidthPct,
    validationRmseNormalized: valRmseNorm,
    validationCoverage90Pct: valCov90,
  };
}

/**
 * Compares Pakistan (REWD-P, typically residential kW) vs International (ENTSO-E, typically grid MW)
 * strictly after Z-score and percentage-of-mean normalization so raw household kW is never
 * compared directly against national grid MW.
 */
export function comparePakistanVsInternational(
  pakistanDataset: DatasetContainer,
  internationalDataset: DatasetContainer
): ComparativeAnalysisResult {
  const pakistan = buildNormalizedProfile(pakistanDataset, 'Pakistan (REWD-P)');
  const international = buildNormalizedProfile(internationalDataset, 'International (ENTSO-E)');

  const unitMismatchHandled = pakistanDataset.unit !== internationalDataset.unit;
  const methodologyNote = unitMismatchHandled
    ? `Scale Safeguard Active: Pakistan dataset (${pakistanDataset.unit}) and International dataset (${internationalDataset.unit}) differ in physical scale. All demand profiles, amplitudes, volatilities, and RMSE metrics are strictly normalized via Z-score standardization (D - mean)/std and percentage-of-mean (% of L) prior to comparison.`
    : `Both datasets share unit (${pakistanDataset.unit}); dimensionless Z-score and % of mean normalization are still applied to isolate stochastic structure from absolute load volume.`;

  return {
    pakistan,
    international,
    unitMismatchHandled,
    methodologyNote,
  };
}
