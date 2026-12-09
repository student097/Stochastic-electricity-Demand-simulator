import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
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
import {
  ActivityLogEntry,
  DatasetContainer,
  ModuleId,
  RiskMetrics,
  SimulationDiagnosticState,
  SimulationResult,
} from '../../engine/types';
import {
  ChartPanel,
  FilteredTooltipContent,
  KpiMetricCard,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
  SyntheticDemoBanner,
} from '../ScientificUI';

interface OverviewDashboardProps {
  simulation: SimulationResult;
  risk: RiskMetrics;
  activeDataset: DatasetContainer | null;
  activityLog: ActivityLogEntry[];
  simError?: string | null;
  diagnostic?: SimulationDiagnosticState;
  onNavigate: (module: ModuleId) => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = React.memo(({
  simulation,
  risk,
  activeDataset,
  activityLog,
  simError,
  diagnostic,
  onNavigate,
}) => {
  const { parameters: p, summary, timeSteps, terminalHistogram } = simulation;
  const actualPathCount = simulation.terminalValues.length;

  const historicalChartData = useMemo(() => {
    if (!activeDataset || activeDataset.records.length === 0) return [];
    const recs = activeDataset.records;
    const maxPts = 160;
    const stride = Math.max(1, Math.floor(recs.length / maxPts));
    const slice = [];
    for (let i = 0; i < recs.length; i += stride) {
      slice.push({
        label: recs[i].timestampIso.slice(5, 16).replace('T', ' '),
        demand: Number(recs[i].demand.toFixed(3)),
      });
    }
    return slice;
  }, [activeDataset]);

  const intervalChartData = useMemo(
    () =>
      timeSteps.map((ts) => ({
        timeHours: `${ts.timeHours}h`,
        clockLabel: ts.clockLabel,
        mean: Number(ts.mean.toFixed(2)),
        seasonal: Number(ts.seasonalMean.toFixed(2)),
        band90Base: Number(ts.p05.toFixed(2)),
        band90Range: Number(Math.max(0, ts.p95 - ts.p05).toFixed(2)),
        band50Base: Number(ts.p25.toFixed(2)),
        band50Range: Number(Math.max(0, ts.p75 - ts.p25).toFixed(2)),
        p05: Number(ts.p05.toFixed(2)),
        p25: Number(ts.p25.toFixed(2)),
        p75: Number(ts.p75.toFixed(2)),
        p95: Number(ts.p95.toFixed(2)),
      })),
    [timeSteps]
  );

  const samplePathData = useMemo(
    () =>
      timeSteps.map((ts) => {
        const row: Record<string, string | number> = {
          timeHours: `${ts.timeHours}h`,
          mean: Number(ts.mean.toFixed(2)),
        };
        for (let k = 0; k < Math.min(6, ts.samplePaths.length); k++) {
          row[`p${k}`] = Number(ts.samplePaths[k].toFixed(2));
        }
        return row;
      }),
    [timeSteps]
  );

  const datasetStatusValue = activeDataset
    ? activeDataset.isSyntheticDemo
      ? 'Cat B · Synthetic'
      : 'Cat A · Empirical'
    : 'Unloaded';

  const datasetDetail = activeDataset
    ? `${activeDataset.cleaning.validRowsKept.toLocaleString()} rows · ${activeDataset.unit}`
    : 'Upload CSV in Historical Data';

  const peakRiskTone =
    risk.riskLevel === 'Critical'
      ? 'rose'
      : risk.riskLevel === 'Elevated'
      ? 'amber'
      : risk.riskLevel === 'Moderate'
      ? 'cyan'
      : 'emerald';

  return (
    <div>
      <SectionHeader
        title="Overview Dashboard"
        subtitle="Real-time summary of active stochastic simulation trajectories, distributional moments, capacity risk posture, and historical dataset status."
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('model-configuration')}
              className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Configure Parameters
            </button>
            <button
              type="button"
              onClick={() => onNavigate('historical-data')}
              className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Manage Data
            </button>
          </div>
        }
      />

      {simError && (
        <div
          role="alert"
          className="mb-5 bg-rose-950/35 border border-rose-700/60 rounded-lg px-4 py-3 text-xs text-rose-200"
        >
          <span className="font-semibold text-rose-300">Simulation Execution Error:</span> {simError}
        </div>
      )}

      {activeDataset && <SyntheticDemoBanner dataset={activeDataset} />}

      {/* 6 Required KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 mb-6">
        <KpiMetricCard
          label="Total Simulation Scenarios"
          value={actualPathCount.toLocaleString()}
          unit="paths"
          detail={`${timeSteps.length - 1} steps · dt = ${p.timeStepHours}h · seed ${p.seed} · run #${diagnostic?.runCount ?? 1} (${simulation.timestampIso.slice(11, 19)} UTC)`}
          tone="cyan"
        />
        <KpiMetricCard
          label="Average Electricity Demand"
          value={summary.overallMean.toFixed(2)}
          unit={p.unit}
          detail={`Terminal mean ${summary.terminalMean.toFixed(2)} · L = ${p.averageDemand.toFixed(1)} ${p.unit}`}
        />
        <KpiMetricCard
          label="Maximum Simulated Demand"
          value={summary.maxSimulatedDemand.toFixed(2)}
          unit={p.unit}
          detail={`Expected peak ${summary.expectedMaxDemand.toFixed(2)} · P95 peak ${summary.peakDemandP95.toFixed(2)}`}
        />
        <KpiMetricCard
          label="Demand Volatility"
          value={summary.overallStdDev.toFixed(2)}
          unit={p.unit}
          detail={`OU sigma = ${p.sigma.toFixed(2)} · theta = ${p.theta.toFixed(3)} h^-1`}
        />
        <KpiMetricCard
          label="Horizon Exceedance Prob P(M > C)"
          value={`${(risk.peakExceedanceProbability * 100).toFixed(2)}%`}
          unit={`> ${p.capacityThreshold.toFixed(0)} ${p.unit}`}
          detail={`≥1 exceedance in horizon · ${actualPathCount.toLocaleString()} paths · Max step P(D_t>C) ${(risk.maxStepwiseExceedanceProb * 100).toFixed(1)}%`}
          tone={peakRiskTone}
        />
        <KpiMetricCard
          label="Current Dataset Status"
          value={datasetStatusValue}
          detail={datasetDetail}
          tone={activeDataset ? (activeDataset.isSyntheticDemo ? 'amber' : 'emerald') : 'default'}
        />
      </div>

      {/* Primary Charts Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        <ChartPanel
          title="Historical Demand Series"
          subtitle={
            activeDataset
              ? `${activeDataset.name} · ${activeDataset.cleaning.intervalConsistencyLabel}`
              : 'No empirical CSV uploaded yet'
          }
          rightMeta={activeDataset ? `${activeDataset.unit}` : undefined}
        >
          {activeDataset && historicalChartData.length > 0 ? (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={historicalChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="histGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis
                    dataKey="label"
                    stroke="#64748B"
                    tick={{ fontSize: 10, fill: '#94A3B8' }}
                    minTickGap={36}
                  />
                  <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                  <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                  <Area
                    type="monotone"
                    dataKey="demand"
                    name={`Observed (${activeDataset.unit})`}
                    stroke="#3B82F6"
                    strokeWidth={1.75}
                    fill="url(#histGrad)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-72 flex flex-col items-center justify-center border border-dashed border-slate-800 rounded-md text-center px-6">
              <p className="text-sm text-slate-300 font-medium">No historical CSV dataset loaded</p>
              <p className="text-xs text-slate-400 mt-1.5 max-w-sm">
                Upload a REWD-P or ENTSO-E CSV file (or load a clearly labelled synthetic demonstration dataset) in Historical Data to plot empirical observations here.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('historical-data')}
                className="mt-4 px-3.5 py-2 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-cyan-300 transition-colors"
              >
                Go to Historical Data
              </button>
            </div>
          )}
        </ChartPanel>

        <ChartPanel
          title="Future Simulated Demand Trajectories (Category C)"
          subtitle={`Representative simulated future scenarios alongside ensemble mean (${actualPathCount.toLocaleString()} paths)`}
          rightMeta={`Horizon ${p.horizonHours}h · ${p.unit}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={samplePathData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis
                  dataKey="timeHours"
                  stroke="#64748B"
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  minTickGap={24}
                />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <ReferenceLine
                  y={p.capacityThreshold}
                  stroke="#F43F5E"
                  strokeDasharray="4 4"
                  label={{
                    value: `Cap ${p.capacityThreshold}`,
                    fill: '#FDA4AF',
                    fontSize: 10,
                    position: 'insideTopRight',
                  }}
                />
                {[0, 1, 2, 3, 4, 5].map((idx) => (
                  <Line
                    key={idx}
                    type="monotone"
                    dataKey={`p${idx}`}
                    name={`Path ${idx + 1}`}
                    stroke="#38BDF8"
                    strokeOpacity={0.3}
                    strokeWidth={1.1}
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
                <Line
                  type="monotone"
                  dataKey="mean"
                  name="Expected E[D(t)]"
                  stroke="#06B6D4"
                  strokeWidth={2.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="Prediction Interval Envelope (50% & 90%)"
          subtitle="Quantile bands [P05–P95] and [P25–P75] around expected demand & seasonal baseline"
          rightMeta={`5% / 25% / 75% / 95%`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={intervalChartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis
                  dataKey="timeHours"
                  stroke="#64748B"
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  minTickGap={24}
                />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="band90Base"
                  stackId="pi90"
                  stroke="none"
                  fill="transparent"
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="band90Range"
                  stackId="pi90"
                  name="90% Interval Width"
                  stroke="none"
                  fill="#06B6D4"
                  fillOpacity={0.14}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="p95"
                  name="95th Percentile"
                  stroke="#22D3EE"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="p05"
                  name="5th Percentile"
                  stroke="#22D3EE"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="seasonal"
                  name="Seasonal Baseline m(t)"
                  stroke="#94A3B8"
                  strokeWidth={1.4}
                  strokeDasharray="5 3"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="mean"
                  name="Simulated Mean"
                  stroke="#3B82F6"
                  strokeWidth={2.2}
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="Terminal Demand Distribution"
          subtitle={`Empirical histogram of D(T) across ${actualPathCount.toLocaleString()} Monte Carlo paths at t = ${p.horizonHours}h`}
          rightMeta={`Mean ${summary.terminalMean.toFixed(1)} · Std ${summary.terminalStdDev.toFixed(1)}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={terminalHistogram} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis
                  dataKey="binLabel"
                  stroke="#64748B"
                  tick={{ fontSize: 10, fill: '#94A3B8' }}
                  minTickGap={18}
                />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Bar
                  dataKey="count"
                  name="Path Count"
                  fill="#06B6D4"
                  fillOpacity={0.85}
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>
      </div>

      {/* Bottom Row: Risk Summary & Recent Simulation Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-100">Risk Summary</h3>
            <button
              type="button"
              onClick={() => onNavigate('risk-analysis')}
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              Open Full Risk Analysis →
            </button>
          </div>
          <div className="divide-y divide-slate-800/80 text-xs">
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Active Simulation Ensemble (N / Seed)</span>
              <span className="font-mono tabular-nums text-cyan-300">
                {actualPathCount.toLocaleString()} paths · seed {p.seed}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Capacity Threshold (C)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {risk.capacityThreshold.toFixed(2)} {p.unit}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Horizon Exceedance P(M &gt; C) (≥1 step &gt; C)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {(risk.peakExceedanceProbability * 100).toFixed(2)}% ({risk.riskLevel})
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Max Individual Time-Step P(D_t &gt; C)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {(risk.maxStepwiseExceedanceProb * 100).toFixed(2)}% (mean {(risk.avgStepwiseExceedanceProb * 100).toFixed(2)}%)
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Expected Shortfall ES95 (M &gt; Q95)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {risk.demandRiskQuantiles.es95.toFixed(2)} {p.unit} (+{risk.demandRiskQuantiles.esTailExcess95.toFixed(2)} tail excess)
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Q95 / Q99 Peak Demand (Type-7)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {risk.quantiles.p95.toFixed(2)} / {risk.quantiles.p99.toFixed(2)} {p.unit}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-400">Expected Energy Above Capacity</span>
              <span className="font-mono tabular-nums text-amber-300">
                {risk.expectedEnergyAboveCapacityMWh.toFixed(3)} MWh
              </span>
            </div>
          </div>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-4">
            Recent Simulation & Research Activity
          </h3>
          <div className="divide-y divide-slate-800/80 max-h-60 overflow-y-auto">
            {activityLog.map((entry) => (
              <div key={entry.id} className="py-2.5 flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-slate-200">{entry.action}</span>
                  <span className="font-mono tabular-nums text-slate-500 shrink-0">
                    {entry.timestampIso.slice(11, 19)} UTC
                  </span>
                </div>
                <p className="text-xs text-slate-400">{entry.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});
