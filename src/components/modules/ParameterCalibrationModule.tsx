import React, { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Download,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  CalibrationResult,
  DatasetContainer,
  ModelParameters,
  ModuleId,
  SeasonalModelSpec,
} from '../../engine/types';
import {
  calibrateFromDataset,
  verifyDatasetForCalibration,
} from '../../engine/calibration';
import { triggerTextDownload } from '../../engine/reportExporter';
import {
  ChartPanel,
  EmptyDatasetNotice,
  KpiMetricCard,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
  SyntheticDemoBanner,
} from '../ScientificUI';

interface ParameterCalibrationModuleProps {
  activeDataset: DatasetContainer | null;
  params: ModelParameters;
  calibration: CalibrationResult | null;
  onSetCalibration: (res: CalibrationResult) => void;
  onApplyCalibratedToModel: (cal: CalibrationResult, unit: DatasetContainer['unit']) => void;
  onResetParameters: () => void;
  onNavigate: (mod: ModuleId) => void;
}

export const ParameterCalibrationModule: React.FC<ParameterCalibrationModuleProps> = ({
  activeDataset,
  params,
  calibration,
  onSetCalibration,
  onApplyCalibratedToModel,
  onResetParameters,
  onNavigate,
}) => {
  const [trainFraction, setTrainFraction] = useState<number>(0.7);
  const [seasonalSpec, setSeasonalSpec] = useState<SeasonalModelSpec>('auto-fourier');
  const [allowSyntheticTest, setAllowSyntheticTest] = useState<boolean>(false);
  const [calError, setCalError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const verification = useMemo(
    () => verifyDatasetForCalibration(activeDataset),
    [activeDataset]
  );

  const isValidationPassed = verification.passed;
  const isGenuineEmpirical = Boolean(activeDataset && !activeDataset.isSyntheticDemo);
  const canCalibrate = Boolean(
    activeDataset && isValidationPassed && (isGenuineEmpirical || allowSyntheticTest)
  );

  const isMatchingDataset = Boolean(calibration && activeDataset && calibration.datasetId === activeDataset.id);

  const handleRunCalibration = () => {
    if (!activeDataset) return;
    if (!isValidationPassed) {
      setCalError(
        verification.blockers[0] ??
          `Calibration blocked: "${activeDataset.name}" failed data verification checks.`
      );
      return;
    }
    if (activeDataset.isSyntheticDemo && !allowSyntheticTest) {
      setCalError(
        'Calibration blocked: Active dataset is Category B (Synthetic Demonstration). Upload Category A genuine historical observations or enable Synthetic Pipeline Test Mode.'
      );
      return;
    }
    setCalError(null);
    setActionBanner(null);
    try {
      const res = calibrateFromDataset(activeDataset, trainFraction, { seasonalSpec });
      onSetCalibration(res);
    } catch (err) {
      setCalError(err instanceof Error ? err.message : 'Calibration failed.');
    }
  };

  const handleApplyParameters = () => {
    if (!activeDataset || !calibration) return;
    onApplyCalibratedToModel(calibration, activeDataset.unit);
    setActionBanner(
      `Applied calibrated seasonal baseline and OU estimates (θ = ${calibration.ou.theta.value.toFixed(4)} h⁻¹, μ = ${calibration.ou.mu.value.toFixed(3)} ${activeDataset.unit}, σ = ${calibration.ou.sigma.value.toFixed(3)} ${activeDataset.unit}/√h) to the Monte Carlo Simulator.`
    );
  };

  const handleReset = () => {
    onResetParameters();
    setActionBanner(
      'Simulator parameters restored to manual defaults. Calibrated estimates remain available below for comparison or re-application.'
    );
  };

  const scatterFittedVsObserved = useMemo(() => {
    if (!calibration) return [];
    return calibration.seriesPreview
      .filter((pt) => pt.ouFittedResidual !== null)
      .map((pt) => ({
        observedX: pt.residualDemand,
        fittedX: pt.ouFittedResidual as number,
        timeHours: pt.timeHours,
      }));
  }, [calibration]);

  if (!activeDataset) {
    return (
      <div>
        <SectionHeader
          title="Parameter Calibration (Exact Discrete OU MLE)"
          subtitle="Estimate deterministic Fourier seasonality and Ornstein-Uhlenbeck SDE parameters (θ, μ, σ) strictly on validated Category A historical training observations."
        />
        <EmptyDatasetNotice
          title="No Historical Dataset Loaded for Calibration"
          description="Upload and validate a genuine historical dataset (REWD-P Multan, NEECA, or ENTSO-E 6.1.A, ≥48 observations) in Historical Data before running parameter calibration."
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Parameter Calibration (Exact Discrete OU MLE)"
        subtitle="Joint Fourier baseline estimation followed by exact discrete-time Gaussian conditional Maximum Likelihood Estimation (MLE) on chronological training transitions."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {!isMatchingDataset ? (
              <button
                type="button"
                disabled={!canCalibrate}
                onClick={handleRunCalibration}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-45 text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Estimate Parameters</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canCalibrate}
                onClick={handleRunCalibration}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-45 text-white transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-estimate Parameters</span>
              </button>
            )}
            <button
              type="button"
              disabled={!isMatchingDataset}
              onClick={handleApplyParameters}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-emerald-600/70 text-emerald-300 hover:bg-emerald-950/40 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Apply Calibrated Parameters</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Parameters</span>
            </button>
          </div>
        }
      />

      <SyntheticDemoBanner dataset={activeDataset} />

      {/* Section 1: Data Verification Gate */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              1. Historical Dataset Verification Gate
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Active source: <span className="font-mono text-cyan-300">{activeDataset.name}</span> ·{' '}
              {activeDataset.isSyntheticDemo
                ? 'Category B · Synthetic Demonstration'
                : `Category A · Genuine Historical (${activeDataset.sourceType})`}{' '}
              · {activeDataset.unit}
            </p>
          </div>
          <span
            className={`text-xs font-mono font-medium ${
              verification.passed ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {verification.passed ? '● Verification Passed' : '✖ Verification Blocked'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
          {verification.checks.map((chk) => (
            <div
              key={chk.id}
              className={`p-3 rounded-md border text-xs ${
                chk.passed
                  ? 'bg-[#060A14] border-slate-800 text-slate-200'
                  : 'bg-rose-950/25 border-rose-700/60 text-rose-200'
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                {chk.passed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                )}
                <span className="truncate">{chk.label}</span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-400 leading-relaxed">
                {chk.detail}
              </div>
            </div>
          ))}
        </div>
      </div>

      {!isValidationPassed && (
        <div className="bg-rose-950/30 border border-rose-700/60 rounded-lg px-4 py-3 text-xs text-rose-200">
          <span className="font-semibold text-rose-300">Validation Gate Active:</span>{' '}
          Calibration cannot start until the active dataset passes all verification checks (minimum 48 valid chronological observations; currently {activeDataset.cleaning.validRowsKept}).
        </div>
      )}

      {isValidationPassed && activeDataset.isSyntheticDemo && (
        <div className="bg-[#0B1222] border border-amber-700/60 rounded-lg px-4 py-3 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="font-semibold text-amber-300">Empirical Calibration Guard:</span>{' '}
            Category B Synthetic Demonstration data is active. Genuine historical observations (Category A) have not yet been uploaded.
          </div>
          <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer text-amber-100">
            <input
              type="checkbox"
              checked={allowSyntheticTest}
              onChange={(e) => setAllowSyntheticTest(e.target.checked)}
              className="rounded border-amber-600 bg-slate-900 text-cyan-500"
            />
            <span>Allow Pipeline Test on Synthetic Demo</span>
          </label>
        </div>
      )}

      {calError && (
        <div className="bg-rose-950/30 border border-rose-700/60 rounded-lg px-4 py-3 text-xs text-rose-200">
          {calError}
        </div>
      )}

      {actionBanner && (
        <div className="bg-emerald-950/25 border border-emerald-700/50 rounded-lg px-4 py-3 text-xs text-emerald-200">
          {actionBanner}
        </div>
      )}

      {/* Model Specification & Training Window Controls */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 grid grid-cols-1 lg:grid-cols-2 gap-5 items-center">
        <div>
          <label
            htmlFor="seasonal-spec-select"
            className="block text-xs font-medium text-slate-300 mb-1.5"
          >
            Seasonal Baseline Specification (Estimated Strictly on Training Window)
          </label>
          <select
            id="seasonal-spec-select"
            value={seasonalSpec}
            onChange={(e) => setSeasonalSpec(e.target.value as SeasonalModelSpec)}
            className="w-full bg-[#060A14] border border-slate-700 rounded px-3 py-2 text-xs text-slate-100"
          >
            <option value="auto-fourier">
              Auto Fourier (24h Diurnal + 12h + Weekly 168h when span ≥ 6 days)
            </option>
            <option value="daily-24h">
              Single Diurnal Harmonic: m(t) = L + A sin(2πt/24 + φ)
            </option>
            <option value="daily-extended-12h">
              Extended Diurnal Fourier: 24h + 12h Semi-Diurnal Harmonics
            </option>
            <option value="daily-weekly-168h">
              Multi-Scale Fourier: 24h + 12h + 168h Weekly Harmonics
            </option>
          </select>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex-1">
            <div className="flex items-center justify-between text-xs text-slate-300 mb-1.5">
              <span>Chronological Training Window (Zero Future Leakage)</span>
              <span className="font-mono text-cyan-300 tabular-nums">
                {Math.round(trainFraction * 100)}% (
                {Math.max(20, Math.floor(activeDataset.records.length * trainFraction)).toLocaleString()} /{' '}
                {activeDataset.records.length.toLocaleString()} obs)
              </span>
            </div>
            <input
              type="range"
              aria-label="Chronological training window percentage"
              min={0.5}
              max={1.0}
              step={0.05}
              value={trainFraction}
              onChange={(e) => setTrainFraction(Number(e.target.value))}
              className="scientific-slider w-full"
            />
          </div>
        </div>
      </div>

      {!isMatchingDataset || !calibration ? (
        <div className="bg-[#0B1222] border border-slate-800 rounded-lg p-8 text-center">
          <p className="text-sm text-slate-300">
            {canCalibrate
              ? 'Click Estimate Parameters above to run joint Fourier baseline OLS and exact discrete OU Maximum Likelihood calibration on '
              : 'Satisfy the verification guard above before running calibration on '}
            <span className="font-mono text-cyan-300">{activeDataset.name}</span>.
          </p>
        </div>
      ) : (
        <>
          {/* Suitability Verdict Banner */}
          <div
            className={`rounded-lg border px-4 py-3 text-xs flex items-start gap-3 ${
              calibration.diagnostics.suitability.suitable
                ? 'bg-emerald-950/20 border-emerald-700/50 text-emerald-200'
                : 'bg-amber-950/30 border-amber-700/60 text-amber-200'
            }`}
          >
            {calibration.diagnostics.suitability.suitable ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div>
              <div className="font-semibold">
                {calibration.diagnostics.suitability.verdictTitle}
              </div>
              <p className="mt-0.5 opacity-90 leading-relaxed">
                {calibration.diagnostics.suitability.verdictDetail}
              </p>
            </div>
          </div>

          {/* Primary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiMetricCard
              label="Estimated θ (Mean Reversion)"
              value={calibration.ou.theta.value.toFixed(4)}
              unit="h⁻¹"
              detail={
                calibration.ou.theta.ci95Lower !== null && calibration.ou.theta.ci95Upper !== null
                  ? `95% CI [${calibration.ou.theta.ci95Lower.toFixed(3)}, ${calibration.ou.theta.ci95Upper.toFixed(3)}]`
                  : 'Boundary / SE unavailable'
              }
              tone="cyan"
            />
            <KpiMetricCard
              label="Estimated μ (Long-Run Mean)"
              value={calibration.ou.mu.value.toFixed(4)}
              unit={activeDataset.unit}
              detail={
                calibration.ou.mu.standardError !== null
                  ? `SE = ±${calibration.ou.mu.standardError.toFixed(4)} · 95% CI [${calibration.ou.mu.ci95Lower?.toFixed(3)}, ${calibration.ou.mu.ci95Upper?.toFixed(3)}]`
                  : 'Profile limit mean'
              }
            />
            <KpiMetricCard
              label="Estimated σ (Diffusion Volatility)"
              value={calibration.ou.sigma.value.toFixed(4)}
              unit={`${activeDataset.unit}/√h`}
              detail={
                calibration.ou.sigma.ci95Lower !== null && calibration.ou.sigma.ci95Upper !== null
                  ? `95% CI [${calibration.ou.sigma.ci95Lower.toFixed(3)}, ${calibration.ou.sigma.ci95Upper.toFixed(3)}]`
                  : 'Brownian-limit scaling'
              }
              tone="amber"
            />
            <KpiMetricCard
              label="MLE Log-Likelihood / Half-Life"
              value={calibration.diagnostics.logLikelihood.toFixed(1)}
              detail={`Half-life: ${calibration.diagnostics.halfLifeHours?.toFixed(2) ?? '∞'} h · N = ${calibration.diagnostics.sampleSize}`}
              tone="emerald"
            />
          </div>

          {/* Visualization 1 & 2: Historical vs Seasonal + Residual Time Series */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ChartPanel
              title="1. Historical Demand D(t) vs. Estimated Seasonal Baseline m(t)"
              subtitle={calibration.seasonal.equationSummary}
              rightMeta={`Seasonal R² = ${(calibration.seasonal.rSquared * 100).toFixed(1)}% · RMSE = ${calibration.seasonal.rmse.toFixed(3)} ${activeDataset.unit}`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={calibration.seriesPreview}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      dataKey="timeHours"
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v) => `${v}h`}
                    />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={54} />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <Line
                      type="monotone"
                      dataKey="actualDemand"
                      name={`Observed D(t) (${activeDataset.unit})`}
                      stroke="#38BDF8"
                      strokeWidth={1.6}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="seasonalBaseline"
                      name={`Seasonal m(t) (${activeDataset.unit})`}
                      stroke="#F59E0B"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title="2. Residual Demand Process X(t) = D(t) − m(t)"
              subtitle="Mean-reverting stochastic deviations constructed from training observations"
              rightMeta={`DF t = ${calibration.diagnostics.suitability.dickeyFullerStat.toFixed(2)} (5% crit ${calibration.diagnostics.suitability.dickeyFullerCrit5Pct.toFixed(2)})`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={calibration.seriesPreview}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      dataKey="timeHours"
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v) => `${v}h`}
                    />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={54} />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <ReferenceLine y={0} stroke="#475569" />
                    <ReferenceLine
                      y={calibration.ou.mu.value}
                      stroke="#10B981"
                      strokeDasharray="4 3"
                    />
                    <Line
                      type="monotone"
                      dataKey="residualDemand"
                      name={`Residual X(t) (${activeDataset.unit})`}
                      stroke="#22D3EE"
                      strokeWidth={1.7}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* Visualization 3 & 4: Estimated OU Process + Historical vs Fitted Residuals */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ChartPanel
              title="3. Estimated OU Conditional Trajectory & 95% Transition Band"
              subtitle="One-step conditional OU expectation E[X(t)|X(t−Δt)] ± 1.96σ_cond vs. realized X(t)"
              rightMeta={`θ = ${calibration.ou.theta.value.toFixed(4)} h⁻¹`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={calibration.seriesPreview}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      dataKey="timeHours"
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v) => `${v}h`}
                    />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={54} />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <Area
                      type="monotone"
                      dataKey="ouBandUpper"
                      name="OU +95% Bound"
                      stroke="none"
                      fill="#06B6D4"
                      fillOpacity={0.14}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="ouBandLower"
                      name="OU −95% Bound"
                      stroke="none"
                      fill="#0B1222"
                      fillOpacity={0.85}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="ouFittedResidual"
                      name="Fitted E[X(t)|X(t−Δt)]"
                      stroke="#F59E0B"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="residualDemand"
                      name="Observed X(t)"
                      stroke="#38BDF8"
                      strokeWidth={1.3}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title="4. Historical vs. Fitted OU Residuals & MLE Profile"
              subtitle="Comparison of observed X(t) against conditional OU predictions E[X(t)|X(t−Δt)]"
              rightMeta={`AR(1) R² = ${(calibration.diagnostics.rSquaredAR1 * 100).toFixed(1)}%`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      type="number"
                      dataKey="fittedX"
                      name="Fitted OU E[X(t)]"
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                    />
                    <YAxis
                      type="number"
                      dataKey="observedX"
                      name="Observed X(t)"
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      width={54}
                    />
                    <Tooltip
                      contentStyle={RECHARTS_TOOLTIP_STYLE}
                      cursor={{ strokeDasharray: '3 3' }}
                    />
                    <ReferenceLine x={0} stroke="#334155" />
                    <ReferenceLine y={0} stroke="#334155" />
                    <Scatter
                      name="Residual Pairs (Fitted vs Observed)"
                      data={scatterFittedVsObserved}
                      fill="#22D3EE"
                      fillOpacity={0.7}
                      isAnimationActive={false}
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* Visualization 5 & 6: Innovation Distribution + ACF Comparison */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ChartPanel
              title="5. Standardized Innovation Distribution vs. Theoretical N(0, 1)"
              subtitle="Histogram density of standardized OU innovations Z_t = ε_t / σ_cond against Gaussian PDF"
              rightMeta={`JB = ${calibration.diagnostics.jarqueBeraStat.toFixed(2)} · Skew = ${calibration.diagnostics.residualSkewness.toFixed(2)}`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={calibration.innovationHistogram}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      dataKey="binLabel"
                      stroke="#64748B"
                      tick={{ fontSize: 10, fill: '#94A3B8' }}
                    />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <Bar
                      dataKey="empiricalDensity"
                      name="Empirical Density"
                      fill="#06B6D4"
                      fillOpacity={0.65}
                      radius={[2, 2, 0, 0]}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="normalDensity"
                      name="N(0,1) Theoretical"
                      stroke="#F59E0B"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title="6. Residual & Innovation Autocorrelation (Lags 1–12)"
              subtitle="Raw X(t) autocorrelation decay vs. theoretical exp(−θkΔt) and innovation white-noise ACF"
              rightMeta={`Lag-1 ε_t = ${calibration.diagnostics.lag1Autocorrelation.toFixed(3)}`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={calibration.acfComparison}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="lag" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                    <YAxis
                      domain={[-1, 1]}
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      width={44}
                    />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <ReferenceLine y={0} stroke="#475569" />
                    <ReferenceLine
                      y={2 / Math.sqrt(calibration.diagnostics.sampleSize)}
                      stroke="#F59E0B"
                      strokeDasharray="3 3"
                    />
                    <ReferenceLine
                      y={-2 / Math.sqrt(calibration.diagnostics.sampleSize)}
                      stroke="#F59E0B"
                      strokeDasharray="3 3"
                    />
                    <Bar
                      dataKey="innovationAcf"
                      name="Innovation ε_t ACF"
                      fill="#06B6D4"
                      radius={[2, 2, 0, 0]}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="sampleResidualAcf"
                      name="Residual X(t) ACF"
                      stroke="#38BDF8"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="theoreticalOuAcf"
                      name="Theoretical OU exp(−θkΔt)"
                      stroke="#10B981"
                      strokeDasharray="4 3"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* Profile Log-Likelihood + Parameter Summary Table (Viz 7) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
              <h3 className="text-sm font-semibold text-slate-100 mb-1">
                7. Parameter Estimation Summary (Calibrated vs. Manual Simulator)
              </h3>
              <p className="text-xs text-slate-400 mb-4">
                Clear provenance separation between empirically estimated MLE parameters (with Fisher SEs & 95% CIs) and active manual simulator values.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-3 text-left font-sans font-medium">Parameter</th>
                      <th className="py-2 pr-3 font-medium text-cyan-300">Calibrated MLE</th>
                      <th className="py-2 pr-3 font-medium">Std Error / CI</th>
                      <th className="py-2 font-medium text-slate-300">Manual Active</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    <tr>
                      <td className="py-2 pr-3 text-left font-sans text-slate-200">
                        Baseline L ({activeDataset.unit})
                      </td>
                      <td className="py-2 pr-3 text-cyan-300">{calibration.seasonal.L.toFixed(4)}</td>
                      <td className="py-2 pr-3 text-slate-400">Joint OLS</td>
                      <td className="py-2 text-slate-300">{params.averageDemand.toFixed(4)}</td>
                    </tr>
                    <tr>
                      <td className="py-2 pr-3 text-left font-sans text-slate-200">
                        24h Amplitude A ({activeDataset.unit})
                      </td>
                      <td className="py-2 pr-3 text-cyan-300">{calibration.seasonal.A.toFixed(4)}</td>
                      <td className="py-2 pr-3 text-slate-400">Joint OLS</td>
                      <td className="py-2 text-slate-300">{params.seasonalAmplitude.toFixed(4)}</td>
                    </tr>
                    <tr>
                      <td className="py-2 pr-3 text-left font-sans text-slate-200">24h Phase φ (rad)</td>
                      <td className="py-2 pr-3 text-cyan-300">{calibration.seasonal.phi.toFixed(4)}</td>
                      <td className="py-2 pr-3 text-slate-400">Joint OLS</td>
                      <td className="py-2 text-slate-300">{params.seasonalPhase.toFixed(4)}</td>
                    </tr>
                    {calibration.seasonal.additionalHarmonics.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-3 text-left font-sans text-slate-200">
                          {h.label} ({activeDataset.unit})
                        </td>
                        <td className="py-2 pr-3 text-cyan-300">{h.amplitude.toFixed(4)}</td>
                        <td className="py-2 pr-3 text-slate-400">φ = {h.phaseRadians.toFixed(3)}</td>
                        <td className="py-2 text-slate-300">
                          {(
                            params.additionalHarmonics.find((p) => p.periodHours === h.periodHours)
                              ?.amplitude ?? 0
                          ).toFixed(4)}
                        </td>
                      </tr>
                    ))}
                    <tr>
                      <td className="py-2 pr-3 text-left font-sans text-slate-200">
                        Mean Reversion θ (h⁻¹)
                      </td>
                      <td className="py-2 pr-3 text-cyan-300">{calibration.ou.theta.value.toFixed(4)}</td>
                      <td className="py-2 pr-3 text-slate-400">
                        {calibration.ou.theta.standardError !== null
                          ? `±${calibration.ou.theta.standardError.toFixed(4)}`
                          : 'Boundary'}
                      </td>
                      <td className="py-2 text-slate-300">{params.theta.toFixed(4)}</td>
                    </tr>
                    <tr>
                      <td className="py-2 pr-3 text-left font-sans text-slate-200">
                        Long-Run Mean μ ({activeDataset.unit})
                      </td>
                      <td className="py-2 pr-3 text-cyan-300">{calibration.ou.mu.value.toFixed(4)}</td>
                      <td className="py-2 pr-3 text-slate-400">
                        {calibration.ou.mu.standardError !== null
                          ? `±${calibration.ou.mu.standardError.toFixed(4)}`
                          : '—'}
                      </td>
                      <td className="py-2 text-slate-300">{params.mu.toFixed(4)}</td>
                    </tr>
                    <tr>
                      <td className="py-2 pr-3 text-left font-sans text-slate-200">
                        Volatility σ ({activeDataset.unit}/√h)
                      </td>
                      <td className="py-2 pr-3 text-cyan-300">{calibration.ou.sigma.value.toFixed(4)}</td>
                      <td className="py-2 pr-3 text-slate-400">
                        {calibration.ou.sigma.standardError !== null
                          ? `±${calibration.ou.sigma.standardError.toFixed(4)}`
                          : '—'}
                      </td>
                      <td className="py-2 text-slate-300">{params.sigma.toFixed(4)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <ChartPanel
              title="Exact OU Profile Log-Likelihood ℓ(θ)"
              subtitle="Conditional Gaussian log-likelihood maximized over θ ≥ 0 (θ → 0 handled via Taylor expansion)"
              rightMeta={`AIC = ${calibration.diagnostics.aic.toFixed(1)} · BIC = ${calibration.diagnostics.bic.toFixed(1)}`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={calibration.profileLikelihood}
                    margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis
                      dataKey="theta"
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      tickFormatter={(v) => `${Number(v).toFixed(2)}`}
                    />
                    <YAxis
                      stroke="#64748B"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      width={56}
                      domain={['auto', 'auto']}
                    />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <ReferenceLine
                      x={Number(calibration.ou.theta.value.toFixed(4))}
                      stroke="#10B981"
                      strokeDasharray="4 3"
                    />
                    <Line
                      type="monotone"
                      dataKey="logLikelihood"
                      name="Profile ℓ(θ)"
                      stroke="#3B82F6"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* Diagnostics Detail Matrix */}
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-3">
              Statistical & Mean-Reversion Diagnostics
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-4 text-xs mb-4 font-mono tabular-nums">
              <div>
                <div className="text-slate-400 font-sans">AR(1) Slope β</div>
                <div className="text-slate-100 mt-1">{calibration.diagnostics.betaHat.toFixed(4)}</div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Dickey-Fuller t</div>
                <div
                  className={`mt-1 ${
                    calibration.diagnostics.suitability.rejectsUnitRoot5Pct
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {calibration.diagnostics.suitability.dickeyFullerStat.toFixed(3)}
                </div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Residual X(t) Std</div>
                <div className="text-slate-100 mt-1">
                  {calibration.diagnostics.residualSeriesStd.toFixed(4)}
                </div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Innovation Mean</div>
                <div className="text-slate-100 mt-1">
                  {calibration.diagnostics.residualMean.toFixed(4)}
                </div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Innovation Std</div>
                <div className="text-slate-100 mt-1">
                  {calibration.diagnostics.residualStd.toFixed(4)}
                </div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Skewness</div>
                <div className="text-slate-100 mt-1">
                  {calibration.diagnostics.residualSkewness.toFixed(3)}
                </div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Excess Kurtosis</div>
                <div className="text-slate-100 mt-1">
                  {calibration.diagnostics.residualExcessKurtosis.toFixed(3)}
                </div>
              </div>
              <div>
                <div className="text-slate-400 font-sans">Jarque-Bera</div>
                <div className="text-slate-100 mt-1">
                  {calibration.diagnostics.jarqueBeraStat.toFixed(2)}
                </div>
              </div>
            </div>
            <div className="border-t border-slate-800 pt-3 space-y-1 text-xs text-slate-300">
              {calibration.notes.map((n, idx) => (
                <p key={idx}>• {n}</p>
              ))}
            </div>
          </div>

          {/* Section 8: Automatic Research Calibration Report */}
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  8. Automatic Calibration Research Report
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Reproducible technical documentation covering dataset metadata, Fourier & exact OU equations, MLE diagnostics, and limitations.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(
                    `Calibration_Report_${calibration.datasetName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.md`,
                    calibration.reportMarkdown,
                    'text/markdown;charset=utf-8;'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span>Download Calibration Report (.md)</span>
              </button>
            </div>
            <pre className="bg-[#060A14] border border-slate-800 rounded p-4 text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-96">
              {calibration.reportMarkdown}
            </pre>
          </div>
        </>
      )}
    </div>
  );
};
