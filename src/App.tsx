import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityLogEntry,
  CalibrationResult,
  ComparativeAnalysisResult,
  DatasetContainer,
  MeasurementUnit,
  ModelParameters,
  ModuleId,
  SimulationDiagnosticState,
  SimulationResult,
  ValidationResult,
  WeatherDatasetContainer,
} from './engine/types';
import {
  DEFAULT_PARAMETERS,
  runMonteCarloSimulation,
  validateParameters,
} from './engine/stochastic';
import { computeRiskMetrics } from './engine/risk';
import { LayoutShell } from './components/LayoutShell';
import { OverviewDashboard } from './components/modules/OverviewDashboard';
import { HistoricalDataModule } from './components/modules/HistoricalDataModule';
import { MathematicalModelsModule } from './components/modules/MathematicalModelsModule';
import { ModelConfigurationModule } from './components/modules/ModelConfigurationModule';
import { MonteCarloModule } from './components/modules/MonteCarloModule';
import { DemandForecastingModule } from './components/modules/DemandForecastingModule';
import { RiskAnalysisModule } from './components/modules/RiskAnalysisModule';
import { ParameterCalibrationModule } from './components/modules/ParameterCalibrationModule';
import { ModelValidationModule } from './components/modules/ModelValidationModule';
import { ComparativeAnalysisModule } from './components/modules/ComparativeAnalysisModule';
import { ResearchReportsModule } from './components/modules/ResearchReportsModule';
import { MathematicalDocumentationModule } from './components/modules/MathematicalDocumentationModule';

