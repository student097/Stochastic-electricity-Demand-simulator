export type ModuleId =
  | 'overview'
  | 'historical-data'
  | 'mathematical-models'
  | 'model-configuration'
  | 'monte-carlo'
  | 'demand-forecasting'
  | 'risk-analysis'
  | 'parameter-calibration'
  | 'model-validation'
  | 'comparative-analysis'
  | 'research-reports'
  | 'documentation';

export type MeasurementUnit = 'kW' | 'MW' | 'GW' | 'kWh' | 'MWh' | 'Wh';

export type DatasetRegion = 'pakistan-rewdp' | 'pakistan-neeca' | 'international-entsoe' | 'custom';

export type DataCategory = 'historical-empirical' | 'synthetic-demo' | 'simulated-future';

export type UploadSectionType =
  | 'pakistan-consumption'
  | 'pakistan-weather'
  | 'international-demand'
  | 'dataset-metadata';

export type MissingDataMethod = 'drop-documented' | 'linear-interpolation' | 'forward-fill';

export type ResamplingRule = 'none' | 'hourly-mean' | 'hourly-sum' | '15min-mean' | '30min-mean';

export type InferredColumnType = 'timestamp' | 'numeric' | 'string' | 'mixed' | 'empty';

export interface SeasonalHarmonic {
  id: string;
  label: string;
  periodHours: number;
  amplitude: number;
  phaseRadians: number;
  enabled: boolean;
}

export interface ModelParameters {
  averageDemand: number; // L: baseline / average electricity demand
  initialDeviation: number; // X(0): initial demand deviation from seasonal mean
  sigma: number; // volatility sigma
  theta: number; // mean-reversion speed theta (1/hour)
  mu: number; // long-run mean mu of deviation process X(t)
  seasonalAmplitude: number; // A: primary 24h seasonal amplitude
  seasonalPhase: number; // phi: primary 24h seasonal phase (radians)
  horizonHours: number; // simulation horizon T (hours)
  timeStepHours: number; // dt (hours), e.g., 0.25, 0.5, 1.0
  numPaths: number; // N Monte Carlo paths
  seed: number; // deterministic PRNG seed
  capacityThreshold: number; // critical capacity C
  unit: MeasurementUnit;
  startHourOfDay: number; // 0-23 starting clock hour for seasonal phase alignment
  additionalHarmonics: SeasonalHarmonic[]; // extensible seasonal components (weekly, 12h, annual)
}

export interface TimeStepStats {
  step: number;
  timeHours: number;
  clockLabel: string;
  seasonalMean: number;
  mean: number;
  median: number;
  stdDev: number;
  p05: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  p95: number;
  exceedanceProb: number; // P(D(t) > C) at step t
  expectedExceedance: number; // exact E[max(0, D(t) - C)] at step t
  samplePaths: number[]; // representative subset of paths for visual trajectory overlay
}

export interface HistogramBin {
  binStart: number;
  binEnd: number;
  binLabel: string;
  midpoint: number;
  count: number;
  density: number;
  frequencyPct: number;
}

export interface SimulationSummaryStats {
  overallMean: number;
  overallStdDev: number;
  terminalMean: number;
  terminalMedian: number;
  terminalStdDev: number;
  maxSimulatedDemand: number;
  minSimulatedDemand: number;
  expectedMaxDemand: number;
  peakDemandP95: number;
  peakDemandP99: number;
  peakExceedanceProbability: number; // P(max_t D(t) > C)
  stepwiseExceedanceProbability: number; // avg P(D(t) > C)
  zeroClippedPoints: number;
  totalSimulatedPoints: number;
  zeroClippedRatio: number;
  executionTimeMs: number;
}

export interface SimulationResult {
  id: string;
  timestampIso: string;
  parameters: ModelParameters;
  timeSteps: TimeStepStats[];
  terminalValues: number[];
  pathMaxValues: number[];
  pathExceedanceSteps?: number[];
  pathTotalExcess?: number[];
  pathMaxExcess?: number[];
  terminalHistogram: HistogramBin[];
  peakHistogram: HistogramBin[];
  summary: SimulationSummaryStats;
  brownianSamplePath: { step: number; timeHours: number; w: number; x: number; m: number; d: number }[];
}

export interface HistoricalRecord {
  index: number;
  timestampMs: number;
  timestampIso: string;
  demand: number;
  rawDemandOriginal?: number;
  imputed?: boolean;
  temperature?: number;
  humidity?: number;
  pressureHpa?: number;
  precipitationMm?: number;
  extraWeather?: Record<string, number>;
  city?: string;
  householdId?: string;
}

