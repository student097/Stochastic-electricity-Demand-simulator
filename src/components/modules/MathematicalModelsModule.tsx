import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalibrationResult, ModelParameters, SimulationResult } from '../../engine/types';
import { computeExactOUCoefficients } from '../../engine/stochastic';
import { ChartPanel, RECHARTS_TOOLTIP_STYLE, SectionHeader } from '../ScientificUI';

interface MathematicalModelsModuleProps {
  simulation: SimulationResult;
  params: ModelParameters;
  calibration: CalibrationResult | null;
}

export const MathematicalModelsModule: React.FC<MathematicalModelsModuleProps> = ({
  simulation,
  params,
  calibration,
}) => {
  const [testTheta, setTestTheta] = useState<number>(params.theta);
  const [inspectDt, setInspectDt] = useState<number>(params.timeStepHours);

  const exactCoeff = useMemo(
    () => computeExactOUCoefficients(testTheta, params.sigma, inspectDt),
    [testTheta, params.sigma, inspectDt]
  );

  const samplePathData = useMemo(
    () =>
      simulation.brownianSamplePath.map((pt) => ({
        timeHours: `${pt.timeHours}h`,
        w: Number(pt.w.toFixed(4)),
        x: Number(pt.x.toFixed(3)),
        m: Number(pt.m.toFixed(3)),
        d: Number(pt.d.toFixed(3)),
      })),
    [simulation.brownianSamplePath]
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Mathematical Models & Exact OU Discretization"
        subtitle="Continuous-time SDEs, closed-form Ornstein-Uhlenbeck transition kernels, joint Fourier seasonality, and exact Gaussian Maximum Likelihood Equations."
      />

      {/* Core Equations Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-cyan-400">
            Model A · Standard Brownian Motion
          </div>
          <div className="mt-3 p-3.5 bg-[#060A14] border border-slate-800 rounded font-mono text-sm text-slate-100">
            W(t + Δt) = W(t) + √(Δt) · Z, &nbsp;&nbsp; Z ~ N(0, 1)
          </div>
          <p className="mt-3 text-xs text-slate-400 leading-relaxed">
            Continuous-time Wiener process with independent stationary Gaussian increments W(t+Δt) − W(t) ~ N(0, Δt) and W(0) = 0 almost surely. Sampled via deterministic Mulberry32 PRNG and Box-Muller transform.
          </p>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-cyan-400">
            Model B · Ornstein-Uhlenbeck Process (Exact Discretization)
          </div>
          <div className="mt-3 p-3.5 bg-[#060A14] border border-slate-800 rounded font-mono text-xs sm:text-sm text-slate-100 space-y-1.5">
            <div>dX(t) = θ(μ − X(t)) dt + σ dW(t)</div>
            <div className="text-cyan-300">
              X(t+Δt) = μ + (X(t)−μ)e^(−θΔt) + σ√((1−e^(−2θΔt))/(2θ)) Z
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-400 leading-relaxed">
            When θ·Δt &lt; 10⁻⁶, a 3rd-order Taylor expansion evaluates (1−e^(−2θΔt))/(2θ) ≈ Δt(1 − θΔt + ⅔(θΔt)² − ⅓(θΔt)³) so the model smoothly reduces to scaled Brownian motion without division-by-zero singularities.
          </p>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-cyan-400">
            Model C · Extended Fourier Seasonal Baseline
          </div>
          <div className="mt-3 p-3.5 bg-[#060A14] border border-slate-800 rounded font-mono text-sm text-slate-100">
            m(t) = L + A · sin(2πt / 24 + φ) + Σₖ Aₖ sin(2πt / Tₖ + φₖ)
          </div>
          <p className="mt-3 text-xs text-slate-400 leading-relaxed">
            Captures deterministic diurnal cycles with baseline L ({params.averageDemand.toFixed(2)} {params.unit}), amplitude A ({params.seasonalAmplitude.toFixed(2)} {params.unit}), and phase φ ({params.seasonalPhase.toFixed(3)} rad), jointly estimated via training-window OLS with semi-diurnal (12h) and weekly (168h) Fourier harmonics when supported.
          </p>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-cyan-400">
            Model D · Final Non-Negative Demand Model
          </div>
          <div className="mt-3 p-3.5 bg-[#060A14] border border-slate-800 rounded font-mono text-sm text-slate-100">
            D(t) = max(0, m(t) + X(t))
          </div>
          <p className="mt-3 text-xs text-slate-400 leading-relaxed">
            Combines deterministic seasonality m(t) with mean-reverting stochastic residual X(t) = D(t) − m(t), enforcing physical non-negativity. In the current run, {simulation.summary.zeroClippedPoints.toLocaleString()} of {simulation.summary.totalSimulatedPoints.toLocaleString()} simulated points ({(simulation.summary.zeroClippedRatio * 100).toFixed(3)}%) reached the zero boundary.
          </p>
        </div>
      </div>

      {/* Model E: Exact Discrete-Time Conditional MLE Specification */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div className="text-xs font-medium uppercase tracking-wider text-cyan-400">
            Model E · Exact Discrete-Time Gaussian Conditional MLE & Dimensional Consistency
          </div>
          <span className="text-xs font-mono text-slate-400">
            θ in h⁻¹ · μ in {params.unit} · σ in {params.unit}/√h
          </span>
        </div>
        <div className="p-3.5 bg-[#060A14] border border-slate-800 rounded font-mono text-xs sm:text-sm text-slate-100 space-y-1.5 overflow-x-auto">
          <div>
            ℓ(θ, μ, σ) = −½ Σᵢ [ ln(2π vᵢ(θ, σ)) + (Xᵢ₊₁ − μ − (Xᵢ − μ)e^(−θΔtᵢ))² / vᵢ(θ, σ) ]
          </div>
          <div className="text-cyan-300">
            vᵢ(θ, σ) = σ² · (1 − e^(−2θΔtᵢ)) / (2θ), &nbsp;&nbsp; Var[SE] ≈ diag((−∇²ℓ(θ̂, μ̂, σ̂))⁻¹)
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-400 leading-relaxed">
          Transition pairs (Xᵢ, Xᵢ₊₁, Δtᵢ) use Δtᵢ in hours strictly from the training window. Because θ enters linearly with Δtᵢ in exp(−θΔtᵢ) and σ scales with √((1−e^(−2θΔtᵢ))/(2θ)), calibrated parameters remain unit-consistent across 15-minute (Δt=0.25 h), 30-minute (Δt=0.5 h), and hourly (Δt=1.0 h) simulations.
        </p>

        {calibration && (
          <div className="mt-4 pt-4 border-t border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Last Empirical Calibration ({calibration.datasetName})</div>
              <div className="text-cyan-300 mt-1">
                θ̂ = {calibration.ou.theta.value.toFixed(4)} h⁻¹ · μ̂ = {calibration.ou.mu.value.toFixed(4)} {calibration.unit} · σ̂ = {calibration.ou.sigma.value.toFixed(4)} {calibration.unit}/√h
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Active Manual / Simulator Configuration</div>
              <div className="text-slate-100 mt-1">
                θ = {params.theta.toFixed(4)} h⁻¹ · μ = {params.mu.toFixed(4)} {params.unit} · σ = {params.sigma.toFixed(4)} {params.unit}/√h
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Suitability & Dickey-Fuller Check</div>
              <div className={`mt-1 ${calibration.diagnostics.suitability.suitable ? 'text-emerald-400' : 'text-amber-400'}`}>
                {calibration.diagnostics.suitability.suitable ? 'Stationary OU' : 'Non-Stationary / Unsuitable'} (t = {calibration.diagnostics.suitability.dickeyFullerStat.toFixed(2)})
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Theta -> 0 Limit & dt Unit-Consistency Diagnostic */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Exact Discretization Stability & Δt Consistency Inspector (θ → 0 Limit)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Verify exact OU transition decay e^(−θΔt) and conditional innovation std across θ → 0 and time steps Δt.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTestTheta(0)}
              className="px-3 py-1.5 text-xs font-mono rounded border border-slate-700 hover:border-cyan-500 text-slate-200"
            >
              θ = 0
            </button>
            <button
              type="button"
              onClick={() => setTestTheta(1e-7)}
              className="px-3 py-1.5 text-xs font-mono rounded border border-slate-700 hover:border-cyan-500 text-slate-200"
            >
              θ = 1e-7
            </button>
            <button
              type="button"
              onClick={() => setTestTheta(params.theta)}
              className="px-3 py-1.5 text-xs font-mono rounded border border-slate-700 hover:border-cyan-500 text-cyan-300"
            >
              Active θ ({params.theta})
            </button>
            <select
              aria-label="Inspect transition step dt"
              value={inspectDt}
              onChange={(e) => setInspectDt(Number(e.target.value))}
              className="bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-200"
            >
              <option value={0.25}>Δt = 0.25 h (15m)</option>
              <option value={0.5}>Δt = 0.50 h (30m)</option>
              <option value={1.0}>Δt = 1.00 h (60m)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Inspect θ (h⁻¹): <span className="font-mono text-cyan-300">{testTheta}</span>
            </label>
            <input
              type="range"
              min={0}
              max={2}
              step={0.01}
              value={Math.min(2, testTheta)}
              onChange={(e) => setTestTheta(Number(e.target.value))}
              className="scientific-slider"
            />
          </div>
          <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
            <div className="text-[11px] text-slate-400 uppercase">Decay e^(−θΔt)</div>
            <div className="text-base font-mono tabular-nums text-slate-100 mt-1">
              {exactCoeff.decay.toFixed(6)}
            </div>
          </div>
          <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
            <div className="text-[11px] text-slate-400 uppercase">Cond. Innovation Std</div>
            <div className="text-base font-mono tabular-nums text-cyan-300 mt-1">
              {exactCoeff.condStd.toFixed(4)} {params.unit}
            </div>
          </div>
          <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
            <div className="text-[11px] text-slate-400 uppercase">Half-Life ln(2)/θ</div>
            <div className="text-base font-mono tabular-nums text-slate-100 mt-1">
              {testTheta > 1e-6 ? `${(Math.log(2) / testTheta).toFixed(2)} h` : '∞ (Brownian Limit)'}
            </div>
          </div>
        </div>
      </div>

      {/* Live Path Decomposition Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <ChartPanel
          title="Sample Path Component Decomposition: m(t) vs D(t)"
          subtitle="Path #1 deterministic seasonal baseline m(t) and final constrained demand D(t) = max(0, m(t) + X(t))"
          rightMeta={`Seed ${params.seed}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={samplePathData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeHours" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Line
                  type="monotone"
                  dataKey="m"
                  name="Seasonal m(t)"
                  stroke="#94A3B8"
                  strokeDasharray="4 4"
                  strokeWidth={1.6}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="d"
                  name={`Final Demand D(t) (${params.unit})`}
                  stroke="#06B6D4"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="Driving Brownian Motion W(t) & OU Deviation X(t)"
          subtitle="Underlying Wiener trajectory W(t) driving the mean-reverting Ornstein-Uhlenbeck deviation X(t)"
          rightMeta={`θ=${params.theta} · σ=${params.sigma}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={samplePathData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="timeHours" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} minTickGap={24} />
                <YAxis yAxisId="left" stroke="#3B82F6" tick={{ fontSize: 11, fill: '#93C5FD' }} width={52} />
                <YAxis yAxisId="right" orientation="right" stroke="#F59E0B" tick={{ fontSize: 11, fill: '#FCD34D' }} width={44} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <ReferenceLine yAxisId="left" y={params.mu} stroke="#475569" strokeDasharray="3 3" />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="x"
                  name={`OU Deviation X(t) (${params.unit})`}
                  stroke="#3B82F6"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="w"
                  name="Brownian W(t)"
                  stroke="#F59E0B"
                  strokeWidth={1.4}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>
      </div>
    </div>
  );
};
