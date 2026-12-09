import React, { useState } from 'react';
import { HelpCircle, AlertTriangle, Database } from 'lucide-react';
import { DatasetContainer, ModuleId } from '../engine/types';

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ title, subtitle, action }) => (
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-800/80 mb-6">
    <div>
      <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-100">
        {title}
      </h2>
      {subtitle && (
        <p className="mt-1 text-sm text-slate-400 max-w-3xl leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
    {action && <div className="shrink-0 flex items-center gap-3">{action}</div>}
  </div>
);

export const KpiMetricCard: React.FC<{
  label: string;
  value: string;
  unit?: string;
  detail: string;
  tone?: 'default' | 'cyan' | 'emerald' | 'amber' | 'rose';
}> = ({ label, value, unit, detail, tone = 'default' }) => {
  const toneClass =
    tone === 'cyan'
      ? 'text-cyan-400'
      : tone === 'emerald'
      ? 'text-emerald-400'
      : tone === 'amber'
      ? 'text-amber-400'
      : tone === 'rose'
      ? 'text-rose-400'
      : 'text-slate-100';

  return (
    <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 flex flex-col justify-between">
      <div className="text-xs font-medium tracking-wider uppercase text-slate-400">
        {label}
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span className={`text-2xl sm:text-3xl font-mono font-semibold tabular-nums tracking-tight ${toneClass}`}>
          {value}
        </span>
        {unit && (
          <span className="text-xs font-mono text-slate-400 uppercase">{unit}</span>
        )}
      </div>
      <div className="mt-2.5 text-xs text-slate-400 font-mono tabular-nums truncate">
        {detail}
      </div>
    </div>
  );
};

export const ParameterTooltip: React.FC<{
  text: string;
}> = ({ text }) => {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center ml-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label="Parameter explanation"
        className="text-slate-500 hover:text-cyan-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 rounded p-0.5 transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute z-40 bottom-full left-1/2 -translate-x-1/2 mb-2 w-64 p-3 rounded-md bg-[#060A14] border border-slate-700 text-xs text-slate-200 leading-relaxed shadow-xl pointer-events-none"
        >
          {text}
        </span>
      )}
    </span>
  );
};

export const SyntheticDemoBanner: React.FC<{ dataset: DatasetContainer }> = ({ dataset }) => {
  if (!dataset.isSyntheticDemo) return null;
  return (
    <div className="mb-5 bg-amber-950/25 border border-amber-700/50 rounded-lg px-4 py-3 flex items-start gap-3 text-xs text-amber-200">
      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
      <div>
        <span className="font-semibold text-amber-300">Synthetic Demonstration Dataset Active:</span>{' '}
        <span className="font-mono">{dataset.name}</span> is synthetically generated strictly for pipeline verification and educational demonstration. It does not represent real empirical observations; upload verified REWD-P or ENTSO-E CSV files in Historical Data for empirical research findings.
      </div>
    </div>
  );
};

export const EmptyDatasetNotice: React.FC<{
  title: string;
  description: string;
  onNavigate: (mod: ModuleId) => void;
}> = ({ title, description, onNavigate }) => (
  <div className="bg-[#0B1222] border border-slate-800 rounded-lg p-8 text-center max-w-2xl mx-auto my-8">
    <div className="w-10 h-10 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-cyan-400 mb-4">
      <Database className="w-5 h-5" />
    </div>
    <h3 className="text-base font-semibold text-slate-100">{title}</h3>
    <p className="mt-2 text-sm text-slate-400 leading-relaxed">{description}</p>
    <div className="mt-6 flex justify-center">
      <button
        type="button"
        onClick={() => onNavigate('historical-data')}
        className="px-4 py-2 text-xs font-medium rounded-md bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap"
      >
        Open Historical Data Module
      </button>
    </div>
  </div>
);

export const ChartPanel: React.FC<{
  title: string;
  subtitle?: string;
  rightMeta?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, rightMeta, children }) => (
  <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 mb-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
        {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
      </div>
      {rightMeta && (
        <div className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
          {rightMeta}
        </div>
      )}
    </div>
    {children}
  </div>
);

export const RECHARTS_TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#060A14',
  border: '1px solid #1E293B',
  borderRadius: '6px',
  fontSize: '12px',
  fontFamily: '"JetBrains Mono", monospace',
  color: '#E2E8F0',
};

const HIDDEN_TOOLTIP_KEYS = new Set([
  'base90',
  'base95',
  'base50',
  'band90Base',
  'baseHourly90',
  'baseHourly50',
]);

export const FilteredTooltipContent: React.FC<{
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | string;
    dataKey?: string | number;
    color?: string;
  }>;
  label?: string | number;
}> = ({ active, payload, label }) => {
  if (!active || !payload || payload.length === 0) return null;
  const visible = payload.filter(
    (entry) =>
      entry.value !== null &&
      entry.value !== undefined &&
      !HIDDEN_TOOLTIP_KEYS.has(String(entry.dataKey ?? ''))
  );
  if (visible.length === 0) return null;

  return (
    <div className="bg-[#060A14] border border-slate-700 rounded-md px-3 py-2 text-xs font-mono shadow-xl">
      <div className="text-slate-400 mb-1 border-b border-slate-800 pb-1">{String(label ?? '')}</div>
      <div className="space-y-0.5">
        {visible.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 tabular-nums">
            <span className="text-slate-300">{entry.name}:</span>
            <span style={{ color: entry.color || '#22D3EE' }}>
              {typeof entry.value === 'number' ? entry.value.toFixed(2) : entry.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const NumericInput: React.FC<{
  value: number;
  onChangeValue: (val: number) => void;
  min?: number;
  max?: number;
  step?: string | number;
  integer?: boolean;
  className?: string;
  ariaLabel?: string;
}> = ({
  value,
  onChangeValue,
  min,
  max,
  step = 'any',
  integer = false,
  className = 'w-full bg-[#060A14] border border-slate-700 rounded px-3 py-2 text-xs font-mono text-slate-100 tabular-nums',
  ariaLabel,
}) => {
  const [draft, setDraft] = React.useState<string>(String(value));
  const [focused, setFocused] = React.useState<boolean>(false);

  React.useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);
    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') {
      return;
    }
    const parsed = integer ? Math.round(Number(raw)) : Number(raw);
    if (Number.isFinite(parsed)) {
      onChangeValue(parsed);
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const trimmed = draft.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      setDraft(String(value));
      return;
    }
    let parsed = integer ? Math.round(Number(trimmed)) : Number(trimmed);
    if (!Number.isFinite(parsed)) {
      parsed = value;
    }
    if (min !== undefined && parsed < min) parsed = min;
    if (max !== undefined && parsed > max) parsed = max;
    setDraft(String(parsed));
    onChangeValue(parsed);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
    />
  );
};