export interface WeatherRecord {
  index: number;
  timestampMs: number;
  timestampIso: string;
  temperature?: number;
  humidity?: number;
  pressureHpa?: number;
  precipitationMm?: number;
  otherVariables: Record<string, number>;
}

export interface ColumnProfile {
  index: number;
  name: string;
  inferredType: InferredColumnType;
  missingCount: number;
  nonEmptyCount: number;
  sampleValues: string[];
  candidateRole:
    | 'timestamp'
    | 'demand'
    | 'temperature'
    | 'humidity'
    | 'pressure'
    | 'precipitation'
    | 'city'
    | 'household'
    | 'other-weather'
    | 'ignore';
}

export interface ColumnMappingSelection {
  timestampCol: string;
  demandCol: string;
  temperatureCol?: string;
  humidityCol?: string;
  pressureCol?: string;
  precipitationCol?: string;
  extraWeatherCols: string[];
  cityCol?: string;
  householdCol?: string;
}

export interface RawTabularSource {
  id: string;
  fileName: string;
  entryName?: string;
  fileFormat: 'CSV' | 'XLSX' | 'ZIP';
  headers: string[];
  rows: string[][];
}

export interface FileInspectionSummary {
  sourceId: string;
  fileName: string;
  entryName?: string;
  fileFormat: 'CSV' | 'XLSX' | 'ZIP';
  uploadSection: UploadSectionType;
  rowCount: number;
  columnCount: number;
  headers: string[];
  columnProfiles: ColumnProfile[];
  firstTimestampRaw: string | null;
  lastTimestampRaw: string | null;
  firstTimestampIso: string | null;
  lastTimestampIso: string | null;
  missingValuesTotal: number;
  duplicateTimestampCount: number;
  invalidValueCount: number;
  detectedSamplingMinutes: number | null;
  detectedUnitHint: MeasurementUnit | null;
  unitIsEnergy: boolean;
  first20RawRows: Record<string, string>[];
  candidateMapping: ColumnMappingSelection;
  isAmbiguous: boolean;
  ambiguityReasons: string[];
  isMultanHouseholdFile: boolean;
  detectedHouseholdId?: string;
}

export interface WeatherDatasetContainer {
  id: string;
  name: string;
  fileFormat: 'CSV' | 'XLSX' | 'ZIP';
  country: string;
  cityOrRegion: string;
  sourceName: string;
  sourceUrl: string;
  uploadedAtIso: string;
  detectedIntervalMinutes: number | null;
  startIso: string | null;
  endIso: string | null;
  availableVariables: string[];
  totalRowsRead: number;
  validRowsKept: number;
  records: WeatherRecord[];
  rawHeaders: string[];
  first20RawRows: Record<string, string>[];
}

export interface DemandWeatherRelationship {
  alignedCount: number;
  pearsonTempCorr: number | null;
  linearSlopePerDegC: number | null;
  linearIntercept: number | null;
  pearsonHumidityCorr: number | null;
  tempBins: {
    binLabel: string;
    tempMid: number;
    meanDemand: number;
    minDemand: number;
    maxDemand: number;
    count: number;
  }[];
  scatterSample: {
    temp: number;
    demand: number;
    humidity?: number;
    timestampIso: string;
  }[];
}

export interface DatasetRegistryMetadata {
  datasetName: string;
  country: string;
  cityOrRegion: string;
  sourceName: string;
  sourceUrl: string;
  uploadDateIso: string;
  dataPeriod: string;
  samplingFrequency: string;
  measurementUnit: MeasurementUnit;
  originalUnit: MeasurementUnit;
  licenseInfo: string;
  cleaningHistory: string[];
}

export interface DataCleaningSummary {
  totalRowsRead: number;
  validRowsKept: number;
  missingTimestampCount: number;
  invalidTimestampCount: number;
  missingDemandCount: number;
  invalidDemandCount: number;
  negativeDemandCount: number;
  duplicateTimestampCount: number;
  detectedIntervalMinutes: number | null;
  intervalConsistencyLabel: string;
  startIso: string | null;
  endIso: string | null;
  spanHours: number;
  optionalColumnsPresent: string[];
  warnings: string[];
  originalFileFormat?: 'CSV' | 'XLSX' | 'ZIP';
  columnCount?: number;
  headers?: string[];
  columnTypes?: Record<string, InferredColumnType>;
  firstTimestampRaw?: string | null;
  lastTimestampRaw?: string | null;
  irregularIntervalCount?: number;
  maxGapMinutes?: number | null;
  imputedCount?: number;
  missingDataMethod?: MissingDataMethod;
  resamplingRule?: ResamplingRule;
  originalUnit?: MeasurementUnit;
  intervalDurationMinutesUsed?: number | null;
  unitConversionNote?: string | null;
  validationPassed: boolean;
  validationChecklist: string[];
}

