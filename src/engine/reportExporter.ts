import { jsPDF } from 'jspdf';
import {
  CalibrationResult,
  ComparativeAnalysisResult,
  DatasetContainer,
  RiskMetrics,
  SimulationResult,
  ValidationResult,
} from './types';
import { QUANTILE_METHOD_LABEL } from './risk';

export interface ResearchReportBundle {
  simulation: SimulationResult;
  risk: RiskMetrics;
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
  validation: ValidationResult | null;
  comparison: ComparativeAnalysisResult | null;
  authorNote?: string;
}

export interface ReportSection {
  number: number;
  title: string;
  provenanceTag?: 'Real Historical' | 'Synthetic Demo' | 'Simulated Future' | 'Empirically Calibrated' | 'Pending / Theoretical';
  paragraphs: string[];
  equations?: string[];
  keyValues?: Array<[string, string]>;
  table?: {
    headers: string[];
    rows: string[][];
  };
}

export function exportSimulationCSV(bundle: ResearchReportBundle): string {
  const { simulation, risk } = bundle;
  const p = simulation.parameters;
  const lines: string[] = [];

  lines.push('# STOCHASTIC ELECTRICITY DEMAND SIMULATOR - RESEARCH DATA EXPORT');
  lines.push(`# Generated: ${new Date().toISOString()}`);
  lines.push(`# Data Category: Simulated Future Scenarios (Monte Carlo Ensemble)`);
  lines.push(
    `# Unit: ${p.unit} | Paths: ${simulation.terminalValues.length} | Horizon: ${p.horizonHours}h | dt: ${p.timeStepHours}h | Seed: ${p.seed}`
  );
  lines.push(
    `# Parameters: L=${p.averageDemand}, X0=${p.initialDeviation}, sigma=${p.sigma}, theta=${p.theta}, mu=${p.mu}, A=${p.seasonalAmplitude}, phi=${p.seasonalPhase}, C=${p.capacityThreshold}`
  );
  lines.push(
    `# Risk Summary: P(M>C)=${(risk.peakExceedanceProbability * 100).toFixed(3)}%, ExpectedMax=${risk.expectedMaxDemand.toFixed(3)} ${p.unit}, Q95=${risk.demandRiskQuantiles.q95.toFixed(3)} ${p.unit}, ES95=${risk.demandRiskQuantiles.es95.toFixed(3)} ${p.unit}, ExpectedEnergyAboveC=${risk.expectedEnergyAboveCapacityMWh.toFixed(4)} MWh`
  );
  lines.push('');
  lines.push(
    'step,time_hours,clock_label,seasonal_mean,mc_mean,mc_median,mc_std,p05,p25,p75,p95,stepwise_exceedance_prob_pct,expected_step_excess'
  );

  for (const ts of simulation.timeSteps) {
    lines.push(
      [
        ts.step,
        ts.timeHours.toFixed(4),
        ts.clockLabel,
        ts.seasonalMean.toFixed(4),
        ts.mean.toFixed(4),
        ts.median.toFixed(4),
        ts.stdDev.toFixed(4),
        ts.p05.toFixed(4),
        ts.p25.toFixed(4),
        ts.p75.toFixed(4),
        ts.p95.toFixed(4),
        (ts.exceedanceProb * 100).toFixed(3),
        ts.expectedExceedance.toFixed(4),
      ].join(',')
    );
  }

  return lines.join('\n');
}

