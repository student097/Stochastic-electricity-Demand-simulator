import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  CalibrationResult,
  DatasetContainer,
  ForecastConfig,
  ForecastHorizonPreset,
  ForecastResult,
  ForecastScenarioId,
  ModelParameters,
  ModuleId,
} from '../../engine/types';
import { analyzeSeasonality } from '../../engine/seasonality';
import {
  applyForecastScenarioPreset,
  buildForecastConfigFromContext,
  exportForecastCSV,
  exportForecastPDF,
  exportForecastPathsCSV,
  exportForecastSummaryMarkdown,
  FORECAST_HORIZON_HOURS,
  runStochasticForecast,
  validateForecastConfig,
} from '../../engine/forecasting';
import { triggerTextDownload } from '../../engine/reportExporter';
import {
  ChartPanel,
  EmptyDatasetNotice,
  FilteredTooltipContent,
  KpiMetricCard,
  NumericInput,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
  SyntheticDemoBanner,
} from '../ScientificUI';

interface DemandForecastingModuleProps {
  params: ModelParameters;
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
  onNavigate: (mod: ModuleId) => void;
  onApplySeasonalToModel: (L: number, A: number, phi: number) => void;
}

const SCENARIO_OPTIONS: { id: ForecastScenarioId; label: string }[] = [
  { id: 'normal', label: 'Normal (Baseline)' },
  { id: 'high-volatility', label: 'High-Volatility (+45% σ)' },
  { id: 'low-volatility', label: 'Low-Volatility (−45% σ)' },
  { id: 'high-demand', label: 'High-Demand (+15% Load)' },
  { id: 'custom', label: 'Custom User-Defined' },
];

const TRAJECTORY_COLORS = [
  '#38BDF8',
  '#818CF8',
  '#34D399',
  '#FBBF24',
  '#F472B6',
  '#A78BFA',
  '#2DD4BF',
  '#FB7185',
  '#60A5FA',
  '#4ADE80',
  '#FACC15',
  '#E879F9',
];