export interface DatasetContainer {
  id: string;
  name: string;
  sourceType: DatasetRegion;
  unit: MeasurementUnit;
  isSyntheticDemo: boolean;
  dataCategory: Exclude<DataCategory, 'simulated-future'>;
  uploadedAtIso: string;
  records: HistoricalRecord[];
  rawRecordsPreserved?: HistoricalRecord[];
  first20RawRows?: Record<string, string>[];
  columnProfiles?: ColumnProfile[];
  metadata?: DatasetRegistryMetadata;
  weatherAligned?: boolean;
  weatherDatasetName?: string;
  cleaning: DataCleaningSummary;
}

export interface HourlyProfilePoint {
  hour: number;
  hourLabel: string;
  meanDemand: number;
  stdDemand: number;
  weekdayMean: number | null;
  weekendMean: number | null;
  fittedSeasonal: number;
  count: number;
}

export interface DecomposedPoint {
  index: number;
  timestampIso: string;
  timeHours: number;
  observed: number;
  trend: number;
  seasonal: number;
  residual: number;
}

export interface SeasonalAnalysisResult {
  estimatedL: number;
  estimatedA: number;
  estimatedPhi: number;
  weeklyAmplitude: number | null;
  weeklyPhase: number | null;
  annualAmplitude: number | null;
  annualPhase: number | null;
  hasDailySupport: boolean;
  hasWeeklySupport: boolean;
  hasAnnualSupport: boolean;
  rSquaredSeasonal: number;
  hourlyProfile: HourlyProfilePoint[];
  decomposedSeries: DecomposedPoint[];
}

export type SeasonalModelSpec =
  | 'daily-24h'
  | 'daily-extended-12h'
  | 'daily-weekly-168h'
  | 'auto-fourier';

export interface CalibrationVerificationItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface CalibrationVerificationResult {
  passed: boolean;
  checks: CalibrationVerificationItem[];
  blockers: string[];
  medianDtHours: number | null;
  regularPairRatio: number;
}

export interface CalibrationSeriesPoint {
  index: number;
  timestampIso: string;
  timeHours: number;
  actualDemand: number;
  seasonalBaseline: number;
  residualDemand: number; // X(t) = D(t) - m(t)
  ouFittedResidual: number | null; // E[X(t) | X(t-dt)]
  ouBandLower: number | null;
  ouBandUpper: number | null;
  innovation: number | null; // eps_t
  standardizedInnovation: number | null;
}

export interface InnovationHistogramBin {
  binLabel: string;
  midpoint: number;
  count: number;
  empiricalDensity: number;
  normalDensity: number;
}

export interface RawVsTheoreticalACFPoint {
  lag: number;
  lagHours: number;
  sampleResidualAcf: number;
  theoreticalOuAcf: number;
  innovationAcf: number;
}

export interface ProfileLikelihoodPoint {
  theta: number;
  logLikelihood: number;
}

export interface OUSuitabilityAssessment {
  suitable: boolean;
  regime: 'stationary-mean-reverting' | 'near-unit-root-brownian' | 'oscillatory-anti-persistent';
  dickeyFullerStat: number;
  dickeyFullerCrit5Pct: number;
  dickeyFullerCrit10Pct: number;
  rejectsUnitRoot5Pct: boolean;
  verdictTitle: string;
  verdictDetail: string;
}

export interface CalibrationDiagnostics {
  rSquaredAR1: number;
  seasonalRmse: number;
  residualSeriesMean: number;
  residualSeriesStd: number;
  residualMean: number;
  residualStd: number;
  residualSkewness: number;
  residualExcessKurtosis: number;
  jarqueBeraStat: number;
  lag1Autocorrelation: number;
  rawResidualLag1Autocorr: number;
  acf: { lag: number; value: number }[];
  alphaHat: number;
  betaHat: number;
  dtHours: number;
  sampleSize: number;
  isStationary: boolean;
  halfLifeHours: number | null;
  logLikelihood: number;
  aic: number;
  bic: number;
  suitability: OUSuitabilityAssessment;
}

