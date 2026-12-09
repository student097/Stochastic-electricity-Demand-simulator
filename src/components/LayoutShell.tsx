import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Compass,
  Database,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Layers,
  Menu,
  Play,
  ShieldAlert,
  Sliders,
  TrendingUp,
  X,
  Loader2,
} from 'lucide-react';
import { DatasetContainer, ModuleId, SimulationDiagnosticState, SimulationResult } from '../engine/types';

export interface NavItem {
  id: ModuleId;
  label: string;
  group: 'Core' | 'Analytics' | 'Research';
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview Dashboard', group: 'Core', icon: Activity },
  { id: 'historical-data', label: 'Historical Data', group: 'Core', icon: Database },
  { id: 'mathematical-models', label: 'Mathematical Models', group: 'Core', icon: Layers },
  { id: 'model-configuration', label: 'Model Configuration', group: 'Core', icon: Sliders },
  { id: 'monte-carlo', label: 'Monte Carlo Simulator', group: 'Analytics', icon: BarChart3 },
  { id: 'demand-forecasting', label: 'Demand Forecasting', group: 'Analytics', icon: TrendingUp },
  { id: 'risk-analysis', label: 'Risk Analysis', group: 'Analytics', icon: ShieldAlert },
  { id: 'parameter-calibration', label: 'Parameter Calibration', group: 'Analytics', icon: Compass },
  { id: 'model-validation', label: 'Model Validation', group: 'Research', icon: FileSpreadsheet },
  { id: 'comparative-analysis', label: 'Comparative Analysis', group: 'Research', icon: GitCompare },
  { id: 'research-reports', label: 'Research Reports', group: 'Research', icon: FileText },
  { id: 'documentation', label: 'Mathematical Documentation', group: 'Research', icon: BookOpen },
];

interface LayoutShellProps {
  activeModule: ModuleId;
  onSelectModule: (id: ModuleId) => void;
  activeDataset: DatasetContainer | null;
  simulation: SimulationResult;
  isSimulating: boolean;
  onRunSimulation: () => void;
  simError?: string | null;
  onDismissSimError?: () => void;
  diagnostic?: SimulationDiagnosticState;
  children: React.ReactNode;
}

