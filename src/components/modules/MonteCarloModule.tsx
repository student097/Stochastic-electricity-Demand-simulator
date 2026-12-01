import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw, Loader2 } from 'lucide-react';
import { ModelParameters, SimulationResult } from '../../engine/types';
import {
  ChartPanel,
  FilteredTooltipContent,
  KpiMetricCard,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
} from '../ScientificUI';

interface MonteCarloModuleProps {
  simulation: SimulationResult;
  params: ModelParameters;
  isSimulating: boolean;
  onRunWithPathCount: (paths: number, newSeed?: number) => void;
}

export const MonteCarloModule: React.FC<MonteCarloModuleProps> = React.memo(({
  simulation,
  params,
  isSimulating,
  onRunWithPathCount,
}) => {
  const actualPathCount = simulation.terminalValues.length;
  const [customDraft, setCustomDraft] = useState<string>(String(actualPathCount));
  const [customError, setCustomError] = useState<string | null>(null);
  const [visiblePathsCount, setVisiblePathsCount] = useState<number>(12);
  const [histMode, setHistMode] = useState<'terminal' | 'peak'>('terminal');

  useEffect(() => {
    setCustomDraft(String(actualPathCount));
    setCustomError(null);
  }, [actualPathCount]);

  const validateCustomDraft = (raw: string): { valid: boolean; value: number; error: string | null } => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: false, value: 0, error: 'Enter an integer path count between 10 and 25,000.' };
    }
    const num = Number(trimmed);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      return { valid: false, value: 0, error: 'Path count must be a whole integer (10–25,000).' };
    }
    if (num < 10 || num > 25000) {
      return { valid: false, value: num, error: 'Custom path count must be between 10 and 25,000.' };
    }
    return { valid: true, value: num, error: null };
  };

  const handleCustomDraftChange = (val: string) => {
    setCustomDraft(val);
    const check = validateCustomDraft(val);
    setCustomError(check.error);
  };

  const handleRunCustom = () => {
    const check = validateCustomDraft(customDraft);
    if (!check.valid) {
      setCustomError(check.error);
      return;
    }
    setCustomError(null);
    onRunWithPathCount(check.value);
  };

  const simParams = simulation.parameters;
  const { timeSteps, summary, terminalHistogram, peakHistogram } = simulation;

  const finalStep = timeSteps[timeSteps.length - 1];

  const fanChartData = useMemo(
    () =>
      timeSteps.map((ts) => ({
        timeHours: `${ts.timeHours}h`,
        clockLabel: ts.clockLabel,
        mean: Number(ts.mean.toFixed(2)),
        median: Number(ts.median.toFixed(2)),
        p05: Number(ts.p05.toFixed(2)),
        p10: Number(ts.p10.toFixed(2)),
        p25: Number(ts.p25.toFixed(2)),
        p75: Number(ts.p75.toFixed(2)),
        p90: Number(ts.p90.toFixed(2)),
        p95: Number(ts.p95.toFixed(2)),
        // Stacked interval bands for crisp fan chart
        base90: Number(ts.p05.toFixed(2)),
        span90: Number(Math.max(0, ts.p95 - ts.p05).toFixed(2)),
        base50: Number(ts.p25.toFixed(2)),
        span50: Number(Math.max(0, ts.p75 - ts.p25).toFixed(2)),
      })),
    [timeSteps]
  );

  const trajectoryOverlayData = useMemo(
    () =>
      timeSteps.map((ts) => {
        const row: Record<string, string | number> = {
          timeHours: `${ts.timeHours}h`,
          mean: Number(ts.mean.toFixed(2)),
        };
        const count = Math.min(visiblePathsCount, ts.samplePaths.length);
        for (let i = 0; i < count; i++) {
          row[`path_${i}`] = Number(ts.samplePaths[i].toFixed(2));
        }
        return row;
      }),
    [timeSteps, visiblePathsCount]
  );

  const activeHistogram = histMode === 'terminal' ? terminalHistogram : peakHistogram;

  return (
    <div>
      <SectionHeader
        title="Monte Carlo Simulator"
        subtitle="Ensemble stochastic path generator executing exact Ornstein-Uhlenbeck transitions across 1,000 to 25,000 trajectories."
        action={
          <button
            type="button"
            onClick={() => onRunWithPathCount(actualPathCount, simulation.parameters.seed + 1)}
            disabled={isSimulating}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
          >
            {isSimulating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Generating Paths...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Regenerate (Seed +1)</span>
              </>
            )}
          </button>
        }
      />

      {/* Path Count Controls */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 mb-6 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-300 mr-2">Scenario Preset:</span>
            {[1000, 5000, 10000].map((cnt) => (
              <button
                key={cnt}
                type="button"
                disabled={isSimulating}
                onClick={() => {
                  setCustomDraft(String(cnt));
                  setCustomError(null);
                  onRunWithPathCount(cnt);
                }}
                className={`px-3.5 py-1.5 text-xs font-mono rounded-md border transition-colors ${
                  actualPathCount === cnt
                    ? 'bg-cyan-500/15 border-cyan-500 text-cyan-300'
                    : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {cnt.toLocaleString()} paths
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="custom-mc-paths-input" className="text-xs text-slate-400">
              Custom Paths (10–25,000):
            </label>
            <input
              id="custom-mc-paths-input"
              type="text"
              inputMode="numeric"
              aria-label="Custom Monte Carlo path count"
              value={customDraft}
              onChange={(e) => handleCustomDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRunCustom();
              }}
              className={`w-28 bg-[#060A14] border rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums focus:outline-none ${
                customError ? 'border-rose-500' : 'border-slate-700 focus:border-cyan-500'
              }`}
            />
            <button
              type="button"
              disabled={isSimulating || Boolean(customError)}
              onClick={handleRunCustom}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-cyan-600/70 text-cyan-300 hover:bg-cyan-950/40 disabled:opacity-45 transition-colors"
            >
              Run Custom
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70 text-xs">
          <div className="font-mono text-slate-300 tabular-nums">
            Verified Generated Paths:{' '}
            <span className="text-cyan-300 font-semibold">{actualPathCount.toLocaleString()}</span>
            {' · '}Steps: {timeSteps.length - 1} (dt={simulation.parameters.timeStepHours}h)
            {' · '}Seed: {simulation.parameters.seed}
            {' · '}Compute: {summary.executionTimeMs}ms
          </div>
          {customError && (
            <div className="text-rose-400 font-medium" role="alert">
              {customError}
            </div>
          )}
        </div>
      </div>

      {/* Terminal Step Moments & Percentiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3 mb-6">
        <KpiMetricCard
          label="Terminal Mean"
          value={finalStep.mean.toFixed(2)}
          unit={simParams.unit}
          detail={`t = ${simParams.horizonHours}h`}
          tone="cyan"
        />
        <KpiMetricCard
          label="Median (P50)"
          value={finalStep.median.toFixed(2)}
          unit={simParams.unit}
          detail="50th pct"
        />
        <KpiMetricCard
          label="Std Deviation"
          value={finalStep.stdDev.toFixed(2)}
          unit={simParams.unit}
          detail={`Run ${summary.executionTimeMs}ms`}
        />
        <KpiMetricCard
          label="5th Percentile"
          value={finalStep.p05.toFixed(2)}
          unit={simParams.unit}
          detail="Lower 90% bound"
        />
        <KpiMetricCard
          label="25th Percentile"
          value={finalStep.p25.toFixed(2)}
          unit={simParams.unit}
          detail="Lower IQR"
        />
        <KpiMetricCard
          label="75th Percentile"
          value={finalStep.p75.toFixed(2)}
          unit={simParams.unit}
          detail="Upper IQR"
        />
        <KpiMetricCard
          label="95th Percentile"
          value={finalStep.p95.toFixed(2)}
          unit={simParams.unit}
          detail="Upper 90% bound"
          tone="amber"
        />
      </div>

      {/* Fan Chart & Multi-Path Trajectory Overlay */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        <ChartPanel
          title="Stochastic Fan Chart (90% & 50% Prediction Bands)"
          subtitle="Shaded quantile bands [P05–P95] and [P25–P75] around expected demand E[D(t)] and median"
          rightMeta={`${actualPathCount.toLocaleString()} paths`}
        >
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={fanChartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeHours" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <ReferenceLine y={simParams.capacityThreshold} stroke="#F43F5E" strokeDasharray="4 4" />
                <Area type="monotone" dataKey="base90" stackId="f90" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area
                  type="monotone"
                  dataKey="span90"
                  stackId="f90"
                  name="5th–95th Band"
                  stroke="none"
                  fill="#06B6D4"
                  fillOpacity={0.14}
                  isAnimationActive={false}
                />
                <Area type="monotone" dataKey="base50" stackId="f50" stroke="none" fill="transparent" isAnimationActive={false} />
                <Area
                  type="monotone"
                  dataKey="span50"
                  stackId="f50"
                  name="25th–75th IQR Band"
                  stroke="none"
                  fill="#3B82F6"
                  fillOpacity={0.22}
                  isAnimationActive={false}
                />
                <Line type="monotone" dataKey="p95" name="P95" stroke="#22D3EE" strokeWidth={1} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="p05" name="P05" stroke="#22D3EE" strokeWidth={1} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="mean" name="Expected E[D(t)]" stroke="#F8FAFC" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="median" name="Median P50" stroke="#60A5FA" strokeWidth={1.5} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="Simulated Scenario Trajectories"
          subtitle="Individual sample realizations overlaid with ensemble mean"
          rightMeta={
            <select
              value={visiblePathsCount}
              onChange={(e) => setVisiblePathsCount(Number(e.target.value))}
              className="bg-[#060A14] border border-slate-700 rounded px-2 py-1 text-xs text-slate-200"
            >
              <option value={6}>Show 6 paths</option>
              <option value={12}>Show 12 paths</option>
              <option value={20}>Show 20 paths</option>
            </select>
          }
        >
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trajectoryOverlayData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeHours" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <ReferenceLine y={simParams.capacityThreshold} stroke="#F43F5E" strokeDasharray="4 4" />
                {Array.from({ length: visiblePathsCount }).map((_, idx) => (
                  <Line
                    key={idx}
                    type="monotone"
                    dataKey={`path_${idx}`}
                    name={`Path ${idx + 1}`}
                    stroke={idx % 2 === 0 ? '#06B6D4' : '#3B82F6'}
                    strokeOpacity={0.28}
                    strokeWidth={1.1}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
                <Line
                  type="monotone"
                  dataKey="mean"
                  name="Ensemble Mean"
                  stroke="#F8FAFC"
                  strokeWidth={2.4}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>
      </div>

      {/* Distribution Histogram & Hourly Quantile Table */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <ChartPanel
          title={
            histMode === 'terminal'
              ? `Terminal Demand Histogram D(${simParams.horizonHours}h)`
              : 'Horizon Peak Demand Histogram max_t D(t)'
          }
          subtitle={`Empirical distribution across all ${actualPathCount.toLocaleString()} simulated paths`}
          rightMeta={
            <div className="flex items-center gap-1 bg-[#060A14] p-0.5 rounded border border-slate-800">
              <button
                type="button"
                onClick={() => setHistMode('terminal')}
                className={`px-2.5 py-1 rounded text-xs ${
                  histMode === 'terminal' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Terminal D(T)
              </button>
              <button
                type="button"
                onClick={() => setHistMode('peak')}
                className={`px-2.5 py-1 rounded text-xs ${
                  histMode === 'peak' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Peak max D(t)
              </button>
            </div>
          }
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={activeHistogram} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="binLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={16} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Bar
                  dataKey="count"
                  name="Simulated Paths"
                  fill={histMode === 'terminal' ? '#06B6D4' : '#3B82F6'}
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-1">
            Stepwise Quantile Schedule
          </h3>
          <p className="text-xs text-slate-400 mb-3">
            Mean, median, standard deviation, and 5th/25th/75th/95th percentiles along the horizon
          </p>
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-xs text-right font-mono tabular-nums">
              <thead className="sticky top-0 bg-[#0B1222] border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3 text-left font-medium">Time</th>
                  <th className="py-2 pr-3 font-medium">Mean</th>
                  <th className="py-2 pr-3 font-medium">P05</th>
                  <th className="py-2 pr-3 font-medium">P25</th>
                  <th className="py-2 pr-3 font-medium">P50</th>
                  <th className="py-2 pr-3 font-medium">P75</th>
                  <th className="py-2 font-medium">P95</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {timeSteps
                  .filter((_, idx) => idx % Math.max(1, Math.floor(timeSteps.length / 24)) === 0 || idx === timeSteps.length - 1)
                  .map((ts) => (
                    <tr key={ts.step} className="hover:bg-slate-800/30">
                      <td className="py-1.5 pr-3 text-left text-slate-300">{ts.clockLabel}</td>
                      <td className="py-1.5 pr-3 text-cyan-300">{ts.mean.toFixed(2)}</td>
                      <td className="py-1.5 pr-3 text-slate-400">{ts.p05.toFixed(2)}</td>
                      <td className="py-1.5 pr-3 text-slate-300">{ts.p25.toFixed(2)}</td>
                      <td className="py-1.5 pr-3 text-slate-100">{ts.median.toFixed(2)}</td>
                      <td className="py-1.5 pr-3 text-slate-300">{ts.p75.toFixed(2)}</td>
                      <td className="py-1.5 text-amber-300">{ts.p95.toFixed(2)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
});