export const DemandForecastingModule: React.FC<DemandForecastingModuleProps> = ({
  params,
  activeDataset,
  calibration,
  onNavigate,
  onApplySeasonalToModel,
}) => {
  const [config, setConfig] = useState<ForecastConfig>(() =>
    buildForecastConfigFromContext(params, activeDataset, calibration)
  );
  const [forecastError, setForecastError] = useState<string | null>(null);
  const [forecast, setForecast] = useState<ForecastResult>(() =>
    runStochasticForecast(
      buildForecastConfigFromContext(params, activeDataset, calibration),
      activeDataset,
      calibration
    )
  );

  // Sync automatically when calibration, active dataset, or shared simulator parameters change
  useEffect(() => {
    const nextCfg = buildForecastConfigFromContext(params, activeDataset, calibration);
    setConfig(nextCfg);
    const check = validateForecastConfig(nextCfg);
    if (check.valid) {
      setForecastError(null);
      setForecast(runStochasticForecast(nextCfg, activeDataset, calibration));
    }
  }, [calibration, activeDataset, params]);

  const executeForecast = (nextCfg: ForecastConfig) => {
    const check = validateForecastConfig(nextCfg);
    if (!check.valid) {
      setForecastError(check.errors[0]);
      return;
    }
    try {
      setForecastError(null);
      setForecast(runStochasticForecast(nextCfg, activeDataset, calibration));
    } catch (err) {
      setForecastError(err instanceof Error ? err.message : 'Forecast computation failed.');
    }
  };

  const handleHorizonPreset = (preset: ForecastHorizonPreset) => {
    const nextHours =
      preset === 'custom' ? config.horizonHours : FORECAST_HORIZON_HOURS[preset];
    const nextCfg: ForecastConfig = {
      ...config,
      horizonPreset: preset,
      horizonHours: nextHours,
    };
    setConfig(nextCfg);
    executeForecast(nextCfg);
  };

  const handleScenarioChange = (scenario: ForecastScenarioId) => {
    const baseline = buildForecastConfigFromContext(params, activeDataset, calibration);
    const syncedBase: ForecastConfig = {
      ...baseline,
      horizonPreset: config.horizonPreset,
      horizonHours: config.horizonHours,
      timeStepHours: config.timeStepHours,
      numPaths: config.numPaths,
      seed: config.seed,
      capacityThreshold: config.capacityThreshold,
    };
    const nextCfg =
      scenario === 'custom'
        ? { ...config, scenario: 'custom' as const, parameterSource: 'illustrative-manual' as const }
        : applyForecastScenarioPreset(syncedBase, scenario);
    setConfig(nextCfg);
    executeForecast(nextCfg);
  };

  const handleLoadCalibrated = () => {
    const fresh = buildForecastConfigFromContext(params, activeDataset, calibration);
    setConfig(fresh);
    executeForecast(fresh);
  };

  const updateManualField = <K extends keyof ForecastConfig>(key: K, value: ForecastConfig[K]) => {
    setConfig((prev) => ({
      ...prev,
      [key]: value,
      scenario: key === 'scenario' ? (value as ForecastScenarioId) : 'custom',
      parameterSource:
        key === 'numPaths' || key === 'seed' || key === 'horizonHours' || key === 'timeStepHours'
          ? prev.parameterSource
          : 'illustrative-manual',
    }));
  };

  // Historical Seasonal Decomposition (preserved from earlier phase)
  const seasonal = useMemo(() => {
    if (!activeDataset || activeDataset.records.length < 6) return null;
    try {
      return analyzeSeasonality(activeDataset.records);
    } catch {
      return null;
    }
  }, [activeDataset]);

  // Chart 1: Historical vs Forecast Demand
  const historicalVsForecastData = useMemo(() => {
    if (!activeDataset || activeDataset.records.length === 0) {
      return forecast.steps.map((s) => ({
        label: s.clockLabel,
        historical: null as number | null,
        forecastMean: Number(s.mean.toFixed(2)) as number | null,
        seasonal: Number(s.seasonalBaseline.toFixed(2)) as number | null,
        base90: Number(s.p05.toFixed(2)) as number | null,
        span90: Number(s.pi90Width.toFixed(2)) as number | null,
      }));
    }

    const tail = activeDataset.records.slice(-48);
    const points: {
      label: string;
      historical: number | null;
      forecastMean: number | null;
      seasonal: number | null;
      base90: number | null;
      span90: number | null;
    }[] = tail.map((r) => ({
      label: r.timestampIso.slice(5, 16).replace('T', ' '),
      historical: Number(r.demand.toFixed(2)),
      forecastMean: null,
      seasonal: null,
      base90: null,
      span90: null,
    }));

    forecast.steps.forEach((s, idx) => {
      points.push({
        label: `+${s.timeHours}h`,
        historical: idx === 0 ? Number(tail[tail.length - 1].demand.toFixed(2)) : null,
        forecastMean: Number(s.mean.toFixed(2)),
        seasonal: Number(s.seasonalBaseline.toFixed(2)),
        base90: Number(s.p05.toFixed(2)),
        span90: Number(s.pi90Width.toFixed(2)),
      });
    });
    return points;
  }, [activeDataset, forecast.steps]);

  // Chart 2: Sample Monte Carlo trajectories + Expected Mean
  const trajectoryData = useMemo(() => {
    const maxSampleLines = Math.min(12, forecast.steps[0]?.samplePaths.length ?? 0);
    return forecast.steps.map((s) => {
      const row: Record<string, string | number> = {
        timeHours: s.timeHours,
        label: `+${s.timeHours}h`,
        expectedMean: Number(s.mean.toFixed(2)),
      };
      for (let i = 0; i < maxSampleLines; i++) {
        row[`path${i}`] = Number((s.samplePaths[i] ?? 0).toFixed(2));
      }
      return row;
    });
  }, [forecast.steps]);
  const sampleLineCount = Math.min(12, forecast.steps[0]?.samplePaths.length ?? 0);

  // Chart 3 & 4: 90% and 95% Fan Charts
  const fanChartData = useMemo(
    () =>
      forecast.steps.map((s) => ({
        label: `+${s.timeHours}h`,
        clockLabel: s.clockLabel,
        mean: Number(s.mean.toFixed(2)),
        median: Number(s.median.toFixed(2)),
        seasonal: Number(s.seasonalBaseline.toFixed(2)),
        analyticalMean: Number(s.analyticalOuMean.toFixed(2)),
        base90: Number(s.p05.toFixed(2)),
        span90: Number(Math.max(0, s.p95 - s.p05).toFixed(2)),
        base50: Number(s.p25.toFixed(2)),
        span50: Number(Math.max(0, s.p75 - s.p25).toFixed(2)),
        base95: Number(s.p02_5.toFixed(2)),
        span95: Number(Math.max(0, s.p97_5 - s.p02_5).toFixed(2)),
        stdMc: Number(s.stdDev.toFixed(3)),
        stdAnalytical: Number(s.analyticalOuStd.toFixed(3)),
        pi90Width: Number(s.pi90Width.toFixed(2)),
        pi95Width: Number(s.pi95Width.toFixed(2)),
      })),
    [forecast.steps]
  );

  // Chart 6: Hourly Forecast Distribution
  const hourlyDistData = useMemo(
    () =>
      forecast.hourlyDistribution.map((h) => ({
        hourLabel: h.hourLabel,
        mean: Number(h.mean.toFixed(2)),
        median: Number(h.median.toFixed(2)),
        baseHourly90: Number(h.p05.toFixed(2)),
        spanHourly90: Number(Math.max(0, h.p95 - h.p05).toFixed(2)),
        baseHourly50: Number(h.p25.toFixed(2)),
        spanHourly50: Number(Math.max(0, h.p75 - h.p25).toFixed(2)),
      })),
    [forecast.hourlyDistribution]
  );

  const unitLabel = forecast.config.unit;
  const isCalibratedActive = forecast.config.parameterSource === 'calibrated';

  return (
    <div>
      <SectionHeader
        title="Stochastic Electricity Demand Forecasting Engine"
        subtitle="Exact Ornstein-Uhlenbeck Monte Carlo multi-horizon probabilistic demand forecasting with closed-form analytical comparison, 90% & 95% prediction cones, peak-load timing distribution, and publication exports."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                triggerTextDownload(
                  `forecast-${forecast.config.horizonHours}h-seed${forecast.config.seed}.csv`,
                  exportForecastCSV(forecast)
                )
              }
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 hover:border-cyan-500/70 bg-[#0B1222] text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              Forecast CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerTextDownload(
                  `forecast-paths-${forecast.config.horizonHours}h-seed${forecast.config.seed}.csv`,
                  exportForecastPathsCSV(forecast)
                )
              }
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 hover:border-cyan-500/70 bg-[#0B1222] text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              Scenario Paths CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerTextDownload(
                  `forecast-summary-${forecast.config.horizonHours}h.md`,
                  exportForecastSummaryMarkdown(forecast),
                  'text/markdown;charset=utf-8;'
                )
              }
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 hover:border-cyan-500/70 bg-[#0B1222] text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-amber-400" />
              Summary (.md)
            </button>
            <button
              type="button"
              onClick={() => exportForecastPDF(forecast)}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
          </div>
        }
      />

      {activeDataset && <SyntheticDemoBanner dataset={activeDataset} />}

      {/* Parameter Provenance & Dataset/Calibration Readiness Notice */}
      <div
        className={`mb-5 rounded-lg border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isCalibratedActive
            ? 'bg-emerald-950/20 border-emerald-700/50 text-emerald-200'
            : 'bg-amber-950/20 border-amber-700/50 text-amber-200'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {isCalibratedActive ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <span className="font-semibold">
              {isCalibratedActive
                ? 'Empirical Calibrated Forecast Active:'
                : 'Illustrative / Stress Parameter Mode:'}
            </span>{' '}
            {isCalibratedActive && calibration ? (
              <span>
                Using MLE parameters calibrated from{' '}
                <span className="font-mono text-emerald-300">{calibration.datasetName}</span> (θ=
                {calibration.ou.theta.value.toFixed(4)} h⁻¹, σ={calibration.ou.sigma.value.toFixed(3)}).
              </span>
            ) : !activeDataset ? (
              <span>
                No historical empirical dataset is currently loaded. Forecast trajectories reflect manual/stress parameters for scenario exploration.
              </span>
            ) : !calibration ? (
              <span>
                Historical dataset <span className="font-mono">{activeDataset.name}</span> is loaded, but MLE parameter calibration has not been run yet.
              </span>
            ) : (
              <span>
                Active scenario (<span className="font-mono">{forecast.config.scenario}</span>) modifies parameters as a user-defined stress assumption rather than raw empirical calibration.
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!activeDataset && (
            <button
              type="button"
              onClick={() => onNavigate('historical-data')}
              className="px-2.5 py-1 text-xs rounded border border-amber-600/60 hover:bg-amber-900/40 text-amber-200 whitespace-nowrap"
            >
              Upload Historical Data
            </button>
          )}
          {activeDataset && !calibration && (
            <button
              type="button"
              onClick={() => onNavigate('parameter-calibration')}
              className="px-2.5 py-1 text-xs rounded border border-amber-600/60 hover:bg-amber-900/40 text-amber-200 whitespace-nowrap"
            >
              Run Parameter Calibration
            </button>
          )}
          {calibration && (
            <button
              type="button"
              onClick={handleLoadCalibrated}
              className="px-2.5 py-1 text-xs rounded border border-emerald-600/60 hover:bg-emerald-900/40 text-emerald-200 flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              Restore Calibrated Baseline
            </button>
          )}
        </div>
      </div>

      {/* Forecasting Configuration Bar */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 mb-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4 pb-4 border-b border-slate-800/80">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Forecasting Configuration</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Select forecast horizon preset, scenario regime, Monte Carlo sample size, and stochastic transition parameters.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(['24h', '48h', '72h', '7d', 'custom'] as ForecastHorizonPreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleHorizonPreset(preset)}
                className={`px-3 py-1.5 text-xs font-mono rounded border transition-colors ${
                  config.horizonPreset === preset
                    ? 'bg-cyan-600/20 border-cyan-500 text-cyan-300 font-semibold'
                    : 'bg-[#060A14] border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                {preset === '7d' ? '7 Days (168h)' : preset === 'custom' ? 'Custom' : preset}
              </button>
            ))}
            <button
              type="button"
              onClick={() => executeForecast(config)}
              className="ml-1 px-4 py-1.5 text-xs font-semibold rounded bg-cyan-600 hover:bg-cyan-500 text-white flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              Run Forecast
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Scenario Preset
            </label>
            <select
              aria-label="Forecast scenario preset"
              value={config.scenario}
              onChange={(e) => handleScenarioChange(e.target.value as ForecastScenarioId)}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-2 text-xs text-slate-100"
            >
              {SCENARIO_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Horizon (Hours)
            </label>
            <NumericInput
              ariaLabel="Forecast horizon hours"
              value={config.horizonHours}
              min={1}
              max={720}
              integer
              onChangeValue={(v) =>
                setConfig((prev) => ({
                  ...prev,
                  horizonHours: v,
                  horizonPreset:
                    v === 24 ? '24h' : v === 48 ? '48h' : v === 72 ? '72h' : v === 168 ? '7d' : 'custom',
                }))
              }
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              MC Paths (10–25k)
            </label>
            <NumericInput
              ariaLabel="Forecast Monte Carlo paths"
              value={config.numPaths}
              min={10}
              max={25000}
              integer
              onChangeValue={(v) => updateManualField('numPaths', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Initial Demand D(0) ({unitLabel})
            </label>
            <NumericInput
              ariaLabel="Initial electricity demand D(0)"
              value={config.initialDemand}
              min={0}
              onChangeValue={(v) => updateManualField('initialDemand', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Volatility σ
            </label>
            <NumericInput
              ariaLabel="Forecast volatility sigma"
              value={config.sigma}
              min={0}
              onChangeValue={(v) => updateManualField('sigma', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Mean Reversion θ (h⁻¹)
            </label>
            <NumericInput
              ariaLabel="Forecast mean reversion theta"
              value={config.theta}
              min={0}
              onChangeValue={(v) => updateManualField('theta', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Long-Run Mean μ
            </label>
            <NumericInput
              ariaLabel="Forecast long-run mean mu"
              value={config.mu}
              onChangeValue={(v) => updateManualField('mu', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Baseline Level L ({unitLabel})
            </label>
            <NumericInput
              ariaLabel="Forecast baseline demand L"
              value={config.averageDemand}
              min={0.01}
              onChangeValue={(v) => updateManualField('averageDemand', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Seasonal Amp A ({unitLabel})
            </label>
            <NumericInput
              ariaLabel="Forecast seasonal amplitude A"
              value={config.seasonalAmplitude}
              min={0}
              onChangeValue={(v) => updateManualField('seasonalAmplitude', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Capacity Limit C ({unitLabel})
            </label>
            <NumericInput
              ariaLabel="Forecast capacity threshold C"
              value={config.capacityThreshold}
              min={0.01}
              onChangeValue={(v) => updateManualField('capacityThreshold', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Time Step Δt (h)
            </label>
            <NumericInput
              ariaLabel="Forecast time step dt"
              value={config.timeStepHours}
              min={0.05}
              max={24}
              onChangeValue={(v) => updateManualField('timeStepHours', v)}
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
              Random Seed
            </label>
            <NumericInput
              ariaLabel="Forecast random seed"
              value={config.seed}
              min={1}
              integer
              onChangeValue={(v) => updateManualField('seed', v)}
            />
          </div>
        </div>

        {forecastError && (
          <div className="mt-4 bg-rose-950/30 border border-rose-700/60 rounded px-3.5 py-2.5 text-xs text-rose-200">
            {forecastError}
          </div>
        )}
      </div>

      {/* Peak Demand & Forecast KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <KpiMetricCard
          label="Expected Peak Demand"
          value={forecast.peakAnalysis.expectedPeakDemand.toFixed(2)}
          unit={unitLabel}
          detail={`Median ${forecast.peakAnalysis.medianPeakDemand.toFixed(2)} · σ_peak ${forecast.peakAnalysis.peakStdDev.toFixed(2)}`}
          tone="cyan"
        />
        <KpiMetricCard
          label="Peak 90% Interval [P05, P95]"
          value={`${forecast.peakAnalysis.peakP05.toFixed(1)} – ${forecast.peakAnalysis.peakP95.toFixed(1)}`}
          unit={unitLabel}
          detail={`P99 Peak: ${forecast.peakAnalysis.peakP99.toFixed(2)} · Width ${forecast.peakAnalysis.peakUncertaintyWidth90.toFixed(1)}`}
        />
        <KpiMetricCard
          label="Expected Time of Peak"
          value={`+${forecast.peakAnalysis.expectedTimeOfPeakHours.toFixed(1)}h`}
          detail={`Modal peak hour: ${forecast.peakAnalysis.modalPeakClockLabel} · Horizon ${forecast.config.horizonHours}h`}
          tone="emerald"
        />
        <KpiMetricCard
          label="P(Peak > Capacity C)"
          value={`${(forecast.peakAnalysis.capacityExceedanceProb * 100).toFixed(2)}%`}
          detail={`Threshold C = ${forecast.config.capacityThreshold.toFixed(1)} ${unitLabel} · ${forecast.config.numPaths.toLocaleString()} paths`}
          tone={forecast.peakAnalysis.capacityExceedanceProb >= 0.2 ? 'rose' : 'amber'}
        />
      </div>

      {/* 8 REQUIRED FORECAST VISUALIZATIONS */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        {/* 1. Historical vs Forecast Demand */}
        <ChartPanel
          title="1. Historical vs. Stochastic Forecast Demand"
          subtitle={
            activeDataset
              ? `Last 48 empirical observations (${activeDataset.unit}) bridged seamlessly to ${forecast.config.horizonHours}h forecast`
              : `Manual start D(0) = ${forecast.config.initialDemand.toFixed(2)} ${unitLabel} (no historical dataset loaded)`
          }
          rightMeta={`X(0) = ${forecast.initialDeviationX0.toFixed(2)} ${unitLabel}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={historicalVsForecastData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={26} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Area type="monotone" dataKey="base90" stackId="hfc" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="span90" stackId="hfc" name="90% Forecast Cone" stroke="none" fill="#06B6D4" fillOpacity={0.18} isAnimationActive={false} />
                <Line type="monotone" dataKey="historical" name="Historical Demand" stroke="#94A3B8" strokeWidth={1.8} dot={false} connectNulls={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="seasonal" name="Seasonal Baseline m(t)" stroke="#F59E0B" strokeWidth={1.3} strokeDasharray="4 4" dot={false} connectNulls={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="forecastMean" name="Expected Forecast E[D(t)]" stroke="#22D3EE" strokeWidth={2.2} dot={false} connectNulls={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 2. Monte Carlo Forecast Trajectories */}
        <ChartPanel
          title="2. Monte Carlo Forecast Trajectories vs. Expected Mean"
          subtitle={`${sampleLineCount} individual simulated OU paths overlaid against ensemble mean expectation`}
          rightMeta={`Seed ${forecast.config.seed} · ${forecast.config.numPaths.toLocaleString()} total`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trajectoryData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                {Array.from({ length: sampleLineCount }).map((_, idx) => (
                  <Line
                    key={idx}
                    type="monotone"
                    dataKey={`path${idx}`}
                    name={`Simulated Path #${idx + 1}`}
                    stroke={TRAJECTORY_COLORS[idx % TRAJECTORY_COLORS.length]}
                    strokeOpacity={0.42}
                    strokeWidth={1.1}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
                <Line
                  type="monotone"
                  dataKey="expectedMean"
                  name="Ensemble Expected Mean E[D(t)]"
                  stroke="#F8FAFC"
                  strokeWidth={2.6}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 3. 90% Prediction Interval Fan Chart (with Brush Zoom) */}
        <ChartPanel
          title="3. 90% Prediction Interval Fan Chart (P05–P95 & IQR)"
          subtitle="Quantile fan chart with P25–P75 inner quartile core, median, expected mean, and interactive zoom brush"
          rightMeta={`P05–P95 · ${unitLabel}`}
        >
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={fanChartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Area type="monotone" dataKey="base90" stackId="pi90" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="span90" stackId="pi90" name="90% Interval (P05–P95)" stroke="none" fill="#06B6D4" fillOpacity={0.18} isAnimationActive={false} />
                <Area type="monotone" dataKey="base50" stackId="pi50" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="span50" stackId="pi50" name="50% IQR (P25–P75)" stroke="none" fill="#22D3EE" fillOpacity={0.28} isAnimationActive={false} />
                <Line type="monotone" dataKey="median" name="Median (P50)" stroke="#A5F3FC" strokeWidth={1.6} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="mean" name="Expected Mean" stroke="#F8FAFC" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Brush dataKey="label" height={20} stroke="#06B6D4" fill="#060A14" travellerWidth={8} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 4. 95% Prediction Interval Fan Chart */}
        <ChartPanel
          title="4. 95% Prediction Interval Fan Chart (P02.5–P97.5)"
          subtitle="Wide 95% empirical forecast envelope overlaid against system capacity limit C"
          rightMeta={`C = ${forecast.config.capacityThreshold.toFixed(1)} ${unitLabel}`}
        >
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={fanChartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Area type="monotone" dataKey="base95" stackId="pi95" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="span95" stackId="pi95" name="95% Interval (P02.5–P97.5)" stroke="none" fill="#3B82F6" fillOpacity={0.2} isAnimationActive={false} />
                <Area type="monotone" dataKey="base90" stackId="pi90in" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="span90" stackId="pi90in" name="90% Interval (P05–P95)" stroke="none" fill="#06B6D4" fillOpacity={0.22} isAnimationActive={false} />
                <ReferenceLine y={forecast.config.capacityThreshold} stroke="#F43F5E" strokeDasharray="5 4" label={{ value: `C=${forecast.config.capacityThreshold}`, fill: '#FDA4AF', fontSize: 10, position: 'insideTopRight' }} />
                <Line type="monotone" dataKey="mean" name="Expected Mean" stroke="#38BDF8" strokeWidth={2.2} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 5. Expected Demand Curve Comparison */}
        <ChartPanel
          title="5. Expected Demand Curve: Monte Carlo vs. Analytical OU"
          subtitle="Monte Carlo ensemble expectation compared with closed-form OU expectation and seasonal baseline m(t)"
          rightMeta={unitLabel}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={fanChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="seasonal" name="Seasonal Baseline m(t)" stroke="#64748B" strokeWidth={1.6} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="analyticalMean" name="Analytical OU Mean" stroke="#F59E0B" strokeWidth={2} strokeDasharray="6 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="mean" name="Monte Carlo Expected Demand" stroke="#22D3EE" strokeWidth={2.2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 6. Hourly Forecast Distribution */}
        <ChartPanel
          title="6. Hourly Forecast Distribution by Clock Hour"
          subtitle="Simulated demand spread (P05–P95, IQR, Mean & Median) aggregated across 00:00–23:00 clock hours"
          rightMeta={`24h Cycle · ${unitLabel}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={hourlyDistData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="hourLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={16} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Area type="monotone" dataKey="baseHourly90" stackId="hr90" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="spanHourly90" stackId="hr90" name="Hourly P05–P95" stroke="none" fill="#10B981" fillOpacity={0.16} isAnimationActive={false} />
                <Area type="monotone" dataKey="baseHourly50" stackId="hr50" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area type="monotone" dataKey="spanHourly50" stackId="hr50" name="Hourly P25–P75" stroke="none" fill="#10B981" fillOpacity={0.28} isAnimationActive={false} />
                <Line type="monotone" dataKey="mean" name="Hourly Forecast Mean" stroke="#34D399" strokeWidth={2.2} dot={{ r: 2 }} isAnimationActive={false} />
                <Line type="monotone" dataKey="median" name="Hourly Median" stroke="#F8FAFC" strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 7. Peak Demand Forecast Distribution */}
        <ChartPanel
          title="7. Peak Demand Forecast Distribution max_t D(t)"
          subtitle={`Empirical distribution of horizon peak load across ${forecast.config.numPaths.toLocaleString()} simulated paths`}
          rightMeta={`Modal peak hour: ${forecast.peakAnalysis.modalPeakClockLabel}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={forecast.peakAnalysis.peakHistogram} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="binLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={18} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} unit="%" />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Bar dataKey="frequencyPct" name="Peak Frequency (%)" fill="#06B6D4" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        {/* 8. Forecast Uncertainty Over Time */}
        <ChartPanel
          title="8. Forecast Uncertainty Growth Over Time"
          subtitle="Monte Carlo σ(t) vs. Analytical OU σ_OU(t) alongside 90% and 95% interval widths"
          rightMeta={`Final σ(T) = ${forecast.finalStepStdDev.toFixed(2)} ${unitLabel}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={fanChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line type="monotone" dataKey="stdMc" name="MC StdDev σ(t)" stroke="#22D3EE" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="stdAnalytical" name="Analytical OU σ(t)" stroke="#F59E0B" strokeWidth={1.8} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="pi90Width" name="90% PI Width (P95−P05)" stroke="#34D399" strokeWidth={1.6} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="pi95Width" name="95% PI Width (P97.5−P02.5)" stroke="#A78BFA" strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>
      </div>

      {/* Forecast Model Comparison Table */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Forecast Comparison Table</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Side-by-side comparison of Seasonal Baseline, Analytical OU Expected Forecast, and Monte Carlo Ensemble Forecast ({unitLabel}).
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            Execution: {forecast.executionTimeMs}ms · Zero-clipped: {(forecast.zeroClippedRatio * 100).toFixed(2)}%
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right font-mono tabular-nums">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3 text-left font-sans font-medium">Forecast Horizon</th>
                <th className="py-2 pr-3 text-left font-sans font-medium">Model</th>
                <th className="py-2 pr-3 font-medium">Mean Demand</th>
                <th className="py-2 pr-3 font-medium">Maximum Demand</th>
                <th className="py-2 pr-3 font-medium">Standard Deviation</th>
                <th className="py-2 font-medium">90% Interval [P05, P95]</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {forecast.comparisonTable.map((row, idx) => (
                <tr key={`${row.horizonLabel}-${row.modelName}-${idx}`} className="hover:bg-slate-800/30">
                  <td className="py-2 pr-3 text-left text-cyan-300 font-semibold">{row.horizonLabel}</td>
                  <td className="py-2 pr-3 text-left font-sans text-slate-200">{row.modelName}</td>
                  <td className="py-2 pr-3 text-slate-200">{row.meanDemand.toFixed(2)}</td>
                  <td className="py-2 pr-3 text-slate-200">{row.maxDemand.toFixed(2)}</td>
                  <td className="py-2 pr-3 text-slate-300">{row.stdDev.toFixed(3)}</td>
                  <td className="py-2 text-slate-300">
                    [{row.interval90Lower.toFixed(2)}, {row.interval90Upper.toFixed(2)}]
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Methodological Limitations & Scientific Integrity */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 mb-8">
        <h3 className="text-sm font-semibold text-slate-100 mb-2">
          Forecast Interpretation & Methodological Boundaries
        </h3>
        <ul className="space-y-1.5 text-xs text-slate-400 list-disc pl-5">
          {forecast.limitations.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>

      {/* Preserved Historical Seasonal Decomposition Section */}
      <div className="pt-6 border-t border-slate-800/80">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Historical Seasonal Decomposition & Diurnal Structure
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Empirical diurnal profile, weekday vs. weekend stratification, centered trend extraction, and deseasonalized residuals.
            </p>
          </div>
          {seasonal && (
            <button
              type="button"
              onClick={() =>
                onApplySeasonalToModel(
                  Number(seasonal.estimatedL.toFixed(3)),
                  Number(seasonal.estimatedA.toFixed(3)),
                  Number(seasonal.estimatedPhi.toFixed(4))
                )
              }
              className="px-3.5 py-2 text-xs font-semibold rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 transition-colors whitespace-nowrap"
            >
              Sync Seasonal (L, A, φ) to Simulator
            </button>
          )}
        </div>

        {!seasonal || !activeDataset ? (
          <EmptyDatasetNotice
            title="Seasonal Decomposition Requires Historical Observations"
            description="Upload a historical dataset (REWD-P or ENTSO-E) in Historical Data to extract empirical hourly demand profiles, weekday vs. weekend cycles, additive trend/seasonal decomposition, and stochastic residuals."
            onNavigate={onNavigate}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              <KpiMetricCard
                label="Estimated Baseline (L)"
                value={seasonal.estimatedL.toFixed(2)}
                unit={activeDataset.unit}
                detail={`Daily support: ${seasonal.hasDailySupport ? 'Yes' : 'Limited'}`}
                tone="cyan"
              />
              <KpiMetricCard
                label="Diurnal Amplitude (A)"
                value={seasonal.estimatedA.toFixed(2)}
                unit={activeDataset.unit}
                detail={`Phase φ = ${seasonal.estimatedPhi.toFixed(3)} rad`}
              />
              <KpiMetricCard
                label="Seasonal Fit R²"
                value={`${(seasonal.rSquaredSeasonal * 100).toFixed(1)}%`}
                detail="24h sinusoidal explanatory power"
                tone="emerald"
              />
              <KpiMetricCard
                label="Weekly / Annual Support"
                value={seasonal.hasWeeklySupport ? 'Weekly Ready' : 'Daily Only'}
                detail={
                  seasonal.hasAnnualSupport
                    ? `Annual amp: ${seasonal.annualAmplitude?.toFixed(2)}`
                    : seasonal.weeklyAmplitude !== null
                    ? `Weekly amp: ${seasonal.weeklyAmplitude.toFixed(2)} ${activeDataset.unit}`
                    : 'Weekly needs ≥6 days · Annual ≥60 days'
                }
              />
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              <ChartPanel
                title="Hourly Diurnal Profile & Sinusoidal Fit"
                subtitle="Empirical mean hourly load vs OLS fitted 24-hour harmonic m(t)"
                rightMeta={activeDataset.unit}
              >
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={seasonal.hourlyProfile} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="hourLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={16} />
                      <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                      <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                      <Line type="monotone" dataKey="meanDemand" name="Empirical Hourly Mean" stroke="#06B6D4" strokeWidth={2.2} dot={{ r: 2 }} isAnimationActive={false} />
                      <Line type="monotone" dataKey="fittedSeasonal" name="Fitted m(t)" stroke="#F59E0B" strokeWidth={1.8} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </ChartPanel>

              <ChartPanel
                title="Weekday vs. Weekend Demand Pattern"
                subtitle="Hourly mean demand stratified by Monday–Friday vs Saturday–Sunday"
                rightMeta={activeDataset.unit}
              >
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={seasonal.hourlyProfile} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="hourLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={16} />
                      <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                      <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                      <Line type="monotone" dataKey="weekdayMean" name="Weekday Mean" stroke="#3B82F6" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                      <Line type="monotone" dataKey="weekendMean" name="Weekend Mean" stroke="#10B981" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </ChartPanel>

              <ChartPanel
                title="Seasonal Decomposition: Observed vs. Moving-Average Trend"
                subtitle="24-hour centered moving trend component extracted from historical series"
                rightMeta={activeDataset.unit}
              >
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={seasonal.decomposedSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="timeHours" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                      <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                      <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                      <Line type="monotone" dataKey="observed" name="Observed Demand" stroke="#38BDF8" strokeOpacity={0.55} strokeWidth={1.2} dot={false} isAnimationActive={false} />
                      <Line type="monotone" dataKey="trend" name="24h Trend Component" stroke="#F8FAFC" strokeWidth={2} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </ChartPanel>

              <ChartPanel
                title="Stochastic Demand Residuals X(t) = D(t) − m(t)"
                subtitle="Deseasonalized stochastic deviations used to calibrate Ornstein-Uhlenbeck parameters"
                rightMeta={activeDataset.unit}
              >
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={seasonal.decomposedSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="timeHours" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                      <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                      <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                      <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                      <Line type="monotone" dataKey="residual" name="Residual X(t)" stroke="#06B6D4" strokeWidth={1.4} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </ChartPanel>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
