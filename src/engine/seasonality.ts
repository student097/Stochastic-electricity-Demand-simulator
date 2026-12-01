import {
  DecomposedPoint,
  HistoricalRecord,
  HourlyProfilePoint,
  SeasonalAnalysisResult,
} from './types';
import { mean, stdDev } from './prng';

/**
 * Fits a single sinusoidal harmonic m(t) = L + a*sin(wt) + b*cos(wt) via exact OLS
 * and converts to L + A * sin(wt + phi) where A >= 0.
 */
function fitSingleHarmonicOLS(
  timesHours: number[],
  values: number[],
  periodHours: number
): { L: number; A: number; phi: number; fitted: number[]; rSquared: number } {
  const n = values.length;
  if (n < 6) {
    const avg = mean(values);
    return { L: avg, A: 0, phi: 0, fitted: values.map(() => avg), rSquared: 0 };
  }

  const w = (2 * Math.PI) / periodHours;

  // Normal equations for 3x3 OLS: y = b0 + b1*sin(wt) + b2*cos(wt)
  let s00 = n;
  let s01 = 0;
  let s02 = 0;
  let s11 = 0;
  let s12 = 0;
  let s22 = 0;
  let sy0 = 0;
  let sy1 = 0;
  let sy2 = 0;

  for (let i = 0; i < n; i++) {
    const s = Math.sin(w * timesHours[i]);
    const c = Math.cos(w * timesHours[i]);
    const y = values[i];
    s01 += s;
    s02 += c;
    s11 += s * s;
    s12 += s * c;
    s22 += c * c;
    sy0 += y;
    sy1 += y * s;
    sy2 += y * c;
  }

  const mat = [
    [s00, s01, s02, sy0],
    [s01, s11, s12, sy1],
    [s02, s12, s22, sy2],
  ];

  // Gaussian elimination with partial pivoting
  for (let col = 0; col < 3; col++) {
    let maxRow = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(mat[row][col]) > Math.abs(mat[maxRow][col])) {
        maxRow = row;
      }
    }
    const tmp = mat[col];
    mat[col] = mat[maxRow];
    mat[maxRow] = tmp;

    const pivot = mat[col][col];
    if (Math.abs(pivot) < 1e-12) {
      const avg = mean(values);
      return { L: avg, A: 0, phi: 0, fitted: values.map(() => avg), rSquared: 0 };
    }

    for (let row = col + 1; row < 3; row++) {
      const factor = mat[row][col] / pivot;
      for (let k = col; k < 4; k++) {
        mat[row][k] -= factor * mat[col][k];
      }
    }
  }

  const b2 = mat[2][3] / mat[2][2];
  const b1 = (mat[1][3] - mat[1][2] * b2) / mat[1][1];
  const b0 = (mat[0][3] - mat[0][1] * b1 - mat[0][2] * b2) / mat[0][0];

  // b1*sin(wt) + b2*cos(wt) = A * sin(wt + phi)
  // where A = sqrt(b1^2 + b2^2), phi = atan2(b2, b1)
  const A = Math.sqrt(b1 * b1 + b2 * b2);
  const phi = Math.atan2(b2, b1);

  const yMean = sy0 / n;
  let ssTot = 0;
  let ssRes = 0;
  const fitted: number[] = [];

  for (let i = 0; i < n; i++) {
    const f = b0 + A * Math.sin(w * timesHours[i] + phi);
    fitted.push(f);
    ssTot += (values[i] - yMean) * (values[i] - yMean);
    ssRes += (values[i] - f) * (values[i] - f);
  }

  const rSquared = ssTot > 1e-12 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  return { L: b0, A, phi, fitted, rSquared };
}

/**
 * Estimates daily, weekly, and annual (where span permits) seasonal structure
 * from cleaned historical observations.
 */
