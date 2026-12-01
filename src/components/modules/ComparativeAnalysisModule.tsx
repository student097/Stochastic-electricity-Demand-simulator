import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GitCompare, AlertTriangle, Clock, Download } from 'lucide-react';
import {
  ComparativeAnalysisResult,
  DatasetContainer,
  ModuleId,
} from '../../engine/types';
import { comparePakistanVsInternational } from '../../engine/comparison';
import { generateSyntheticDemoDataset } from '../../engine/csvParser';
import { triggerTextDownload } from '../../engine/reportExporter';
import {
  ChartPanel,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
} from '../ScientificUI';

interface ComparativeAnalysisModuleProps {
  datasets: DatasetContainer[];
  comparison: ComparativeAnalysisResult | null;
  onSetComparison: (res: ComparativeAnalysisResult) => void;
  onAddDataset: (ds: DatasetContainer) => void;
  onNavigate: (mod: ModuleId) => void;
}

export const ComparativeAnalysisModule: React.FC<ComparativeAnalysisModuleProps> = ({
  datasets,
  comparison,
  onSetComparison,
  onAddDataset,
  onNavigate,
}) => {
  const pkCandidates = datasets.filter(
    (d) =>
      d.sourceType === 'pakistan-rewdp' ||
      d.sourceType === 'pakistan-neeca' ||
      d.sourceType === 'custom'
  );
  const intlCandidates = datasets.filter(
    (d) => d.sourceType === 'international-entsoe' || d.sourceType === 'custom'
  );

  const [pkId, setPkId] = useState<string>(pkCandidates[0]?.id ?? '');
  const [intlId, setIntlId] = useState<string>(intlCandidates[0]?.id ?? '');
  const [compError, setCompError] = useState<string | null>(null);

  useEffect(() => {
    if (!pkId && pkCandidates.length > 0) setPkId(pkCandidates[0].id);
  }, [pkCandidates, pkId]);

  useEffect(() => {
    if (!intlId && intlCandidates.length > 0) setIntlId(intlCandidates[0].id);
  }, [intlCandidates, intlId]);

  const hasEmpiricalPk = datasets.some(
    (d) =>
      !d.isSyntheticDemo &&
      (d.sourceType === 'pakistan-rewdp' || d.sourceType === 'pakistan-neeca')
  );
  const hasEmpiricalIntl = datasets.some(
    (d) => !d.isSyntheticDemo && d.sourceType === 'international-entsoe'
  );

  const handleRunComparison = () => {
    setCompError(null);
    const pkDs = datasets.find((d) => d.id === pkId);
    const intlDs = datasets.find((d) => d.id === intlId);
    if (!pkDs || !intlDs) {
      setCompError('Select both a Pakistan (REWD-P) dataset and an International (ENTSO-E) dataset.');
      return;
    }
    try {
      const res = comparePakistanVsInternational(pkDs, intlDs);
      onSetComparison(res);
    } catch (err) {
      setCompError(err instanceof Error ? err.message : 'Comparison failed.');
    }
  };

  const handleLoadBothSyntheticDemos = () => {
    const pkDemo = generateSyntheticDemoDataset('pakistan-rewdp', 14);
    const intlDemo = generateSyntheticDemoDataset('international-entsoe', 14);
    onAddDataset(pkDemo);
    onAddDataset(intlDemo);
    setPkId(pkDemo.id);
    setIntlId(intlDemo.id);
    const res = comparePakistanVsInternational(pkDemo, intlDemo);
    onSetComparison(res);
  };

  const handleDownloadComparisonMarkdown = () => {
    if (!comparison) return;
    const pk = comparison.pakistan;
    const intl = comparison.international;
    const md = [
      '# Scale-Invariant Comparative Electricity Demand Analysis',
      '',
      `- **Generated**: ${new Date().toISOString()}`,
      `- **Pakistan Series**: ${pk.label} (${pk.originalUnit} · ${pk.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'})`,
      `- **International Series**: ${intl.label} (${intl.originalUnit} · ${intl.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'})`,
      `- **Normalization Protocol**: ${comparison.methodologyNote}`,
      '',
      '| Metric | Pakistan | International |',
      '| --- | ---: | ---: |',
      `| Coefficient of Variation (CV %) | ${pk.coefficientOfVariation.toFixed(2)}% | ${intl.coefficientOfVariation.toFixed(2)}% |`,
      `| Normalized Seasonal Amplitude (A / L) | ${(pk.normalizedAmplitudeRatio * 100).toFixed(2)}% | ${(intl.normalizedAmplitudeRatio * 100).toFixed(2)}% |`,
      `| Mean-Reversion Speed θ (h⁻¹) | ${pk.thetaPerHour.toFixed(4)} | ${intl.thetaPerHour.toFixed(4)} |`,
      `| Shock Half-Life ln(2)/θ (h) | ${pk.halfLifeHours?.toFixed(2) ?? '∞'} h | ${intl.halfLifeHours?.toFixed(2) ?? '∞'} h |`,
      `| Normalized Volatility (σ / Mean · %/√h) | ${pk.normalizedVolatility.toFixed(2)}% | ${intl.normalizedVolatility.toFixed(2)}% |`,
      `| Relative 90% PI Width ((P95−P05)/P50) | ${pk.relativePI90WidthPct.toFixed(2)}% | ${intl.relativePI90WidthPct.toFixed(2)}% |`,
      `| Out-of-Sample Normalized RMSE (% Mean) | ${pk.validationRmseNormalized !== null ? pk.validationRmseNormalized.toFixed(2) + '%' : 'N/A'} | ${intl.validationRmseNormalized !== null ? intl.validationRmseNormalized.toFixed(2) + '%' : 'N/A'} |`,
      `| Out-of-Sample 90% PI Coverage | ${pk.validationCoverage90Pct !== null ? pk.validationCoverage90Pct.toFixed(1) + '%' : 'N/A'} | ${intl.validationCoverage90Pct !== null ? intl.validationCoverage90Pct.toFixed(1) + '%' : 'N/A'} |`,
    ].join('\n');
    triggerTextDownload(
      `Comparative_Analysis_${new Date().toISOString().slice(0, 10)}.md`,
      md,
      'text/markdown;charset=utf-8;'
    );
  };

  const hourlyComparisonData = comparison
    ? comparison.pakistan.normalizedHourlyProfile.map((pkPt, idx) => ({
        hourLabel: pkPt.hourLabel,
        pkZ: Number(pkPt.zScore.toFixed(3)),
        intlZ: Number(comparison.international.normalizedHourlyProfile[idx].zScore.toFixed(3)),
        pkPct: Number(pkPt.pctOfMean.toFixed(2)),
        intlPct: Number(comparison.international.normalizedHourlyProfile[idx].pctOfMean.toFixed(2)),
      }))
    : [];

  const normalizedStructureData = comparison
    ? [
        {
          metric: 'CV (%)',
          pakistan: Number(comparison.pakistan.coefficientOfVariation.toFixed(2)),
          international: Number(comparison.international.coefficientOfVariation.toFixed(2)),
        },
        {
          metric: 'Amplitude A/L (%)',
          pakistan: Number((comparison.pakistan.normalizedAmplitudeRatio * 100).toFixed(2)),
          international: Number((comparison.international.normalizedAmplitudeRatio * 100).toFixed(2)),
        },
        {
          metric: 'Norm. Volatility σ/μ (%)',
          pakistan: Number(comparison.pakistan.normalizedVolatility.toFixed(2)),
          international: Number(comparison.international.normalizedVolatility.toFixed(2)),
        },
        {
          metric: 'Rel. 90% PI Width (%)',
          pakistan: Number(comparison.pakistan.relativePI90WidthPct.toFixed(2)),
          international: Number(comparison.international.relativePI90WidthPct.toFixed(2)),
        },
      ]
    : [];

  return (
    <div>
      <SectionHeader
        title="Comparative Analysis: Pakistan (REWD-P) vs. International (ENTSO-E)"
        subtitle="Scale-invariant statistical comparison of diurnal seasonality, mean-reversion speed θ, normalized volatility, and out-of-sample prediction interval reliability."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {comparison && (
              <button
                type="button"
                onClick={handleDownloadComparisonMarkdown}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#0B1222] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span>Export Comparison (.md)</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleRunComparison}
              disabled={datasets.length < 2}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Compare Normalized Profiles</span>
            </button>
          </div>
        }
      />

      {/* Explicit Pending Status when Empirical REWD-P or ENTSO-E Datasets Are Missing */}
      {(!hasEmpiricalPk || !hasEmpiricalIntl) && (
        <div className="mb-5 bg-amber-950/20 border border-amber-700/50 rounded-lg px-4 py-3 flex items-start gap-3 text-xs text-amber-200">
          <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-amber-300">
              Empirical Cross-Regional Comparison Status: PENDING
            </span>{' '}
            —{' '}
            {!hasEmpiricalPk && !hasEmpiricalIntl
              ? 'Both empirical Pakistan (REWD-P / NEECA) and International (ENTSO-E 6.1.A) datasets are currently unuploaded.'
              : !hasEmpiricalPk
              ? 'Empirical Pakistan (REWD-P / NEECA) dataset is pending upload.'
              : 'Empirical International (ENTSO-E 6.1.A) dataset is pending upload.'}{' '}
            Household kW and grid MW are never compared directly without Z-score and percentage-of-mean normalization. You may upload empirical files in Historical Data or load a clearly labeled synthetic pair below solely to test scale-normalization.
          </div>
        </div>
      )}

      {/* Selection Bar */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Pakistan Dataset (REWD-P Residential)
            </label>
            <select
              value={pkId}
              onChange={(e) => setPkId(e.target.value)}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-3 py-2 text-xs text-slate-100"
            >
              <option value="">-- Select Pakistan / Local Dataset --</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.unit} · {d.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              International Dataset (ENTSO-E Total Load)
            </label>
            <select
              value={intlId}
              onChange={(e) => setIntlId(e.target.value)}
              className="w-full bg-[#060A14] border border-slate-700 rounded px-3 py-2 text-xs text-slate-100"
            >
              <option value="">-- Select International / Grid Dataset --</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.unit} · {d.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical'})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800 text-xs">
          <span className="text-slate-400">
            Need both regional files? Upload CSV/XLSX/ZIP files in Historical Data or load a clearly labelled synthetic pair for normalization verification.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('historical-data')}
              className="px-3 py-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              Upload Empirical CSVs
            </button>
            <button
              type="button"
              onClick={handleLoadBothSyntheticDemos}
              className="px-3 py-1.5 rounded border border-amber-700/70 text-amber-300 hover:bg-amber-950/30"
            >
              Load Synthetic Demo Pair (kW vs MW)
            </button>
          </div>
        </div>
      </div>

      {compError && (
        <div className="mb-5 bg-rose-950/30 border border-rose-700/60 rounded-lg px-4 py-3 text-xs text-rose-200">
          {compError}
        </div>
      )}

      {comparison && (
        <>
          <div className="mb-6 bg-cyan-950/20 border border-cyan-800/50 rounded-lg px-4 py-3 flex items-start gap-3 text-xs text-cyan-100">
            <AlertTriangle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-cyan-300">Normalization Protocol: </span>
              {comparison.methodologyNote}
              {(comparison.pakistan.isSyntheticDemo || comparison.international.isSyntheticDemo) && (
                <span className="block mt-1 text-amber-300">
                  Note: At least one dataset in this comparison is a Synthetic Demonstration file, not empirical measurements.
                </span>
              )}
            </div>
          </div>

          {/* Normalized Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
            <ChartPanel
              title="Z-Score Standardized Diurnal Profile"
              subtitle="Hourly standardized load z(t) = (D(t) − μ_D) / σ_D removing absolute scale differences"
              rightMeta="Unitless (σ units)"
            >
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={hourlyComparisonData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="hourLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={16} />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={46} />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                    <Line type="monotone" dataKey="pkZ" name="Pakistan (REWD-P) Z-Score" stroke="#06B6D4" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="intlZ" name="International (ENTSO-E) Z-Score" stroke="#F59E0B" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>

            <ChartPanel
              title="Percentage-of-Mean Seasonal Shape (% of L)"
              subtitle="Relative diurnal swing expressed as percentage of each system's mean load"
              rightMeta="% of Mean Load"
            >
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={hourlyComparisonData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="hourLabel" stroke="#64748B" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={16} />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} width={48} unit="%" />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <ReferenceLine y={100} stroke="#475569" strokeDasharray="3 3" />
                    <Line type="monotone" dataKey="pkPct" name="Pakistan (% of Mean)" stroke="#06B6D4" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="intlPct" name="International (% of Mean)" stroke="#F59E0B" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          <div className="mb-6">
            <ChartPanel
              title="Scale-Invariant Volatility, Seasonality & Forecast Uncertainty Comparison"
              subtitle="Dimensionless percentage comparisons across CV, seasonal amplitude ratio A/L, normalized OU volatility σ/μ, and 48h relative 90% PI width"
              rightMeta="Scale-Free (%)"
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={normalizedStructureData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="metric" stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                    <YAxis stroke="#64748B" tick={{ fontSize: 11, fill: '#94A3B8' }} unit="%" width={48} />
                    <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="pakistan" name={`Pakistan (${comparison.pakistan.originalUnit})`} fill="#06B6D4" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="international" name={`International (${comparison.international.originalUnit})`} fill="#F59E0B" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartPanel>
          </div>

          {/* Comparative Matrix Table */}
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-100 mb-3">
              Scale-Invariant Stochastic & Validation Comparison Matrix
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4 text-left font-sans font-medium">Dimension</th>
                    <th className="py-2 pr-4 font-medium text-cyan-300">
                      Pakistan ({comparison.pakistan.originalUnit})
                    </th>
                    <th className="py-2 font-medium text-amber-300">
                      International ({comparison.international.originalUnit})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Data Classification</td>
                    <td className="py-2.5 pr-4">{comparison.pakistan.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical CSV'}</td>
                    <td className="py-2.5">{comparison.international.isSyntheticDemo ? 'Synthetic Demo' : 'Empirical CSV'}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Raw Mean ± Std (Reference Only)</td>
                    <td className="py-2.5 pr-4">
                      {comparison.pakistan.rawMean.toFixed(2)} ± {comparison.pakistan.rawStd.toFixed(2)} {comparison.pakistan.originalUnit}
                    </td>
                    <td className="py-2.5">
                      {comparison.international.rawMean.toFixed(1)} ± {comparison.international.rawStd.toFixed(1)} {comparison.international.originalUnit}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Coefficient of Variation (CV %)</td>
                    <td className="py-2.5 pr-4 text-cyan-300">{comparison.pakistan.coefficientOfVariation.toFixed(2)}%</td>
                    <td className="py-2.5 text-amber-300">{comparison.international.coefficientOfVariation.toFixed(2)}%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Normalized Seasonal Amplitude (A / L)</td>
                    <td className="py-2.5 pr-4">{(comparison.pakistan.normalizedAmplitudeRatio * 100).toFixed(2)}%</td>
                    <td className="py-2.5">{(comparison.international.normalizedAmplitudeRatio * 100).toFixed(2)}%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Mean-Reversion Speed θ (h⁻¹ · Scale Invariant)</td>
                    <td className="py-2.5 pr-4">{comparison.pakistan.thetaPerHour.toFixed(4)}</td>
                    <td className="py-2.5">{comparison.international.thetaPerHour.toFixed(4)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Shock Half-Life ln(2)/θ (hours)</td>
                    <td className="py-2.5 pr-4">{comparison.pakistan.halfLifeHours?.toFixed(2) ?? '∞'} h</td>
                    <td className="py-2.5">{comparison.international.halfLifeHours?.toFixed(2) ?? '∞'} h</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Normalized Volatility (σ / Mean · %/√h)</td>
                    <td className="py-2.5 pr-4">{comparison.pakistan.normalizedVolatility.toFixed(2)}%</td>
                    <td className="py-2.5">{comparison.international.normalizedVolatility.toFixed(2)}%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Standardized Residual Std (ε / σ_D)</td>
                    <td className="py-2.5 pr-4">{comparison.pakistan.standardizedResidualStd.toFixed(3)}</td>
                    <td className="py-2.5">{comparison.international.standardizedResidualStd.toFixed(3)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Relative 90% PI Width ((P95−P05)/P50)</td>
                    <td className="py-2.5 pr-4">{comparison.pakistan.relativePI90WidthPct.toFixed(2)}%</td>
                    <td className="py-2.5">{comparison.international.relativePI90WidthPct.toFixed(2)}%</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Out-of-Sample Normalized RMSE (% of Mean)</td>
                    <td className="py-2.5 pr-4">
                      {comparison.pakistan.validationRmseNormalized !== null
                        ? `${comparison.pakistan.validationRmseNormalized.toFixed(2)}%`
                        : 'N/A'}
                    </td>
                    <td className="py-2.5">
                      {comparison.international.validationRmseNormalized !== null
                        ? `${comparison.international.validationRmseNormalized.toFixed(2)}%`
                        : 'N/A'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-left font-sans text-slate-300">Out-of-Sample 90% PI Coverage</td>
                    <td className="py-2.5 pr-4">
                      {comparison.pakistan.validationCoverage90Pct !== null
                        ? `${comparison.pakistan.validationCoverage90Pct.toFixed(1)}%`
                        : 'N/A'}
                    </td>
                    <td className="py-2.5">
                      {comparison.international.validationCoverage90Pct !== null
                        ? `${comparison.international.validationCoverage90Pct.toFixed(1)}%`
                        : 'N/A'}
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