export interface ParameterEstimate {
  value: number;
  standardError: number | null;
  ci95Lower: number | null;
  ci95Upper: number | null;
}

export interface FittedHarmonicTerm {
  id: string;
  label: string;
  periodHours: number;
  amplitude: number;
  phaseRadians: number;
}

export interface CalibrationResult {
  datasetId: string;
  datasetName: string;
  sourceClassification: string;
  unit: MeasurementUnit;
  calibratedAtIso: string;
  estimationMethod: string;
  trainingObservations: number;
  totalDatasetObservations: number;
  trainFraction: number;
  dtHours: number;
  seasonalSpec: SeasonalModelSpec;
  seasonal: {
    L: number;
    A: number;
    phi: number;
    rSquared: number;
    rmse: number;
    additionalHarmonics: FittedHarmonicTerm[];
    equationSummary: string;
  };
  ou: {
    theta: ParameterEstimate;
    mu: ParameterEstimate;
    sigma: ParameterEstimate;
  };
  diagnostics: CalibrationDiagnostics;
  seriesPreview: CalibrationSeriesPoint[];
  innovationHistogram: InnovationHistogramBin[];
  acfComparison: RawVsTheoreticalACFPoint[];
  profileLikelihood: ProfileLikelihoodPoint[];
  reportMarkdown: string;
  notes: string[];
}

export type RiskConfidenceLevel = 0.9 | 0.95 | 0.99;

export type RiskScenarioId =
  | 'active'
  | 'calibrated'
  | 'high-demand'
  | 'low-demand'
  | 'high-vol'
  | 'low-vol'
  | 'custom';

export interface RiskAnalysisConfig {
  capacityThreshold: number;
  warningThreshold: number;
  horizonHours: number;
  numPaths: number;
  confidenceLevel: RiskConfidenceLevel;
  initialDemand: number;
  scenarioId: RiskScenarioId;
  customSigmaMultiplier?: number;
  customThetaMultiplier?: number;
  customDemandShiftPct?: number;
}

export interface DemandRiskQuantiles {
  quantileMethod: string;
  q90: number;
  q95: number;
  q99: number;
  es90: number;
  es95: number;
  es99: number;
  esTailExcess90: number; // ES_90 - Q_90
  esTailExcess95: number; // ES_95 - Q_95
  esTailExcess99: number; // ES_99 - Q_99
  esExcess90: number; // max(0, ES_90 - C)
  esExcess95: number; // max(0, ES_95 - C)
  esExcess99: number; // max(0, ES_99 - C)
  tailCount90: number;
  tailCount95: number;
  tailCount99: number;
}

export interface RiskHeatmapCell {
  rowLabel: string;
  colLabel: string;
  rowIndex: number;
  colIndex: number;
  exceedanceProbPct: number;
  warningProbPct: number;
  meanDemand: number;
  meanExcess: number;
  marginPct: number;
}

export interface PeakTailCurvePoint {
  quantilePct: number;
  quantileLabel: string;
  demand: number;
  exceedanceProbPct: number;
  capacity: number;
}