export function analyzeSeasonality(records: HistoricalRecord[]): SeasonalAnalysisResult {
  if (records.length === 0) {
    throw new Error('Cannot perform seasonal analysis on an empty dataset.');
  }

  const startMs = records[0].timestampMs;
  const endMs = records[records.length - 1].timestampMs;
  const spanHours = (endMs - startMs) / 3600000;

  const hasDailySupport = spanHours >= 18 && records.length >= 12;
  const hasWeeklySupport = spanHours >= 144; // >= 6 days
  const hasAnnualSupport = spanHours >= 24 * 60; // >= 60 days

  // Use UTC clock hour so fitted phase phi aligns cleanly with startHourOfDay = 0..23
  const clockHours = records.map((r) => {
    const d = new Date(r.timestampMs);
    return d.getUTCHours() + d.getUTCMinutes() / 60;
  });
  const elapsedHours = records.map((r) => (r.timestampMs - startMs) / 3600000);
  const demands = records.map((r) => r.demand);

  // Fit 24h daily harmonic
  const dailyFit = fitSingleHarmonicOLS(clockHours, demands, 24);

  // Weekly harmonic on residuals if span >= 6 days
  let weeklyAmplitude: number | null = null;
  let weeklyPhase: number | null = null;
  if (hasWeeklySupport) {
    const dailyRes = demands.map((y, idx) => y - dailyFit.fitted[idx]);
    const weeklyHours = records.map((r) => {
      const d = new Date(r.timestampMs);
      return d.getUTCDay() * 24 + d.getUTCHours() + d.getUTCMinutes() / 60;
    });
    const wkFit = fitSingleHarmonicOLS(weeklyHours, dailyRes, 168);
    weeklyAmplitude = wkFit.A;
    weeklyPhase = wkFit.phi;
  }

  // Annual harmonic on residuals if span >= 60 days
  let annualAmplitude: number | null = null;
  let annualPhase: number | null = null;
  if (hasAnnualSupport) {
    const dailyRes = demands.map((y, idx) => y - dailyFit.fitted[idx]);
    const annFit = fitSingleHarmonicOLS(elapsedHours, dailyRes, 8760);
    annualAmplitude = annFit.A;
    annualPhase = annFit.phi;
  }

  // Compute hourly diurnal buckets (0..23) + weekday vs weekend split
  const hourBuckets: number[][] = Array.from({ length: 24 }, () => []);
  const weekdayBuckets: number[][] = Array.from({ length: 24 }, () => []);
  const weekendBuckets: number[][] = Array.from({ length: 24 }, () => []);

  for (let i = 0; i < records.length; i++) {
    const d = new Date(records[i].timestampMs);
    const hr = d.getUTCHours();
    const dow = d.getUTCDay();
    hourBuckets[hr].push(records[i].demand);
    if (dow === 0 || dow === 6) {
      weekendBuckets[hr].push(records[i].demand);
    } else {
      weekdayBuckets[hr].push(records[i].demand);
    }
  }

  const hourlyProfile: HourlyProfilePoint[] = [];
  for (let hr = 0; hr < 24; hr++) {
    const vals = hourBuckets[hr];
    const wdVals = weekdayBuckets[hr];
    const weVals = weekendBuckets[hr];
    hourlyProfile.push({
      hour: hr,
      hourLabel: `${String(hr).padStart(2, '0')}:00`,
      meanDemand: vals.length > 0 ? mean(vals) : dailyFit.L,
      stdDemand: vals.length > 1 ? stdDev(vals) : 0,
      weekdayMean: wdVals.length > 0 ? mean(wdVals) : null,
      weekendMean: weVals.length > 0 ? mean(weVals) : null,
      fittedSeasonal:
        dailyFit.L + dailyFit.A * Math.sin((2 * Math.PI * hr) / 24 + dailyFit.phi),
      count: vals.length,
    });
  }

  // Classical centered moving-average trend (24h window) + seasonal + residual decomposition
  // Step-size aware window
  const avgStepHours = spanHours / Math.max(1, records.length - 1);
  const windowPoints = Math.max(3, Math.round(24 / Math.max(0.25, avgStepHours)));
  const halfWin = Math.floor(windowPoints / 2);

  // Subsample decomposed points if very large (> 600 points) for fast rendering while preserving fidelity
  const stride = Math.max(1, Math.floor(records.length / 400));
  const decomposedSeries: DecomposedPoint[] = [];

  for (let i = 0; i < records.length; i += stride) {
    const lo = Math.max(0, i - halfWin);
    const hi = Math.min(records.length - 1, i + halfWin);
    let trendSum = 0;
    for (let j = lo; j <= hi; j++) {
      trendSum += records[j].demand;
    }
    const trend = trendSum / (hi - lo + 1);
    const seasonal =
      dailyFit.A * Math.sin((2 * Math.PI * clockHours[i]) / 24 + dailyFit.phi);
    const residual = records[i].demand - dailyFit.fitted[i];

    decomposedSeries.push({
      index: i,
      timestampIso: records[i].timestampIso,
      timeHours: Number(elapsedHours[i].toFixed(2)),
      observed: records[i].demand,
      trend,
      seasonal,
      residual,
    });
  }

  return {
    estimatedL: dailyFit.L,
    estimatedA: dailyFit.A,
    estimatedPhi: dailyFit.phi,
    weeklyAmplitude,
    weeklyPhase,
    annualAmplitude,
    annualPhase,
    hasDailySupport,
    hasWeeklySupport,
    hasAnnualSupport,
    rSquaredSeasonal: dailyFit.rSquared,
    hourlyProfile,
    decomposedSeries,
  };
}
