import React, { useMemo, useState } from 'react';
import { Download, FileText, FileCode2, CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  CalibrationResult,
  ComparativeAnalysisResult,
  DatasetContainer,
  RiskMetrics,
  SimulationResult,
  ValidationResult,
} from '../../engine/types';
import {
  buildAcademicReportSections,
  exportResearchMarkdown,
  exportResearchPDF,
  exportSimulationCSV,
  triggerTextDownload,
} from '../../engine/reportExporter';
import { SectionHeader } from '../ScientificUI';

interface ResearchReportsModuleProps {
  simulation: SimulationResult;
  risk: RiskMetrics;
  activeDataset: DatasetContainer | null;
  calibration: CalibrationResult | null;
  validation: ValidationResult | null;
  comparison: ComparativeAnalysisResult | null;
}

export const ResearchReportsModule: React.FC<ResearchReportsModuleProps> = ({
  simulation,
  risk,
  activeDataset,
  calibration,
  validation,
  comparison,
}) => {
  const [selectedSectionNum, setSelectedSectionNum] = useState<number | 'all'>('all');

  const bundle = useMemo(
    () => ({
      simulation,
      risk,
      activeDataset,
      calibration,
      validation,
      comparison,
    }),
    [simulation, risk, activeDataset, calibration, validation, comparison]
  );

  const sections = useMemo(() => buildAcademicReportSections(bundle), [bundle]);

  const handleDownloadPDF = () => {
    exportResearchPDF(bundle);
  };

  const handleDownloadCSV = () => {
    const csv = exportSimulationCSV(bundle);
    triggerTextDownload(
      `Stochastic_Demand_Simulation_${new Date().toISOString().slice(0, 10)}.csv`,
      csv
    );
  };

  const handleDownloadMarkdown = () => {
    const md = exportResearchMarkdown(bundle);
    triggerTextDownload(
      `Stochastic_Demand_Academic_Report_${new Date().toISOString().slice(0, 10)}.md`,
      md,
      'text/markdown;charset=utf-8;'
    );
  };

  const visibleSections =
    selectedSectionNum === 'all'
      ? sections
      : sections.filter((s) => s.number === selectedSectionNum);

  const tagStyle = (tag?: string) => {
    if (tag === 'Real Historical' || tag === 'Empirically Calibrated') {
      return 'bg-emerald-950/40 border-emerald-700/60 text-emerald-300';
    }
    if (tag === 'Synthetic Demo') {
      return 'bg-amber-950/40 border-amber-700/60 text-amber-300';
    }
    if (tag === 'Simulated Future') {
      return 'bg-cyan-950/40 border-cyan-700/60 text-cyan-300';
    }
    return 'bg-slate-900 border-slate-700 text-slate-300';
  };

  return (
    <div>
      <SectionHeader
        title="Research Reports & Academic Exports (22-Section Manuscript)"
        subtitle="Compile and export the complete 22-section BS Mathematics academic research report (PDF with embedded figures, Markdown manuscript, and stepwise Monte Carlo CSV) with strict data provenance separation."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadCSV}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Export CSV Results</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Export Markdown (.md)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPDF}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Download PDF Report</span>
            </button>
          </div>
        }
      />

      {/* Evidence Provenance Status Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-6 text-xs">
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-3.5 flex items-start gap-2.5">
          {activeDataset && !activeDataset.isSyntheticDemo ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-slate-400">Historical Observations</div>
            <div className="font-mono text-slate-100 mt-0.5">
              {activeDataset
                ? activeDataset.isSyntheticDemo
                  ? 'Synthetic Demo Loaded'
                  : `Empirical (${activeDataset.cleaning.validRowsKept} rows)`
                : 'Not Uploaded (Pending)'}
            </div>
          </div>
        </div>
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-3.5 flex items-start gap-2.5">
          {calibration ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-slate-400">Empirical Calibration</div>
            <div className="font-mono text-slate-100 mt-0.5">
              {calibration ? `θ=${calibration.ou.theta.value.toFixed(3)}, σ=${calibration.ou.sigma.value.toFixed(2)}` : 'Pending Execution'}
            </div>
          </div>
        </div>
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-3.5 flex items-start gap-2.5">
          {validation ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-slate-400">Chronological Validation</div>
            <div className="font-mono text-slate-100 mt-0.5">
              {validation ? `70/15/15 · RMSE ${validation.metrics.rmseModel.toFixed(3)}` : 'Not Completed'}
            </div>
          </div>
        </div>
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-3.5 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <div>
            <div className="text-slate-400">Simulated Future Scenarios</div>
            <div className="font-mono text-cyan-300 mt-0.5">
              {simulation.terminalValues.length.toLocaleString()} paths · Seed {simulation.parameters.seed}
            </div>
          </div>
        </div>
      </div>

      {/* 22-Section Navigator + Reader */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-3 h-fit lg:sticky lg:top-20">
          <div className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            22-Section Table of Contents
          </div>
          <div className="mt-1 space-y-0.5 max-h-[65vh] overflow-y-auto pr-1">
            <button
              type="button"
              onClick={() => setSelectedSectionNum('all')}
              className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors ${
                selectedSectionNum === 'all'
                  ? 'bg-cyan-500/15 text-cyan-300 font-semibold border border-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
              }`}
            >
              All 22 Sections (Full View)
            </button>
            {sections.map((s) => (
              <button
                key={s.number}
                type="button"
                onClick={() => setSelectedSectionNum(s.number)}
                className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors truncate ${
                  selectedSectionNum === s.number
                    ? 'bg-cyan-500/15 text-cyan-300 font-semibold border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                {s.number}. {s.title}
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-3 space-y-5">
          {visibleSections.map((sec) => (
            <article
              key={sec.number}
              className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-6 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                <h3 className="text-sm sm:text-base font-semibold text-cyan-300">
                  {sec.number}. {sec.title}
                </h3>
                {sec.provenanceTag && (
                  <span className={`px-2 py-0.5 rounded border text-[11px] font-mono ${tagStyle(sec.provenanceTag)}`}>
                    {sec.provenanceTag}
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                {sec.paragraphs.map((para, idx) => (
                  <p key={idx} className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {para}
                  </p>
                ))}
              </div>

              {sec.equations && sec.equations.length > 0 && (
                <div className="p-3.5 bg-[#060A14] border border-slate-800 rounded font-mono text-xs text-cyan-200 space-y-1 overflow-x-auto">
                  {sec.equations.map((eq, i) => (
                    <div key={i}>{eq}</div>
                  ))}
                </div>
              )}

              {sec.keyValues && sec.keyValues.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  {sec.keyValues.map(([k, v], i) => (
                    <div key={i} className="p-2.5 bg-[#060A14] border border-slate-800/90 rounded text-xs">
                      <div className="text-slate-400">{k}</div>
                      <div className="font-mono text-slate-100 mt-0.5 break-all">{v}</div>
                    </div>
                  ))}
                </div>
              )}

              {sec.table && (
                <div className="overflow-x-auto pt-1">
                  <table className="w-full text-xs text-right font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        {sec.table.headers.map((h, i) => (
                          <th
                            key={i}
                            className={`py-2 pr-3 font-sans font-medium ${i === 0 ? 'text-left' : ''}`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {sec.table.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-800/30">
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className={`py-2 pr-3 ${
                                cIdx === 0 ? 'text-left font-sans text-slate-200' : 'text-slate-300'
                              }`}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
};
