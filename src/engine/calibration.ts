import {
  CalibrationResult,
  CalibrationSeriesPoint,
  CalibrationVerificationItem,
  CalibrationVerificationResult,
  DatasetContainer,
  FittedHarmonicTerm,
  HistoricalRecord,
  InnovationHistogramBin,
  MeasurementUnit,
  OUSuitabilityAssessment,
  ProfileLikelihoodPoint,
  RawVsTheoreticalACFPoint,
  SeasonalModelSpec,
} from './types';
import {
  computeACF,
  excessKurtosis,
  mean,
  skewness,
  stdDev,
} from './prng';

export interface CalibrationOptions {
  seasonalSpec?: SeasonalModelSpec;
  maxGapMultiplier?: number;
}

interface TransitionPair {
  xPrev: number;
  xNext: number;
  dtHours: number;
  recordIndexNext: number;
}

/**
 * Evaluates exact OU conditional variance factor:
 *   phi2(theta, dt) = (1 - exp(-2 * theta * dt)) / (2 * theta)
 * with a 3rd-order Taylor series limit as theta * dt -> 0 to avoid 0/0.
 */
function ouVarianceFactor(theta: number, dt: number): number {
  const x = theta * dt;
  if (x < 1e-6) {
    return dt * (1 - x + (2 / 3) * x * x - (1 / 3) * x * x * x);
  }
  return (1 - Math.exp(-2 * x)) / (2 * theta);
}

function ouDecayFactor(theta: number, dt: number): number {
  const x = theta * dt;
  if (x < 1e-6) {
    return 1 - x + 0.5 * x * x - (1 / 6) * x * x * x;
  }
  return Math.exp(-x);
}

/**
 * Section 1: Data Verification Gate prior to parameter estimation.
 * Verifies observation count (>= 48), timestamp validity & monotonicity,
 * finite numeric demand values, unit identification, and interval consistency.
 */
export function verifyDatasetForCalibration(
  dataset: DatasetContainer | null
): CalibrationVerificationResult {
  const checks: CalibrationVerificationItem[] = [];
  const blockers: string[] = [];

  if (!dataset || dataset.records.length === 0) {
    checks.push({
      id: 'exists',
      label: 'Historical Observations Present',
      passed: false,
      detail: 'No dataset is loaded in the active workspace.',
    });
    return {
      passed: false,
      checks,
      blockers: ['Upload and activate a historical electricity demand dataset before running calibration.'],
      medianDtHours: null,
      regularPairRatio: 0,
    };
  }

  const n = dataset.records.length;
  const hasMinObs = n >= 48 && dataset.cleaning.validationPassed;
  checks.push({
    id: 'min-obs',
    label: 'Minimum Observations (≥ 48)',
    passed: hasMinObs,
    detail: `${n.toLocaleString()} valid chronological observations (gate: ${dataset.cleaning.validationPassed ? 'Passed' : 'Failed'}).`,
  });
  if (!hasMinObs) {
    blockers.push(`Dataset contains ${n} observations; at least 48 validated observations are required.`);
  }

  let invalidTs = 0;
  let nonMonotonic = 0;
  let invalidDemand = 0;
  const dtsHours: number[] = [];

  for (let i = 0; i < n; i++) {
    const r = dataset.records[i];
    if (!Number.isFinite(r.timestampMs)) invalidTs++;
    if (!Number.isFinite(r.demand) || r.demand < 0) invalidDemand++;
    if (i > 0) {
      const dt = (r.timestampMs - dataset.records[i - 1].timestampMs) / 3600000;
      if (!Number.isFinite(dt) || dt <= 0) {
        nonMonotonic++;
      } else {
        dtsHours.push(dt);
      }
    }
  }

  const tsValid = invalidTs === 0 && nonMonotonic === 0;
  checks.push({
    id: 'timestamps',
    label: 'Valid Chronological Timestamps',
    passed: tsValid,
    detail: tsValid
      ? `All ${n.toLocaleString()} timestamps are valid and strictly increasing.`
      : `${invalidTs} invalid timestamps, ${nonMonotonic} non-increasing intervals.`,
  });
  if (!tsValid) {
    blockers.push('Timestamps must be valid and strictly chronologically ordered.');
  }

  const demandValid = invalidDemand === 0;
  checks.push({
    id: 'numeric-demand',
    label: 'Numeric Non-Negative Demand',
    passed: demandValid,
    detail: demandValid
      ? `All ${n.toLocaleString()} measurements are finite and non-negative.`
      : `${invalidDemand} non-finite or negative demand records detected.`,
  });
  if (!demandValid) {
    blockers.push('All demand measurements must be finite non-negative numbers.');
  }

  const validUnits: MeasurementUnit[] = ['kW', 'MW', 'GW', 'kWh', 'MWh', 'Wh'];
  const unitValid = validUnits.includes(dataset.unit);
  checks.push({
    id: 'unit',
    label: 'Measurement Unit Identified',
    passed: unitValid,
    detail: unitValid
      ? `Unit confirmed as ${dataset.unit}${dataset.cleaning.unitConversionNote ? ` (${dataset.cleaning.unitConversionNote})` : ''}.`
      : 'Measurement unit is unidentified.',
  });
  if (!unitValid) {
    blockers.push('Measurement unit must be identified before calibrating dimensional parameters.');
  }

  const sortedDts = [...dtsHours].sort((a, b) => a - b);
  const medianDtHours = sortedDts.length > 0 ? sortedDts[Math.floor(sortedDts.length / 2)] : null;
  let regularCount = 0;
  if (medianDtHours !== null && medianDtHours > 0) {
    for (const dt of dtsHours) {
      if (dt >= medianDtHours * 0.5 && dt <= medianDtHours * 1.5) {
        regularCount++;
      }
    }
  }
  const regularPairRatio = dtsHours.length > 0 ? regularCount / dtsHours.length : 0;
  const intervalsConsistent = medianDtHours !== null && medianDtHours > 0 && regularCount >= 20;
  checks.push({
    id: 'intervals',
    label: 'Time Interval Consistency',
    passed: intervalsConsistent,
    detail:
      medianDtHours !== null
        ? `Median Δt = ${medianDtHours.toFixed(4)} h (${(medianDtHours * 60).toFixed(1)} min) · ${(regularPairRatio * 100).toFixed(1)}% consistent pairs (${regularCount}/${dtsHours.length}).`
        : 'Unable to determine positive sampling interval.',
  });
  if (!intervalsConsistent) {
    blockers.push('Insufficient consistent consecutive transition intervals (need ≥ 20 regular Δt pairs).');
  }

  return {
    passed: blockers.length === 0,
    checks,
    blockers,
    medianDtHours,
    regularPairRatio,
  };
}

