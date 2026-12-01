import React from 'react';
import { RotateCcw, Play } from 'lucide-react';
import { MeasurementUnit, ModelParameters } from '../../engine/types';
import { DEFAULT_PARAMETERS, validateParameters } from '../../engine/stochastic';
import { NumericInput, ParameterTooltip, SectionHeader } from '../ScientificUI';

interface ModelConfigurationModuleProps {
  params: ModelParameters;
  onChangeParams: (next: ModelParameters) => void;
  onRunSimulation: () => void;
  isSimulating: boolean;
}

export const ModelConfigurationModule: React.FC<ModelConfigurationModuleProps> = ({
  params,
  onChangeParams,
  onRunSimulation,
  isSimulating,
}) => {
  const validation = validateParameters(params);

  const updateField = <K extends keyof ModelParameters>(key: K, value: ModelParameters[K]) => {
    onChangeParams({ ...params, [key]: value });
  };

  const applyPreset = (preset: 'grid-mw' | 'residential-kw' | 'high-volatility') => {
    if (preset === 'grid-mw') {
      onChangeParams({ ...DEFAULT_PARAMETERS });
    } else if (preset === 'residential-kw') {
      onChangeParams({
        ...params,
        averageDemand: 2.65,
        initialDeviation: 0.2,
        sigma: 0.38,
        theta: 0.42,
        mu: 0.0,
        seasonalAmplitude: 1.15,
        seasonalPhase: -2.35,
        capacityThreshold: 4.5,
        unit: 'kW',
      });
    } else {
      onChangeParams({
        ...params,
        sigma: Number((params.sigma * 1.6).toFixed(2)),
        theta: Number(Math.max(0.05, params.theta * 0.65).toFixed(3)),
      });
    }
  };

  return (
    <div>
      <SectionHeader
        title="Model Configuration"
        subtitle="Configure deterministic seasonal parameters, Ornstein-Uhlenbeck stochastic dynamics, Monte Carlo path count, PRNG seed, and grid capacity thresholds."
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeParams({ ...DEFAULT_PARAMETERS })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>
            <button
              type="button"
              onClick={onRunSimulation}
              disabled={!validation.valid || isSimulating}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Apply & Simulate</span>
            </button>
          </div>
        }
      />

      {!validation.valid && (
        <div className="mb-6 bg-rose-950/30 border border-rose-700/60 rounded-lg p-4 text-xs text-rose-200 space-y-1">
          <div className="font-semibold text-rose-300">Parameter Validation Error</div>
          {validation.errors.map((err, i) => (
            <div key={i}>• {err}</div>
          ))}
        </div>
      )}

      {/* Quick Parameter Presets */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-4 mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-300">
          <span className="font-semibold text-slate-100">Illustrative Parameter Presets:</span>{' '}
          Quickly switch between grid-scale MW, residential kW, or elevated-volatility stress regimes.
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => applyPreset('grid-mw')}
            className="px-3 py-1.5 text-xs font-medium rounded border border-slate-700 hover:border-cyan-500 text-slate-200"
          >
            Regional Grid (MW)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('residential-kw')}
            className="px-3 py-1.5 text-xs font-medium rounded border border-slate-700 hover:border-cyan-500 text-slate-200"
          >
            Residential Feeder (kW)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('high-volatility')}
            className="px-3 py-1.5 text-xs font-medium rounded border border-slate-700 hover:border-amber-500 text-amber-200"
          >
            High Volatility Regime
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* Group 1: Seasonal & Baseline */}
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 space-y-5">
          <h3 className="text-sm font-semibold text-slate-100 border-b border-slate-800 pb-2.5">
            Seasonal Baseline m(t)
          </h3>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Average Demand (L)
                <ParameterTooltip text="Long-term diurnal baseline level L in m(t) = L + A·sin(2πt/24 + φ). Represents average load across a full 24-hour cycle." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.averageDemand} {params.unit}
              </span>
            </div>
            <NumericInput
              value={params.averageDemand}
              min={0.01}
              ariaLabel="Average electricity demand L"
              onChangeValue={(v) => updateField('averageDemand', v)}
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Seasonal Amplitude (A)
                <ParameterTooltip text="Half peak-to-trough swing of the 24-hour diurnal electricity demand cycle. Peak seasonal load is L + A." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.seasonalAmplitude} {params.unit}
              </span>
            </div>
            <NumericInput
              value={params.seasonalAmplitude}
              min={0}
              ariaLabel="Seasonal amplitude A"
              onChangeValue={(v) => updateField('seasonalAmplitude', v)}
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Seasonal Phase (φ, rad)
                <ParameterTooltip text="Phase shift φ in radians [-π, π] aligning the sinusoidal peak with local peak demand hours (e.g. evening residential peak vs afternoon industrial peak)." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.seasonalPhase.toFixed(2)} rad
              </span>
            </div>
            <input
              type="range"
              min={-3.14}
              max={3.14}
              step={0.05}
              value={params.seasonalPhase}
              onChange={(e) => updateField('seasonalPhase', Number(e.target.value))}
              className="scientific-slider"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Physical Unit
                <ParameterTooltip text="Measurement unit for load values and capacity threshold (kW for household feeders, MW/GW for regional/national transmission grids)." />
              </label>
            </div>
            <select
              value={params.unit}
              onChange={(e) => updateField('unit', e.target.value as MeasurementUnit)}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-3 py-2 text-xs font-mono text-slate-100"
            >
              <option value="MW">MW (Megawatts)</option>
              <option value="kW">kW (Kilowatts)</option>
              <option value="GW">GW (Gigawatts)</option>
              <option value="kWh">kWh</option>
              <option value="MWh">MWh</option>
              <option value="Wh">Wh</option>
            </select>
          </div>
        </div>

        {/* Group 2: Ornstein-Uhlenbeck Stochastic Parameters */}
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 space-y-5">
          <h3 className="text-sm font-semibold text-slate-100 border-b border-slate-800 pb-2.5">
            Ornstein-Uhlenbeck Process X(t)
          </h3>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Initial Demand Deviation X(0)
                <ParameterTooltip text="Initial departure D(0) - m(0) at simulation start t=0. Positive X(0) represents starting above seasonal expectation." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.initialDeviation} {params.unit}
              </span>
            </div>
            <NumericInput
              value={params.initialDeviation}
              ariaLabel="Initial demand deviation X0"
              onChangeValue={(v) => updateField('initialDeviation', v)}
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Volatility (σ)
                <ParameterTooltip text="Diffusion coefficient σ scaling random Brownian shocks in dX(t) = θ(μ - X(t))dt + σ dW(t). Higher σ widens prediction intervals." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.sigma} {params.unit}/√h
              </span>
            </div>
            <NumericInput
              value={params.sigma}
              min={0}
              ariaLabel="Volatility sigma"
              onChangeValue={(v) => updateField('sigma', v)}
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Mean-Reversion Speed (θ)
                <ParameterTooltip text="Rate θ (per hour) at which deviations revert toward μ. Half-life = ln(2)/θ. Setting θ = 0 smoothly triggers the Brownian limit." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.theta} h⁻¹
              </span>
            </div>
            <NumericInput
              value={params.theta}
              min={0}
              ariaLabel="Mean-reversion speed theta"
              onChangeValue={(v) => updateField('theta', v)}
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Long-Run Mean (μ)
                <ParameterTooltip text="Asymptotic equilibrium of the stochastic deviation X(t) as t → ∞. Typically near 0 when m(t) captures the unconditional mean." />
              </label>
              <span className="font-mono text-cyan-300 tabular-nums">
                {params.mu} {params.unit}
              </span>
            </div>
            <NumericInput
              value={params.mu}
              ariaLabel="Long-run mean mu"
              onChangeValue={(v) => updateField('mu', v)}
            />
          </div>
        </div>

        {/* Group 3: Simulation Grid & Capacity Threshold */}
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 space-y-5">
          <h3 className="text-sm font-semibold text-slate-100 border-b border-slate-800 pb-2.5">
            Simulation Grid & Capacity Risk
          </h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-300 font-medium flex items-center mb-1.5">
                Horizon T (h)
                <ParameterTooltip text="Total forecast simulation horizon in hours (1 to 720 hours)." />
              </label>
              <NumericInput
                value={params.horizonHours}
                min={1}
                max={720}
                integer
                ariaLabel="Simulation horizon hours"
                onChangeValue={(v) => updateField('horizonHours', v)}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 font-medium flex items-center mb-1.5">
                Time Step Δt (h)
                <ParameterTooltip text="Discrete time step Δt in hours (e.g. 0.25 = 15 min, 0.5 = 30 min, 1.0 = hourly)." />
              </label>
              <select
                value={params.timeStepHours}
                onChange={(e) => updateField('timeStepHours', Number(e.target.value))}
                className="w-full bg-[#060A14] border border-slate-700 rounded px-3 py-2 text-xs font-mono text-slate-100"
              >
                <option value={0.25}>0.25 h (15 min)</option>
                <option value={0.5}>0.50 h (30 min)</option>
                <option value={1}>1.00 h (Hourly)</option>
                <option value={2}>2.00 h</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-slate-300 font-medium flex items-center mb-1.5">
                Monte Carlo Paths
                <ParameterTooltip text="Number of independent simulated demand trajectories (10 to 25,000). Higher path counts reduce Monte Carlo standard error by 1/√N." />
              </label>
              <NumericInput
                value={params.numPaths}
                min={10}
                max={25000}
                integer
                ariaLabel="Monte Carlo path count"
                onChangeValue={(v) => updateField('numPaths', v)}
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 font-medium flex items-center mb-1.5">
                Random Seed
                <ParameterTooltip text="Deterministic 32-bit seed for the Mulberry32 PRNG. Identical seeds guarantee exact bit-for-bit reproducible trajectories." />
              </label>
              <NumericInput
                value={params.seed}
                integer
                ariaLabel="Random seed"
                onChangeValue={(v) => updateField('seed', v)}
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Capacity Threshold (C)
                <ParameterTooltip text="Available generation or feeder capacity limit C. Used to compute P(max D(t) > C) and expected shortfall energy." />
              </label>
              <span className="font-mono text-rose-300 tabular-nums">
                {params.capacityThreshold} {params.unit}
              </span>
            </div>
            <NumericInput
              value={params.capacityThreshold}
              min={0.01}
              ariaLabel="Capacity threshold C"
              onChangeValue={(v) => updateField('capacityThreshold', v)}
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300 font-medium flex items-center">
                Start Clock Hour (0–23)
                <ParameterTooltip text="Starting hour of day for t=0 so diurnal phase φ aligns with real clock labels (D1 00:00 .. D1 23:00)." />
              </label>
              <span className="font-mono text-slate-300 tabular-nums">
                {String(params.startHourOfDay).padStart(2, '0')}:00
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={23}
              step={1}
              value={params.startHourOfDay}
              onChange={(e) => updateField('startHourOfDay', Number(e.target.value))}
              className="scientific-slider"
            />
          </div>
        </div>
      </div>

      {/* Extensible Additional Seasonal Harmonics */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-100 mb-1">
          Extensible Harmonic Components
        </h3>
        <p className="text-xs text-slate-400 mb-4">
          Enable secondary Fourier waves beyond the primary 24-hour diurnal cycle to model bimodal morning/evening peaks or 168-hour weekly weekday/weekend structure.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {params.additionalHarmonics.map((h, idx) => (
            <div
              key={h.id}
              className="p-4 bg-[#060A14] border border-slate-800 rounded-md flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={h.enabled}
                    onChange={(e) => {
                      const updated = [...params.additionalHarmonics];
                      updated[idx] = { ...h, enabled: e.target.checked };
                      updateField('additionalHarmonics', updated);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500"
                  />
                  <span>{h.label}</span>
                </label>
                <span className="text-[11px] font-mono text-slate-400">T = {h.periodHours}h</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Amplitude ({params.unit})
                  </label>
                  <NumericInput
                    value={h.amplitude}
                    min={0}
                    ariaLabel={`${h.label} amplitude`}
                    onChangeValue={(v) => {
                      const updated = [...params.additionalHarmonics];
                      updated[idx] = { ...h, amplitude: v };
                      updateField('additionalHarmonics', updated);
                    }}
                    className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Phase (rad)
                  </label>
                  <NumericInput
                    value={h.phaseRadians}
                    ariaLabel={`${h.label} phase`}
                    onChangeValue={(v) => {
                      const updated = [...params.additionalHarmonics];
                      updated[idx] = { ...h, phaseRadians: v };
                      updateField('additionalHarmonics', updated);
                    }}
                    className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
