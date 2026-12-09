import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Download,
  Play,
  RefreshCw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CalibrationResult,
  DatasetContainer,
  ModelParameters,
  ModuleId,
  RiskAnalysisConfig,
  RiskConfidenceLevel,
  RiskScenarioId,
  SimulationResult,
} from '../../engine/types';
import { computeAdvancedRiskAnalysis } from '../../engine/risk';
import { evaluateSeasonalDemand } from '../../engine/stochastic';
import { triggerTextDownload } from '../../engine/reportExporter';
import {
  ChartPanel,
  FilteredTooltipContent,
  KpiMetricCard,
  NumericInput,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
} from '../ScientificUI';

interface RiskAnalysisModuleProps {
  simulation: SimulationResult | null;
  params: ModelParameters;
  isSimulating: boolean;
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
  onRunActiveSimulation: () => void;
  onSyncRiskConfigToSimulator: (nextParams: ModelParameters) => void;
  onNavigate: (module: ModuleId) => void;
}

function heatColorClass(probPct: number): string {
  if (probPct >= 50) return 'bg-rose-500/75 text-white border-rose-400/50';
  if (probPct >= 25) return 'bg-rose-500/40 text-rose-100 border-rose-500/40';
  if (probPct >= 10) return 'bg-amber-500/35 text-amber-100 border-amber-500/40';
  if (probPct >= 2) return 'bg-cyan-500/25 text-cyan-100 border-cyan-500/30';
  return 'bg-slate-900/90 text-slate-400 border-slate-800/80';
}