/**
 * General Gaussian-elimination linear OLS solver for design matrix X (n x p) and y (n).
 * Returns coefficient vector beta (length p) or null if matrix is singular.
 */
function solveLinearOLS(X: number[][], y: number[]): number[] | null {
  const n = X.length;
  if (n === 0) return null;
  const p = X[0].length;
  if (n <= p) return null;

  const aug: number[][] = Array.from({ length: p }, () => new Array<number>(p + 1).fill(0));
  for (let i = 0; i < n; i++) {
    const row = X[i];
    const yi = y[i];
    for (let j = 0; j < p; j++) {
      aug[j][p] += row[j] * yi;
      for (let k = j; k < p; k++) {
        aug[j][k] += row[j] * row[k];
      }
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) {
      aug[j][k] = aug[k][j];
    }
  }

  for (let col = 0; col < p; col++) {
    let maxRow = col;
    for (let row = col + 1; row < p; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[maxRow][col])) {
        maxRow = row;
      }
    }
    const tmp = aug[col];
    aug[col] = aug[maxRow];
    aug[maxRow] = tmp;

    const pivot = aug[col][col];
    if (Math.abs(pivot) < 1e-11) {
      return null;
    }

    for (let row = col + 1; row < p; row++) {
      const factor = aug[row][col] / pivot;
      for (let k = col; k <= p; k++) {
        aug[row][k] -= factor * aug[col][k];
      }
    }
  }

  const beta = new Array<number>(p).fill(0);
  for (let row = p - 1; row >= 0; row--) {
    let rhs = aug[row][p];
    for (let k = row + 1; k < p; k++) {
      rhs -= aug[row][k] * beta[k];
    }
    beta[row] = rhs / aug[row][row];
  }
  return beta;
}

interface HarmonicCandidate {
  id: string;
  label: string;
  periodHours: number;
  useWeeklyTime: boolean;
}

function fitFourierSeasonalOnTraining(
  trainRecords: HistoricalRecord[],
  spec: SeasonalModelSpec
): {
  L: number;
  A: number;
  phi: number;
  additionalHarmonics: FittedHarmonicTerm[];
  fitted: number[];
  rSquared: number;
  rmse: number;
  equationSummary: string;
  notes: string[];
} {
  const n = trainRecords.length;
  const spanHours =
    (trainRecords[n - 1].timestampMs - trainRecords[0].timestampMs) / 3600000;
  const notes: string[] = [];

  const clockHours = trainRecords.map((r) => {
    const d = new Date(r.timestampMs);
    return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  });
  const weekHours = trainRecords.map((r, i) => {
    const d = new Date(r.timestampMs);
    return d.getUTCDay() * 24 + clockHours[i];
  });
  const demands = trainRecords.map((r) => r.demand);

  // Select candidate harmonics strictly supported by training window span
  const harmonics: HarmonicCandidate[] = [
    { id: 'daily', label: '24h Diurnal', periodHours: 24, useWeeklyTime: false },
  ];

  if (spec === 'daily-extended-12h' || spec === 'daily-weekly-168h' || spec === 'auto-fourier') {
    if (n >= 24 && spanHours >= 18) {
      harmonics.push({
        id: 'semi-diurnal',
        label: '12h Semi-Diurnal Harmonic',
        periodHours: 12,
        useWeeklyTime: false,
      });
    }
  }

  if (spec === 'daily-weekly-168h' || spec === 'auto-fourier') {
    if (spanHours >= 144 && n >= 72) {
      harmonics.push({
        id: 'weekly',
        label: '168h Weekly Harmonic',
        periodHours: 168,
        useWeeklyTime: true,
      });
    } else if (spec === 'daily-weekly-168h') {
      notes.push(
        `Weekly 168h harmonic skipped: training span is ${spanHours.toFixed(1)}h (< 144h minimum required for weekly cycle identification).`
      );
    }
  }

  let activeHarmonics = [...harmonics];
  let beta: number[] | null = null;

  // Attempt joint OLS; if collinear, back off higher-order harmonics cleanly
  while (activeHarmonics.length > 0) {
    const X = trainRecords.map((_, idx) => {
      const row = [1];
      for (const h of activeHarmonics) {
        const t = h.useWeeklyTime ? weekHours[idx] : clockHours[idx];
        const w = (2 * Math.PI) / h.periodHours;
        row.push(Math.sin(w * t), Math.cos(w * t));
      }
      return row;
    });
    beta = solveLinearOLS(X, demands);
    if (beta) break;
    const dropped = activeHarmonics.pop();
    if (dropped) {
      notes.push(`Harmonic ${dropped.label} omitted due to rank deficiency in training design matrix.`);
    }
  }

  if (!beta) {
    const avg = mean(demands);
    const fitted = demands.map(() => avg);
    const rmse = stdDev(demands);
    return {
      L: avg,
      A: 0,
      phi: 0,
      additionalHarmonics: [],
      fitted,
      rSquared: 0,
      rmse,
      equationSummary: `m(t) = ${avg.toFixed(3)}`,
      notes,
    };
  }

  const L = beta[0];
  let A24 = 0;
  let phi24 = 0;
  const additionalHarmonics: FittedHarmonicTerm[] = [];

  for (let hIdx = 0; hIdx < activeHarmonics.length; hIdx++) {
    const h = activeHarmonics[hIdx];
    const bSin = beta[1 + hIdx * 2];
    const bCos = beta[1 + hIdx * 2 + 1];
    const amp = Math.sqrt(bSin * bSin + bCos * bCos);
    const phi = Math.atan2(bCos, bSin);
    if (h.id === 'daily') {
      A24 = amp;
      phi24 = phi;
    } else {
      additionalHarmonics.push({
        id: h.id,
        label: h.label,
        periodHours: h.periodHours,
        amplitude: amp,
        phaseRadians: phi,
      });
    }
  }

  const fitted: number[] = new Array(n);
  const yMean = mean(demands);
  let ssTot = 0;
  let ssRes = 0;

  for (let i = 0; i < n; i++) {
    let m = L + A24 * Math.sin((2 * Math.PI * clockHours[i]) / 24 + phi24);
    for (const add of additionalHarmonics) {
      const t = add.id === 'weekly' ? weekHours[i] : clockHours[i];
      m += add.amplitude * Math.sin((2 * Math.PI * t) / add.periodHours + add.phaseRadians);
    }
    fitted[i] = m;
    ssTot += (demands[i] - yMean) * (demands[i] - yMean);
    ssRes += (demands[i] - m) * (demands[i] - m);
  }

  const rSquared = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  const rmse = Math.sqrt(ssRes / Math.max(1, n));

  const extraTerms = additionalHarmonics
    .map(
      (h) =>
        ` + ${h.amplitude.toFixed(3)}·sin(2πt/${h.periodHours} ${h.phaseRadians >= 0 ? '+' : '−'} ${Math.abs(h.phaseRadians).toFixed(3)})`
    )
    .join('');

  const equationSummary = `m(t) = ${L.toFixed(3)} + ${A24.toFixed(3)}·sin(2πt/24 ${phi24 >= 0 ? '+' : '−'} ${Math.abs(phi24).toFixed(3)})${extraTerms}`;

  return {
    L,
    A: A24,
    phi: phi24,
    additionalHarmonics,
    fitted,
    rSquared,
    rmse,
    equationSummary,
    notes,
  };
}