export const LayoutShell: React.FC<LayoutShellProps> = ({
  activeModule,
  onSelectModule,
  activeDataset,
  simulation,
  isSimulating,
  onRunSimulation,
  simError,
  onDismissSimError,
  diagnostic,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeModule) ?? NAV_ITEMS[0];
  const groups: Array<'Core' | 'Analytics' | 'Research'> = ['Core', 'Analytics', 'Research'];

  const renderNavList = () => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Primary modules">
      {groups.map((grp) => (
        <div key={grp}>
          <div className="px-3 mb-2 text-[11px] font-medium tracking-wider uppercase text-slate-500">
            {grp}
          </div>
          <ul className="space-y-0.5">
            {NAV_ITEMS.filter((i) => i.group === grp).map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeModule;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectModule(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors text-left whitespace-nowrap ${
                      isActive
                        ? 'bg-cyan-500/10 text-cyan-300 border border-cyan-500/30'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-400' : 'text-slate-500'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#060A14] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#080D1A] border-r border-slate-800/90 z-30">
        <div className="px-5 py-5 border-b border-slate-800/90">
          <div className="text-xs font-bold tracking-tight text-slate-100 leading-snug">
            STOCHASTIC ELECTRICITY DEMAND SIMULATOR
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400 leading-snug">
            Stochastic Modelling, Forecasting & Risk Analytics
          </div>
        </div>
        {renderNavList()}
        <div className="px-4 py-3 border-t border-slate-800/90 text-[11px] font-mono text-slate-400 tabular-nums space-y-1">
          <div className="flex justify-between">
            <span className="text-slate-500">Generated / Seed</span>
            <span>{simulation.terminalValues.length.toLocaleString()} · {simulation.parameters.seed}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Horizon / dt</span>
            <span>{simulation.parameters.horizonHours}h · {simulation.parameters.timeStepHours}h</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Last Run</span>
            <span>{simulation.timestampIso.slice(11, 19)} UTC · {simulation.summary.executionTimeMs}ms</span>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#080D1A] border-r border-slate-800 flex flex-col h-full z-10">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="text-xs font-bold text-slate-100 pr-2">
                STOCHASTIC DEMAND SIMULATOR
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-100 rounded-md"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavList()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-20 bg-[#060A14]/95 backdrop-blur border-b border-slate-800/90 px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-slate-100 rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2.5 min-w-0 text-sm">
              <span className="font-semibold text-slate-100 truncate">
                {currentNav.label}
              </span>
              <span className="hidden sm:inline text-slate-600" aria-hidden="true">/</span>
              <span className="hidden sm:inline text-xs font-mono text-slate-400 truncate">
                {activeDataset
                  ? `${activeDataset.name} (${activeDataset.unit}${activeDataset.isSyntheticDemo ? ' · Synthetic Demo' : ' · Empirical'})`
                  : 'No empirical CSV loaded · Model parameters active'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onRunSimulation}
              disabled={isSimulating}
              aria-busy={isSimulating}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSimulating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Simulating...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Simulation</span>
                </>
              )}
            </button>
          </div>
        </header>

        {diagnostic && (
          <div
            data-testid="sim-diagnostic-bar"
            className="bg-[#080D1A] border-b border-slate-800/90 px-4 sm:px-8 py-2 text-[11px] font-mono tabular-nums flex flex-wrap items-center justify-between gap-2 text-slate-300"
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-slate-500">
                Build: <span className="text-slate-300">{diagnostic.buildStamp}</span>
              </span>
              <span>
                1. Clicked:{' '}
                <span className={diagnostic.buttonClicked ? 'text-cyan-300 font-semibold' : 'text-slate-500'}>
                  {diagnostic.buttonClicked ? 'Yes' : 'Idle'}
                </span>
              </span>
              <span>
                2. Validation:{' '}
                <span
                  className={
                    diagnostic.validationPassed === true
                      ? 'text-emerald-300 font-semibold'
                      : diagnostic.validationPassed === false
                      ? 'text-rose-300 font-semibold'
                      : 'text-slate-500'
                  }
                >
                  {diagnostic.validationPassed === true
                    ? 'Passed'
                    : diagnostic.validationPassed === false
                    ? 'Failed'
                    : 'Pending'}
                </span>
              </span>
              <span>
                3. Started:{' '}
                <span className={diagnostic.simulationStarted ? 'text-cyan-300 font-semibold' : 'text-slate-500'}>
                  {diagnostic.simulationStarted ? 'Yes' : 'No'}
                </span>
              </span>
              <span>
                4. Status:{' '}
                <span
                  className={
                    diagnostic.completedOrFailed === 'completed'
                      ? 'text-emerald-300 font-semibold'
                      : diagnostic.completedOrFailed === 'failed'
                      ? 'text-rose-300 font-semibold'
                      : diagnostic.phase === 'running'
                      ? 'text-amber-300 font-semibold'
                      : 'text-slate-400'
                  }
                >
                  {diagnostic.completedOrFailed === 'completed'
                    ? `Completed (Run #${diagnostic.runCount} · ${diagnostic.paths.toLocaleString()} paths · ${diagnostic.executionTimeMs ?? simulation.summary.executionTimeMs}ms${diagnostic.callbackSource ? ` · ${diagnostic.callbackSource}` : ''})`
                    : diagnostic.completedOrFailed === 'failed'
                    ? `Failed (${diagnostic.errorMessage ?? 'Error'})`
                    : diagnostic.phase === 'running'
                    ? 'Running...'
                    : `Initial (Run #${diagnostic.runCount} · ${simulation.terminalValues.length.toLocaleString()} paths)`}
                </span>
              </span>
            </div>
            <span className="text-slate-500">
              {diagnostic.lastUpdatedIso.slice(11, 19)} UTC
            </span>
          </div>
        )}

        {simError && (
          <div
            role="alert"
            className="sticky top-16 z-20 bg-rose-950/95 backdrop-blur border-b border-rose-700/70 px-4 sm:px-8 py-2.5 flex items-center justify-between gap-4 text-xs text-rose-100"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="truncate sm:whitespace-normal">{simError}</span>
            </div>
            {onDismissSimError && (
              <button
                type="button"
                onClick={onDismissSimError}
                aria-label="Dismiss simulation error"
                className="p-1 text-rose-300 hover:text-white rounded transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
