import React, { useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import {
  DatasetContainer,
  ModuleId,
  ValidationResult,
} from '../../engine/types';
import { runChronologicalValidation } from '../../engine/validation';
import {
  ChartPanel,
  EmptyDatasetNotice,
  FilteredTooltipContent,
  KpiMetricCard,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
  SyntheticDemoBanner,
} from '../ScientificUI';

interface ModelValidationModuleProps {
  activeDataset: DatasetContainer | null;
  validation: ValidationResult | null;
  onSetValidation: (res: ValidationResult) => void;
  onNavigate: (mod: ModuleId) => void;
}

export const ModelValidationModule: React.FC<ModelValidationModuleProps> = ({
  activeDataset,
  validation,
  onSetValidation,
  onNavigate,
}) => {
  const [forecastMode, setForecastMode] = useState<'one-step' | 'multi-step'>('one-step');
  const [valError, setValError] = useState<string | null>(null);

  const handleRunValidation = () => {
    if (!activeDataset) return;
    setValError(null);
    try {
      const res = runChronologicalValidation(activeDataset, {
        trainPct: 0.7,
        valPct: 0.15,
        forecastMode,
      });
      onSetValidation(res);
    } catch (err) {
      setValError(err instanceof Error ? err.message : 'Validation failed.');
    }
  };

  if (!activeDataset) {
    return (
      <div>
        <SectionHeader
          title="Model Validation (Out-of-Sample Chronological Split)"
          subtitle="Strict chronological Train (70%) / Validation (15%) / Test (15%) evaluation preventing future data leakage, benchmarked against a deterministic seasonal-only baseline."
        />
        <div className="mb-5 bg-amber-950/20 border border-amber-700/50 rounded-lg px-4 py-3 flex items-start gap-3 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-amber-300">Validation Status: NOT COMPLETED (Empirical Historical Data Unavailable).</span>{' '}
            Out-of-sample MAE, RMSE, prediction interval coverage, interval width, and residual autocorrelation cannot be computed without chronological historical observations. No artificial accuracy metrics are generated.
          </div>
        </div>
        <EmptyDatasetNotice
          title="No Dataset Available for Out-of-Sample Validation"
          description="Upload an empirical historical CSV/XLSX dataset (at least 48 chronological rows) in Historical Data to run zero-leakage 70% / 15% / 15% Train-Validation-Test diagnostics."
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  const isMatching = validation && validation.datasetId === activeDataset.id;

  const chartData = isMatching
    ? validation.testSeries.map((pt) => ({
        label: pt.timestampIso.slice(5, 16).replace('T', ' '),
        actual: Number(pt.actual.toFixed(2)),
        stochasticMean: Number(pt.stochasticMean.toFixed(2)),
        seasonalBaseline: Number(pt.seasonalBaseline.toFixed(2)),
        base90: Number(pt.p05.toFixed(2)),
        span90: Number(Math.max(0, pt.p95 - pt.p05).toFixed(2)),
      }))
    : [];

  const acfData = isMatching
    ? validation.metrics.residualAcf.map((pt) => ({
        lag: `Lag ${pt.lag}`,
        modelAcf: Number(pt.modelAcf.toFixed(4)),
        baselineAcf: Number(pt.baselineAcf.toFixed(4)),
      }))
    : [];

  const acfBound = isMatching
    ? Number((1.96 / Math.sqrt(Math.max(1, validation.testCount))).toFixed(3))
    : 0.2;

  return (
    <div>
      <SectionHeader
        title="Model Validation (Out-of-Sample Chronological Split)"
        subtitle="Strict chronological Train (70%) / Validation (15%) / Test (15%) evaluation preventing future data leakage, benchmarked against a deterministic seasonal baseline."
        action={
          <div className="flex items-center gap-2">
            <select
              aria-label="Validation forecast mode"
              value={forecastMode}
              onChange={(e) => setForecastMode(e.target.value as 'one-step' | 'multi-step')}
              className="bg-[#060A14] border border-slate-700 rounded-md px-3 py-2 text-xs text-slate-200"
            >
              <option value="one-step">1-Step-Ahead Conditional</option>
              <option value="multi-step">Multi-Step Horizon Forecast</option>
            </select>
            <button
              type="button"
              onClick={handleRunValidation}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Run Chronological Validation</span>
            </button>
          </div>
        }
      />

      <SyntheticDemoBanner dataset={activeDataset} />

      {valError && (
        <div className="mb-5 bg-rose-950/30 border border-rose-700/60 rounded-lg px-4 py-3 text-xs text-rose-200">
          {valError}
        </div>
      )}

      {!isMatching ? (
        <div className="bg-[#0B1222] border border-slate-800 rounded-lg p-8 text-center">
          <p className="text-sm text-slate-300">
            Click <span className="font-semibold text-cyan-300">Run Chronological Validation</span> to calibrate solely on the first 70% of{' '}
            <span className="font-mono">{activeDataset.name}</span>, verify on the middle 15% Validation window, and score zero-leakage accuracy on the final 15% held-out Test split.
          </p>
        </div>
      ) : (
        <>
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-4 mb-6 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
            <div>
              <div className="text-slate-400 font-sans">Training Split (70% · {validation.trainCount} pts)</div>
              <div className="text-slate-200 mt-1">{validation.trainRange}</div>
              <div className="text-slate-500 mt-0.5 font-sans">
                Sole source for L, A, φ, θ, μ, σ calibration (no future leakage)
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-sans">Validation Split (15% · {validation.valCount} pts)</div>
              <div className="text-slate-200 mt-1">{validation.valRange}</div>
              <div className="text-slate-400 mt-0.5">
                MAE {validation.validationSplitMetrics.maeModel.toFixed(3)} · RMSE {validation.validationSplitMetrics.rmseModel.toFixed(3)} · 90% Cov {validation.validationSplitMetrics.coverage90Pct.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-cyan-400 font-sans">Held-Out Test Split (15% · {validation.testCount} pts)</div>
              <div className="text-cyan-200 mt-1">{validation.testRange}</div>
              <div className="text-slate-400 mt-0.5">
                Mode: {validation.forecastMode === 'one-step' ? '1-Step Conditional' : 'Multi-Step Horizon'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4 mb-6">
            <KpiMetricCard
              label="Stochastic OU RMSE"
              value={validation.metrics.rmseModel.toFixed(3)}
              unit={activeDataset.unit}
              detail={`Baseline ${validation.metrics.rmseBaseline.toFixed(3)} (${validation.metrics.rmseImprovementPct >= 0 ? '+' : ''}${validation.metrics.rmseImprovementPct.toFixed(1)}%)`}
              tone="cyan"
            />
            <KpiMetricCard
              label="Stochastic OU MAE"
              value={validation.metrics.maeModel.toFixed(3)}
              unit={activeDataset.unit}
              detail={`Baseline ${validation.metrics.maeBaseline.toFixed(3)} (${validation.metrics.maeImprovementPct >= 0 ? '+' : ''}${validation.metrics.maeImprovementPct.toFixed(1)}%)`}
            />
            <KpiMetricCard
              label="90% PI Coverage"
              value={`${validation.metrics.coverage90Pct.toFixed(1)}%`}
              detail={`Target 90.0% · 50% PI: ${validation.metrics.coverage50Pct.toFixed(1)}%`}
              tone={Math.abs(validation.metrics.coverage90Pct - 90) <= 10 ? 'emerald' : 'amber'}
            />
            <KpiMetricCard
              label="Mean 90% PI Width"
              value={validation.metrics.meanPI90Width.toFixed(3)}
              unit={activeDataset.unit}
              detail={`${validation.metrics.normalizedPI90WidthPct.toFixed(1)}% of mean · 50% PI: ${validation.metrics.meanPI50Width.toFixed(2)}`}
            />
            <KpiMetricCard
              label="Residual Lag-1 ACF"
              value={validation.metrics.residualLag1Autocorr.toFixed(3)}
              detail={`Baseline Lag-1 ACF: ${validation.metrics.baselineLag1Autocorr.toFixed(3)} (95% CI ±${acfBound})`}
              tone={Math.abs(validation.metrics.residualLag1Autocorr) <= acfBound ? 'emerald' : 'amber'}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-6">
            <div className="xl:col-span-2">
              <ChartPanel
                title="Held-Out Test Set (15%): Actual vs. OU Stochastic Forecast & Seasonal Baseline"
                subtitle={`Out-of-sample evaluation with 90% empirical prediction interval [P05–P95] (${validation.forecastMode})`}
                rightMeta={activeDataset.unit}
              >
                <div className="h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 10, right: 14, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="label" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={28} />
                      <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                      <Tooltip content={<FilteredTooltipContent />} />
                      <Area type="monotone" dataKey="base90" stackId="v90" stroke="none" fill="transparent" isAnimationActive={false} />
                      <Area
                        type="monotone"
                        dataKey="span90"
                        stackId="v90"
                        name="90% Prediction Interval"
                        stroke="none"
                        fill="#06B6D4"
                        fillOpacity={0.16}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="seasonalBaseline"
                        name="Seasonal Baseline m(t)"
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="stochasticMean"
                        name="OU Conditional Mean"
                        stroke="#3B82F6"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="actual"
                        name="Observed Test Actual"
                        stroke="#F8FAFC"
                        strokeWidth={1.8}
                        dot={{ r: 1.5 }}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </ChartPanel>
            </div>

            <div>
              <ChartPanel
                title="Test Residual Autocorrelation (ACF)"
                subtitle="Lag 1–12 residual autocorrelation: OU Forecast Errors vs. Seasonal Baseline Errors"
                rightMeta={`95% White-Noise ±${acfBound}`}
              >
                <div className="h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={acfData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis dataKey="lag" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} />
                      <YAxis domain={[-1, 1]} stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} />
                      <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <ReferenceLine y={0} stroke="#475569" />
                      <ReferenceLine y={acfBound} stroke="#10B981" strokeDasharray="3 3" />
                      <ReferenceLine y={-acfBound} stroke="#10B981" strokeDasharray="3 3" />
                      <Bar dataKey="modelAcf" name="OU Model Residual ACF" fill="#06B6D4" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="baselineAcf" name="Seasonal Baseline Residual ACF" fill="#64748B" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartPanel>
            </div>
          </div>

          {/* Model vs. Baseline Comparison Table */}
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-3">
              Out-of-Sample Model Benchmark: Stochastic OU vs. Deterministic Seasonal Baseline
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4 text-left font-sans font-medium">Validation Metric (Held-Out 15% Test)</th>
                    <th className="py-2 pr-4 font-medium text-cyan-300">Stochastic OU + Seasonal</th>
                    <th className="py-2 pr-4 font-medium text-slate-300">Seasonal Baseline m(t)</th>
                    <th className="py-2 font-medium text-emerald-300">Diagnostic / Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Mean Absolute Error (MAE)</td>
                    <td className="py-2.5 pr-4 text-cyan-300">{validation.metrics.maeModel.toFixed(4)} {activeDataset.unit}</td>
                    <td className="py-2.5 pr-4">{validation.metrics.maeBaseline.toFixed(4)} {activeDataset.unit}</td>
                    <td className="py-2.5 text-emerald-300">
                      {validation.metrics.maeImprovementPct >= 0 ? '+' : ''}
                      {validation.metrics.maeImprovementPct.toFixed(2)}% improvement
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Root Mean Square Error (RMSE)</td>
                    <td className="py-2.5 pr-4 text-cyan-300">{validation.metrics.rmseModel.toFixed(4)} {activeDataset.unit}</td>
                    <td className="py-2.5 pr-4">{validation.metrics.rmseBaseline.toFixed(4)} {activeDataset.unit}</td>
                    <td className="py-2.5 text-emerald-300">
                      {validation.metrics.rmseImprovementPct >= 0 ? '+' : ''}
                      {validation.metrics.rmseImprovementPct.toFixed(2)}% improvement
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Mean Absolute Percentage Error (MAPE)</td>
                    <td className="py-2.5 pr-4">
                      {validation.metrics.mapeModel !== null ? `${validation.metrics.mapeModel.toFixed(2)}%` : 'N/A'}
                    </td>
                    <td className="py-2.5 pr-4">
                      {validation.metrics.mapeBaseline !== null ? `${validation.metrics.mapeBaseline.toFixed(2)}%` : 'N/A'}
                    </td>
                    <td className="py-2.5 text-slate-400">
                      {validation.metrics.mapeValidCount} valid / {validation.metrics.mapeExcludedCount} zero-excluded
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">90% / 50% Prediction Interval Coverage</td>
                    <td className="py-2.5 pr-4 text-cyan-300">
                      {validation.metrics.coverage90Pct.toFixed(1)}% / {validation.metrics.coverage50Pct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-4 text-slate-500">N/A (Deterministic)</td>
                    <td className="py-2.5 text-slate-300">Nominal target 90.0% / 50.0%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Mean 90% / 50% Interval Width</td>
                    <td className="py-2.5 pr-4">
                      {validation.metrics.meanPI90Width.toFixed(3)} / {validation.metrics.meanPI50Width.toFixed(3)} {activeDataset.unit}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-500">0.000 (Point Forecast)</td>
                    <td className="py-2.5 text-slate-300">
                      {validation.metrics.normalizedPI90WidthPct.toFixed(2)}% of mean load
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Lag-1 Residual Autocorrelation ρ₁(e)</td>
                    <td className="py-2.5 pr-4 text-cyan-300">{validation.metrics.residualLag1Autocorr.toFixed(4)}</td>
                    <td className="py-2.5 pr-4">{validation.metrics.baselineLag1Autocorr.toFixed(4)}</td>
                    <td className="py-2.5 text-slate-300">
                      {Math.abs(validation.metrics.residualLag1Autocorr) <= acfBound
                        ? 'Whitened (within 95% band)'
                        : 'Residual persistence remains'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