export const RiskAnalysisModule: React.FC<RiskAnalysisModuleProps> = ({
  simulation,
  params,
  isSimulating,
  activeDataset,
  calibration,
  onRunActiveSimulation,
  onSyncRiskConfigToSimulator,
  onNavigate,
}) => {
  // Authoritative active simulation parameters when available
  const activeSimParams = simulation?.parameters ?? params;
  const activeSimPathCount = simulation?.terminalValues.length ?? params.numPaths;

  const defaultInitialDemand = useMemo(() => {
    const m0 = evaluateSeasonalDemand(0, activeSimParams);
    return Number(Math.max(0, m0 + activeSimParams.initialDeviation).toFixed(2));
  }, [activeSimParams]);

  const [capacityInput, setCapacityInput] = useState<number>(activeSimParams.capacityThreshold);
  const [warningInput, setWarningInput] = useState<number>(
    Number((activeSimParams.capacityThreshold * 0.9).toFixed(2))
  );
  const [horizonInput, setHorizonInput] = useState<number>(activeSimParams.horizonHours);
  const [pathsInput, setPathsInput] = useState<number>(activeSimPathCount);
  const [confidenceLevel, setConfidenceLevel] = useState<RiskConfidenceLevel>(0.95);
  const [initialDemandInput, setInitialDemandInput] = useState<number>(defaultInitialDemand);
  const [scenarioId, setScenarioId] = useState<RiskScenarioId>('active');
  const [customSigmaMult, setCustomSigmaMult] = useState<number>(1.3);
  const [customThetaMult, setCustomThetaMult] = useState<number>(0.85);
  const [customShiftPct, setCustomShiftPct] = useState<number>(5);

  useEffect(() => {
    setCapacityInput(activeSimParams.capacityThreshold);
    setWarningInput(Number((activeSimParams.capacityThreshold * 0.9).toFixed(2)));
    setHorizonInput(activeSimParams.horizonHours);
    setPathsInput(activeSimPathCount);
    const m0 = evaluateSeasonalDemand(0, activeSimParams);
    setInitialDemandInput(Number(Math.max(0, m0 + activeSimParams.initialDeviation).toFixed(2)));
  }, [activeSimParams, activeSimPathCount]);

  // Detect unexecuted edits made in Model Configuration compared against the active SimulationResult
  const hasPendingModelConfig = useMemo(() => {
    if (!simulation) return true;
    const sp = simulation.parameters;
    return (
      params.numPaths !== simulation.terminalValues.length ||
      params.seed !== sp.seed ||
      params.horizonHours !== sp.horizonHours ||
      Math.abs(params.timeStepHours - sp.timeStepHours) > 1e-9 ||
      Math.abs(params.averageDemand - sp.averageDemand) > 1e-6 ||
      Math.abs(params.sigma - sp.sigma) > 1e-6 ||
      Math.abs(params.theta - sp.theta) > 1e-6 ||
      Math.abs(params.capacityThreshold - sp.capacityThreshold) > 1e-6
    );
  }, [params, simulation]);

  const inputValidationErrors = useMemo(() => {
    const errs: string[] = [];
    if (!Number.isFinite(capacityInput) || capacityInput <= 0 || capacityInput > 1e12) {
      errs.push('Available electricity capacity (C) must be strictly positive and up to 1e12.');
    }
    if (!Number.isFinite(warningInput) || warningInput <= 0 || warningInput > 1e12) {
      errs.push('Demand warning threshold must be strictly positive and up to 1e12.');
    }
    if (!Number.isFinite(horizonInput) || horizonInput < 1 || horizonInput > 720) {
      errs.push('Forecast horizon must be between 1 and 720 hours.');
    }
    if (!Number.isFinite(pathsInput) || pathsInput < 10 || pathsInput > 25000) {
      errs.push('Monte Carlo path count must be between 10 and 25,000.');
    }
    if (!Number.isFinite(initialDemandInput) || initialDemandInput < 0 || initialDemandInput > 1e12) {
      errs.push('Initial electricity demand D(0) must be between 0 and 1e12.');
    }
    return errs;
  }, [capacityInput, warningInput, horizonInput, pathsInput, initialDemandInput]);

  const config: RiskAnalysisConfig = useMemo(
    () => ({
      capacityThreshold: capacityInput,
      warningThreshold: warningInput,
      horizonHours: horizonInput,
      numPaths: pathsInput,
      confidenceLevel,
      initialDemand: initialDemandInput,
      scenarioId,
      customSigmaMultiplier: customSigmaMult,
      customThetaMultiplier: customThetaMult,
      customDemandShiftPct: customShiftPct,
    }),
    [
      capacityInput,
      warningInput,
      horizonInput,
      pathsInput,
      confidenceLevel,
      initialDemandInput,
      scenarioId,
      customSigmaMult,
      customThetaMult,
      customShiftPct,
    ]
  );

  const { metrics: risk, effectiveParams } = useMemo(
    () =>
      computeAdvancedRiskAnalysis({
        baseParams: activeSimParams,
        activeSimulation: simulation,
        activeDataset,
        calibration,
        config,
      }),
    [activeSimParams, simulation, activeDataset, calibration, config]
  );

  const demandThresholdBandData = useMemo(
    () =>
      risk.hourlyExceedanceCurve.map((pt) => ({
        clockLabel: pt.clockLabel,
        mean: Number(pt.mean.toFixed(2)),
        bandBase: Number(pt.p05.toFixed(2)),
        bandWidth: Number(Math.max(0, pt.p95 - pt.p05).toFixed(2)),
        p05: Number(pt.p05.toFixed(2)),
        p95: Number(pt.p95.toFixed(2)),
        capacity: Number(pt.capacity.toFixed(2)),
        warningThreshold: Number(pt.warningThreshold.toFixed(2)),
        exceedanceProbPct: Number(pt.exceedanceProbPct.toFixed(2)),
        warningProbPct: Number(pt.warningProbPct.toFixed(2)),
      })),
    [risk.hourlyExceedanceCurve]
  );

  const expectedShortfallChartData = useMemo(() => {
    const q = risk.demandRiskQuantiles;
    return [
      {
        level: '90% (Q90)',
        quantile: Number(q.q90.toFixed(2)),
        expectedShortfall: Number(q.es90.toFixed(2)),
        tailExcess: Number(q.esTailExcess90.toFixed(2)),
      },
      {
        level: '95% (Q95)',
        quantile: Number(q.q95.toFixed(2)),
        expectedShortfall: Number(q.es95.toFixed(2)),
        tailExcess: Number(q.esTailExcess95.toFixed(2)),
      },
      {
        level: '99% (Q99)',
        quantile: Number(q.q99.toFixed(2)),
        expectedShortfall: Number(q.es99.toFixed(2)),
        tailExcess: Number(q.esTailExcess99.toFixed(2)),
      },
    ];
  }, [risk.demandRiskQuantiles]);

  const activeConfidencePct = Math.round(risk.confidenceLevel * 100);
  const selectedQValue =
    risk.confidenceLevel === 0.99
      ? risk.demandRiskQuantiles.q99
      : risk.confidenceLevel === 0.95
      ? risk.demandRiskQuantiles.q95
      : risk.demandRiskQuantiles.q90;
  const selectedEsValue =
    risk.confidenceLevel === 0.99
      ? risk.demandRiskQuantiles.es99
      : risk.confidenceLevel === 0.95
      ? risk.demandRiskQuantiles.es95
      : risk.demandRiskQuantiles.es90;
  const selectedTailExcess =
    risk.confidenceLevel === 0.99
      ? risk.demandRiskQuantiles.esTailExcess99
      : risk.confidenceLevel === 0.95
      ? risk.demandRiskQuantiles.esTailExcess95
      : risk.demandRiskQuantiles.esTailExcess90;
  const selectedTailCount =
    risk.confidenceLevel === 0.99
      ? risk.demandRiskQuantiles.tailCount99
      : risk.confidenceLevel === 0.95
      ? risk.demandRiskQuantiles.tailCount95
      : risk.demandRiskQuantiles.tailCount90;

  const riskTone =
    risk.riskLevel === 'Critical'
      ? 'rose'
      : risk.riskLevel === 'Elevated'
      ? 'amber'
      : risk.riskLevel === 'Moderate'
      ? 'cyan'
      : 'emerald';

  const handleLoadCalibrated = () => {
    if (!calibration) return;
    setScenarioId('calibrated');
    const suggestedCap = Number(
      (calibration.seasonal.L + calibration.seasonal.A + 2.2 * calibration.ou.sigma.value).toFixed(2)
    );
    setCapacityInput(suggestedCap);
    setWarningInput(Number((suggestedCap * 0.9).toFixed(2)));
    if (activeDataset && activeDataset.records.length > 0) {
      const lastD = activeDataset.records[activeDataset.records.length - 1].demand;
      setInitialDemandInput(Number(lastD.toFixed(2)));
    } else {
      setInitialDemandInput(Number(calibration.seasonal.L.toFixed(2)));
    }
  };

  const handleDownloadRiskMarkdown = () => {
    triggerTextDownload(
      `Stochastic_Risk_Report_${new Date().toISOString().slice(0, 10)}.md`,
      risk.riskReportMarkdown,
      'text/markdown;charset=utf-8;'
    );
  };

  return (
    <div>
      <SectionHeader
        title="Electricity Demand Risk Analytics Engine"
        subtitle="Stochastic capacity exceedance probability, peak demand quantiles, upper-tail Expected Shortfall E[M | M > Q_α], exceedance duration, energy in MWh, and stress testing evaluated across the active simulation ensemble."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {calibration && (
              <button
                type="button"
                onClick={handleLoadCalibrated}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-700/70 bg-emerald-950/30 text-emerald-300 hover:bg-emerald-900/40 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Use Calibrated Parameters</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSyncRiskConfigToSimulator(effectiveParams)}
              disabled={isSimulating || inputValidationErrors.length > 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Sync Config to Simulator</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadRiskMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0B1222] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Download Risk Report (.md)</span>
            </button>
          </div>
        }
      />

      {/* Active Simulation Ensemble Verification & Synchronization Notice */}
      {!simulation && (
        <div
          role="alert"
          className="mb-4 bg-amber-950/35 border border-amber-700/60 rounded-lg px-4 py-3 text-xs text-amber-200 flex items-center justify-between gap-3"
        >
          <span>
            No Monte Carlo simulation has been executed yet. Click Run Simulation to generate paths before interpreting risk statistics.
          </span>
          <button
            type="button"
            onClick={onRunActiveSimulation}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Simulation</span>
          </button>
        </div>
      )}

      {simulation && hasPendingModelConfig && (
        <div
          role="status"
          className="mb-4 bg-amber-950/30 border border-amber-700/60 rounded-lg px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <span className="font-semibold text-amber-300">Pending Model Configuration Update:</span>{' '}
            Model Configuration specifies{' '}
            <span className="font-mono">{params.numPaths.toLocaleString()} paths</span> (seed{' '}
            <span className="font-mono">{params.seed}</span>), while the active executed simulation holds{' '}
            <span className="font-mono">{simulation.terminalValues.length.toLocaleString()} paths</span> (seed{' '}
            <span className="font-mono">{simulation.parameters.seed}</span>). Risk Analytics uses the executed simulation path count until re-run.
          </div>
          <button
            type="button"
            disabled={isSimulating}
            onClick={onRunActiveSimulation}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Pending Configuration ({params.numPaths.toLocaleString()} paths)</span>
          </button>
        </div>
      )}

      {/* Integration & Active Path Count Telemetry Strip */}
      <div className="mb-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
        <div className="bg-[#0B1222] border border-cyan-800/60 rounded-lg px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Active Ensemble Used
          </div>
          <div className="font-mono tabular-nums text-cyan-300 font-semibold mt-0.5">
            {risk.numPaths.toLocaleString()} paths · Seed {risk.seed}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
            T={risk.horizonHours}h · Δt={risk.dtHours}h
          </div>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Historical Dataset Status
            </div>
            <div className="text-slate-200 font-medium mt-0.5 truncate max-w-[200px]">
              {activeDataset
                ? `${activeDataset.name} (${activeDataset.cleaning.validRowsKept.toLocaleString()} rows)`
                : 'None loaded (Simulated params)'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('historical-data')}
            className="text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>Data</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Calibration Provenance
            </div>
            <div className="text-slate-200 font-medium mt-0.5">
              {calibration
                ? `θ=${calibration.ou.theta.value.toFixed(3)} h⁻¹ · σ=${calibration.ou.sigma.value.toFixed(2)}`
                : 'Not calibrated yet'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('parameter-calibration')}
            className="text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>Calibrate</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Parameter Basis
          </div>
          <div
            className={`font-medium mt-0.5 truncate ${
              risk.isStressTest
                ? 'text-amber-300'
                : risk.isEmpiricallyCalibrated
                ? 'text-emerald-300'
                : 'text-cyan-300'
            }`}
          >
            {risk.scenarioLabel}
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-0.5">
            {risk.isStressTest
              ? 'HYPOTHETICAL STRESS TEST'
              : risk.isEmpiricallyCalibrated
              ? 'EMPIRICALLY CALIBRATED'
              : 'SIMULATED CONFIGURATION'}
          </div>
        </div>
      </div>

      {/* Validation Warnings */}
      {(inputValidationErrors.length > 0 || risk.validationWarnings.length > 0) && (
        <div
          role="alert"
          className="mb-5 bg-rose-950/35 border border-rose-700/60 rounded-lg px-4 py-3 text-xs text-rose-200 space-y-1"
        >
          <div className="font-semibold flex items-center gap-2 text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Risk Configuration Validation Notice</span>
          </div>
          {[...inputValidationErrors, ...risk.validationWarnings].map((msg, i) => (
            <div key={i}>{msg}</div>
          ))}
        </div>
      )}

      {/* Interactive Risk Configuration Console */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Risk Configuration & Capacity Parameters
            </h3>
            <p className="text-xs text-slate-400">
              Shared active path count ({risk.numPaths.toLocaleString()}) and random seed ({risk.seed}) govern all risk metrics and stress tests below.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400">
            Unit: {risk.unit} · Quantile Method: Hyndman-Fan Type 7
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Available Capacity C ({risk.unit})
            </label>
            <NumericInput
              value={capacityInput}
              min={0.01}
              ariaLabel="Available electricity capacity"
              onChangeValue={setCapacityInput}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Demand Threshold ({risk.unit})
            </label>
            <NumericInput
              value={warningInput}
              min={0.01}
              ariaLabel="Operational demand warning threshold"
              onChangeValue={setWarningInput}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Initial Demand D(0) ({risk.unit})
            </label>
            <NumericInput
              value={initialDemandInput}
              min={0}
              ariaLabel="Initial electricity demand"
              onChangeValue={setInitialDemandInput}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Forecast Horizon (Hours)
            </label>
            <NumericInput
              value={horizonInput}
              min={1}
              max={720}
              integer
              ariaLabel="Risk forecast horizon hours"
              onChangeValue={setHorizonInput}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Monte Carlo Paths (N)
            </label>
            <NumericInput
              value={pathsInput}
              min={10}
              max={25000}
              integer
              ariaLabel="Risk Monte Carlo path count"
              onChangeValue={setPathsInput}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Risk Confidence Level
            </label>
            <div className="grid grid-cols-3 gap-1">
              {([0.9, 0.95, 0.99] as RiskConfidenceLevel[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setConfidenceLevel(lvl)}
                  className={`py-1.5 text-xs font-mono rounded border transition-colors ${
                    confidenceLevel === lvl
                      ? 'bg-cyan-600/25 border-cyan-500 text-cyan-200 font-semibold'
                      : 'bg-[#060A14] border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {Math.round(lvl * 100)}%
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Scenario Selection
            </label>
            <select
              value={scenarioId}
              aria-label="Risk scenario selection"
              onChange={(e) => setScenarioId(e.target.value as RiskScenarioId)}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="active">Base / Active Simulation</option>
              <option value="calibrated" disabled={!calibration}>
                {calibration ? 'Empirically Calibrated (Dataset)' : 'Calibrated (Run Calibration First)'}
              </option>
              <option value="high-demand">High-Demand Stress (+12% L)</option>
              <option value="low-demand">Low-Demand Stress (−12% L)</option>
              <option value="high-vol">High-Volatility Stress (+40% σ)</option>
              <option value="low-vol">Low-Volatility Stress (−35% σ)</option>
              <option value="custom">Custom Stress Scenario</option>
            </select>
          </div>
        </div>

        {/* Custom Scenario Controls */}
        {scenarioId === 'custom' && (
          <div className="mt-4 pt-4 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] text-amber-300 font-medium mb-1">
                Custom Volatility Multiplier (×σ)
              </label>
              <NumericInput
                value={customSigmaMult}
                min={0}
                max={5}
                ariaLabel="Custom volatility multiplier"
                onChangeValue={setCustomSigmaMult}
                className="w-full bg-[#060A14] border border-amber-700/60 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-amber-300 font-medium mb-1">
                Custom Mean-Reversion Multiplier (×θ)
              </label>
              <NumericInput
                value={customThetaMult}
                min={0}
                max={5}
                ariaLabel="Custom mean reversion multiplier"
                onChangeValue={setCustomThetaMult}
                className="w-full bg-[#060A14] border border-amber-700/60 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-amber-300 font-medium mb-1">
                Baseline Demand Shift (% of L)
              </label>
              <NumericInput
                value={customShiftPct}
                min={-50}
                max={100}
                ariaLabel="Custom baseline demand shift percent"
                onChangeValue={setCustomShiftPct}
                className="w-full bg-[#060A14] border border-amber-700/60 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100"
              />
            </div>
          </div>
        )}
      </div>

      {/* 6 Required Risk Summary Dashboard KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 mb-5">
        <KpiMetricCard
          label="Horizon Exceedance Prob P(M > C)"
          value={`${(risk.peakExceedanceProbability * 100).toFixed(2)}%`}
          detail={`P(≥1 exceedance in horizon) · ${risk.numPaths.toLocaleString()} paths · Max step P(D_t>C) ${(risk.maxStepwiseExceedanceProb * 100).toFixed(2)}%`}
          tone={riskTone}
        />
        <KpiMetricCard
          label="Expected Maximum Demand E[M]"
          value={risk.expectedMaxDemand.toFixed(2)}
          unit={risk.unit}
          detail={`Median Max Q50: ${risk.medianMaxDemand.toFixed(2)} · Max Simulated: ${risk.maxSimulatedDemand.toFixed(2)} ${risk.unit}`}
          tone="cyan"
        />
        <KpiMetricCard
          label="Peak Quantiles Q90 / Q95 (Type-7)"
          value={`${risk.demandRiskQuantiles.q90.toFixed(1)} / ${risk.demandRiskQuantiles.q95.toFixed(1)}`}
          unit={risk.unit}
          detail={`Margin (C − Q95): ${(risk.capacityThreshold - risk.demandRiskQuantiles.q95).toFixed(2)} ${risk.unit} · ${risk.numPaths.toLocaleString()} paths`}
        />
        <KpiMetricCard
          label="99% Peak Demand Quantile (Q99)"
          value={risk.demandRiskQuantiles.q99.toFixed(2)}
          unit={risk.unit}
          detail={`1-in-100 horizon peak · Capacity C = ${risk.capacityThreshold.toFixed(1)} ${risk.unit}`}
        />
        <KpiMetricCard
          label={`Expected Shortfall ES${activeConfidencePct} = E[M | M > Q${activeConfidencePct}]`}
          value={selectedEsValue.toFixed(2)}
          unit={risk.unit}
          detail={
            selectedTailCount > 0
              ? `Tail excess (ES − Q): +${selectedTailExcess.toFixed(2)} ${risk.unit} (${selectedTailCount.toLocaleString()} tail paths > ${selectedQValue.toFixed(1)})`
              : `0 paths > Q${activeConfidencePct} (degenerate/boundary tail: ES = Q, excess = 0)`
          }
          tone={selectedEsValue > risk.capacityThreshold ? 'rose' : 'emerald'}
        />
        <KpiMetricCard
          label="Expected Energy Above Capacity"
          value={risk.expectedEnergyAboveCapacityMWh.toFixed(3)}
          unit="MWh"
          detail={`Exp. duration: ${risk.expectedExceedanceDurationHours.toFixed(2)} h (${risk.expectedExceedanceEvents.toFixed(2)} steps) · Cond. excess: ${risk.avgExceedanceAmountWhenPositive.toFixed(2)} ${risk.unit}`}
          tone="amber"
        />
      </div>

      {/* Explicit Mathematical Definitions & Exhaustive Exceedance Analytics Strip */}
      <div className="mb-6 bg-[#0B1222] border border-slate-800/90 rounded-lg p-4 space-y-3">
        <div className="flex items-start gap-2.5 text-xs text-slate-300">
          <ShieldAlert className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <div className="space-y-1 leading-relaxed">
            <p>
              <span className="font-semibold text-slate-100">Standardized Definitions ({risk.numPaths.toLocaleString()} Active Paths, Seed {risk.seed}):</span>{' '}
              Let <span className="font-mono text-cyan-300">M_i = max_t D_&#123;i,t&#125;</span> be path peak demand.{' '}
              <span className="font-mono text-cyan-300">P(M &gt; C)</span> is the probability of at least one capacity exceedance over the horizon, whereas{' '}
              <span className="font-mono text-cyan-300">P(D_t &gt; C)</span> is the exceedance probability at each individual time step <span className="font-mono">t</span>.
            </p>
            <p>
              <span className="font-semibold text-slate-100">Upper-Tail Peak Expected Shortfall:</span>{' '}
              <span className="font-mono text-amber-300">ES_α = E[M | M &gt; Q_α]</span> measures conditional mean peak demand in the upper tail (physical electricity load risk,{' '}
              <span className="text-slate-100 font-medium">not</span> financial portfolio loss), estimated using <span className="font-mono">{risk.demandRiskQuantiles.quantileMethod}</span>. Power excess (<span className="font-mono">{risk.unit}</span>) is strictly separated from time-integrated energy (<span className="font-mono">MWh</span>).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-800/80 text-xs font-mono tabular-nums">
          <div className="bg-[#060A14] border border-slate-800/80 rounded px-3 py-2">
            <div className="text-[11px] font-sans text-slate-400">Exp. Exceedance Steps</div>
            <div className="text-slate-100 font-semibold mt-0.5">
              {risk.expectedExceedanceEvents.toFixed(2)} steps
            </div>
          </div>
          <div className="bg-[#060A14] border border-slate-800/80 rounded px-3 py-2">
            <div className="text-[11px] font-sans text-slate-400">Exp. Exceedance Duration</div>
            <div className="text-slate-100 font-semibold mt-0.5">
              {risk.expectedExceedanceDurationHours.toFixed(2)} h
            </div>
          </div>
          <div className="bg-[#060A14] border border-slate-800/80 rounded px-3 py-2">
            <div className="text-[11px] font-sans text-slate-400">Avg Cond. Excess (&gt; C)</div>
            <div className="text-slate-100 font-semibold mt-0.5">
              {risk.avgExceedanceAmountWhenPositive.toFixed(2)} {risk.unit}
            </div>
          </div>
          <div className="bg-[#060A14] border border-slate-800/80 rounded px-3 py-2">
            <div className="text-[11px] font-sans text-slate-400">Max Exceedance Amount</div>
            <div className="text-rose-300 font-semibold mt-0.5">
              {risk.maxSimulatedExceedanceAmount.toFixed(2)} {risk.unit}
            </div>
          </div>
          <div className="bg-[#060A14] border border-slate-800/80 rounded px-3 py-2">
            <div className="text-[11px] font-sans text-slate-400">Exp. Max Excess / Horizon</div>
            <div className="text-slate-100 font-semibold mt-0.5">
              {risk.expectedMaxExcessPerHorizon.toFixed(2)} {risk.unit}
            </div>
          </div>
          <div className="bg-[#060A14] border border-slate-800/80 rounded px-3 py-2">
            <div className="text-[11px] font-sans text-slate-400">Exp. Energy Above C</div>
            <div className="text-amber-300 font-semibold mt-0.5">
              {risk.expectedEnergyAboveCapacityMWh.toFixed(3)} MWh
            </div>
          </div>
        </div>
      </div>

      {/* Visualization Row 1: (1) Demand vs Capacity Threshold & (2) Individual Time-Step Exceedance Probability */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        <ChartPanel
          title="1. Demand Trajectory vs. Capacity & Warning Thresholds"
          subtitle={`Expected demand E[D(t)] and 90% prediction band [P05–P95] against C = ${risk.capacityThreshold.toFixed(1)} ${risk.unit}`}
          rightMeta={`${risk.numPaths.toLocaleString()} paths · Seed ${risk.seed}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={demandThresholdBandData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="clockLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={28} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip content={<FilteredTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="bandBase"
                  stackId="riskBand"
                  stroke="none"
                  fill="transparent"
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="bandWidth"
                  stackId="riskBand"
                  name="90% Prediction Band"
                  stroke="none"
                  fill="#06B6D4"
                  fillOpacity={0.16}
                  isAnimationActive={false}
                />
                <ReferenceLine
                  y={risk.capacityThreshold}
                  stroke="#F43F5E"
                  strokeDasharray="5 4"
                  strokeWidth={1.6}
                  label={{ value: `Capacity C=${risk.capacityThreshold.toFixed(1)}`, fill: '#FDA4AF', fontSize: 10, position: 'insideTopRight' }}
                />
                <ReferenceLine
                  y={risk.warningThreshold}
                  stroke="#F59E0B"
                  strokeDasharray="3 3"
                  strokeWidth={1.2}
                  label={{ value: `Warn=${risk.warningThreshold.toFixed(1)}`, fill: '#FCD34D', fontSize: 10, position: 'insideBottomRight' }}
                />
                <Line
                  type="monotone"
                  dataKey="p95"
                  name="95th Percentile"
                  stroke="#38BDF8"
                  strokeWidth={1.1}
                  strokeDasharray="3 3"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="mean"
                  name={`Expected Demand (${risk.unit})`}
                  stroke="#22D3EE"
                  strokeWidth={2.2}
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="2. Individual Time-Step Exceedance Probability P(D_t > C)"
          subtitle="Hourly probability of breaching capacity C at each individual step t (distinct from horizon P(M > C))"
          rightMeta={`Horizon P(M > C) = ${(risk.peakExceedanceProbability * 100).toFixed(1)}%`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={demandThresholdBandData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="riskExceedGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F43F5E" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#F43F5E" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="clockLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={28} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} unit="%" domain={[0, 100]} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Area
                  type="monotone"
                  dataKey="warningProbPct"
                  name="Step Warning Prob P(D_t > C_warn) (%)"
                  stroke="#F59E0B"
                  strokeWidth={1.3}
                  fill="#F59E0B"
                  fillOpacity={0.08}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="exceedanceProbPct"
                  name="Step Exceedance Prob P(D_t > C) (%)"
                  stroke="#F43F5E"
                  strokeWidth={2}
                  fill="url(#riskExceedGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>
      </div>

      {/* Visualization Row 2: (3) Maximum-Demand Distribution & (4) Risk Heatmap */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        <ChartPanel
          title="3. Path Maximum Demand Distribution (M_i = max_t D_{i,t})"
          subtitle={`Empirical distribution across all ${risk.numPaths.toLocaleString()} active simulation paths`}
          rightMeta={`Q50=${risk.medianMaxDemand.toFixed(1)} · Q95=${risk.quantiles.p95.toFixed(1)} ${risk.unit}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={risk.peakHistogram} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="binLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={20} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Bar
                  dataKey="count"
                  name="Paths in Peak Bin"
                  fill="#06B6D4"
                  fillOpacity={0.85}
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="4. Diurnal & Horizon Time-Step Risk Heatmap"
          subtitle="Time-of-day × horizon window grid showing mean step exceedance probability P(D_t > C)%"
          rightMeta="3h Clock Blocks"
        >
          <div className="overflow-x-auto">
            <div className="min-w-[460px]">
              <div className="grid grid-cols-[84px_repeat(8,minmax(0,1fr))] gap-1 text-[10px] font-mono text-slate-400 mb-1.5">
                <div className="py-1 text-left">Window</div>
                {risk.heatmapCols.map((col) => (
                  <div key={col} className="py-1 text-center">
                    {col}
                  </div>
                ))}
              </div>
              <div className="space-y-1 max-h-56 overflow-y-auto pr-1">
                {risk.heatmapRows.map((rowLabel, rIdx) => {
                  const rowCells = risk.heatmapCells.filter((c) => c.rowIndex === rIdx);
                  return (
                    <div
                      key={rowLabel}
                      className="grid grid-cols-[84px_repeat(8,minmax(0,1fr))] gap-1 items-center"
                    >
                      <div className="text-[10px] font-mono text-slate-300 truncate pr-1">
                        {rowLabel}
                      </div>
                      {rowCells.map((cell) => (
                        <div
                          key={`${rIdx}-${cell.colIndex}`}
                          title={`${cell.rowLabel} ${cell.colLabel}: P(D>C)=${cell.exceedanceProbPct.toFixed(
                            1
                          )}%, Mean=${cell.meanDemand.toFixed(1)} ${risk.unit}, Margin=${cell.marginPct.toFixed(1)}%`}
                          className={`border rounded py-1.5 text-center text-[10px] font-mono tabular-nums ${heatColorClass(
                            cell.exceedanceProbPct
                          )}`}
                        >
                          {cell.exceedanceProbPct.toFixed(0)}%
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-end gap-3 mt-3 text-[10px] text-slate-400 font-mono">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-900 border border-slate-700" />
                  &lt;2%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-cyan-500/30 border border-cyan-500/40" />
                  2–10%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500/40 border border-amber-500/50" />
                  10–25%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/45 border border-rose-500/50" />
                  25–50%
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/80 border border-rose-400" />
                  ≥50%
                </span>
              </div>
            </div>
          </div>
        </ChartPanel>
      </div>

      {/* Visualization Row 3: (5) Expected Shortfall & Tail Excess vs Quantiles & (6) Peak Demand Tail Curve */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        <ChartPanel
          title="5. Peak Quantiles (Q_α) vs. Expected Shortfall (ES_α = E[M | M > Q_α])"
          subtitle={`Upper-tail conditional mean peak demand and tail excess (ES_α − Q_α) across ${risk.numPaths.toLocaleString()} paths`}
          rightMeta={`Tail Excess ES${activeConfidencePct}−Q${activeConfidencePct} = ${selectedTailExcess.toFixed(2)} ${risk.unit}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={expectedShortfallChartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="level" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <ReferenceLine
                  y={risk.capacityThreshold}
                  stroke="#F43F5E"
                  strokeDasharray="4 4"
                  label={{ value: `C = ${risk.capacityThreshold.toFixed(1)}`, fill: '#FDA4AF', fontSize: 10, position: 'insideTopRight' }}
                />
                <Bar
                  dataKey="quantile"
                  name={`Peak Quantile Q_α (${risk.unit})`}
                  fill="#06B6D4"
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="expectedShortfall"
                  name={`Expected Shortfall ES_α (${risk.unit})`}
                  fill="#F59E0B"
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <ChartPanel
          title="6. Peak Demand Tail Distribution Curve (Q50 → Q99.5)"
          subtitle="Upper quantiles of path maximum demand M_i compared directly against available capacity C"
          rightMeta={`ES99 = ${risk.demandRiskQuantiles.es99.toFixed(1)} ${risk.unit}`}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={risk.peakTailCurve} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis dataKey="quantileLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} />
                <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={56} />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <ReferenceLine
                  y={risk.capacityThreshold}
                  stroke="#F43F5E"
                  strokeDasharray="4 4"
                  label={{ value: `C = ${risk.capacityThreshold.toFixed(1)}`, fill: '#FDA4AF', fontSize: 10, position: 'insideTopLeft' }}
                />
                <Area
                  type="monotone"
                  dataKey="demand"
                  name={`Peak Demand (${risk.unit})`}
                  stroke="#38BDF8"
                  strokeWidth={2}
                  fill="#38BDF8"
                  fillOpacity={0.18}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>
      </div>

      {/* Visualization Row 4: (7) Hypothetical Stress Testing Chart & Comprehensive Matrix */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <ChartPanel
          title="7. Stress Testing: Horizon Exceedance P(M > C)%"
          subtitle={`Recalculated simulations across all ${risk.numPaths.toLocaleString()} paths (shared seed ${risk.seed})`}
        >
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={risk.scenarioComparison}
                layout="vertical"
                margin={{ top: 6, right: 18, left: 4, bottom: 6 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                <XAxis type="number" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} unit="%" domain={[0, 100]} />
                <YAxis
                  type="category"
                  dataKey="name"
                  stroke="#64748B"
                  tick={{ fontSize: 10, fill: '#CBD5E1' }}
                  width={142}
                />
                <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                <Bar
                  dataKey="peakExceedanceProbPct"
                  name="Horizon Exceedance P(M > C) (%)"
                  fill="#F59E0B"
                  radius={[0, 3, 3, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartPanel>

        <div className="xl:col-span-2 bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-1">
            Stress Testing Comparison Matrix (Hypothetical Parameter Regimes)
          </h3>
          <p className="text-xs text-slate-400 mb-4">
            Every row re-executes the stochastic OU simulation on all <span className="font-mono text-cyan-300">{risk.numPaths.toLocaleString()}</span> active paths using shared seed <span className="font-mono text-cyan-300">{risk.seed}</span>. Stress rows represent hypothetical perturbations, not empirical observations.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right font-mono tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3 text-left font-sans font-medium">Scenario</th>
                  <th className="py-2 pr-3 text-left font-sans font-medium">Type</th>
                  <th className="py-2 pr-3 font-medium">Paths</th>
                  <th className="py-2 pr-3 font-medium">Exp. Peak</th>
                  <th className="py-2 pr-3 font-medium">P(M &gt; C)</th>
                  <th className="py-2 pr-3 font-medium">Q95</th>
                  <th className="py-2 pr-3 font-medium">ES95</th>
                  <th className="py-2 pr-3 font-medium">ES95−Q95</th>
                  <th className="py-2 font-medium">Energy (MWh)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {risk.scenarioComparison.map((row) => (
                  <tr key={row.name} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3 text-left font-sans text-slate-200">{row.name}</td>
                    <td className="py-2.5 pr-3 text-left font-sans">
                      <span
                        className={`text-[11px] font-medium ${
                          row.isStressTest ? 'text-amber-300' : 'text-emerald-300'
                        }`}
                      >
                        {row.isStressTest ? 'Hypothetical Stress' : 'Base'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">{row.numPaths.toLocaleString()}</td>
                    <td className="py-2.5 pr-3 text-slate-200">{row.expectedMax.toFixed(2)}</td>
                    <td
                      className={`py-2.5 pr-3 font-semibold ${
                        row.peakExceedanceProbPct >= 50
                          ? 'text-rose-400'
                          : row.peakExceedanceProbPct >= 20
                          ? 'text-amber-400'
                          : 'text-cyan-300'
                      }`}
                    >
                      {row.peakExceedanceProbPct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 pr-3 text-slate-200">{row.p95Peak.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-amber-200">{row.es95.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-slate-300">+{row.esTailExcess95.toFixed(2)}</td>
                    <td className="py-2.5 text-slate-300">{row.expectedEnergyMWh.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