export function triggerTextDownload(
  filename: string,
  content: string,
  mimeType = 'text/csv;charset=utf-8;'
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildAcademicReportSections(bundle: ResearchReportBundle): ReportSection[] {
  const { simulation, risk, activeDataset, calibration, validation, comparison } = bundle;
  const p = simulation.parameters;
  const nPaths = simulation.terminalValues.length;
  const finalStep = simulation.timeSteps[simulation.timeSteps.length - 1];

  const datasetStatusDesc = activeDataset
    ? activeDataset.isSyntheticDemo
      ? `Synthetic Demonstration Dataset ("${activeDataset.name}", ${activeDataset.cleaning.validRowsKept} rows, ${activeDataset.unit}) — software verification only, not empirical grid measurements.`
      : `Real Historical Empirical Dataset ("${activeDataset.name}", source: ${activeDataset.sourceType}, ${activeDataset.cleaning.validRowsKept} valid observations, ${activeDataset.unit}).`
    : 'No historical empirical CSV/XLSX dataset is currently loaded; calibration, empirical validation, and cross-regional empirical comparison are marked PENDING.';

  const calibrationProvenance: ReportSection['provenanceTag'] = calibration
    ? activeDataset?.isSyntheticDemo
      ? 'Synthetic Demo'
      : 'Empirically Calibrated'
    : 'Pending / Theoretical';

  const validationProvenance: ReportSection['provenanceTag'] = validation
    ? validation.isSyntheticDemo
      ? 'Synthetic Demo'
      : 'Real Historical'
    : 'Pending / Theoretical';

  const comparisonProvenance: ReportSection['provenanceTag'] = comparison
    ? comparison.pakistan.isSyntheticDemo || comparison.international.isSyntheticDemo
      ? 'Synthetic Demo'
      : 'Real Historical'
    : 'Pending / Theoretical';

  return [
    {
      number: 1,
      title: 'Title Page',
      provenanceTag: 'Simulated Future',
      paragraphs: [
        'STOCHASTIC ELECTRICITY DEMAND SIMULATOR: Quantitative Modelling, Exact Ornstein–Uhlenbeck Discretization, Maximum Likelihood Calibration, Capacity Tail-Risk Analytics, and Out-of-Sample Validation.',
        'Academic Discipline: BS Mathematics Applied Stochastic Calculus & Quantitative Energy Research.',
        `Active Simulation Snapshot: ${nPaths.toLocaleString()} Monte Carlo paths | Horizon ${p.horizonHours}h (dt = ${p.timeStepHours}h) | Seed ${p.seed} | Physical Unit: ${p.unit}.`,
        `Historical Data Status: ${datasetStatusDesc}`,
      ],
      keyValues: [
        ['Report Timestamp (UTC)', new Date().toISOString().slice(0, 19).replace('T', ' ')],
        ['Simulation Identifier', simulation.id],
        ['Active Dataset Category', activeDataset ? (activeDataset.isSyntheticDemo ? 'Synthetic Demonstration' : 'Real Historical Empirical') : 'None Loaded (Manual Model State)'],
        ['Empirical Calibration', calibration ? `Completed (${calibration.datasetName})` : 'Pending'],
        ['Chronological Validation', validation ? `Completed (${validation.datasetName})` : 'Not Completed'],
      ],
    },
    {
      number: 2,
      title: 'Abstract',
      provenanceTag: 'Simulated Future',
      paragraphs: [
        `Electricity demand exhibits simultaneous deterministic diurnal periodicity and stochastic weather- and consumer-driven volatility. This research application models aggregate demand D(t) = max(0, m(t) + X(t)) by decomposing observations into a Fourier seasonal baseline m(t) and a mean-reverting Ornstein–Uhlenbeck (OU) deviation process X(t) governed by dX(t) = theta*(mu - X(t))dt + sigma*dW(t).`,
        `Using the exact closed-form Gaussian transition kernel (with a 3rd-order Taylor limit as theta -> 0), the active ensemble of ${nPaths.toLocaleString()} reproducible Monte Carlo trajectories (seed ${p.seed}) over ${p.horizonHours} hours yields an ensemble mean demand of ${simulation.summary.overallMean.toFixed(2)} ${p.unit}, expected horizon peak E[M] = ${risk.expectedMaxDemand.toFixed(2)} ${p.unit}, 95th percentile peak Q95 = ${risk.demandRiskQuantiles.q95.toFixed(2)} ${p.unit}, Expected Shortfall ES95 = ${risk.demandRiskQuantiles.es95.toFixed(2)} ${p.unit}, and capacity exceedance probability P(M > ${risk.capacityThreshold.toFixed(1)} ${p.unit}) = ${(risk.peakExceedanceProbability * 100).toFixed(2)}%.`,
        calibration
          ? `Parameter calibration on "${calibration.datasetName}" (${calibration.sourceClassification}) estimated theta = ${calibration.ou.theta.value.toFixed(4)} h^-1 and sigma = ${calibration.ou.sigma.value.toFixed(4)} ${calibration.unit}/sqrt(h).`
          : 'Empirical parameter calibration and chronological out-of-sample validation remain pending until historical CSV/XLSX demand observations are supplied.',
      ],
    },
    {
      number: 3,
      title: 'Introduction',
      paragraphs: [
        'Reliable electric power system operation requires forecasting not only expected hourly load, but the full probability distribution of extreme demand peaks and capacity shortfalls. Deterministic point forecasts underestimate the risk of reserve depletion during heatwaves, cold snaps, or correlated residential appliance cycling.',
        'Stochastic differential equations (SDEs) provide a mathematically rigorous bridge between continuous-time random noise and discrete hourly or sub-hourly operational planning. In particular, the Ornstein–Uhlenbeck process captures mean reversion toward seasonal equilibrium while preserving analytical tractability for conditional prediction intervals and likelihood inference.',
      ],
    },
    {
      number: 4,
      title: 'Research Problem',
      paragraphs: [
        'Power grids in rapidly urbanizing regions (such as residential feeders monitored in Pakistan under REWD-P) and interconnected transmission networks (such as ENTSO-E European grids) face distinct uncertainty structures. Uncalibrated Brownian motion produces unbounded variance (Var(W(t)) = t) that contradicts the empirical stability of daily electricity load.',
        'The core research problem is to formulate, discretize without Euler truncation bias, calibrate from chronological data without future leakage, and evaluate tail-risk functionals—especially horizon peak exceedance P(max_t D(t) > C) and upper-tail Expected Shortfall E[M | M > Q_alpha]—while maintaining strict unit hygiene between kW residential feeders and MW grid loads.',
      ],
    },
    {
      number: 5,
      title: 'Research Objectives',
      paragraphs: [
        '1. Implement an exact discrete-time stochastic simulation engine uniting standard Brownian motion, Ornstein–Uhlenbeck mean reversion, and Fourier diurnal seasonality with non-negative physical bounds.',
        '2. Estimate seasonal and stochastic parameters from uploaded real-world time series via Ordinary Least Squares (OLS) and exact discrete-time conditional Gaussian Maximum Likelihood Estimation (MLE).',
        '3. Quantify capacity adequacy risk using standardized horizon exceedance probabilities, Hyndman–Fan Type 7 peak quantiles, conditional tail Expected Shortfall (ES_alpha), exceedance durations, and integrated MWh energy above capacity.',
        '4. Validate predictive accuracy using strict 70% / 15% / 15% chronological Train/Validation/Test splits and perform scale-invariant Pakistan (REWD-P) vs. International (ENTSO-E) comparisons.',
      ],
    },
    {
      number: 6,
      title: 'Literature Background',
      paragraphs: [
        'Continuous-time stochastic diffusion modelling originates from Brownian motion theory and the velocity-diffusion framework introduced by Uhlenbeck and Ornstein (1930), formalized rigorously through stochastic integration and the change-of-variables formula by Ito (1944). Monte Carlo estimation (Metropolis & Ulam, 1949) translates high-dimensional path expectations into convergent O(1/sqrt(N)) ensemble averages.',
        'In energy systems and quantitative electricity modelling, Lucia and Schwartz (2002) and Weron (2006) demonstrated that combining deterministic periodic seasonal functions with mean-reverting Ornstein–Uhlenbeck residuals captures both predictable diurnal/annual cycles and transient weather-driven load or price deviations. Modern time-series validation best practices (Box, Jenkins, Reinsel, & Ljung, 2015; Hyndman & Athanasopoulos, 2021) emphasize strict chronological train/test separation and residual autocorrelation diagnostics to prevent data leakage.',
      ],
    },
    {
      number: 7,
      title: 'Dataset Description',
      provenanceTag: activeDataset
        ? activeDataset.isSyntheticDemo
          ? 'Synthetic Demo'
          : 'Real Historical'
        : 'Pending / Theoretical',
      paragraphs: [
        'The platform supports official empirical data from: (a) Residential Energy and Weather Data Pakistan (REWD-P, LUMS Energy Institute, Multan residential feeders in kW/kWh plus weather covariates), (b) NEECA Energy Information House electricity demand records, and (c) ENTSO-E Transparency Platform Actual Total Load (6.1.A, grid scale in MW).',
        activeDataset
          ? `Active Dataset State: "${activeDataset.name}" | Classification: ${activeDataset.isSyntheticDemo ? 'SYNTHETIC DEMONSTRATION DATA (Category B)' : 'REAL HISTORICAL OBSERVATIONS (Category A)'} | Source Type: ${activeDataset.sourceType} | Unit: ${activeDataset.unit}.`
          : 'Current State: No historical CSV/XLSX/ZIP dataset is uploaded. No fabricated historical records are substituted.',
      ],
      keyValues: activeDataset
        ? [
            ['Dataset Name', activeDataset.name],
            ['Classification', activeDataset.isSyntheticDemo ? 'Synthetic Demo' : 'Real Historical Empirical'],
            ['Valid / Total Rows', `${activeDataset.cleaning.validRowsKept} / ${activeDataset.cleaning.totalRowsRead}`],
            ['Temporal Span', `${activeDataset.cleaning.startIso?.slice(0, 16) ?? 'N/A'} to ${activeDataset.cleaning.endIso?.slice(0, 16) ?? 'N/A'}`],
            ['Sampling Interval', activeDataset.cleaning.intervalConsistencyLabel],
          ]
        : [['Active Historical Dataset', 'None Uploaded (Pending)']],
    },
    {
      number: 8,
      title: 'Data Preprocessing',
      provenanceTag: activeDataset ? (activeDataset.isSyntheticDemo ? 'Synthetic Demo' : 'Real Historical') : 'Pending / Theoretical',
      paragraphs: [
        'Uploaded CSV, XLSX, and ZIP archives pass through schema inspection, ISO/regional timestamp parsing, duplicate timestamp deduplication, missing/non-numeric value detection, negative-demand rejection, optional energy-to-power conversion (kWh / dt_hours -> kW), and optional uniform temporal resampling.',
      ],
      keyValues: activeDataset
        ? [
            ['Missing / Invalid Timestamps', `${activeDataset.cleaning.missingTimestampCount} / ${activeDataset.cleaning.invalidTimestampCount}`],
            ['Missing / Invalid Demand', `${activeDataset.cleaning.missingDemandCount} / ${activeDataset.cleaning.invalidDemandCount}`],
            ['Duplicate / Negative Rows', `${activeDataset.cleaning.duplicateTimestampCount} / ${activeDataset.cleaning.negativeDemandCount}`],
            ['Imputed Points / Method', `${activeDataset.cleaning.imputedCount ?? 0} (${activeDataset.cleaning.missingDataMethod ?? 'drop-documented'})`],
            ['Unit Conversion Note', activeDataset.cleaning.unitConversionNote ?? 'Native power/load scale preserved'],
          ]
        : [['Preprocessing Pipeline', 'Ready (Awaiting historical upload)']],
    },
    {
      number: 9,
      title: 'Mathematical Foundations',
      paragraphs: [
        'Let (Omega, F, {F_t}_{t>=0}, P) denote a filtered probability space supporting all demand trajectories over t in [0, T]. Each simulated path omega corresponds to a measurable trajectory D(t, omega), enabling rigorous evaluation of path-dependent events such as {max_{0<=t<=T} D(t) > C} in F_T.',
      ],
      equations: [
        'Probability Space: (Omega, F, {F_t}_{t>=0}, P)',
        'Ito Product / Quadratic Variation: (dW_t)^2 = dt,  dt*dW_t = 0',
      ],
    },
    {
      number: 10,
      title: 'Brownian Motion',
      paragraphs: [
        'Standard Brownian motion W(t) begins at W(0) = 0 almost surely and exhibits independent, stationary Gaussian increments W(t+dt) - W(t) ~ N(0, dt). In discrete simulation, independent standard normal draws Z ~ N(0, 1) are generated via deterministic Mulberry32 PRNG and Box–Muller transformation.',
      ],
      equations: ['W(t + dt) = W(t) + sqrt(dt) * Z,   Z ~ N(0, 1)'],
    },
    {
      number: 11,
      title: 'Ornstein–Uhlenbeck Process',
      paragraphs: [
        'The deseasonalized demand residual X(t) = D(t) - m(t) follows the mean-reverting Ornstein–Uhlenbeck SDE, where theta > 0 (h^-1) governs reversion rate toward long-run equilibrium mu and sigma >= 0 (unit/sqrt(h)) scales diffusion intensity. Applying Ito’s Lemma to e^{theta*t} X(t) yields the exact Gaussian transition distribution without Euler discretization error.',
        'When theta*dt < 10^-6, a 3rd-order Taylor series evaluates (1 - exp(-2*theta*dt))/(2*theta) = dt*(1 - theta*dt + (2/3)*(theta*dt)^2 - (1/3)*(theta*dt)^3) to prevent 0/0 numerical instability and smoothly recover Brownian motion.',
      ],
      equations: [
        'SDE: dX(t) = theta*(mu - X(t)) dt + sigma dW(t)',
        'Exact Transition: X(t+dt) = mu + (X(t) - mu)*exp(-theta*dt) + sigma*sqrt((1 - exp(-2*theta*dt)) / (2*theta)) * Z',
        'Stationary Variance (t -> inf): Var_inf(X) = sigma^2 / (2*theta),   Half-life t_{1/2} = ln(2) / theta',
      ],
    },
    {
      number: 12,
      title: 'Seasonal Modelling',
      paragraphs: [
        'Deterministic diurnal periodicity is captured by a trigonometric harmonic baseline m(t) fitted via Ordinary Least Squares (OLS) with optional semi-diurnal (12h) and weekly (168h) Fourier terms. Combining m(t) with X(t) and enforcing physical non-negativity yields final constrained demand D(t).',
      ],
      equations: [
        'm(t) = L + A * sin(2*pi*t/24 + phi) + sum_k A_k * sin(2*pi*t/T_k + phi_k)',
        'D(t) = max(0, m(t) + X(t))',
      ],
      keyValues: [
        ['Baseline Mean L', `${p.averageDemand.toFixed(3)} ${p.unit}`],
        ['Seasonal Amplitude A / Phase phi', `${p.seasonalAmplitude.toFixed(3)} ${p.unit} / ${p.seasonalPhase.toFixed(4)} rad`],
        ['Zero-Clipped Points in Active Run', `${simulation.summary.zeroClippedPoints} / ${simulation.summary.totalSimulatedPoints} (${(simulation.summary.zeroClippedRatio * 100).toFixed(3)}%)`],
      ],
    },
    {
      number: 13,
      title: 'Parameter Estimation',
      provenanceTag: calibrationProvenance,
      paragraphs: [
        'Given training-window residuals X_i = D(t_i) - m(t_i) and spacing dt_i in hours, parameters (theta, mu, sigma) are estimated by maximizing the exact discrete-time Gaussian conditional log-likelihood. Standard errors are computed from the numerical inverse Hessian (-nabla^2 log L)^{-1}, and stationarity is checked using Dickey–Fuller t-statistics.',
        calibration
          ? `Calibration executed on "${calibration.datasetName}" (${calibration.trainingObservations} training obs, dt=${calibration.dtHours.toFixed(3)}h).`
          : 'Calibration Status: PENDING — No empirical calibration has been executed yet.',
      ],
      equations: [
        'log L(theta, mu, sigma) = -0.5 * sum_i [ ln(2*pi*v_i) + (X_{i+1} - mu - (X_i - mu)*exp(-theta*dt_i))^2 / v_i ]',
        'v_i(theta, sigma) = sigma^2 * (1 - exp(-2*theta*dt_i)) / (2*theta)',
      ],
      keyValues: calibration
        ? [
            ['Estimation Method', calibration.estimationMethod],
            ['theta_hat (SE)', `${calibration.ou.theta.value.toFixed(4)} h^-1 (SE ${calibration.ou.theta.standardError?.toFixed(4) ?? 'N/A'})`],
            ['mu_hat / sigma_hat', `${calibration.ou.mu.value.toFixed(4)} ${calibration.unit} / ${calibration.ou.sigma.value.toFixed(4)} ${calibration.unit}/sqrt(h)`],
            ['Log-Likelihood / AIC / BIC', `${calibration.diagnostics.logLikelihood.toFixed(2)} / ${calibration.diagnostics.aic.toFixed(2)} / ${calibration.diagnostics.bic.toFixed(2)}`],
            ['Dickey-Fuller / Suitability', `t=${calibration.diagnostics.suitability.dickeyFullerStat.toFixed(2)} (${calibration.diagnostics.suitability.suitable ? 'Stationary OU' : 'Non-Stationary'})`],
          ]
        : [['Calibration Status', 'Pending execution in Parameter Calibration module']],
    },
    {
      number: 14,
      title: 'Monte Carlo Simulation',
      provenanceTag: 'Simulated Future',
      paragraphs: [
        `The simulator generates N = ${nPaths.toLocaleString()} independent synthetic trajectories using deterministic PRNG seed ${p.seed} across ${simulation.timeSteps.length - 1} steps of dt = ${p.timeStepHours}h (horizon T = ${p.horizonHours}h). Every module consumes the exact shared simulation ensemble without silent downsampling.`,
      ],
      keyValues: [
        ['Generated Paths / Seed', `${nPaths.toLocaleString()} paths / seed ${p.seed}`],
        ['Horizon / Step dt', `${p.horizonHours} h / ${p.timeStepHours} h`],
        ['Overall Mean ± StdDev', `${simulation.summary.overallMean.toFixed(3)} ± ${simulation.summary.overallStdDev.toFixed(3)} ${p.unit}`],
        ['Terminal Mean / Median (t=T)', `${simulation.summary.terminalMean.toFixed(3)} / ${simulation.summary.terminalMedian.toFixed(3)} ${p.unit}`],
        ['Execution Time', `${simulation.summary.executionTimeMs} ms`],
      ],
    },
    {
      number: 15,
      title: 'Demand Forecasting',
      provenanceTag: 'Simulated Future',
      paragraphs: [
        'Probabilistic demand forecasts bridge the latest observed/configured demand state D(0) into multi-horizon predictive densities [P05, P95] and [P25, P75] alongside closed-form analytical OU expectations E[D(t)] and analytical conditional standard deviations.',
        finalStep
          ? `At the active horizon endpoint t = ${p.horizonHours}h, the simulated forecast mean is ${finalStep.mean.toFixed(2)} ${p.unit} with 90% prediction interval [${finalStep.p05.toFixed(2)}, ${finalStep.p95.toFixed(2)}] ${p.unit} (width ${(finalStep.p95 - finalStep.p05).toFixed(2)} ${p.unit}).`
          : 'Run simulation to compute horizon step percentiles.',
      ],
    },
    {
      number: 16,
      title: 'Risk Analytics',
      provenanceTag: 'Simulated Future',
      paragraphs: [
        `Risk metrics are computed on path-wise peaks M_i = max_t D_{i,t} across all ${nPaths.toLocaleString()} active paths using ${QUANTILE_METHOD_LABEL}. Horizon exceedance P(M > C) (at least one step above capacity C = ${risk.capacityThreshold.toFixed(2)} ${p.unit}) is kept strictly distinct from individual time-step exceedance P(D_t > C). Expected Shortfall ES_alpha = E[M | M > Q_alpha] measures conditional mean peak demand in the upper (1 - alpha) tail, while integrated energy above capacity is reported strictly in MWh.`,
      ],
      keyValues: [
        ['Horizon Exceedance P(M > C)', `${(risk.peakExceedanceProbability * 100).toFixed(2)}% (Risk Tier: ${risk.riskLevel})`],
        ['Max / Mean Step P(D_t > C)', `${(risk.maxStepwiseExceedanceProb * 100).toFixed(2)}% / ${(risk.avgStepwiseExceedanceProb * 100).toFixed(2)}%`],
        ['Expected / Median Peak', `${risk.expectedMaxDemand.toFixed(3)} / ${risk.medianMaxDemand.toFixed(3)} ${p.unit}`],
        ['Peak Quantiles Q90 / Q95 / Q99', `${risk.demandRiskQuantiles.q90.toFixed(2)} / ${risk.demandRiskQuantiles.q95.toFixed(2)} / ${risk.demandRiskQuantiles.q99.toFixed(2)} ${p.unit}`],
        ['Expected Shortfall ES90 / ES95 / ES99', `${risk.demandRiskQuantiles.es90.toFixed(2)} / ${risk.demandRiskQuantiles.es95.toFixed(2)} / ${risk.demandRiskQuantiles.es99.toFixed(2)} ${p.unit}`],
        ['Expected Tail Excess (ES95 - Q95)', `${risk.demandRiskQuantiles.esTailExcess95.toFixed(3)} ${p.unit} (${risk.demandRiskQuantiles.tailCount95} tail paths)`],
        ['Expected Exceedance Duration', `${risk.expectedExceedanceDurationHours.toFixed(2)} h (${risk.expectedExceedanceEvents.toFixed(2)} steps)`],
        ['Expected Energy Above Capacity', `${risk.expectedEnergyAboveCapacityMWh.toFixed(4)} MWh`],
      ],
      table: {
        headers: ['Scenario (Hypothetical Stress)', 'Paths', 'L', 'sigma', 'Exp Peak', 'P(M>C)', 'Q95', 'ES95', 'Energy (MWh)'],
        rows: risk.scenarioComparison.map((r) => [
          r.name,
          r.numPaths.toLocaleString(),
          r.averageDemand.toFixed(1),
          r.sigma.toFixed(2),
          r.expectedMax.toFixed(2),
          `${r.peakExceedanceProbPct.toFixed(2)}%`,
          r.p95Peak.toFixed(2),
          r.es95.toFixed(2),
          r.expectedEnergyMWh.toFixed(3),
        ]),
      },
    },
    {
      number: 17,
      title: 'Model Validation',
      provenanceTag: validationProvenance,
      paragraphs: [
        'Out-of-sample evaluation splits chronological series strictly into Training (70%), Validation (15%), and Testing (15%) windows without future data leakage. Model calibration runs solely on the 70% training window, and the stochastic OU model is benchmarked against the deterministic seasonal baseline m(t).',
        validation
          ? `Validation completed on "${validation.datasetName}" (${validation.isSyntheticDemo ? 'SYNTHETIC DEMO' : 'REAL HISTORICAL'}, mode: ${validation.forecastMode}).`
          : 'Validation Status: NOT COMPLETED — No chronological validation run has been executed on empirical historical data. No artificial accuracy results are reported.',
      ],
      keyValues: validation
        ? [
            ['Train / Val / Test Counts (70/15/15)', `${validation.trainCount} / ${validation.valCount} / ${validation.testCount}`],
            ['Test OU MAE / Baseline MAE', `${validation.metrics.maeModel.toFixed(4)} / ${validation.metrics.maeBaseline.toFixed(4)} (${validation.metrics.maeImprovementPct.toFixed(1)}% delta)`],
            ['Test OU RMSE / Baseline RMSE', `${validation.metrics.rmseModel.toFixed(4)} / ${validation.metrics.rmseBaseline.toFixed(4)} (${validation.metrics.rmseImprovementPct.toFixed(1)}% delta)`],
            ['90% / 50% PI Coverage', `${validation.metrics.coverage90Pct.toFixed(1)}% / ${validation.metrics.coverage50Pct.toFixed(1)}%`],
            ['Mean 90% / 50% PI Width', `${validation.metrics.meanPI90Width.toFixed(3)} / ${validation.metrics.meanPI50Width.toFixed(3)} (${validation.metrics.normalizedPI90WidthPct.toFixed(1)}% of mean)`],
            ['Residual Lag-1 ACF (OU vs Baseline)', `${validation.metrics.residualLag1Autocorr.toFixed(4)} vs ${validation.metrics.baselineLag1Autocorr.toFixed(4)}`],
          ]
        : [['Validation Status', 'Not Completed (Requires historical dataset >= 48 rows)']],
    },
    {
      number: 18,
      title: 'Comparative Analysis',
      provenanceTag: comparisonProvenance,
      paragraphs: [
        'Because REWD-P residential feeder measurements (kW) and ENTSO-E national transmission loads (MW) span orders of magnitude, raw load comparison is methodologically invalid. All cross-regional comparisons apply Z-score standardization (D - mean)/std and percentage-of-mean (% of L) normalization prior to estimating dimensionless CV, A/L, mean-reversion rate theta (h^-1), and normalized volatility.',
        comparison
          ? `Comparison executed between ${comparison.pakistan.label} (${comparison.pakistan.originalUnit}, ${comparison.pakistan.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'}) and ${comparison.international.label} (${comparison.international.originalUnit}, ${comparison.international.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'}).`
          : 'Comparative Analysis Status: PENDING — Upload both Pakistan (REWD-P) and International (ENTSO-E) datasets to perform empirical cross-regional comparison.',
      ],
      table: comparison
        ? {
            headers: ['Normalized Metric', `Pakistan (${comparison.pakistan.originalUnit})`, `International (${comparison.international.originalUnit})`],
            rows: [
              ['Classification', comparison.pakistan.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical', comparison.international.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'],
              ['Coefficient of Variation (CV)', `${comparison.pakistan.coefficientOfVariation.toFixed(2)}%`, `${comparison.international.coefficientOfVariation.toFixed(2)}%`],
              ['Seasonal Amplitude Ratio (A/L)', `${(comparison.pakistan.normalizedAmplitudeRatio * 100).toFixed(2)}%`, `${(comparison.international.normalizedAmplitudeRatio * 100).toFixed(2)}%`],
              ['Mean-Reversion Speed theta (h^-1)', comparison.pakistan.thetaPerHour.toFixed(4), comparison.international.thetaPerHour.toFixed(4)],
              ['Normalized Volatility (sigma/Mean)', `${comparison.pakistan.normalizedVolatility.toFixed(2)}%`, `${comparison.international.normalizedVolatility.toFixed(2)}%`],
              ['Relative 90% PI Width', `${comparison.pakistan.relativePI90WidthPct.toFixed(2)}%`, `${comparison.international.relativePI90WidthPct.toFixed(2)}%`],
            ],
          }
        : undefined,
    },
    {
      number: 19,
      title: 'Results and Discussion',
      provenanceTag: 'Simulated Future',
      paragraphs: [
        `Active Monte Carlo Simulation (Category C — Simulated Future Scenarios): Across ${nPaths.toLocaleString()} trajectories with seed ${p.seed}, demand exhibits an ensemble mean of ${simulation.summary.overallMean.toFixed(2)} ${p.unit}, overall volatility ${simulation.summary.overallStdDev.toFixed(2)} ${p.unit}, expected horizon peak ${risk.expectedMaxDemand.toFixed(2)} ${p.unit}, and tail risk ES95 = ${risk.demandRiskQuantiles.es95.toFixed(2)} ${p.unit} (+${risk.demandRiskQuantiles.esTailExcess95.toFixed(2)} ${p.unit} above Q95).`,
        calibration
          ? `Calibration Discussion (${calibrationProvenance}): The estimated reversion speed theta = ${calibration.ou.theta.value.toFixed(4)} h^-1 implies a shock half-life of ${calibration.diagnostics.halfLifeHours?.toFixed(2) ?? 'infinite'} hours, confirming whether demand anomalies dissipate rapidly or persist across multiple hours.`
          : 'Calibration Discussion: Empirical calibration results will populate once an observed dataset is calibrated in the Parameter Calibration module.',
        validation
          ? `Validation Discussion (${validationProvenance}): On the held-out 15% test set, the stochastic OU model achieved RMSE ${validation.metrics.rmseModel.toFixed(3)} vs. seasonal baseline RMSE ${validation.metrics.rmseBaseline.toFixed(3)} (${validation.metrics.rmseImprovementPct.toFixed(1)}% change), 90% PI coverage of ${validation.metrics.coverage90Pct.toFixed(1)}%, and reduced lag-1 residual autocorrelation from ${validation.metrics.baselineLag1Autocorr.toFixed(3)} to ${validation.metrics.residualLag1Autocorr.toFixed(3)}.`
          : 'Validation Discussion: Held-out out-of-sample discussion remains pending until empirical chronological validation is executed.',
      ],
    },
    {
      number: 20,
      title: 'Limitations',
      paragraphs: [
        '1. Gaussian Innovation Assumption: Pure Brownian-driven OU innovations do not capture heavy-tailed asymmetric load surges caused by sudden extreme heatwaves or grid outages without jump-diffusion extensions.',
        '2. Homoscedastic Volatility: Constant diffusion sigma assumes uniform innovation variance across day/night and summer/winter regimes.',
        '3. Zero-Boundary Clipping: Applying max(0, m(t) + X(t)) enforces physical non-negativity but introduces minor truncation bias if L - A is close to zero.',
        '4. Synthetic vs. Empirical Provenance: Any synthetic demonstration datasets loaded for testing cannot be cited as empirical evidence of Pakistani or European grid behaviour.',
      ],
    },
    {
      number: 21,
      title: 'Conclusion',
      paragraphs: [
        'The Stochastic Electricity Demand Simulator establishes a unified, mathematically verified computational laboratory for applied stochastic calculus in power systems. By pairing exact Ornstein–Uhlenbeck discretization with zero-leakage 70/15/15 validation, conditional Gaussian MLE, scale-invariant comparative normalization, and tail-risk Expected Shortfall analytics, the software is prepared for academic thesis demonstration and empirical dataset evaluation.',
      ],
    },
    {
      number: 22,
      title: 'References',
      paragraphs: [
        '1. Uhlenbeck, G. E., & Ornstein, L. S. (1930). On the theory of the Brownian motion. Physical Review, 36(5), 823–841.',
        '2. Ito, K. (1944). Stochastic integral. Proceedings of the Imperial Academy, 20(8), 519–524.',
        '3. Metropolis, N., & Ulam, S. (1949). The Monte Carlo method. Journal of the American Statistical Association, 44(247), 335–341.',
        '4. Lucia, J. J., & Schwartz, E. S. (2002). Electricity prices and power derivatives: Evidence from the Nordic Power Exchange. Review of Derivatives Research, 5(1), 5–50.',
        '5. Weron, R. (2006). Modeling and Forecasting Electricity Loads and Prices: A Statistical Approach. John Wiley & Sons.',
        '6. Box, G. E. P., Jenkins, G. M., Reinsel, G. C., & Ljung, G. M. (2015). Time Series Analysis: Forecasting and Control (5th ed.). Wiley.',
        '7. Hyndman, R. J., & Athanasopoulos, G. (2021). Forecasting: Principles and Practice (3rd ed.). OTexts.',
        '8. Hyndman, R. J., & Fan, Y. (1996). Sample quantiles in statistical packages. The American Statistician, 50(4), 361–365.',
        '9. LUMS Energy Institute. Residential Energy and Weather Data Pakistan (REWD-P). Official academic energy dataset.',
        '10. ENTSO-E Transparency Platform. Actual Total Load (Article 6.1.A). European Network of Transmission System Operators for Electricity.',
        '11. National Energy Efficiency & Conservation Authority (NEECA). Energy Information House — Electricity Demand Analysis, Pakistan.',
      ],
    },
  ];
}

export function exportResearchMarkdown(bundle: ResearchReportBundle): string {
  const sections = buildAcademicReportSections(bundle);
  const lines: string[] = [];
  lines.push('# STOCHASTIC ELECTRICITY DEMAND SIMULATOR — COMPLETE ACADEMIC RESEARCH REPORT');
  lines.push('');
  for (const sec of sections) {
    const tag = sec.provenanceTag ? ` [${sec.provenanceTag}]` : '';
    lines.push(`## ${sec.number}. ${sec.title}${tag}`);
    lines.push('');
    for (const para of sec.paragraphs) {
      lines.push(para);
      lines.push('');
    }
    if (sec.equations && sec.equations.length > 0) {
      lines.push('```text');
      for (const eq of sec.equations) lines.push(eq);
      lines.push('```');
      lines.push('');
    }
    if (sec.keyValues && sec.keyValues.length > 0) {
      lines.push('| Metric / Parameter | Value |');
      lines.push('| --- | --- |');
      for (const [k, v] of sec.keyValues) {
        lines.push(`| ${k} | ${v} |`);
      }
      lines.push('');
    }
    if (sec.table) {
      lines.push(`| ${sec.table.headers.join(' | ')} |`);
      lines.push(`| ${sec.table.headers.map(() => '---').join(' | ')} |`);
      for (const row of sec.table.rows) {
        lines.push(`| ${row.join(' | ')} |`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

function renderFanChartCanvas(simulation: SimulationResult): string | null {
  if (typeof document === 'undefined' || simulation.timeSteps.length < 2) return null;
  try {
    const p = simulation.parameters;
    const canvas = document.createElement('canvas');
    canvas.width = 1100;
    canvas.height = 420;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#060A14';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const padL = 78;
    const padR = 28;
    const padT = 36;
    const padB = 44;
    const plotW = canvas.width - padL - padR;
    const plotH = canvas.height - padT - padB;

    const steps = simulation.timeSteps;
    let minY = p.capacityThreshold;
    let maxY = p.capacityThreshold;
    for (const s of steps) {
      if (s.p05 < minY) minY = s.p05;
      if (s.p95 > maxY) maxY = s.p95;
    }
    const rangeY = Math.max(1e-6, (maxY - minY) * 1.12);
    const yLo = Math.max(0, minY - rangeY * 0.06);
    const yHi = maxY + rangeY * 0.06;

    const xAt = (idx: number) => padL + (idx / (steps.length - 1)) * plotW;
    const yAt = (val: number) => padT + plotH - ((val - yLo) / Math.max(1e-6, yHi - yLo)) * plotH;

    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.font = '14px monospace';
    ctx.fillStyle = '#94A3B8';
    for (let g = 0; g <= 4; g++) {
      const v = yLo + ((yHi - yLo) * g) / 4;
      const yy = yAt(v);
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(canvas.width - padR, yy);
      ctx.stroke();
      ctx.fillText(v.toFixed(1), 10, yy + 4);
    }

    ctx.fillStyle = 'rgba(6, 182, 212, 0.18)';
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = xAt(i);
      const yVal = yAt(s.p95);
      if (i === 0) ctx.moveTo(x, yVal);
      else ctx.lineTo(x, yVal);
    });
    for (let i = steps.length - 1; i >= 0; i--) {
      ctx.lineTo(xAt(i), yAt(steps[i].p05));
    }
    ctx.closePath();
    ctx.fill();

    const yCap = yAt(p.capacityThreshold);
    ctx.strokeStyle = '#F43F5E';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(padL, yCap);
    ctx.lineTo(canvas.width - padR, yCap);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#94A3B8';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = xAt(i);
      const yVal = yAt(s.seasonalMean);
      if (i === 0) ctx.moveTo(x, yVal);
      else ctx.lineTo(x, yVal);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = xAt(i);
      const yVal = yAt(s.mean);
      if (i === 0) ctx.moveTo(x, yVal);
      else ctx.lineTo(x, yVal);
    });
    ctx.stroke();

    ctx.fillStyle = '#E2E8F0';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(
      `Figure 1: Monte Carlo Demand Fan Chart (${simulation.terminalValues.length.toLocaleString()} paths · ${p.unit} · Seed ${p.seed})`,
      padL,
      22
    );
    ctx.fillStyle = '#94A3B8';
    ctx.font = '13px monospace';
    ctx.fillText('0h', padL, canvas.height - 14);
    ctx.fillText(`${p.horizonHours}h`, canvas.width - padR - 44, canvas.height - 14);

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function renderPeakRiskCanvas(risk: RiskMetrics): string | null {
  if (typeof document === 'undefined' || risk.peakHistogram.length === 0) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1100;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#060A14';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const padL = 70;
    const padR = 28;
    const padT = 36;
    const padB = 42;
    const plotW = canvas.width - padL - padR;
    const plotH = canvas.height - padT - padB;

    const bins = risk.peakHistogram;
    const maxPct = Math.max(1, ...bins.map((b) => b.frequencyPct));
    const barW = plotW / bins.length;

    ctx.strokeStyle = '#1E293B';
    ctx.font = '13px monospace';
    ctx.fillStyle = '#94A3B8';
    for (let g = 0; g <= 4; g++) {
      const pct = (maxPct * g) / 4;
      const y = padT + plotH - (pct / maxPct) * plotH;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(canvas.width - padR, y);
      ctx.stroke();
      ctx.fillText(`${pct.toFixed(1)}%`, 10, y + 4);
    }

    bins.forEach((b, i) => {
      const h = (b.frequencyPct / maxPct) * plotH;
      const x = padL + i * barW + 2;
      const y = padT + plotH - h;
      ctx.fillStyle = b.midpoint > risk.capacityThreshold ? '#F43F5E' : '#06B6D4';
      ctx.fillRect(x, y, Math.max(2, barW - 4), h);
    });

    ctx.fillStyle = '#E2E8F0';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(
      `Figure 2: Peak Demand M = max_t D(t) Distribution (C=${risk.capacityThreshold.toFixed(1)} ${risk.unit} · Q95=${risk.demandRiskQuantiles.q95.toFixed(1)} · ES95=${risk.demandRiskQuantiles.es95.toFixed(1)})`,
      padL,
      22
    );
    ctx.fillStyle = '#94A3B8';
    ctx.font = '12px monospace';
    ctx.fillText(bins[0]?.binLabel ?? '', padL, canvas.height - 14);
    ctx.fillText(bins[bins.length - 1]?.binLabel ?? '', canvas.width - padR - 64, canvas.height - 14);

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function exportResearchPDF(bundle: ResearchReportBundle): void {
  const sections = buildAcademicReportSections(bundle);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const maxWidth = pageWidth - margin * 2;
  let y = 26;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      y = 18;
    }
  };

  // Dedicated Title Page (Section 1)
  const titleSec = sections[0];
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 42, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(34, 211, 238);
  doc.text('STOCHASTIC ELECTRICITY DEMAND SIMULATOR', margin, 20);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(226, 232, 240);
  doc.text('BS Mathematics Academic Research Thesis & Quantitative Simulation Report', margin, 29);
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`, margin, 36);

  y = 54;
  for (const para of titleSec.paragraphs) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    const wrapped = doc.splitTextToSize(para, maxWidth);
    doc.text(wrapped, margin, y);
    y += wrapped.length * 5 + 3;
  }
  y += 4;
  if (titleSec.keyValues) {
    for (const [k, v] of titleSec.keyValues) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);
      doc.text(`${k}:`, margin, y);
      doc.setFont('courier', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(v, margin + 56, y);
      y += 6;
    }
  }

  doc.addPage();
  y = 18;

  const fanChartUrl = renderFanChartCanvas(bundle.simulation);
  const peakChartUrl = renderPeakRiskCanvas(bundle.risk);

  for (const sec of sections.slice(1)) {
    ensureSpace(18);
    y += 2;
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pageWidth - margin, y);
    y += 5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(14, 116, 144);
    const tagStr = sec.provenanceTag ? ` [${sec.provenanceTag}]` : '';
    doc.text(`${sec.number}. ${sec.title}${tagStr}`, margin, y);
    y += 5.5;

    for (const para of sec.paragraphs) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      const wrapped = doc.splitTextToSize(para, maxWidth);
      ensureSpace(wrapped.length * 4.2 + 2);
      doc.text(wrapped, margin, y);
      y += wrapped.length * 4.2 + 2;
    }

    if (sec.equations && sec.equations.length > 0) {
      for (const eq of sec.equations) {
        doc.setFont('courier', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(15, 23, 42);
        const wrappedEq = doc.splitTextToSize(eq, maxWidth - 4);
        ensureSpace(wrappedEq.length * 4.2 + 2);
        doc.text(wrappedEq, margin + 2, y);
        y += wrappedEq.length * 4.2 + 1.5;
      }
      y += 1;
    }

    if (sec.keyValues && sec.keyValues.length > 0) {
      for (const [k, v] of sec.keyValues) {
        ensureSpace(5);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(51, 65, 85);
        doc.text(`${k}:`, margin, y);
        doc.setFont('courier', 'normal');
        doc.setTextColor(15, 23, 42);
        const wrappedVal = doc.splitTextToSize(v, maxWidth - 62);
        doc.text(wrappedVal, margin + 62, y);
        y += wrappedVal.length * 4.2 + 0.8;
      }
      y += 1;
    }

    if (sec.table) {
      ensureSpace(12);
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(15, 23, 42);
      const headerLine = sec.table.headers.join(' | ');
      doc.text(doc.splitTextToSize(headerLine, maxWidth), margin, y);
      y += 4.5;
      doc.setFont('courier', 'normal');
      for (const row of sec.table.rows) {
        const line = row.join(' | ');
        const wrappedRow = doc.splitTextToSize(line, maxWidth);
        ensureSpace(wrappedRow.length * 3.8 + 1);
        doc.text(wrappedRow, margin, y);
        y += wrappedRow.length * 3.8 + 1;
      }
      y += 2;
    }

    if (sec.number === 14 && fanChartUrl) {
      const imgH = maxWidth * (420 / 1100);
      ensureSpace(imgH + 6);
      doc.addImage(fanChartUrl, 'PNG', margin, y, maxWidth, imgH);
      y += imgH + 5;
    }

    if (sec.number === 16 && peakChartUrl) {
      const imgH = maxWidth * (360 / 1100);
      ensureSpace(imgH + 6);
      doc.addImage(peakChartUrl, 'PNG', margin, y, maxWidth, imgH);
      y += imgH + 5;
    }
  }

  doc.save(`Stochastic_Demand_Research_Report_${new Date().toISOString().slice(0, 10)}.pdf`);
}
