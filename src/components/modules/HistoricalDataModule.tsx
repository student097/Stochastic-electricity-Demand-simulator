import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CloudSun,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileUp,
  Info,
  Link2,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ColumnMappingSelection,
  DatasetContainer,
  DatasetRegion,
  DatasetRegistryMetadata,
  FileInspectionSummary,
  MeasurementUnit,
  MissingDataMethod,
  RawTabularSource,
  ResamplingRule,
  UploadSectionType,
  WeatherDatasetContainer,
} from '../../engine/types';
import {
  generateSampleCsvTemplate,
  generateSyntheticDemoDataset,
} from '../../engine/csvParser';
import {
  MULTAN_HOUSEHOLD_FILES,
  OFFICIAL_DATA_SOURCES,
  alignWeatherWithDemand,
  computeDemandWeatherRelationship,
  computeUnitConversionSpec,
  extractTabularSourcesFromFile,
  generateSampleWeatherCsvTemplate,
  inspectTabularSource,
  isEnergyUnit,
  parseMetadataUpload,
  processIngestedDemandDataset,
  processIngestedWeatherDataset,
} from '../../engine/dataIngestion';
import { triggerTextDownload } from '../../engine/reportExporter';
import {
  ChartPanel,
  RECHARTS_TOOLTIP_STYLE,
  SectionHeader,
  SyntheticDemoBanner,
} from '../ScientificUI';

interface StagedUploadItem {
  id: string;
  source: RawTabularSource;
  inspection: FileInspectionSummary;
  uploadSection: UploadSectionType;
  region: DatasetRegion;
  mapping: ColumnMappingSelection;
  originalUnit: MeasurementUnit;
  targetUnit: MeasurementUnit;
  intervalMinutes: number;
  missingMethod: MissingDataMethod;
  resamplingRule: ResamplingRule;
  userConfirmedAmbiguity: boolean;
  country: string;
  cityOrRegion: string;
  sourceName: string;
  sourceUrl: string;
  licenseInfo: string;
}

interface HistoricalDataModuleProps {
  datasets: DatasetContainer[];
  weatherDatasets: WeatherDatasetContainer[];
  activeDatasetId: string | null;
  onAddDataset: (ds: DatasetContainer) => void;
  onUpdateDataset: (ds: DatasetContainer) => void;
  onSelectActiveDataset: (id: string) => void;
  onRemoveDataset: (id: string) => void;
  onUpdateDatasetUnit: (id: string, unit: MeasurementUnit) => void;
  onAddWeatherDataset: (wx: WeatherDatasetContainer) => void;
  onRemoveWeatherDataset: (id: string) => void;
}

const ALL_UNITS: MeasurementUnit[] = ['kW', 'MW', 'GW', 'kWh', 'MWh', 'Wh'];