export default function App() {
  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
  const [params, setParams] = useState<ModelParameters>(() => ({ ...DEFAULT_PARAMETERS }));
  const paramsRef = useRef<ModelParameters>(params);
  paramsRef.current = params;

  const [simulation, setSimulation] = useState<SimulationResult>(() =>
    runMonteCarloSimulation(DEFAULT_PARAMETERS)
  );
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<SimulationDiagnosticState>(() => ({
    buildStamp: '2026-12-08-live',
    phase: 'idle',
    buttonClicked: false,
    validationPassed: null,
    simulationStarted: false,
    completedOrFailed: 'none',
    runCount: 1,
    lastUpdatedIso: new Date().toISOString(),
    paths: DEFAULT_PARAMETERS.numPaths,
    seed: DEFAULT_PARAMETERS.seed,
    executionTimeMs: null,
    callbackSource: null,
    errorMessage: null,
  }));

  const isSimulatingRef = useRef<boolean>(false);
  const simRafRef = useRef<number | null>(null);
  const simTimerRef = useRef<number | null>(null);
  const simFallbackRef = useRef<number | null>(null);

  useEffect(() => {
    const onWindowError = (event: ErrorEvent) => {
      const msg = event.message || 'Unhandled runtime error in simulation UI.';
      setSimError(msg);
      setDiagnostic((prev) => ({
        ...prev,
        phase: 'failed',
        completedOrFailed: 'failed',
        errorMessage: msg,
        lastUpdatedIso: new Date().toISOString(),
      }));
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error ? reason.message : String(reason ?? 'Unhandled promise rejection.');
      setSimError(msg);
      setDiagnostic((prev) => ({
        ...prev,
        phase: 'failed',
        completedOrFailed: 'failed',
        errorMessage: msg,
        lastUpdatedIso: new Date().toISOString(),
      }));
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);

    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      if (simRafRef.current !== null) {
        window.cancelAnimationFrame(simRafRef.current);
      }
      if (simTimerRef.current !== null) {
        window.clearTimeout(simTimerRef.current);
      }
      if (simFallbackRef.current !== null) {
        window.clearTimeout(simFallbackRef.current);
      }
    };
  }, []);

  const [datasets, setDatasets] = useState<DatasetContainer[]>([]);
  const [weatherDatasets, setWeatherDatasets] = useState<WeatherDatasetContainer[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);

  const [calibration, setCalibration] = useState<CalibrationResult | null>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [comparison, setComparison] = useState<ComparativeAnalysisResult | null>(null);

  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>(() => [
    {
      id: 'init-sim',
      timestampIso: new Date().toISOString(),
      action: 'Initial Monte Carlo Simulation Executed',
      detail: `${DEFAULT_PARAMETERS.numPaths.toLocaleString()} paths · horizon ${DEFAULT_PARAMETERS.horizonHours}h · seed ${DEFAULT_PARAMETERS.seed}`,
    },
  ]);

  const appendLog = useCallback((action: string, detail: string) => {
    setActivityLog((prev) => [
      {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestampIso: new Date().toISOString(),
        action,
        detail,
      },
      ...prev.slice(0, 19),
    ]);
  }, []);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) ?? null,
    [datasets, activeDatasetId]
  );

  const risk = useMemo(() => computeRiskMetrics(simulation, undefined, false), [simulation]);

  const executeSimulation = useCallback(
    (nextParams: ModelParameters, logLabel = 'Monte Carlo Simulation Completed') => {
      if (isSimulatingRef.current) {
        return;
      }

      setDiagnostic((prev) => ({
        ...prev,
        phase: 'clicked',
        buttonClicked: true,
        validationPassed: null,
        simulationStarted: false,
        completedOrFailed: 'none',
        paths: nextParams.numPaths,
        seed: nextParams.seed,
        errorMessage: null,
        lastUpdatedIso: new Date().toISOString(),
      }));

      const check = validateParameters(nextParams);
      if (!check.valid) {
        const msg = check.errors[0];
        setSimError(msg);
        setDiagnostic((prev) => ({
          ...prev,
          phase: 'failed',
          buttonClicked: true,
          validationPassed: false,
          simulationStarted: false,
          completedOrFailed: 'failed',
          errorMessage: msg,
          lastUpdatedIso: new Date().toISOString(),
        }));
        return;
      }

      if (simRafRef.current !== null) {
        window.cancelAnimationFrame(simRafRef.current);
        simRafRef.current = null;
      }
      if (simTimerRef.current !== null) {
        window.clearTimeout(simTimerRef.current);
        simTimerRef.current = null;
      }
      if (simFallbackRef.current !== null) {
        window.clearTimeout(simFallbackRef.current);
        simFallbackRef.current = null;
      }

      setSimError(null);
      isSimulatingRef.current = true;
      setIsSimulating(true);
      setDiagnostic((prev) => ({
        ...prev,
        phase: 'running',
        buttonClicked: true,
        validationPassed: true,
        simulationStarted: true,
        completedOrFailed: 'none',
        errorMessage: null,
        lastUpdatedIso: new Date().toISOString(),
      }));

      let started = false;
      const runSimulationBody = (callbackSource: 'rAF+timer' | 'fallback-timer') => {
        if (started) return;
        started = true;
        if (simRafRef.current !== null) {
          window.cancelAnimationFrame(simRafRef.current);
          simRafRef.current = null;
        }
        if (simTimerRef.current !== null) {
          window.clearTimeout(simTimerRef.current);
          simTimerRef.current = null;
        }
        if (simFallbackRef.current !== null) {
          window.clearTimeout(simFallbackRef.current);
          simFallbackRef.current = null;
        }
        try {
          const result = runMonteCarloSimulation(nextParams);
          setSimulation(result);
          appendLog(
            logLabel,
            `${nextParams.numPaths.toLocaleString()} paths · mean ${result.summary.overallMean.toFixed(2)} ${nextParams.unit} · peak prob ${(result.summary.peakExceedanceProbability * 100).toFixed(1)}% (${result.summary.executionTimeMs}ms)`
          );
          setDiagnostic((prev) => ({
            ...prev,
            phase: 'completed',
            buttonClicked: true,
            validationPassed: true,
            simulationStarted: true,
            completedOrFailed: 'completed',
            runCount: prev.runCount + 1,
            paths: result.terminalValues.length,
            seed: result.parameters.seed,
            executionTimeMs: result.summary.executionTimeMs,
            callbackSource,
            errorMessage: null,
            lastUpdatedIso: result.timestampIso,
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Simulation failed.';
          setSimError(msg);
          setDiagnostic((prev) => ({
            ...prev,
            phase: 'failed',
            buttonClicked: true,
            validationPassed: true,
            simulationStarted: true,
            completedOrFailed: 'failed',
            callbackSource,
            errorMessage: msg,
            lastUpdatedIso: new Date().toISOString(),
          }));
        } finally {
          isSimulatingRef.current = false;
          setIsSimulating(false);
        }
      };

      // Yield a paint frame so loading indicator displays, with a 60ms fallback if rAF is throttled
      simRafRef.current = window.requestAnimationFrame(() => {
        simRafRef.current = null;
        simTimerRef.current = window.setTimeout(() => runSimulationBody('rAF+timer'), 16);
      });
      simFallbackRef.current = window.setTimeout(() => runSimulationBody('fallback-timer'), 60);
    },
    [appendLog]
  );

  const handleRunActiveSimulation = useCallback(() => {
    executeSimulation(paramsRef.current);
  }, [executeSimulation]);

  const handleUpdateParams = useCallback((next: ModelParameters) => {
    paramsRef.current = next;
    setParams(next);
  }, []);

  const handleAddDataset = useCallback(
    (ds: DatasetContainer) => {
      setDatasets((prev) => [ds, ...prev]);
      setActiveDatasetId(ds.id);
      appendLog(
        ds.isSyntheticDemo ? 'Synthetic Demo Dataset Loaded' : 'Empirical CSV Uploaded',
        `${ds.name} · ${ds.cleaning.validRowsKept.toLocaleString()} valid rows (${ds.unit})`
      );
    },
    [appendLog]
  );

  const handleRemoveDataset = useCallback(
    (id: string) => {
      setDatasets((prev) => {
        const filtered = prev.filter((d) => d.id !== id);
        if (activeDatasetId === id) {
          setActiveDatasetId(filtered[0]?.id ?? null);
        }
        return filtered;
      });
    },
    [activeDatasetId]
  );

  const handleUpdateDatasetUnit = useCallback((id: string, unit: MeasurementUnit) => {
    setDatasets((prev) => prev.map((d) => (d.id === id ? { ...d, unit } : d)));
  }, []);

  const handleUpdateDataset = useCallback(
    (updated: DatasetContainer) => {
      setDatasets((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      appendLog(
        'Dataset Registry Updated',
        `${updated.name} · ${updated.cleaning.validRowsKept.toLocaleString()} rows${updated.weatherAligned ? ' · Weather aligned' : ''}`
      );
    },
    [appendLog]
  );

  const handleAddWeatherDataset = useCallback(
    (wx: WeatherDatasetContainer) => {
      setWeatherDatasets((prev) => [wx, ...prev]);
      appendLog(
        'Weather Dataset Uploaded',
        `${wx.name} · ${wx.validRowsKept.toLocaleString()} rows (${wx.availableVariables.join(', ')})`
      );
    },
    [appendLog]
  );

  const handleRemoveWeatherDataset = useCallback((id: string) => {
    setWeatherDatasets((prev) => prev.filter((w) => w.id !== id));
  }, []);

  const handleApplySeasonalToModel = useCallback(
    (L: number, A: number, phi: number) => {
      const unit = activeDataset?.unit ?? params.unit;
      let startHourOfDay = params.startHourOfDay;
      let initialDeviation = params.initialDeviation;
      if (activeDataset && activeDataset.records.length > 0) {
        const lastRec = activeDataset.records[activeDataset.records.length - 1];
        const d = new Date(lastRec.timestampMs);
        const lastHr = d.getUTCHours() + d.getUTCMinutes() / 60;
        const mLast = L + A * Math.sin((2 * Math.PI * lastHr) / 24 + phi);
        initialDeviation = Number((lastRec.demand - mLast).toFixed(3));
        startHourOfDay = Math.round(lastHr) % 24;
      }
      const next: ModelParameters = {
        ...params,
        averageDemand: L,
        seasonalAmplitude: A,
        seasonalPhase: phi,
        initialDeviation,
        startHourOfDay,
        capacityThreshold: Number((L + A + 2 * params.sigma).toFixed(2)),
        unit,
      };
      handleUpdateParams(next);
      executeSimulation(next, 'Synced Seasonal Baseline to Simulator');
    },
    [activeDataset, params, handleUpdateParams, executeSimulation]
  );

  const handleApplyCalibratedToModel = useCallback(
    (cal: CalibrationResult, unit: MeasurementUnit) => {
      const L = Number(cal.seasonal.L.toFixed(3));
      const A = Number(cal.seasonal.A.toFixed(3));
      const phi = Number(cal.seasonal.phi.toFixed(4));
      const theta = Number(cal.ou.theta.value.toFixed(4));
      const mu = Number(cal.ou.mu.value.toFixed(4));
      const sigma = Number(cal.ou.sigma.value.toFixed(4));
      const capacityThreshold = Number((L + A + 2.2 * sigma).toFixed(2));

      let startHourOfDay = params.startHourOfDay;
      let initialDeviation = 0;
      let lastDayOffsetHours = 0;

      if (activeDataset && activeDataset.records.length > 0) {
        const lastRec = activeDataset.records[activeDataset.records.length - 1];
        const d = new Date(lastRec.timestampMs);
        const lastHr = d.getUTCHours() + d.getUTCMinutes() / 60;
        lastDayOffsetHours = d.getUTCDay() * 24;
        startHourOfDay = Math.round(lastHr) % 24;

        let mLast = L + A * Math.sin((2 * Math.PI * lastHr) / 24 + phi);
        for (const h of cal.seasonal.additionalHarmonics) {
          const tVal = h.id === 'weekly' ? lastDayOffsetHours + lastHr : lastHr;
          mLast += h.amplitude * Math.sin((2 * Math.PI * tVal) / h.periodHours + h.phaseRadians);
        }
        initialDeviation = Number((lastRec.demand - mLast).toFixed(3));
      }

      const cal12h = cal.seasonal.additionalHarmonics.find((h) => h.periodHours === 12);
      const cal168h = cal.seasonal.additionalHarmonics.find((h) => h.periodHours === 168);

      const nextHarmonics = DEFAULT_PARAMETERS.additionalHarmonics.map((h) => {
        if (h.periodHours === 12 && cal12h) {
          return {
            ...h,
            amplitude: Number(cal12h.amplitude.toFixed(3)),
            phaseRadians: Number(cal12h.phaseRadians.toFixed(4)),
            enabled: cal12h.amplitude > 1e-6,
          };
        }
        if (h.periodHours === 168 && cal168h) {
          // Align weekly phase at t=0 with last observed day-of-week
          const alignedPhase = cal168h.phaseRadians + (2 * Math.PI * lastDayOffsetHours) / 168;
          return {
            ...h,
            amplitude: Number(cal168h.amplitude.toFixed(3)),
            phaseRadians: Number(alignedPhase.toFixed(4)),
            enabled: cal168h.amplitude > 1e-6,
          };
        }
        return { ...h, amplitude: 0, enabled: false };
      });

      const next: ModelParameters = {
        ...params,
        averageDemand: L,
        seasonalAmplitude: A,
        seasonalPhase: phi,
        theta,
        mu,
        sigma,
        initialDeviation,
        startHourOfDay,
        capacityThreshold,
        unit,
        additionalHarmonics: nextHarmonics,
      };
      handleUpdateParams(next);
      executeSimulation(next, `Calibrated Parameters Applied (${cal.datasetName})`);
    },
    [activeDataset, params, handleUpdateParams, executeSimulation]
  );

  const handleResetParameters = useCallback(() => {
    const resetCopy: ModelParameters = {
      ...DEFAULT_PARAMETERS,
      additionalHarmonics: DEFAULT_PARAMETERS.additionalHarmonics.map((h) => ({ ...h })),
    };
    handleUpdateParams(resetCopy);
    executeSimulation(resetCopy, 'Simulator Parameters Reset to Default');
  }, [handleUpdateParams, executeSimulation]);

  const handleRunWithPathCount = useCallback(
    (numPaths: number, newSeed?: number) => {
      const latest = paramsRef.current;
      const next: ModelParameters = {
        ...latest,
        numPaths,
        seed: newSeed ?? latest.seed,
      };
      const check = validateParameters(next);
      if (!check.valid) {
        setSimError(check.errors[0]);
        return;
      }
      handleUpdateParams(next);
      executeSimulation(next);
    },
    [handleUpdateParams, executeSimulation]
  );

  const handleSyncRiskConfigToSimulator = useCallback(
    (nextParams: ModelParameters) => {
      const check = validateParameters(nextParams);
      if (!check.valid) {
        setSimError(check.errors[0]);
        return;
      }
      handleUpdateParams(nextParams);
      executeSimulation(
        nextParams,
        `Risk Configuration Synced (${nextParams.numPaths.toLocaleString()} paths · C=${nextParams.capacityThreshold.toFixed(1)} ${nextParams.unit})`
      );
    },
    [handleUpdateParams, executeSimulation]
  );

  return (
    <LayoutShell
      activeModule={activeModule}
      onSelectModule={setActiveModule}
      activeDataset={activeDataset}
      simulation={simulation}
      isSimulating={isSimulating}
      onRunSimulation={handleRunActiveSimulation}
      simError={simError}
      onDismissSimError={() => setSimError(null)}
      diagnostic={diagnostic}
    >
      {activeModule === 'overview' && (
        <OverviewDashboard
          simulation={simulation}
          risk={risk}
          activeDataset={activeDataset}
          activityLog={activityLog}
          simError={simError}
          diagnostic={diagnostic}
          onNavigate={setActiveModule}
        />
      )}

      {activeModule === 'historical-data' && (
        <HistoricalDataModule
          datasets={datasets}
          weatherDatasets={weatherDatasets}
          activeDatasetId={activeDatasetId}
          onAddDataset={handleAddDataset}
          onUpdateDataset={handleUpdateDataset}
          onSelectActiveDataset={setActiveDatasetId}
          onRemoveDataset={handleRemoveDataset}
          onUpdateDatasetUnit={handleUpdateDatasetUnit}
          onAddWeatherDataset={handleAddWeatherDataset}
          onRemoveWeatherDataset={handleRemoveWeatherDataset}
        />
      )}

      {activeModule === 'mathematical-models' && (
        <MathematicalModelsModule
          simulation={simulation}
          params={params}
          calibration={calibration}
        />
      )}

      {activeModule === 'model-configuration' && (
        <ModelConfigurationModule
          params={params}
          onChangeParams={handleUpdateParams}
          onRunSimulation={handleRunActiveSimulation}
          isSimulating={isSimulating}
        />
      )}

      {activeModule === 'monte-carlo' && (
        <MonteCarloModule
          simulation={simulation}
          params={params}
          isSimulating={isSimulating}
          onRunWithPathCount={handleRunWithPathCount}
        />
      )}

      {activeModule === 'demand-forecasting' && (
        <DemandForecastingModule
          params={params}
          activeDataset={activeDataset}
          calibration={calibration}
          onNavigate={setActiveModule}
          onApplySeasonalToModel={handleApplySeasonalToModel}
        />
      )}

      {activeModule === 'risk-analysis' && (
        <RiskAnalysisModule
          simulation={simulation}
          params={params}
          isSimulating={isSimulating}
          activeDataset={activeDataset}
          calibration={calibration}
          onRunActiveSimulation={handleRunActiveSimulation}
          onSyncRiskConfigToSimulator={handleSyncRiskConfigToSimulator}
          onNavigate={setActiveModule}
        />
      )}

      {activeModule === 'parameter-calibration' && (
        <ParameterCalibrationModule
          activeDataset={activeDataset}
          params={params}
          calibration={calibration}
          onSetCalibration={(res) => {
            setCalibration(res);
            appendLog(
              'OU Parameters Calibrated',
              `${res.datasetName} · θ=${res.ou.theta.value.toFixed(3)} · σ=${res.ou.sigma.value.toFixed(3)}`
            );
          }}
          onApplyCalibratedToModel={handleApplyCalibratedToModel}
          onResetParameters={handleResetParameters}
          onNavigate={setActiveModule}
        />
      )}

      {activeModule === 'model-validation' && (
        <ModelValidationModule
          activeDataset={activeDataset}
          validation={validation}
          onSetValidation={(res) => {
            setValidation(res);
            appendLog(
              'Chronological Validation Executed',
              `${res.datasetName} · RMSE=${res.metrics.rmseModel.toFixed(3)} · 90% PI Cov=${res.metrics.coverage90Pct.toFixed(1)}%`
            );
          }}
          onNavigate={setActiveModule}
        />
      )}

      {activeModule === 'comparative-analysis' && (
        <ComparativeAnalysisModule
          datasets={datasets}
          comparison={comparison}
          onSetComparison={(res) => {
            setComparison(res);
            appendLog(
              'Comparative Analysis Executed',
              `${res.pakistan.label} (${res.pakistan.originalUnit}) vs ${res.international.label} (${res.international.originalUnit})`
            );
          }}
          onAddDataset={handleAddDataset}
          onNavigate={setActiveModule}
        />
      )}

      {activeModule === 'research-reports' && (
        <ResearchReportsModule
          simulation={simulation}
          risk={risk}
          activeDataset={activeDataset}
          calibration={calibration}
          validation={validation}
          comparison={comparison}
        />
      )}

      {activeModule === 'documentation' && <MathematicalDocumentationModule />}
    </LayoutShell>
  );
}