export interface RiskMetrics {
  capacityThreshold: number;
  warningThreshold: number;
  confidenceLevel: RiskConfidenceLevel;
  scenarioId: RiskScenarioId;
  scenarioLabel: string;
  isStressTest: boolean;
  isEmpiricallyCalibrated: boolean;
  hasActiveSimulation: boolean;
  initialDemandUsed: number;
  horizonHours: number;
  numPaths: number;
  seed: number;
  dtHours: number;
  unit: MeasurementUnit;
  peakExceedanceProbability: number; // P(M > C) = (1/N) sum I(M_i > C), >=1 exceedance in horizon
  terminalExceedanceProbability: number; // P(D_T > C) at final step T
  maxStepwiseExceedanceProb: number; // max_t P(D_t > C)
  avgStepwiseExceedanceProb: number; // (1/(K+1)) sum_t P(D_t > C)
  pctPathsWithExceedance: number;
  pctPathsWithWarningExceedance: number;
  expectedExceedanceEvents: number; // E[sum_t I(D_t > C)] in time steps
  expectedExceedanceDurationHours: number; // E[sum_t I(D_t > C) * dt] in hours
  maxExceedanceDurationHours: number;
  expectedMaxDemand: number; // E[M]
  medianMaxDemand: number; // Q50(M)
  maxSimulatedDemand: number; // max_i M_i
  expectedExceedanceGivenExceedance: number; // E[M - C | M > C]
  expectedUnconditionalExceedance: number; // E[max(0, M - C)] = expected max excess per horizon
  expectedMaxExcessPerHorizon: number; // E[max(0, M - C)]
  avgExceedanceAmountWhenPositive: number; // E[D_t - C | D_t > C] across exceeding time steps
  avgStepwiseExceedanceAllSteps: number; // (1/N_steps) * sum_t E[max(0, D_t - C)]
  maxSimulatedExceedanceAmount: number; // max_{i,t} max(0, D_{i,t} - C)
  expectedEnergyAtRiskHours: number; // E[sum_t max(0, D_t - C) * dt] in native unit*h
  expectedEnergyAboveCapacityMWh: number; // E[sum_t max(0, D_t - C) * dt] strictly in MWh
  quantiles: {
    p05: number;
    p25: number;
    p50: number;
    p75: number;
    p95: number;
    p99: number;
  };
  demandRiskQuantiles: DemandRiskQuantiles;
  riskLevel: 'Low' | 'Moderate' | 'Elevated' | 'Critical';
  hourlyExceedanceCurve: {
    timeHours: number;
    clockLabel: string;
    exceedanceProbPct: number;
    warningProbPct: number;
    p05: number;
    p95: number;
    mean: number;
    capacity: number;
    warningThreshold: number;
    expectedExceedance: number;
  }[];
  peakHistogram: HistogramBin[];
  peakTailCurve: PeakTailCurvePoint[];
  heatmapRows: string[];
  heatmapCols: string[];
  heatmapCells: RiskHeatmapCell[];
  effectiveParameters: {
    L: number;
    A: number;
    phi: number;
    theta: number;
    mu: number;
    sigma: number;
    seed: number;
  };
  validationWarnings: string[];
  riskReportMarkdown: string;
  scenarioComparison: {
    id: RiskScenarioId;
    name: string;
    isStressTest: boolean;
    assumptionNote: string;
    numPaths: number;
    averageDemand: number;
    sigma: number;
    theta: number;
    capacity: number;
    peakExceedanceProbPct: number;
    expectedMax: number;
    q90: number;
    p95Peak: number;
    q99: number;
    es95: number;
    esTailExcess95: number;
    expectedShortfall: number;
    expectedDurationHours: number;
    expectedEnergyMWh: number;
    avgExcessWhenPositive: number;
  }[];
}

export interface ValidationPoint {
  index: number;
  timestampIso: string;
  actual: number;
  seasonalBaseline: number;
  stochasticMean: number;
  p05: number;
  p25: number;
  p75: number;
  p95: number;
  inside90: boolean;
  inside50: boolean;
}

export interface ValidationMetrics {
  maeModel: number;
  rmseModel: number;
  mapeModel: number | null;
  mapeValidCount: number;
  mapeExcludedCount: number;
  maeBaseline: number;
  rmseBaseline: number;
  mapeBaseline: number | null;
  rmseImprovementPct: number;
  maeImprovementPct: number;
  coverage90Pct: number;
  coverage50Pct: number;
  meanPI90Width: number;
  meanPI50Width: number;
  normalizedPI90WidthPct: number;
  residualLag1Autocorr: number;
  baselineLag1Autocorr: number;
  residualAcf: { lag: number; modelAcf: number; baselineAcf: number }[];
}

export interface ValidationResult {
  datasetId: string;
  datasetName: string;
  isSyntheticDemo: boolean;
  forecastMode: 'one-step' | 'multi-step';
  trainCount: number;
  valCount: number;
  testCount: number;
  trainRange: string;
  valRange: string;
  testRange: string;
  calibratedTheta: number;
  calibratedMu: number;
  calibratedSigma: number;
  validationSplitMetrics: {
    maeModel: number;
    rmseModel: number;
    coverage90Pct: number;
    meanPI90Width: number;
    residualLag1Autocorr: number;
  };
  metrics: ValidationMetrics;
  testSeries: ValidationPoint[];
}

export interface NormalizedDatasetProfile {
  datasetId: string;
  label: string;
  sourceType: DatasetRegion;
  originalUnit: MeasurementUnit;
  isSyntheticDemo: boolean;
  rawMean: number;
  rawStd: number;
  coefficientOfVariation: number;
  normalizedHourlyProfile: { hour: number; hourLabel: string; zScore: number; pctOfMean: number }[];
  normalizedAmplitudeRatio: number; // A / L
  thetaPerHour: number;
  halfLifeHours: number | null;
  normalizedVolatility: number; // sigma / L (dimensionless per sqrt(hour))
  standardizedResidualStd: number;
  relativePI90WidthPct: number; // (P95 - P05) / P50 * 100
  validationRmseNormalized: number | null; // RMSE / rawMean * 100
  validationCoverage90Pct: number | null;
}