/**
 * Evaluates closed-form profile MLE estimates (mu*(theta), sigma*(theta)) and
 * exact Gaussian transition log-likelihood for any mean-reversion rate theta >= 0.
 */
function evalProfileMLE(
  theta: number,
  pairs: TransitionPair[]
): { mu: number; sigma: number; logLik: number } {
  const n = pairs.length;
  let numMu = 0;
  let denMu = 0;

  for (let i = 0; i < n; i++) {
    const p = pairs[i];
    const d = ouDecayFactor(theta, p.dtHours);
    const g = ouVarianceFactor(theta, p.dtHours);
    const oneMinusD = 1 - d;
    numMu += (oneMinusD * (p.xNext - d * p.xPrev)) / Math.max(1e-15, g);
    denMu += (oneMinusD * oneMinusD) / Math.max(1e-15, g);
  }

  const mu =
    denMu > 1e-14
      ? numMu / denMu
      : mean(pairs.map((p) => p.xPrev));

  let sumSqWeighted = 0;
  let sumLogG = 0;
  for (let i = 0; i < n; i++) {
    const p = pairs[i];
    const d = ouDecayFactor(theta, p.dtHours);
    const g = Math.max(1e-15, ouVarianceFactor(theta, p.dtHours));
    const resid = p.xNext - mu - (p.xPrev - mu) * d;
    sumSqWeighted += (resid * resid) / g;
    sumLogG += Math.log(g);
  }

  const sigmaSq = Math.max(1e-18, sumSqWeighted / n);
  const sigma = Math.sqrt(sigmaSq);
  const logLik =
    -0.5 * n * Math.log(2 * Math.PI) -
    0.5 * n * Math.log(sigmaSq) -
    0.5 * sumLogG -
    0.5 * n;

  return { mu, sigma, logLik };
}

function evalFullLogLikelihood(
  theta: number,
  mu: number,
  sigma: number,
  pairs: TransitionPair[]
): number {
  const s = Math.max(1e-10, sigma);
  const s2 = s * s;
  const n = pairs.length;
  let sumQuad = 0;
  let sumLogV = 0;

  for (let i = 0; i < n; i++) {
    const p = pairs[i];
    const d = ouDecayFactor(theta, p.dtHours);
    const v = Math.max(1e-18, s2 * ouVarianceFactor(theta, p.dtHours));
    const err = p.xNext - mu - (p.xPrev - mu) * d;
    sumQuad += (err * err) / v;
    sumLogV += Math.log(v);
  }

  return -0.5 * n * Math.log(2 * Math.PI) - 0.5 * sumLogV - 0.5 * sumQuad;
}

/**
 * Computes asymptotic MLE standard errors from the 3x3 observed Fisher Information
 * matrix I = -Hessian(logLik) via central second-order finite differences.
 */
function computeObservedFisherSEs(
  theta: number,
  mu: number,
  sigma: number,
  pairs: TransitionPair[]
): { thetaSE: number | null; muSE: number | null; sigmaSE: number | null } {
  if (theta <= 1e-4 || sigma <= 1e-9) {
    return { thetaSE: null, muSE: null, sigmaSE: null };
  }

  const psi = [theta, mu, sigma];
  const h = [
    Math.min(theta * 0.1, Math.max(1e-5, Math.abs(theta) * 1e-3)),
    Math.max(1e-5, Math.abs(mu) * 1e-3 + sigma * 1e-4),
    Math.min(sigma * 0.1, Math.max(1e-5, Math.abs(sigma) * 1e-3)),
  ];

  const f = (v: number[]) => evalFullLogLikelihood(v[0], v[1], v[2], pairs);
  const f0 = f(psi);

  // Observed information matrix I_{jk} = -d^2 l / (d psi_j d psi_k)
  const info: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];

  for (let j = 0; j < 3; j++) {
    const pPlus = [...psi];
    const pMinus = [...psi];
    pPlus[j] += h[j];
    pMinus[j] -= h[j];
    const d2 = (f(pPlus) - 2 * f0 + f(pMinus)) / (h[j] * h[j]);
    info[j][j] = -d2;

    for (let k = j + 1; k < 3; k++) {
      const pp = [...psi];
      const pm = [...psi];
      const mp = [...psi];
      const mm = [...psi];
      pp[j] += h[j];
      pp[k] += h[k];
      pm[j] += h[j];
      pm[k] -= h[k];
      mp[j] -= h[j];
      mp[k] += h[k];
      mm[j] -= h[j];
      mm[k] -= h[k];
      const d2jk = (f(pp) - f(pm) - f(mp) + f(mm)) / (4 * h[j] * h[k]);
      info[j][k] = -d2jk;
      info[k][j] = -d2jk;
    }
  }

  // Invert 3x3 symmetric matrix via adjugate / determinant
  const a = info[0][0], b = info[0][1], c = info[0][2];
  const d = info[1][0], e = info[1][1], f1 = info[1][2];
  const g = info[2][0], h1 = info[2][1], i = info[2][2];

  const c00 = e * i - f1 * h1;
  const c01 = -(d * i - f1 * g);
  const c02 = d * h1 - e * g;
  const c11 = a * i - c * g;
  const c22 = a * e - b * d;

  const det = a * c00 + b * c01 + c * c02;
  if (!Number.isFinite(det) || det <= 1e-14) {
    return { thetaSE: null, muSE: null, sigmaSE: null };
  }

  const varTheta = c00 / det;
  const varMu = c11 / det;
  const varSigma = c22 / det;

  if (varTheta <= 0 || varMu <= 0 || varSigma <= 0) {
    return { thetaSE: null, muSE: null, sigmaSE: null };
  }

  return {
    thetaSE: Math.sqrt(varTheta),
    muSE: Math.sqrt(varMu),
    sigmaSE: Math.sqrt(varSigma),
  };
}

function standardNormalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

function buildInnovationDistribution(stdInnovations: number[]): InnovationHistogramBin[] {
  if (stdInnovations.length === 0) return [];
  const numBins = 14;
  const minZ = -3.5;
  const maxZ = 3.5;
  const width = (maxZ - minZ) / numBins;
  const counts = new Array<number>(numBins).fill(0);

  for (const z of stdInnovations) {
    const clamped = Math.max(minZ + 1e-9, Math.min(maxZ - 1e-9, z));
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor((clamped - minZ) / width)));
    counts[idx]++;
  }

  const total = stdInnovations.length;
  return counts.map((count, idx) => {
    const lo = minZ + idx * width;
    const mid = lo + 0.5 * width;
    return {
      binLabel: `${mid >= 0 ? '+' : ''}${mid.toFixed(1)}σ`,
      midpoint: Number(mid.toFixed(3)),
      count,
      empiricalDensity: Number((count / (total * width)).toFixed(4)),
      normalDensity: Number(standardNormalPdf(mid).toFixed(4)),
    };
  });
}

function buildCalibrationReportMarkdown(res: Omit<CalibrationResult, 'reportMarkdown'>): string {
  const { seasonal, ou, diagnostics } = res;
  const harmonicLines =
    seasonal.additionalHarmonics.length > 0
      ? seasonal.additionalHarmonics
          .map(
            (h) =>
              `- ${h.label} (T = ${h.periodHours} h): A = ${h.amplitude.toFixed(4)} ${res.unit}, φ = ${h.phaseRadians.toFixed(4)} rad`
          )
          .join('\n')
      : '- None active (single 24h diurnal harmonic specification)';

  return [
    `# Stochastic Electricity Demand Calibration Report`,
    ``,
    `## 1. Dataset & Provenance`,
    `- **Dataset Name**: ${res.datasetName}`,
    `- **Source Classification**: ${res.sourceClassification}`,
    `- **Measurement Unit**: ${res.unit}`,
    `- **Total Valid Observations**: ${res.totalDatasetObservations} (Training Window: ${res.trainingObservations} obs, ${Math.round(res.trainFraction * 100)}%, N_pairs = ${diagnostics.sampleSize})`,
    `- **Sampling Frequency (Δt)**: ${res.dtHours.toFixed(4)} hours (${(res.dtHours * 60).toFixed(1)} minutes)`,
    `- **Calibrated Timestamp**: ${res.calibratedAtIso}`,
    ``,
    `## 2. Seasonal Baseline Methodology`,
    `- **Specification**: ${res.seasonalSpec} (joint OLS strictly on chronological training window)`,
    `- **Fitted Equation**: ${seasonal.equationSummary}`,
    `- **Baseline L**: ${seasonal.L.toFixed(4)} ${res.unit}`,
    `- **24h Amplitude A / Phase φ**: ${seasonal.A.toFixed(4)} ${res.unit} / ${seasonal.phi.toFixed(4)} rad`,
    harmonicLines,
    `- **Seasonal R² / RMSE**: ${(seasonal.rSquared * 100).toFixed(2)}% / ${seasonal.rmse.toFixed(4)} ${res.unit}`,
    ``,
    `## 3. Ornstein-Uhlenbeck MLE Methodology & Equations`,
    `- **Continuous-Time SDE**: dX(t) = θ(μ − X(t)) dt + σ dW(t), where X(t) = D(t) − m(t)`,
    `- **Exact Discretization**: X(t + Δt) = μ + (X(t) − μ)e^(−θΔt) + σ√((1 − e^(−2θΔt))/(2θ)) Z, Z ~ N(0,1)`,
    `- **Zero-Reversion Limit (θ → 0)**: (1 − e^(−2θΔt))/(2θ) ≈ Δt(1 − θΔt + (2/3)(θΔt)² − (1/3)(θΔt)³)`,
    `- **Estimation Method**: ${res.estimationMethod}`,
    ``,
    `## 4. Estimated OU Parameters`,
    `- **Mean-Reversion Rate (θ)**: ${ou.theta.value.toFixed(5)} h⁻¹${ou.theta.standardError !== null ? ` (SE = ±${ou.theta.standardError.toFixed(5)}, 95% CI [${ou.theta.ci95Lower?.toFixed(4)}, ${ou.theta.ci95Upper?.toFixed(4)}])` : ' (Boundary / SE unavailable)'}`,
    `- **Long-Run Deviation Mean (μ)**: ${ou.mu.value.toFixed(5)} ${res.unit}${ou.mu.standardError !== null ? ` (SE = ±${ou.mu.standardError.toFixed(5)}, 95% CI [${ou.mu.ci95Lower?.toFixed(4)}, ${ou.mu.ci95Upper?.toFixed(4)}])` : ''}`,
    `- **Diffusion Volatility (σ)**: ${ou.sigma.value.toFixed(5)} ${res.unit}/√h${ou.sigma.standardError !== null ? ` (SE = ±${ou.sigma.standardError.toFixed(5)}, 95% CI [${ou.sigma.ci95Lower?.toFixed(4)}, ${ou.sigma.ci95Upper?.toFixed(4)}])` : ''}`,
    `- **Mean-Reversion Half-Life**: ${diagnostics.halfLifeHours !== null ? `${diagnostics.halfLifeHours.toFixed(2)} hours` : '∞ (Brownian Limit)'}`,
    ``,
    `## 5. Statistical Diagnostics & Suitability Verdict`,
    `- **OU Suitability**: ${diagnostics.suitability.verdictTitle} — ${diagnostics.suitability.verdictDetail}`,
    `- **Dickey-Fuller Unit-Root Test (τ_μ)**: ${diagnostics.suitability.dickeyFullerStat.toFixed(3)} (5% crit = ${diagnostics.suitability.dickeyFullerCrit5Pct.toFixed(2)}, 10% crit = ${diagnostics.suitability.dickeyFullerCrit10Pct.toFixed(2)})`,
    `- **Log-Likelihood / AIC / BIC**: ${diagnostics.logLikelihood.toFixed(2)} / ${diagnostics.aic.toFixed(2)} / ${diagnostics.bic.toFixed(2)}`,
    `- **AR(1) Persistence β / R²**: ${diagnostics.betaHat.toFixed(4)} / ${(diagnostics.rSquaredAR1 * 100).toFixed(2)}%`,
    `- **Residual Series Mean / Std**: ${diagnostics.residualSeriesMean.toFixed(4)} / ${diagnostics.residualSeriesStd.toFixed(4)} ${res.unit}`,
    `- **Innovation Mean / Std / Skew / Kurtosis**: ${diagnostics.residualMean.toFixed(4)} / ${diagnostics.residualStd.toFixed(4)} / ${diagnostics.residualSkewness.toFixed(3)} / ${diagnostics.residualExcessKurtosis.toFixed(3)}`,
    `- **Jarque-Bera Normality Stat**: ${diagnostics.jarqueBeraStat.toFixed(2)} | **Innovation Lag-1 ACF**: ${diagnostics.lag1Autocorrelation.toFixed(4)}`,
    ``,
    `## 6. Methodological Limitations`,
    `- Single-factor Gaussian OU innovations do not explicitly model jump spikes or fat-tailed extremes (e.g., acute heatwave cooling surges).`,
    `- Constant diffusion σ assumes homoscedastic diurnal residual variance across peak and off-peak hours.`,
    `- Observed Fisher Information confidence intervals rely on asymptotic regularity; near-unit-root regimes (θ → 0) exhibit skewed finite-sample distributions.`,
    `- Future simulation D(t) = max(0, m(t) + X(t)) applies physical zero clamping, which introduces slight truncation asymmetry near zero demand.`,
  ].join('\n');
}