export const HistoricalDataModule: React.FC<HistoricalDataModuleProps> = ({
  datasets,
  weatherDatasets,
  activeDatasetId,
  onAddDataset,
  onUpdateDataset,
  onSelectActiveDataset,
  onRemoveDataset,
  onUpdateDatasetUnit,
  onAddWeatherDataset,
  onRemoveWeatherDataset,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const metadataInputRef = useRef<HTMLInputElement | null>(null);

  const [activeUploadTab, setActiveUploadTab] =
    useState<UploadSectionType>('pakistan-consumption');
  const [defaultPkSource, setDefaultPkSource] = useState<'pakistan-rewdp' | 'pakistan-neeca'>(
    'pakistan-rewdp'
  );
  const [stagedItems, setStagedItems] = useState<StagedUploadItem[]>([]);
  const [selectedStagedId, setSelectedStagedId] = useState<string | null>(null);
  const [pendingMetadata, setPendingMetadata] = useState<Partial<DatasetRegistryMetadata> | null>(
    null
  );

  const [selectedWeatherId, setSelectedWeatherId] = useState<string>('');
  const [weatherToleranceMin, setWeatherToleranceMin] = useState<number>(45);
  const [previewMode, setPreviewMode] = useState<'cleaned' | 'raw20'>('cleaned');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const activeDataset = datasets.find((d) => d.id === activeDatasetId) ?? null;
  const activeStaged =
    stagedItems.find((s) => s.id === selectedStagedId) ?? stagedItems[0] ?? null;

  const weatherRelationship = useMemo(() => {
    if (!activeDataset) return null;
    return computeDemandWeatherRelationship(activeDataset.records);
  }, [activeDataset]);

  const effectiveWeatherId = selectedWeatherId || weatherDatasets[0]?.id || '';

  const buildStagedItem = (
    src: RawTabularSource,
    section: UploadSectionType
  ): StagedUploadItem => {
    const region: DatasetRegion =
      section === 'international-demand'
        ? 'international-entsoe'
        : section === 'pakistan-consumption'
        ? defaultPkSource
        : 'pakistan-rewdp';

    const preferredUnit: MeasurementUnit =
      region === 'international-entsoe' || region === 'pakistan-neeca' ? 'MW' : 'kW';

    const inspection = inspectTabularSource(src, section, preferredUnit);
    const detectedUnit = inspection.detectedUnitHint ?? preferredUnit;
    const official = OFFICIAL_DATA_SOURCES.find((o) => o.id === region);

    return {
      id: `stg-${src.id}`,
      source: src,
      inspection,
      uploadSection: section,
      region,
      mapping: { ...inspection.candidateMapping },
      originalUnit: detectedUnit,
      targetUnit: detectedUnit,
      intervalMinutes: inspection.detectedSamplingMinutes ?? 60,
      missingMethod: 'drop-documented',
      resamplingRule: 'none',
      userConfirmedAmbiguity: !inspection.isAmbiguous,
      country:
        pendingMetadata?.country ||
        (region === 'international-entsoe' ? 'Europe (ENTSO-E)' : 'Pakistan'),
      cityOrRegion:
        pendingMetadata?.cityOrRegion ||
        (inspection.isMultanHouseholdFile
          ? 'Multan'
          : region === 'pakistan-rewdp'
          ? 'Multan / Lahore'
          : region === 'pakistan-neeca'
          ? 'Pakistan National Grid'
          : 'ENTSO-E Control Area'),
      sourceName: pendingMetadata?.sourceName || official?.title || 'Empirical Upload',
      sourceUrl: pendingMetadata?.sourceUrl || official?.url || '',
      licenseInfo: pendingMetadata?.licenseInfo || 'Official source terms / User supplied',
    };
  };

  const handleMultiFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newStaged: StagedUploadItem[] = [];
    const warnings: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const buffer = await file.arrayBuffer();
        const bundle = await extractTabularSourcesFromFile({
          fileName: file.name,
          arrayBuffer: buffer,
        });

        for (const metaFile of bundle.metadataFiles) {
          try {
            const parsedMeta = parseMetadataUpload(metaFile.fileName, metaFile.content);
            setPendingMetadata((prev) => ({ ...(prev ?? {}), ...parsedMeta }));
          } catch {
            warnings.push(`Metadata file "${metaFile.fileName}" could not be parsed as JSON/CSV.`);
          }
        }

        for (const src of bundle.tabularSources) {
          newStaged.push(buildStagedItem(src, activeUploadTab));
        }
        if (bundle.skippedEntries.length > 0) {
          warnings.push(...bundle.skippedEntries);
        }
      }

      if (newStaged.length > 0) {
        setStagedItems((prev) => [...newStaged, ...prev]);
        setSelectedStagedId(newStaged[0].id);
        setStatusMsg(
          `Inspected ${newStaged.length} tabular file(s)/sheet(s). Review header profiles, units, and first 20 rows below before confirming ingestion.${
            warnings.length > 0 ? ` Notes: ${warnings.join('; ')}` : ''
          }`
        );
      } else if (warnings.length > 0) {
        setErrorMsg(warnings.join('; '));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to inspect uploaded file(s).');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleMetadataUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const parsed = parseMetadataUpload(file.name, content);
      setPendingMetadata(parsed);
      if (activeDataset) {
        const updatedMeta: DatasetRegistryMetadata = {
          ...(activeDataset.metadata ?? {
            datasetName: activeDataset.name,
            country: 'Unspecified',
            cityOrRegion: 'Unspecified',
            sourceName: 'Empirical Upload',
            sourceUrl: '',
            uploadDateIso: activeDataset.uploadedAtIso,
            dataPeriod: `${activeDataset.cleaning.startIso ?? ''} → ${activeDataset.cleaning.endIso ?? ''}`,
            samplingFrequency: activeDataset.cleaning.detectedIntervalMinutes
              ? `${activeDataset.cleaning.detectedIntervalMinutes} min`
              : 'Irregular',
            measurementUnit: activeDataset.unit,
            originalUnit: activeDataset.cleaning.originalUnit ?? activeDataset.unit,
            licenseInfo: 'User supplied',
            cleaningHistory: [],
          }),
          ...parsed,
          cleaningHistory: [
            ...(activeDataset.metadata?.cleaningHistory ?? []),
            `Applied metadata from "${file.name}".`,
          ],
        };
        onUpdateDataset({
          ...activeDataset,
          name: updatedMeta.datasetName || activeDataset.name,
          metadata: updatedMeta,
        });
        setStatusMsg(`Imported metadata from "${file.name}" and attached to "${activeDataset.name}".`);
      } else {
        setStatusMsg(`Imported metadata from "${file.name}"; it will pre-populate upcoming dataset uploads.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse metadata file.');
    } finally {
      if (metadataInputRef.current) metadataInputRef.current.value = '';
    }
  };

  const updateStagedItem = (id: string, patch: Partial<StagedUploadItem>) => {
    setStagedItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const handleConfirmIngest = (item: StagedUploadItem) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (item.inspection.isAmbiguous && !item.userConfirmedAmbiguity) {
        setErrorMsg(
          'Column or unit interpretation is ambiguous. Please verify the mapped columns/units and check the confirmation box before ingesting.'
        );
        return;
      }

      if (item.uploadSection === 'pakistan-weather') {
        const wx = processIngestedWeatherDataset(item.source, item.inspection, item.mapping, {
          cityOrRegion: item.cityOrRegion,
          sourceUrl: item.sourceUrl,
        });
        onAddWeatherDataset(wx);
        setSelectedWeatherId(wx.id);
        setStagedItems((prev) => prev.filter((s) => s.id !== item.id));
        setStatusMsg(
          `Ingested weather dataset "${wx.name}" (${wx.validRowsKept.toLocaleString()} records · variables: ${wx.availableVariables.join(', ')}).`
        );
        return;
      }

      const ds = processIngestedDemandDataset(item.source, item.inspection, {
        sourceType: item.region,
        mapping: item.mapping,
        originalUnit: item.originalUnit,
        targetUnit: item.targetUnit,
        intervalMinutesForEnergyConversion: item.intervalMinutes,
        missingDataMethod: item.missingMethod,
        resamplingRule: item.resamplingRule,
        metadata: {
          country: item.country,
          cityOrRegion: item.cityOrRegion,
          sourceName: item.sourceName,
          sourceUrl: item.sourceUrl,
          licenseInfo: item.licenseInfo,
        },
      });
      onAddDataset(ds);
      setStagedItems((prev) => prev.filter((s) => s.id !== item.id));
      setStatusMsg(
        `Validated & ingested "${ds.name}" as Category A (Genuine Historical Observations): ${ds.cleaning.validRowsKept.toLocaleString()} observations in ${ds.unit}. Manual simulator parameters were preserved.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to ingest staged dataset.');
    }
  };

  const handleBatchConfirmUnambiguous = () => {
    setErrorMsg(null);
    const ready = stagedItems.filter((s) => !s.inspection.isAmbiguous || s.userConfirmedAmbiguity);
    if (ready.length === 0) {
      setErrorMsg('No confirmed or unambiguous staged files ready for batch ingestion.');
      return;
    }
    let ingestedCount = 0;
    const processedIds = new Set<string>();
    for (const item of ready) {
      try {
        if (item.uploadSection === 'pakistan-weather') {
          const wx = processIngestedWeatherDataset(item.source, item.inspection, item.mapping, {
            cityOrRegion: item.cityOrRegion,
            sourceUrl: item.sourceUrl,
          });
          onAddWeatherDataset(wx);
        } else {
          const ds = processIngestedDemandDataset(item.source, item.inspection, {
            sourceType: item.region,
            mapping: item.mapping,
            originalUnit: item.originalUnit,
            targetUnit: item.targetUnit,
            intervalMinutesForEnergyConversion: item.intervalMinutes,
            missingDataMethod: item.missingMethod,
            resamplingRule: item.resamplingRule,
            metadata: {
              country: item.country,
              cityOrRegion: item.cityOrRegion,
              sourceName: item.sourceName,
              sourceUrl: item.sourceUrl,
              licenseInfo: item.licenseInfo,
            },
          });
          onAddDataset(ds);
        }
        processedIds.add(item.id);
        ingestedCount++;
      } catch (err) {
        setErrorMsg(
          `Batch stopped on "${item.source.fileName}": ${err instanceof Error ? err.message : 'Error'}`
        );
        break;
      }
    }
    if (processedIds.size > 0) {
      setStagedItems((prev) => prev.filter((s) => !processedIds.has(s.id)));
      setStatusMsg(`Batch ingested ${ingestedCount} verified dataset(s) into the registry.`);
    }
  };

  const handleAlignWeather = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!activeDataset) {
      setErrorMsg('Select or upload an active electricity consumption dataset first.');
      return;
    }
    const wx = weatherDatasets.find((w) => w.id === effectiveWeatherId);
    if (!wx) {
      setErrorMsg('Upload a Pakistani/Multan weather dataset first.');
      return;
    }
    try {
      const { updated, matchedCount } = alignWeatherWithDemand(
        activeDataset,
        wx,
        weatherToleranceMin
      );
      onUpdateDataset(updated);
      setStatusMsg(
        `Aligned "${wx.name}" with "${activeDataset.name}": ${matchedCount.toLocaleString()} / ${activeDataset.records.length.toLocaleString()} timestamps matched within ±${weatherToleranceMin} min.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Weather alignment failed.');
    }
  };

  const handleLoadSyntheticDemo = (region: 'pakistan-rewdp' | 'international-entsoe') => {
    setErrorMsg(null);
    const demo = generateSyntheticDemoDataset(region, 14);
    onAddDataset(demo);
    setStatusMsg(
      `Loaded Category B synthetic demonstration dataset "${demo.name}" (${demo.cleaning.validRowsKept} hourly points). Explicitly separated from empirical observations.`
    );
  };

  const convPreview = activeStaged
    ? computeUnitConversionSpec(
        activeStaged.originalUnit,
        activeStaged.targetUnit,
        activeStaged.intervalMinutes
      )
    : null;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Historical Data Ingestion, Cleaning & Weather Integration"
        subtitle="Multi-format empirical data pipeline (CSV, XLSX, ZIP) for LUMS REWD-P Multan households, NEECA demand tables, and ENTSO-E 6.1.A load records with strict unit verification and provenance tracking."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                triggerTextDownload('electricity_demand_template.csv', generateSampleCsvTemplate())
              }
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Demand CSV Template</span>
            </button>
            <button
              type="button"
              onClick={() =>
                triggerTextDownload(
                  'multan_weather_template.csv',
                  generateSampleWeatherCsvTemplate()
                )
              }
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Weather CSV Template</span>
            </button>
          </div>
        }
      />

      {/* Research Quality 3-Category Provenance Legend */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="border-l-2 border-emerald-500 pl-3">
          <div className="font-semibold text-emerald-400">
            Category A · Genuine Historical Observations
          </div>
          <p className="text-slate-400 mt-1">
            Uploaded empirical CSV/XLSX/ZIP records (REWD-P Multan, NEECA, ENTSO-E 6.1.A). Required for empirical parameter calibration.
          </p>
        </div>
        <div className="border-l-2 border-amber-500 pl-3">
          <div className="font-semibold text-amber-400">
            Category B · Synthetic Demonstration Observations
          </div>
          <p className="text-slate-400 mt-1">
            Computer-generated demonstration time series for software verification only. Never disguised as or mixed with empirical data.
          </p>
        </div>
        <div className="border-l-2 border-cyan-500 pl-3">
          <div className="font-semibold text-cyan-400">
            Category C · Simulated Future Scenarios
          </div>
          <p className="text-slate-400 mt-1">
            Stochastic Monte Carlo trajectories generated by exact Ornstein-Uhlenbeck transitions in the simulator engine.
          </p>
        </div>
      </div>

      {activeDataset && <SyntheticDemoBanner dataset={activeDataset} />}

      {errorMsg && (
        <div
          role="alert"
          className="bg-rose-950/30 border border-rose-700/60 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-rose-200"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && !errorMsg && (
        <div className="bg-emerald-950/25 border border-emerald-700/50 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Official Data Sources Reference */}
      <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-semibold text-slate-100">
            Official Research Data Sources (External Download & Local Upload)
          </h3>
          <span className="text-[11px] font-mono text-slate-400">
            No remote data is fabricated or auto-downloaded
          </span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          {OFFICIAL_DATA_SOURCES.map((src) => (
            <div
              key={src.id}
              className="bg-[#060A14] border border-slate-800 rounded-md p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-cyan-300">{src.shortName}</span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {src.typicalUnits.join(' / ')}
                  </span>
                </div>
                <div className="text-slate-200 font-medium mt-1">{src.title}</div>
                <p className="text-slate-400 mt-1 leading-relaxed">{src.description}</p>
              </div>
              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-slate-500 truncate">{src.expectedFiles}</span>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 shrink-0"
                >
                  <span>Portal</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 4 Upload Sections + Synthetic Demo Box */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <div className="flex flex-wrap gap-1.5 border-b border-slate-800 pb-3 mb-4">
            {(
              [
                { id: 'pakistan-consumption', label: '1. Pakistani Electricity Consumption' },
                { id: 'pakistan-weather', label: '2. Pakistani Weather (Multan)' },
                { id: 'international-demand', label: '3. International Demand (ENTSO-E)' },
                { id: 'dataset-metadata', label: '4. Dataset Metadata' },
              ] as { id: UploadSectionType; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveUploadTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  activeUploadTab === tab.id
                    ? 'bg-cyan-600 text-white'
                    : 'bg-[#060A14] border border-slate-800 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeUploadTab === 'pakistan-consumption' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Upload Pakistani Consumption Files (CSV, XLSX, ZIP)
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Supports multi-file REWD-P Multan uploads ({MULTAN_HOUSEHOLD_FILES.slice(0, 3).join(', ')} … House20.csv) or NEECA demand tables. Headers and units are inspected dynamically.
                  </p>
                </div>
                <select
                  aria-label="Pakistani consumption source"
                  value={defaultPkSource}
                  onChange={(e) =>
                    setDefaultPkSource(e.target.value as 'pakistan-rewdp' | 'pakistan-neeca')
                  }
                  className="bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100 shrink-0"
                >
                  <option value="pakistan-rewdp">REWD-P (LUMS Energy Institute)</option>
                  <option value="pakistan-neeca">NEECA Energy Information House</option>
                </select>
              </div>
              <div className="p-3 bg-[#060A14] border border-slate-800 rounded text-[11px] font-mono text-slate-400">
                Supported Multan REWD-P household files: {MULTAN_HOUSEHOLD_FILES.join(' · ')}
              </div>
            </div>
          )}

          {activeUploadTab === 'pakistan-weather' && (
            <div className="space-y-2 mb-4">
              <h4 className="text-sm font-semibold text-slate-100">
                Upload Pakistani Meteorological Dataset (Multan Weather)
              </h4>
              <p className="text-xs text-slate-400">
                Inspects temperature, humidity, atmospheric pressure, precipitation, and additional numeric weather columns for temporal alignment with Multan consumption observations.
              </p>
            </div>
          )}

          {activeUploadTab === 'international-demand' && (
            <div className="space-y-2 mb-4">
              <h4 className="text-sm font-semibold text-slate-100">
                Upload International Electricity Demand (ENTSO-E 6.1.A / Grid)
              </h4>
              <p className="text-xs text-slate-400">
                Parses ENTSO-E MTU intervals (<code className="font-mono text-cyan-300">DD.MM.YYYY HH:MM - ...</code>), ISO timestamps, CSV, XLSX sheets, and ZIP bundles.
              </p>
            </div>
          )}

          {activeUploadTab === 'dataset-metadata' && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold text-slate-100">
                  Upload or Attach Dataset Provenance Metadata (.json / .csv)
                </h4>
                <p className="text-xs text-slate-400 mt-1">
                  Stores country, city/region, official source URL, sampling frequency, measurement units, and license terms in the Dataset Registry.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={metadataInputRef}
                  type="file"
                  accept=".json,.csv"
                  onChange={handleMetadataUpload}
                  className="hidden"
                  id="metadata-upload-input"
                />
                <label
                  htmlFor="metadata-upload-input"
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Upload Metadata JSON / CSV</span>
                </label>
                {pendingMetadata && (
                  <span className="text-xs font-mono text-emerald-300">
                    Metadata buffered: {pendingMetadata.datasetName || pendingMetadata.sourceName || 'Ready'}
                  </span>
                )}
              </div>
            </div>
          )}

          {activeUploadTab !== 'dataset-metadata' && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".csv,.txt,.tsv,.xlsx,.xls,.zip"
                onChange={handleMultiFileUpload}
                className="hidden"
                id="multi-file-upload-input"
              />
              <label
                htmlFor="multi-file-upload-input"
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer transition-colors"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>Select & Inspect File(s) (.csv, .xlsx, .zip)</span>
              </label>
              <span className="text-xs text-slate-400">
                Multiple files & multi-sheet XLSX / ZIP archives supported.
              </span>
            </div>
          )}
        </div>

        {/* Synthetic Demo Section (Strictly Separated Category B) */}
        <div className="bg-[#0B1222] border border-amber-800/40 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400 mb-1">
              Category B · Pipeline Testing Only
            </div>
            <h3 className="text-sm font-semibold text-slate-100 mb-1">
              Synthetic Demonstration Sets
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Strictly synthetic time series for testing UI workflows and equations. Empirical calibration requires uploading Category A files.
            </p>
          </div>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => handleLoadSyntheticDemo('pakistan-rewdp')}
              className="w-full px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 hover:border-amber-500/60 hover:bg-slate-800/60 text-slate-200 text-left transition-colors"
            >
              Load Synthetic REWD-P Demo (14d · kW)
            </button>
            <button
              type="button"
              onClick={() => handleLoadSyntheticDemo('international-entsoe')}
              className="w-full px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 hover:border-amber-500/60 hover:bg-slate-800/60 text-slate-200 text-left transition-colors"
            >
              Load Synthetic ENTSO-E Demo (14d · MW)
            </button>
          </div>
        </div>
      </div>

      {/* STAGING DATA INSPECTION & CONFIRMATION WORKBENCH */}
      {stagedItems.length > 0 && activeStaged && (
        <div className="bg-[#0B1222] border border-cyan-700/60 rounded-lg p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-cyan-300">
                Uploaded File Inspection & Column / Unit Confirmation ({stagedItems.length} staged)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Inspect headers, data types, missing/duplicate counts, and raw rows before confirming cleaning, unit conversion, and registry ingestion.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {stagedItems.length > 1 && (
                <button
                  type="button"
                  onClick={handleBatchConfirmUnambiguous}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-600/70 text-emerald-300 hover:bg-emerald-950/40 transition-colors"
                >
                  Batch Confirm Ready Files
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setStagedItems([]);
                  setSelectedStagedId(null);
                }}
                className="px-3 py-1.5 text-xs rounded-md border border-slate-700 text-slate-400 hover:text-slate-200"
              >
                Clear Staging
              </button>
            </div>
          </div>

          {stagedItems.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {stagedItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setSelectedStagedId(it.id)}
                  className={`px-3 py-1.5 rounded text-xs font-mono border transition-colors ${
                    it.id === activeStaged.id
                      ? 'bg-cyan-500/15 border-cyan-500 text-cyan-200'
                      : 'bg-[#060A14] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {it.source.entryName ?? it.source.fileName}
                  {it.inspection.isAmbiguous && !it.userConfirmedAmbiguity ? ' [Needs Confirmation]' : ''}
                </button>
              ))}
            </div>
          )}

          {/* Raw Inspection Metrics Grid (Section 4) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono">
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Filename / Format</div>
              <div className="text-slate-100 mt-1 truncate" title={activeStaged.inspection.fileName}>
                {activeStaged.inspection.fileName} ({activeStaged.inspection.fileFormat})
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Rows × Columns</div>
              <div className="text-cyan-300 mt-1 tabular-nums">
                {activeStaged.inspection.rowCount.toLocaleString()} × {activeStaged.inspection.columnCount}
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Missing Cells</div>
              <div className="text-slate-100 mt-1 tabular-nums">
                {activeStaged.inspection.missingValuesTotal.toLocaleString()}
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Duplicates / Invalid</div>
              <div className="text-amber-300 mt-1 tabular-nums">
                {activeStaged.inspection.duplicateTimestampCount} dup / {activeStaged.inspection.invalidValueCount} inv
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">Sampling Frequency</div>
              <div className="text-slate-100 mt-1">
                {activeStaged.inspection.detectedSamplingMinutes
                  ? `${activeStaged.inspection.detectedSamplingMinutes} min`
                  : 'Irregular / Unknown'}
              </div>
            </div>
            <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
              <div className="text-slate-400 font-sans">First → Last Timestamp</div>
              <div className="text-slate-200 mt-1 text-[11px] truncate">
                {activeStaged.inspection.firstTimestampRaw ?? 'N/A'} → {activeStaged.inspection.lastTimestampRaw ?? 'N/A'}
              </div>
            </div>
          </div>

          {activeStaged.inspection.isAmbiguous && (
            <div className="bg-amber-950/30 border border-amber-700/60 rounded-lg p-4 text-xs text-amber-200 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Confirmation Required: Ambiguous Columns or Units Detected</span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-amber-100/90">
                {activeStaged.inspection.ambiguityReasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              <label className="inline-flex items-center gap-2 pt-1 font-medium text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeStaged.userConfirmedAmbiguity}
                  onChange={(e) =>
                    updateStagedItem(activeStaged.id, { userConfirmedAmbiguity: e.target.checked })
                  }
                  className="rounded border-amber-600 bg-slate-900 text-cyan-500"
                />
                <span>I confirm the selected column mapping, measurement unit, and interval settings below.</span>
              </label>
            </div>
          )}

          {/* Column Types, Mapping & Unit/Cleaning Config */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="bg-[#060A14] border border-slate-800 rounded-md p-4">
              <h4 className="text-xs font-semibold text-slate-200 mb-2">
                Detected Column Headers & Data Types
              </h4>
              <div className="overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-xs text-left font-mono">
                  <thead className="sticky top-0 bg-[#060A14] border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-1.5 pr-3">Column</th>
                      <th className="py-1.5 pr-3">Inferred Type</th>
                      <th className="py-1.5 pr-3 text-right">Missing</th>
                      <th className="py-1.5">Samples</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {activeStaged.inspection.columnProfiles.map((cp) => (
                      <tr key={cp.index}>
                        <td className="py-1.5 pr-3 text-cyan-300">{cp.name}</td>
                        <td className="py-1.5 pr-3 text-slate-300">{cp.inferredType}</td>
                        <td className="py-1.5 pr-3 text-right text-slate-400">{cp.missingCount}</td>
                        <td className="py-1.5 text-slate-400 truncate max-w-[180px]">
                          {cp.sampleValues.slice(0, 2).join(', ') || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-[#060A14] border border-slate-800 rounded-md p-4 space-y-3 text-xs">
              <h4 className="font-semibold text-slate-200">
                Column Mapping, Unit Conversion & Cleaning Policy
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Timestamp Column</label>
                  <select
                    value={activeStaged.mapping.timestampCol}
                    onChange={(e) =>
                      updateStagedItem(activeStaged.id, {
                        mapping: { ...activeStaged.mapping, timestampCol: e.target.value },
                      })
                    }
                    className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                  >
                    {activeStaged.inspection.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {activeStaged.uploadSection !== 'pakistan-weather' ? (
                  <div>
                    <label className="block text-slate-400 mb-1">Electricity Consumption Column</label>
                    <select
                      value={activeStaged.mapping.demandCol}
                      onChange={(e) =>
                        updateStagedItem(activeStaged.id, {
                          mapping: { ...activeStaged.mapping, demandCol: e.target.value },
                        })
                      }
                      className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                    >
                      {activeStaged.inspection.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-slate-400 mb-1">Temperature Column</label>
                    <select
                      value={activeStaged.mapping.temperatureCol ?? ''}
                      onChange={(e) =>
                        updateStagedItem(activeStaged.id, {
                          mapping: {
                            ...activeStaged.mapping,
                            temperatureCol: e.target.value || undefined,
                          },
                        })
                      }
                      className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                    >
                      <option value="">(None)</option>
                      {activeStaged.inspection.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeStaged.uploadSection === 'pakistan-weather' ? (
                  <>
                    <div>
                      <label className="block text-slate-400 mb-1">Humidity Column</label>
                      <select
                        value={activeStaged.mapping.humidityCol ?? ''}
                        onChange={(e) =>
                          updateStagedItem(activeStaged.id, {
                            mapping: { ...activeStaged.mapping, humidityCol: e.target.value || undefined },
                          })
                        }
                        className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                      >
                        <option value="">(None)</option>
                        {activeStaged.inspection.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Pressure / Precip Column</label>
                      <select
                        value={activeStaged.mapping.pressureCol ?? ''}
                        onChange={(e) =>
                          updateStagedItem(activeStaged.id, {
                            mapping: { ...activeStaged.mapping, pressureCol: e.target.value || undefined },
                          })
                        }
                        className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                      >
                        <option value="">(None)</option>
                        {activeStaged.inspection.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-slate-400 mb-1">
                        Uploaded Column Unit (Power vs Energy)
                      </label>
                      <select
                        value={activeStaged.originalUnit}
                        onChange={(e) => {
                          const orig = e.target.value as MeasurementUnit;
                          updateStagedItem(activeStaged.id, {
                            originalUnit: orig,
                            targetUnit: orig,
                          });
                        }}
                        className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                      >
                        {ALL_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {u} {isEnergyUnit(u) ? '(Energy)' : '(Power)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-400 mb-1">Target Simulator Unit</label>
                      <select
                        value={activeStaged.targetUnit}
                        onChange={(e) =>
                          updateStagedItem(activeStaged.id, {
                            targetUnit: e.target.value as MeasurementUnit,
                          })
                        }
                        className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                      >
                        {ALL_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {u} {isEnergyUnit(u) ? '(Energy)' : '(Power)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    {convPreview?.requiresInterval && (
                      <div>
                        <label className="block text-amber-300 mb-1">
                          Interval Δt (minutes) for Energy → Power
                        </label>
                        <input
                          type="number"
                          min={0.1}
                          step="any"
                          value={activeStaged.intervalMinutes}
                          onChange={(e) =>
                            updateStagedItem(activeStaged.id, {
                              intervalMinutes: Math.max(0.1, Number(e.target.value) || 60),
                            })
                          }
                          className="w-full bg-[#0B1222] border border-amber-600/60 rounded px-2.5 py-1.5 font-mono text-slate-100"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-slate-400 mb-1">Missing-Data Treatment</label>
                      <select
                        value={activeStaged.missingMethod}
                        onChange={(e) =>
                          updateStagedItem(activeStaged.id, {
                            missingMethod: e.target.value as MissingDataMethod,
                          })
                        }
                        className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                      >
                        <option value="drop-documented">Document & Drop Invalid/Missing</option>
                        <option value="linear-interpolation">Linear Interpolation (Regular Gaps)</option>
                        <option value="forward-fill">Forward Fill (Regular Gaps)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-400 mb-1">Resampling / Aggregation</label>
                      <select
                        value={activeStaged.resamplingRule}
                        onChange={(e) =>
                          updateStagedItem(activeStaged.id, {
                            resamplingRule: e.target.value as ResamplingRule,
                          })
                        }
                        className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                      >
                        <option value="none">Preserve Native Resolution</option>
                        <option value="hourly-mean">Hourly Mean Aggregation (Power)</option>
                        <option value="hourly-sum">Hourly Sum Aggregation (Energy)</option>
                        <option value="30min-mean">30-Minute Mean Resampling</option>
                        <option value="15min-mean">15-Minute Mean Resampling</option>
                      </select>
                    </div>
                  </>
                )}
              </div>

              {activeStaged.uploadSection !== 'pakistan-weather' && convPreview && (
                <div className="p-2.5 rounded bg-[#0B1222] border border-slate-800 text-[11px] font-mono text-cyan-200">
                  {convPreview.formulaNote}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-slate-400 mb-1">Country / City</label>
                  <input
                    type="text"
                    value={`${activeStaged.country} · ${activeStaged.cityOrRegion}`}
                    onChange={(e) => {
                      const parts = e.target.value.split('·');
                      updateStagedItem(activeStaged.id, {
                        country: (parts[0] ?? '').trim(),
                        cityOrRegion: (parts[1] ?? parts[0] ?? '').trim(),
                      });
                    }}
                    className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">License / Terms</label>
                  <input
                    type="text"
                    value={activeStaged.licenseInfo}
                    onChange={(e) =>
                      updateStagedItem(activeStaged.id, { licenseInfo: e.target.value })
                    }
                    className="w-full bg-[#0B1222] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setStagedItems((prev) => prev.filter((s) => s.id !== activeStaged.id))
                  }
                  className="px-3 py-2 text-xs rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
                >
                  Discard File
                </button>
                <button
                  type="button"
                  disabled={activeStaged.inspection.isAmbiguous && !activeStaged.userConfirmedAmbiguity}
                  onClick={() => handleConfirmIngest(activeStaged)}
                  className="px-4 py-2 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-45 text-white transition-colors"
                >
                  Confirm Mapping & Ingest Dataset
                </button>
              </div>
            </div>
          </div>

          {/* Preview of First 20 Raw Uploaded Rows */}
          <div className="bg-[#060A14] border border-slate-800 rounded-md p-4">
            <h4 className="text-xs font-semibold text-slate-200 mb-2">
              Raw Uploaded Data Preview (First {activeStaged.inspection.first20RawRows.length} Rows)
            </h4>
            <div className="overflow-x-auto max-h-64 overflow-y-auto">
              <table className="w-full text-xs text-left font-mono tabular-nums">
                <thead className="sticky top-0 bg-[#060A14] border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-3">#</th>
                    {activeStaged.inspection.headers.map((h) => (
                      <th key={h} className="py-1.5 pr-4 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {activeStaged.inspection.first20RawRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-1 pr-3 text-slate-500">{idx + 1}</td>
                      {activeStaged.inspection.headers.map((h) => (
                        <td key={h} className="py-1 pr-4 text-slate-200 whitespace-nowrap">
                          {row[h] || <span className="text-rose-400/70">∅</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* WEATHER REGISTRY & DEMAND-WEATHER ALIGNMENT */}
      {(weatherDatasets.length > 0 || weatherRelationship) && (
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="flex items-start gap-2.5">
              <CloudSun className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Multan Meteorological Integration & Demand–Temperature Analytics
                </h3>
                <p className="text-xs text-slate-400">
                  Align standalone Pakistani weather files (temperature, humidity, pressure, precipitation) with the active electricity consumption dataset by timestamp.
                </p>
              </div>
            </div>

            {weatherDatasets.length > 0 && activeDataset && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={effectiveWeatherId}
                  onChange={(e) => setSelectedWeatherId(e.target.value)}
                  className="bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                >
                  {weatherDatasets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.validRowsKept} rows · {w.availableVariables.join(', ')})
                    </option>
                  ))}
                </select>
                <select
                  value={weatherToleranceMin}
                  onChange={(e) => setWeatherToleranceMin(Number(e.target.value))}
                  className="bg-[#060A14] border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                >
                  <option value={15}>±15 min</option>
                  <option value={30}>±30 min</option>
                  <option value={45}>±45 min</option>
                  <option value={60}>±60 min</option>
                  <option value={120}>±120 min</option>
                </select>
                <button
                  type="button"
                  onClick={handleAlignWeather}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Align Weather with Active Demand</span>
                </button>
              </div>
            )}
          </div>

          {weatherDatasets.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4 font-medium">Weather File</th>
                    <th className="py-2 pr-4 font-medium">Region</th>
                    <th className="py-2 pr-4 font-medium">Variables</th>
                    <th className="py-2 pr-4 font-medium text-right">Interval</th>
                    <th className="py-2 pr-4 font-medium text-right">Valid Obs</th>
                    <th className="py-2 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono">
                  {weatherDatasets.map((wx) => (
                    <tr key={wx.id}>
                      <td className="py-2 pr-4 text-cyan-300">{wx.name}</td>
                      <td className="py-2 pr-4 font-sans text-slate-300">{wx.cityOrRegion}</td>
                      <td className="py-2 pr-4 text-slate-300">{wx.availableVariables.join(', ')}</td>
                      <td className="py-2 pr-4 text-right text-slate-400">
                        {wx.detectedIntervalMinutes ? `${wx.detectedIntervalMinutes} min` : 'Irregular'}
                      </td>
                      <td className="py-2 pr-4 text-right text-slate-200">
                        {wx.validRowsKept.toLocaleString()}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => onRemoveWeatherDataset(wx.id)}
                          className="p-1 text-slate-400 hover:text-rose-400"
                          aria-label={`Remove ${wx.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {weatherRelationship && activeDataset && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
                <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
                  <div className="text-slate-400 font-sans">Aligned Paired Obs</div>
                  <div className="text-cyan-300 text-base font-semibold mt-1">
                    {weatherRelationship.alignedCount.toLocaleString()}
                  </div>
                </div>
                <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
                  <div className="text-slate-400 font-sans">Pearson r(Demand, Temp)</div>
                  <div className="text-emerald-300 text-base font-semibold mt-1">
                    {weatherRelationship.pearsonTempCorr !== null
                      ? weatherRelationship.pearsonTempCorr.toFixed(3)
                      : 'N/A'}
                  </div>
                </div>
                <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
                  <div className="text-slate-400 font-sans">Thermal Sensitivity Slope</div>
                  <div className="text-amber-300 text-base font-semibold mt-1">
                    {weatherRelationship.linearSlopePerDegC !== null
                      ? `${weatherRelationship.linearSlopePerDegC >= 0 ? '+' : ''}${weatherRelationship.linearSlopePerDegC.toFixed(3)} ${activeDataset.unit}/°C`
                      : 'N/A'}
                  </div>
                </div>
                <div className="p-3 bg-[#060A14] border border-slate-800 rounded">
                  <div className="text-slate-400 font-sans">Pearson r(Demand, Humidity)</div>
                  <div className="text-slate-200 text-base font-semibold mt-1">
                    {weatherRelationship.pearsonHumidityCorr !== null
                      ? weatherRelationship.pearsonHumidityCorr.toFixed(3)
                      : 'N/A'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <ChartPanel
                  title="Electricity Demand vs. Ambient Temperature Scatter"
                  subtitle={`Paired observations from ${activeDataset.name}`}
                  rightMeta={activeDataset.unit}
                >
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ScatterChart margin={{ top: 10, right: 14, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                        <XAxis
                          type="number"
                          dataKey="temp"
                          name="Temperature"
                          unit="°C"
                          stroke="#64748B"
                          tick={{ fontSize: 11, fill: '#94A3B8' }}
                        />
                        <YAxis
                          type="number"
                          dataKey="demand"
                          name="Demand"
                          unit={` ${activeDataset.unit}`}
                          stroke="#64748B"
                          tick={{ fontSize: 11, fill: '#94A3B8' }}
                          width={58}
                        />
                        <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                        <Scatter
                          name="Observed Load vs Temp"
                          data={weatherRelationship.scatterSample}
                          fill="#06B6D4"
                          fillOpacity={0.7}
                          isAnimationActive={false}
                        />
                      </ScatterChart>
                    </ResponsiveContainer>
                  </div>
                </ChartPanel>

                <ChartPanel
                  title="Mean Electricity Demand by Temperature Bin"
                  subtitle="Thermal load response curve across observed temperature intervals"
                  rightMeta={activeDataset.unit}
                >
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={weatherRelationship.tempBins}
                        margin={{ top: 10, right: 14, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                        <XAxis
                          dataKey="binLabel"
                          stroke="#64748B"
                          tick={{ fontSize: 10, fill: '#94A3B8' }}
                        />
                        <YAxis
                          stroke="#64748B"
                          tick={{ fontSize: 11, fill: '#94A3B8' }}
                          width={58}
                        />
                        <Tooltip contentStyle={RECHARTS_TOOLTIP_STYLE} />
                        <Bar
                          dataKey="meanDemand"
                          name={`Mean Demand (${activeDataset.unit})`}
                          fill="#3B82F6"
                          radius={[3, 3, 0, 0]}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </ChartPanel>
              </div>
            </div>
          )}
        </div>
      )}

      {/* DATASET REGISTRY */}
      {datasets.length > 0 && (
        <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-3">
            Dataset Registry ({datasets.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-4 font-medium">Dataset</th>
                  <th className="py-2 pr-4 font-medium">Category</th>
                  <th className="py-2 pr-4 font-medium">Country / Region</th>
                  <th className="py-2 pr-4 font-medium">Period & Frequency</th>
                  <th className="py-2 pr-4 font-medium">Unit</th>
                  <th className="py-2 pr-4 font-medium text-right">Valid Rows</th>
                  <th className="py-2 pr-4 font-medium">Validation / Weather</th>
                  <th className="py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {datasets.map((ds) => {
                  const isSelected = ds.id === activeDatasetId;
                  return (
                    <tr key={ds.id} className={isSelected ? 'bg-cyan-950/20' : ''}>
                      <td className="py-2.5 pr-4 font-mono text-slate-200">
                        <div>{ds.name}</div>
                        {ds.metadata?.sourceUrl && (
                          <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                            {ds.metadata.sourceUrl}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`font-mono text-[11px] px-2 py-0.5 rounded border ${
                            ds.isSyntheticDemo
                              ? 'border-amber-700/70 text-amber-300 bg-amber-950/30'
                              : 'border-emerald-700/70 text-emerald-300 bg-emerald-950/30'
                          }`}
                        >
                          {ds.isSyntheticDemo ? 'B · Synthetic Demo' : 'A · Genuine Historical'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-slate-300">
                        {ds.metadata
                          ? `${ds.metadata.country} (${ds.metadata.cityOrRegion})`
                          : ds.sourceType}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-400">
                        <div>{ds.cleaning.startIso?.slice(0, 10) ?? 'N/A'} → {ds.cleaning.endIso?.slice(0, 10) ?? 'N/A'}</div>
                        <div>{ds.cleaning.detectedIntervalMinutes ? `${ds.cleaning.detectedIntervalMinutes} min` : 'Irregular'}</div>
                      </td>
                      <td className="py-2.5 pr-4">
                        <select
                          value={ds.unit}
                          onChange={(e) =>
                            onUpdateDatasetUnit(ds.id, e.target.value as MeasurementUnit)
                          }
                          className="bg-[#060A14] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-200"
                        >
                          {ALL_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-200">
                        {ds.cleaning.validRowsKept.toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-4 text-[11px] font-mono">
                        <div className={ds.cleaning.validationPassed ? 'text-emerald-400' : 'text-amber-300'}>
                          {ds.cleaning.validationPassed ? 'Validated (≥48)' : 'Inspect Only (<48)'}
                        </div>
                        {ds.weatherAligned && (
                          <div className="text-cyan-300">Weather Paired</div>
                        )}
                      </td>
                      <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectActiveDataset(ds.id)}
                          className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                            isSelected
                              ? 'bg-cyan-600 text-white'
                              : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {isSelected ? 'Active' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveDataset(ds.id)}
                          aria-label={`Remove ${ds.name}`}
                          className="p-1.5 text-slate-400 hover:text-rose-400 rounded transition-colors align-middle"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ACTIVE DATASET CLEANING, METADATA HISTORY & 20-ROW PREVIEW */}
      {activeDataset && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="bg-[#0B1222] border border-slate-800/90 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-100">
              Data Cleaning, Provenance & Validation
            </h3>
            <div className="divide-y divide-slate-800/80 text-xs">
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Original Raw Rows</span>
                <span className="font-mono tabular-nums">
                  {activeDataset.cleaning.totalRowsRead.toLocaleString()}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Preserved Pre-Resampling Obs</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {(activeDataset.rawRecordsPreserved?.length ?? activeDataset.cleaning.validRowsKept).toLocaleString()}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Active Series Observations</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {activeDataset.cleaning.validRowsKept.toLocaleString()}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Missing / Invalid Timestamps</span>
                <span className="font-mono tabular-nums">
                  {activeDataset.cleaning.missingTimestampCount +
                    activeDataset.cleaning.invalidTimestampCount}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Missing / Invalid / Negative Load</span>
                <span className="font-mono tabular-nums">
                  {activeDataset.cleaning.missingDemandCount +
                    activeDataset.cleaning.invalidDemandCount +
                    activeDataset.cleaning.negativeDemandCount}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Duplicate Timestamps</span>
                <span className="font-mono tabular-nums">
                  {activeDataset.cleaning.duplicateTimestampCount}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-400">Imputed Gaps</span>
                <span className="font-mono tabular-nums">
                  {activeDataset.cleaning.imputedCount ?? 0} ({activeDataset.cleaning.missingDataMethod ?? 'drop'})
                </span>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <span className="text-slate-400">Sampling Interval</span>
                <span className="font-mono text-right text-cyan-300">
                  {activeDataset.cleaning.intervalConsistencyLabel}
                </span>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <span className="text-slate-400">License</span>
                <span className="text-right text-slate-300">
                  {activeDataset.metadata?.licenseInfo ?? 'User supplied'}
                </span>
              </div>
            </div>

            {activeDataset.cleaning.unitConversionNote && (
              <div className="p-2.5 bg-[#060A14] border border-slate-800 rounded text-[11px] font-mono text-cyan-200">
                {activeDataset.cleaning.unitConversionNote}
              </div>
            )}

            {activeDataset.metadata && activeDataset.metadata.cleaningHistory.length > 0 && (
              <div className="pt-2 border-t border-slate-800">
                <div className="text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Cleaning & Transformation History</span>
                </div>
                <ul className="space-y-1 text-[11px] text-slate-400 font-mono">
                  {activeDataset.metadata.cleaningHistory.map((h, idx) => (
                    <li key={idx}>• {h}</li>
                  ))}
                </ul>
              </div>
            )}

            {activeDataset.cleaning.warnings.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-1">
                {activeDataset.cleaning.warnings.map((w, i) => (
                  <p key={i} className="text-xs text-amber-300 leading-relaxed">
                    • {w}
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="xl:col-span-2 bg-[#0B1222] border border-slate-800/90 rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Dataset Preview (First 20 Records)
                </h3>
                <p className="text-xs text-slate-400">
                  Unit: <span className="font-mono text-cyan-300">{activeDataset.unit}</span> · Uploaded{' '}
                  {activeDataset.uploadedAtIso.slice(0, 19).replace('T', ' ')} UTC
                </p>
              </div>
              {activeDataset.first20RawRows && activeDataset.first20RawRows.length > 0 && (
                <div className="flex items-center gap-1 bg-[#060A14] p-0.5 rounded border border-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('cleaned')}
                    className={`px-2.5 py-1 rounded ${
                      previewMode === 'cleaned' ? 'bg-cyan-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    Cleaned Series
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('raw20')}
                    className={`px-2.5 py-1 rounded ${
                      previewMode === 'raw20' ? 'bg-cyan-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    Preserved Raw (20)
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              {previewMode === 'raw20' && activeDataset.first20RawRows ? (
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="sticky top-0 bg-[#0B1222] border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">#</th>
                      {(activeDataset.cleaning.headers ?? Object.keys(activeDataset.first20RawRows[0] ?? {})).map(
                        (h) => (
                          <th key={h} className="py-2 pr-4 whitespace-nowrap">
                            {h}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {activeDataset.first20RawRows.map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 pr-3 text-slate-500">{idx + 1}</td>
                        {(activeDataset.cleaning.headers ?? Object.keys(row)).map((h) => (
                          <td key={h} className="py-1.5 pr-4 text-slate-200 whitespace-nowrap">
                            {row[h] || '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-[#0B1222]">
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-3 font-medium">#</th>
                      <th className="py-2 pr-4 font-medium">Timestamp (ISO UTC)</th>
                      <th className="py-2 pr-4 font-medium text-right">
                        Demand ({activeDataset.unit})
                      </th>
                      <th className="py-2 pr-4 font-medium text-right">Temp</th>
                      <th className="py-2 pr-4 font-medium text-right">Humidity</th>
                      <th className="py-2 pr-4 font-medium text-right">Press / Rain</th>
                      <th className="py-2 pr-4 font-medium">City</th>
                      <th className="py-2 font-medium">Household / Flag</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {activeDataset.records.slice(0, 20).map((r) => (
                      <tr key={r.index} className="hover:bg-slate-800/30">
                        <td className="py-1.5 pr-3 text-slate-500">{r.index + 1}</td>
                        <td className="py-1.5 pr-4 text-slate-200">{r.timestampIso}</td>
                        <td className="py-1.5 pr-4 text-right text-cyan-300">
                          {r.demand.toFixed(3)}
                        </td>
                        <td className="py-1.5 pr-4 text-right text-slate-400">
                          {r.temperature !== undefined ? `${r.temperature.toFixed(1)}°C` : '—'}
                        </td>
                        <td className="py-1.5 pr-4 text-right text-slate-400">
                          {r.humidity !== undefined ? `${r.humidity.toFixed(0)}%` : '—'}
                        </td>
                        <td className="py-1.5 pr-4 text-right text-slate-400">
                          {r.pressureHpa !== undefined
                            ? `${r.pressureHpa.toFixed(0)}hPa`
                            : r.precipitationMm !== undefined
                            ? `${r.precipitationMm.toFixed(1)}mm`
                            : '—'}
                        </td>
                        <td className="py-1.5 pr-4 text-slate-300 font-sans">
                          {r.city ?? '—'}
                        </td>
                        <td className="py-1.5 text-slate-400">
                          {r.householdId ?? '—'}
                          {r.imputed ? ' [Imputed]' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