export interface ComparativeAnalysisResult {
  pakistan: NormalizedDatasetProfile;
  international: NormalizedDatasetProfile;
  unitMismatchHandled: boolean;
  methodologyNote: string;
}

export interface ActivityLogEntry {
  id: string;
  timestampIso: string;
  action: string;
  detail: string;
}

export type ForecastHorizonPreset = '24h' | '48h' | '72h' | '7d' | 'custom';

export type ForecastScenarioId =
  | 'normal'
  | 'high-volatility'
  | 'low-volatility'
  | 'high-demand'
  | 'custom';

export interface ForecastConfig {
  horizonPreset: ForecastHorizonPreset;
  horizonHours: number;
  timeStepHours: number;
  numPaths: number;
  initialDemand: number;
  averageDemand: number;
  sigma: number;
  theta: number;
  mu: number;
  seasonalAmplitude: number;
  seasonalPhase: number;
  capacityThreshold: number;
  seed: number;
  startHourOfDay: number;
  unit: MeasurementUnit;
  scenario: ForecastScenarioId;
  parameterSource: 'calibrated' | 'illustrative-manual';
  additionalHarmonics: SeasonalHarmonic[];
}

export interface ForecastStepStats {
  step: number;
  timeHours: number;
  clockLabel: string;
  hourOfDay: number;
  seasonalBaseline: number;
  analyticalOuMean: number;
  analyticalOuStd: number;
  analyticalOuP05: number;
  analyticalOuP95: number;
  mean: number;
  median: number;
  stdDev: number;
  p02_5: number;
  p05: number;
  p25: number;
  p75: number;
  p95: number;
  p97_5: number;
  pi90Width: number;
  pi95Width: number;
  exceedanceProb: number;
  samplePaths: number[];
}

export interface HourlyForecastDistributionPoint {
  hour: number;
  hourLabel: string;
  mean: number;
  median: number;
  p05: number;
  p25: number;
  p75: number;
  p95: number;
  count: number;
}

export interface PeakDemandAnalysis {
  expectedPeakDemand: number;
  medianPeakDemand: number;
  peakP05: number;
  peakP95: number;
  peakP99: number;
  peakStdDev: number;
  peakUncertaintyWidth90: number;
  maxSimulatedPeak: number;
  capacityExceedanceProb: number;
  expectedTimeOfPeakHours: number;
  modalPeakClockLabel: string;
  peakHistogram: HistogramBin[];
  peakHourHistogram: { hourLabel: string; count: number; pct: number }[];
}

export interface ForecastComparisonRow {
  horizonLabel: string;
  modelName: string;
  meanDemand: number;
  maxDemand: number;
  stdDev: number;
  interval90Lower: number;
  interval90Upper: number;
}

export interface ForecastResult {
  id: string;
  generatedAtIso: string;
  config: ForecastConfig;
  initialDeviationX0: number;
  steps: ForecastStepStats[];
  hourlyDistribution: HourlyForecastDistributionPoint[];
  comparisonTable: ForecastComparisonRow[];
  peakAnalysis: PeakDemandAnalysis;
  overallMeanDemand: number;
  overallMaxMeanDemand: number;
  finalStepStdDev: number;
  zeroClippedRatio: number;
  executionTimeMs: number;
  datasetMeta: {
    hasDataset: boolean;
    datasetName: string | null;
    dataCategory: Exclude<DataCategory, 'simulated-future'> | null;
    unit: MeasurementUnit;
    observations: number;
    hasCalibration: boolean;
    calibratedDatasetName: string | null;
  };
  limitations: string[];
}

export interface SimulationDiagnosticState {
  buildStamp: string;
  phase: 'idle' | 'clicked' | 'validated' | 'running' | 'completed' | 'failed';
  buttonClicked: boolean;
  validationPassed: boolean | null;
  simulationStarted: boolean;
  completedOrFailed: 'none' | 'completed' | 'failed';
  runCount: number;
  lastUpdatedIso: string;
  paths: number;
  seed: number;
  executionTimeMs: number | null;
  callbackSource: 'rAF+timer' | 'fallback-timer' | null;
  errorMessage: string | null;
}