/**
 * Calibrates seasonal Fourier baseline + exact discrete Ornstein-Uhlenbeck MLE
 * strictly on chronological training records (no future leakage).
 */
export function calibrateOUFromRecords(
  records: HistoricalRecord[],
  datasetMeta: {
    id: string;
    name: string;
    unit?: MeasurementUnit;
    sourceClassification?: string;
  },
  trainFraction = 0.7,
  options?: CalibrationOptions
): CalibrationResult {
  if (records.length < 24) {
    throw new Error('At least 24 valid chronological observations are required for OU calibration.');
  }

  const seasonalSpec: SeasonalModelSpec = options?.seasonalSpec ?? 'daily-24h';
  const maxGapMultiplier = options?.maxGapMultiplier ?? 1.5;

  const clampedFrac = Math.min(1, Math.max(0.4, trainFraction));
  const trainCount = Math.max(20, Math.floor(records.length * clampedFrac));
  const trainRecords = records.slice(0, trainCount);

  // Step 1: Joint Fourier OLS seasonal estimation strictly on training records
  const seasonal = fitFourierSeasonalOnTraining(trainRecords, seasonalSpec);

  const residuals: number[] = new Array(trainRecords.length);
  const dtsHours: number[] = [];

  for (let i = 0; i < trainRecords.length; i++) {
    residuals[i] = trainRecords[i].demand - seasonal.fitted[i];
    if (i > 0) {
      const dt = (trainRecords[i].timestampMs - trainRecords[i - 1].timestampMs) / 3600000;
      if (Number.isFinite(dt) && dt > 0) dtsHours.push(dt);
    }
  }

  const sortedDts = [...dtsHours].sort((a, b) => a - b);
  const dtHours = sortedDts.length > 0 ? sortedDts[Math.floor(sortedDts.length / 2)] : 1.0;

  // Step 2: Regular consecutive transition pairs (excluding large missing-data jumps)
  const pairs: TransitionPair[] = [];
  for (let i = 0; i < trainRecords.length - 1; i++) {
    const pairDt = (trainRecords[i + 1].timestampMs - trainRecords[i].timestampMs) / 3600000;
    if (Number.isFinite(pairDt) && pairDt > 0 && pairDt <= dtHours * maxGapMultiplier) {
      pairs.push({
        xPrev: residuals[i],
        xNext: residuals[i + 1],
        dtHours: pairDt,
        recordIndexNext: i + 1,
      });
    }
  }

  const nPairs = pairs.length;
  if (nPairs < 15) {
    throw new Error(
      `Insufficient consistent consecutive transition pairs (${nPairs} found, need ≥ 15) for exact OU calibration.`
    );
  }

  // Step 3: AR(1) OLS regression + Dickey-Fuller unit-root test for diagnostics & suitability
  const xPrev = pairs.map((p) => p.xPrev);
  const xNext = pairs.map((p) => p.xNext);
  const xMean = mean(xPrev);
  const yMean = mean(xNext);

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < nPairs; i++) {
    const dx = xPrev[i] - xMean;
    const dy = xNext[i] - yMean;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 1e-12) {
    throw new Error('Residual variance is zero; stochastic OU parameters cannot be identified from deterministic residuals.');
  }

  const betaHat = sxy / sxx;
  const alphaHat = yMean - betaHat * xMean;

  let sseOls = 0;
  for (let i = 0; i < nPairs; i++) {
    const err = xNext[i] - (alphaHat + betaHat * xPrev[i]);
    sseOls += err * err;
  }
  const sigmaEpsSqOls = sseOls / Math.max(1, nPairs - 2);
  const rSquaredAR1 = syy > 1e-12 ? Math.max(0, 1 - sseOls / syy) : 0;
  const seBetaOls = Math.sqrt(sigmaEpsSqOls / sxx);
  const dickeyFullerStat = seBetaOls > 1e-12 ? (betaHat - 1) / seBetaOls : 0;
  const dfCrit5 = -2.8615 - 2.89 / nPairs - 4.23 / (nPairs * nPairs);
  const dfCrit10 = -2.5668 - 1.538 / nPairs - 2.809 / (nPairs * nPairs);
  const rejectsUnitRoot5Pct = dickeyFullerStat < dfCrit5;

  // Step 4: Exact Gaussian Conditional MLE via 1D Profile Likelihood Optimization
  const notes: string[] = [...seasonal.notes];
  const thetaMax = Math.max(25, 6 / Math.max(0.05, dtHours));
  const thetaMin = 0;

  let thetaVal: number;
  let muVal: number;
  let sigmaVal: number;
  let thetaSE: number | null = null;
  let muSE: number | null = null;
  let sigmaSE: number | null = null;
  let logLik: number;
  let suitability: OUSuitabilityAssessment;
  let profilePoints: ProfileLikelihoodPoint[] = [];

  if (betaHat <= 0) {
    // Anti-persistent / negative lag-1 autocorrelation: first-order continuous OU cannot yield beta <= 0.
    // Report clearly rather than driving theta -> infinity.
    thetaVal = -Math.log(0.05) / dtHours;
    const fitBounded = evalProfileMLE(thetaVal, pairs);
    muVal = fitBounded.mu;
    sigmaVal = fitBounded.sigma;
    logLik = fitBounded.logLik;

    suitability = {
      suitable: false,
      regime: 'oscillatory-anti-persistent',
      dickeyFullerStat,
      dickeyFullerCrit5Pct: dfCrit5,
      dickeyFullerCrit10Pct: dfCrit10,
      rejectsUnitRoot5Pct,
      verdictTitle: 'Unsuitable for Continuous-Time OU (Negative Lag-1 Autocorrelation)',
      verdictDetail: `Estimated AR(1) persistence β = ${betaHat.toFixed(4)} ≤ 0. Exact continuous OU transitions require β = exp(−θΔt) ∈ (0, 1); this series oscillates faster than Δt = ${dtHours.toFixed(2)}h or retains unmodelled high-frequency harmonics.`,
    };
    notes.push(suitability.verdictDetail);
  } else if (betaHat >= 0.999) {
    // Near unit-root / random-walk limit (theta -> 0)
    const mleZero = evalProfileMLE(0, pairs);
    thetaVal = 0;
    muVal = mleZero.mu;
    sigmaVal = mleZero.sigma;
    logLik = mleZero.logLik;

    suitability = {
      suitable: false,
      regime: 'near-unit-root-brownian',
      dickeyFullerStat,
      dickeyFullerCrit5Pct: dfCrit5,
      dickeyFullerCrit10Pct: dfCrit10,
      rejectsUnitRoot5Pct: false,
      verdictTitle: 'Weak / Non-Stationary Residual Regime (θ → 0 Brownian Limit)',
      verdictDetail: `AR(1) persistence β = ${betaHat.toFixed(4)} ≥ 0.999 and Dickey-Fuller t = ${dickeyFullerStat.toFixed(2)} fails to reject a unit root at 5% (${dfCrit5.toFixed(2)}). Evaluated at exact θ = 0 scaled Brownian limit.`,
    };
    notes.push(suitability.verdictDetail);
  } else {
    // Stationary mean-reverting regime: optimize exact conditional MLE profile over theta in [0, thetaMax]
    const olsThetaInit = -Math.log(betaHat) / dtHours;
    const gridN = 90;
    const gridThetas: number[] = [0];
    for (let g = 1; g <= gridN; g++) {
      // Log-spaced + linear blend concentrated around reasonable theta values
      const frac = g / gridN;
      const tVal = thetaMax * Math.pow(frac, 2.2);
      gridThetas.push(tVal);
    }
    if (olsThetaInit > 0 && olsThetaInit < thetaMax) {
      gridThetas.push(olsThetaInit);
    }
    gridThetas.sort((a, b) => a - b);

    let bestIdx = 0;
    let bestLL = -Infinity;
    const gridResults = gridThetas.map((th, idx) => {
      const res = evalProfileMLE(th, pairs);
      if (res.logLik > bestLL) {
        bestLL = res.logLik;
        bestIdx = idx;
      }
      return { theta: th, logLikelihood: res.logLik };
    });

    // Golden-section search inside best bracket
    let lo = gridThetas[Math.max(0, bestIdx - 1)];
    let hi = gridThetas[Math.min(gridThetas.length - 1, bestIdx + 1)];
    if (hi - lo < 1e-6) {
      lo = Math.max(thetaMin, olsThetaInit * 0.5);
      hi = Math.min(thetaMax, Math.max(olsThetaInit * 1.5, 0.5));
    }

    const invPhi = (Math.sqrt(5) - 1) / 2;
    let c = hi - invPhi * (hi - lo);
    let d = lo + invPhi * (hi - lo);
    let fc = evalProfileMLE(c, pairs).logLik;
    let fd = evalProfileMLE(d, pairs).logLik;

    for (let iter = 0; iter < 55; iter++) {
      if (fc < fd) {
        lo = c;
        c = d;
        fc = fd;
        d = lo + invPhi * (hi - lo);
        fd = evalProfileMLE(d, pairs).logLik;
      } else {
        hi = d;
        d = c;
        fd = fc;
        c = hi - invPhi * (hi - lo);
        fc = evalProfileMLE(c, pairs).logLik;
      }
      if (Math.abs(hi - lo) < 1e-7) break;
    }

    const mleThetaCandidate = 0.5 * (lo + hi);
    const fitOpt = evalProfileMLE(mleThetaCandidate, pairs);
    const fitZero = evalProfileMLE(0, pairs);

    if (fitZero.logLik >= fitOpt.logLik || mleThetaCandidate < 1e-4) {
      thetaVal = 0;
      muVal = fitZero.mu;
      sigmaVal = fitZero.sigma;
      logLik = fitZero.logLik;
      suitability = {
        suitable: false,
        regime: 'near-unit-root-brownian',
        dickeyFullerStat,
        dickeyFullerCrit5Pct: dfCrit5,
        dickeyFullerCrit10Pct: dfCrit10,
        rejectsUnitRoot5Pct,
        verdictTitle: 'Profile Likelihood Peak at θ → 0 (Brownian Limit)',
        verdictDetail: `Conditional log-likelihood maximized at the zero mean-reversion boundary (θ → 0). Residuals behave as a random walk rather than a stationary OU process.`,
      };
      notes.push(suitability.verdictDetail);
    } else {
      thetaVal = mleThetaCandidate;
      muVal = fitOpt.mu;
      sigmaVal = fitOpt.sigma;
      logLik = fitOpt.logLik;

      const fisher = computeObservedFisherSEs(thetaVal, muVal, sigmaVal, pairs);
      thetaSE = fisher.thetaSE;
      muSE = fisher.muSE;
      sigmaSE = fisher.sigmaSE;

      // Fallback to Delta-method OLS SEs only if numerical Fisher matrix was poorly conditioned
      if (thetaSE === null && betaHat > 0.001 && betaHat < 0.999) {
        thetaSE = seBetaOls / (betaHat * dtHours);
      }

      const rejectsUnitRoot10Pct = dickeyFullerStat < dfCrit10;
      const isSuitableOU = rejectsUnitRoot10Pct;

      suitability = {
        suitable: isSuitableOU,
        regime: isSuitableOU ? 'stationary-mean-reverting' : 'near-unit-root-brownian',
        dickeyFullerStat,
        dickeyFullerCrit5Pct: dfCrit5,
        dickeyFullerCrit10Pct: dfCrit10,
        rejectsUnitRoot5Pct,
        verdictTitle: rejectsUnitRoot5Pct
          ? 'Suitable: Stationary Mean-Reverting OU Process (Unit Root Rejected at 5%)'
          : rejectsUnitRoot10Pct
          ? 'Marginal Mean-Reverting OU Fit (Unit Root Rejected at 10%)'
          : 'Unsuitable / Weak Mean Reversion (Unit Root Not Rejected by Dickey-Fuller)',
        verdictDetail: rejectsUnitRoot5Pct
          ? `Exact MLE yields positive θ = ${thetaVal.toFixed(4)} h⁻¹ (β = ${Math.exp(-thetaVal * dtHours).toFixed(4)}), and Dickey-Fuller t = ${dickeyFullerStat.toFixed(2)} < ${dfCrit5.toFixed(2)} confirms statistically significant mean reversion.`
          : rejectsUnitRoot10Pct
          ? `Exact MLE yields positive θ = ${thetaVal.toFixed(4)} h⁻¹ with borderline Dickey-Fuller t = ${dickeyFullerStat.toFixed(2)} (between 5% crit ${dfCrit5.toFixed(2)} and 10% crit ${dfCrit10.toFixed(2)}).`
          : `Point MLE estimates θ = ${thetaVal.toFixed(4)} h⁻¹ (β = ${betaHat.toFixed(4)}), but Dickey-Fuller t = ${dickeyFullerStat.toFixed(2)} fails to reject a unit root even at 10% (${dfCrit10.toFixed(2)}). Residuals resemble a random walk rather than stationary OU mean reversion.`,
      };
      notes.push(suitability.verdictDetail);
    }

    // Build clean profile likelihood curve focused around optimal theta
    const pLo = 0;
    const pHi = Math.max(olsThetaInit * 2.5, thetaVal * 2.5, 1.5);
    const pSteps = 32;
    profilePoints = [];
    for (let i = 0; i <= pSteps; i++) {
      const th = pLo + ((pHi - pLo) * i) / pSteps;
      profilePoints.push({
        theta: Number(th.toFixed(4)),
        logLikelihood: Number(evalProfileMLE(th, pairs).logLik.toFixed(3)),
      });
    }
    void gridResults;
  }

  if (profilePoints.length === 0) {
    const pHi = Math.max(thetaVal * 2, 2.0);
    for (let i = 0; i <= 24; i++) {
      const th = (pHi * i) / 24;
      profilePoints.push({
        theta: Number(th.toFixed(4)),
        logLikelihood: Number(evalProfileMLE(th, pairs).logLik.toFixed(3)),
      });
    }
  }

  // Step 5: Compute exact OU fitted series & standardized innovations
  const innovations: number[] = [];
  const stdInnovations: number[] = [];
  const fittedByIdx = new Map<number, { pred: number; bandLo: number; bandHi: number; eps: number; z: number }>();

  for (let i = 0; i < nPairs; i++) {
    const p = pairs[i];
    const d = ouDecayFactor(thetaVal, p.dtHours);
    const condStd = sigmaVal * Math.sqrt(Math.max(0, ouVarianceFactor(thetaVal, p.dtHours)));
    const pred = muVal + (p.xPrev - muVal) * d;
    const eps = p.xNext - pred;
    const z = condStd > 1e-12 ? eps / condStd : 0;

    innovations.push(eps);
    if (condStd > 1e-12) stdInnovations.push(z);
    fittedByIdx.set(p.recordIndexNext, {
      pred,
      bandLo: pred - 1.96 * condStd,
      bandHi: pred + 1.96 * condStd,
      eps,
      z,
    });
  }

  const startMs = trainRecords[0].timestampMs;
  const stride = Math.max(1, Math.floor(trainRecords.length / 360));
  const seriesPreview: CalibrationSeriesPoint[] = [];
  for (let i = 0; i < trainRecords.length; i += stride) {
    const rec = trainRecords[i];
    const fitInfo = fittedByIdx.get(i);
    seriesPreview.push({
      index: i,
      timestampIso: rec.timestampIso,
      timeHours: Number(((rec.timestampMs - startMs) / 3600000).toFixed(2)),
      actualDemand: Number(rec.demand.toFixed(4)),
      seasonalBaseline: Number(seasonal.fitted[i].toFixed(4)),
      residualDemand: Number(residuals[i].toFixed(4)),
      ouFittedResidual: fitInfo ? Number(fitInfo.pred.toFixed(4)) : null,
      ouBandLower: fitInfo ? Number(fitInfo.bandLo.toFixed(4)) : null,
      ouBandUpper: fitInfo ? Number(fitInfo.bandHi.toFixed(4)) : null,
      innovation: fitInfo ? Number(fitInfo.eps.toFixed(4)) : null,
      standardizedInnovation: fitInfo ? Number(fitInfo.z.toFixed(4)) : null,
    });
  }

  const epsMean = mean(innovations);
  const epsStd = stdDev(innovations);
  const epsSkew = skewness(innovations);
  const epsKurt = excessKurtosis(innovations);
  const jb = (nPairs / 6) * (epsSkew * epsSkew + (epsKurt * epsKurt) / 4);

  const acf = computeACF(innovations, 12);
  const rawResAcf = computeACF(residuals, 12);
  const lag1Autocorrelation = acf.length > 0 ? acf[0].value : 0;
  const rawResidualLag1Autocorr = rawResAcf.length > 0 ? rawResAcf[0].value : 0;

  const acfComparison: RawVsTheoreticalACFPoint[] = acf.map((item, idx) => ({
    lag: item.lag,
    lagHours: Number((item.lag * dtHours).toFixed(2)),
    sampleResidualAcf: Number((rawResAcf[idx]?.value ?? 0).toFixed(4)),
    theoreticalOuAcf: Number(Math.exp(-thetaVal * item.lag * dtHours).toFixed(4)),
    innovationAcf: Number(item.value.toFixed(4)),
  }));

  const innovationHistogram = buildInnovationDistribution(stdInnovations);
  const halfLifeHours = thetaVal > 1e-6 ? Math.log(2) / thetaVal : null;

  const numParamsK = 3; // (theta, mu, sigma)
  const aic = 2 * numParamsK - 2 * logLik;
  const bic = numParamsK * Math.log(nPairs) - 2 * logLik;

  if (Math.abs(lag1Autocorrelation) > 2 / Math.sqrt(nPairs)) {
    notes.push(
      `Significant lag-1 innovation autocorrelation (${lag1Autocorrelation.toFixed(3)}) suggests additional harmonic structure (e.g. 12h or 168h) or higher-order memory remains in residuals.`
    );
  } else {
    notes.push(
      `Innovation residuals exhibit weak lag-1 autocorrelation (${lag1Autocorrelation.toFixed(3)}), consistent with the Markovian Ornstein-Uhlenbeck transition assumption.`
    );
  }

  const z95 = 1.96;
  const unit: MeasurementUnit = datasetMeta.unit ?? 'kW';
  const sourceClassification =
    datasetMeta.sourceClassification ?? 'Empirical Historical Dataset';

  const partialResult: Omit<CalibrationResult, 'reportMarkdown'> = {
    datasetId: datasetMeta.id,
    datasetName: datasetMeta.name,
    sourceClassification,
    unit,
    calibratedAtIso: new Date().toISOString(),
    estimationMethod: 'Exact Discrete-Time Gaussian Transition MLE (with 3×3 Observed Fisher Information SEs)',
    trainingObservations: trainRecords.length,
    totalDatasetObservations: records.length,
    trainFraction: clampedFrac,
    dtHours,
    seasonalSpec,
    seasonal: {
      L: seasonal.L,
      A: seasonal.A,
      phi: seasonal.phi,
      rSquared: seasonal.rSquared,
      rmse: seasonal.rmse,
      additionalHarmonics: seasonal.additionalHarmonics,
      equationSummary: seasonal.equationSummary,
    },
    ou: {
      theta: {
        value: thetaVal,
        standardError: thetaSE,
        ci95Lower: thetaSE !== null ? Math.max(0, thetaVal - z95 * thetaSE) : null,
        ci95Upper: thetaSE !== null ? thetaVal + z95 * thetaSE : null,
      },
      mu: {
        value: muVal,
        standardError: muSE,
        ci95Lower: muSE !== null ? muVal - z95 * muSE : null,
        ci95Upper: muSE !== null ? muVal + z95 * muSE : null,
      },
      sigma: {
        value: sigmaVal,
        standardError: sigmaSE,
        ci95Lower: sigmaSE !== null ? Math.max(0, sigmaVal - z95 * sigmaSE) : null,
        ci95Upper: sigmaSE !== null ? sigmaVal + z95 * sigmaSE : null,
      },
    },
    diagnostics: {
      rSquaredAR1,
      seasonalRmse: seasonal.rmse,
      residualSeriesMean: mean(residuals),
      residualSeriesStd: stdDev(residuals),
      residualMean: epsMean,
      residualStd: epsStd,
      residualSkewness: epsSkew,
      residualExcessKurtosis: epsKurt,
      jarqueBeraStat: jb,
      lag1Autocorrelation,
      rawResidualLag1Autocorr,
      acf,
      alphaHat,
      betaHat,
      dtHours,
      sampleSize: nPairs,
      isStationary: suitability.suitable && thetaVal > 1e-4,
      halfLifeHours,
      logLikelihood: logLik,
      aic,
      bic,
      suitability,
    },
    seriesPreview,
    innovationHistogram,
    acfComparison,
    profileLikelihood: profilePoints,
    notes,
  };

  return {
    ...partialResult,
    reportMarkdown: buildCalibrationReportMarkdown(partialResult),
  };
}

export function calibrateFromDataset(
  dataset: DatasetContainer,
  trainFraction = 0.7,
  options?: CalibrationOptions
): CalibrationResult {
  const verification = verifyDatasetForCalibration(dataset);
  if (!verification.passed) {
    throw new Error(verification.blockers[0] ?? 'Dataset failed calibration verification checks.');
  }

  return calibrateOUFromRecords(
    dataset.records,
    {
      id: dataset.id,
      name: dataset.name,
      unit: dataset.unit,
      sourceClassification: dataset.isSyntheticDemo
        ? 'Category B · Synthetic Demonstration'
        : `Category A · Genuine Historical (${dataset.sourceType})`,
    },
    trainFraction,
    options
  );
}
