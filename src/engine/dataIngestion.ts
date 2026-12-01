import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {
  ColumnMappingSelection,
  ColumnProfile,
  DataCleaningSummary,
  DatasetContainer,
  DatasetRegion,
  DatasetRegistryMetadata,
  DemandWeatherRelationship,
  FileInspectionSummary,
  HistoricalRecord,
  InferredColumnType,
  MeasurementUnit,
  MissingDataMethod,
  RawTabularSource,
  ResamplingRule,
  UploadSectionType,
  WeatherDatasetContainer,
  WeatherRecord,
} from './types';
import { detectDelimiter, parseTimestampMs, splitCsvLine } from './csvParser';

export interface OfficialDataSourceInfo {
  id: DatasetRegion;
  shortName: string;
  organization: string;
  title: string;
  country: string;
  url: string;
  typicalUnits: MeasurementUnit[];
  description: string;
  expectedFiles: string;
}

export const OFFICIAL_DATA_SOURCES: OfficialDataSourceInfo[] = [
  {
    id: 'pakistan-rewdp',
    shortName: 'REWD-P (LUMS)',
    organization: 'LUMS Energy Institute',
    title: 'Residential Energy and Weather Data Pakistan (REWD-P)',
    country: 'Pakistan (Multan & Lahore)',
    url: 'https://energy.lums.edu.pk',
    typicalUnits: ['kW', 'kWh'],
    description:
      'High-resolution Pakistani residential smart-meter demand measurements paired with local meteorological stations, including Multan households (House11.csv – House20.csv) and Multan weather files.',
    expectedFiles: 'House11.csv … House20.csv, Multan Weather CSV/XLSX, or ZIP archives',
  },
  {
    id: 'international-entsoe',
    shortName: 'ENTSO-E 6.1.A',
    organization: 'ENTSO-E Transparency Platform',
    title: 'Actual Total Load (Article 6.1.A)',
    country: 'Europe (Bidding Zones / Control Areas)',
    url: 'https://transparency.entsoe.eu',
    typicalUnits: ['MW', 'MWh'],
    description:
      'Official pan-European transmission system operator actual total electricity load series exported at 15-minute, 30-minute, or 60-minute Market Time Units (MTU).',
    expectedFiles: 'Actual Total Load CSV / XLSX exports',
  },
  {
    id: 'pakistan-neeca',
    shortName: 'NEECA Energy Info House',
    organization: 'National Energy Efficiency & Conservation Authority (NEECA)',
    title: 'NEECA Energy Information House — Electricity Demand Analysis',
    country: 'Pakistan (National / Regional Grid)',
    url: 'https://neeca.gov.pk',
    typicalUnits: ['MW', 'GW', 'MWh'],
    description:
      'Pakistani national energy demand and sectoral load analytics published through the NEECA Energy Information House.',
    expectedFiles: 'CSV or XLSX demand tables',
  },
];

export const MULTAN_HOUSEHOLD_FILES = [
  'House11.csv',
  'House12.csv',
  'House13.csv',
  'House14.csv',
  'House15.csv',
  'House16.csv',
  'House17.csv',
  'House18.csv',
  'House19.csv',
  'House20.csv',
];

export function isEnergyUnit(unit: MeasurementUnit): boolean {
  return unit === 'Wh' || unit === 'kWh' || unit === 'MWh';
}

export function isPowerUnit(unit: MeasurementUnit): boolean {
  return unit === 'kW' || unit === 'MW' || unit === 'GW';
}

/**
 * Computes exact multiplicative factor converting raw measurements from `fromUnit`
 * to `toUnit`. Energy <-> Power conversions explicitly use the interval duration
 * `intervalMinutes` (e.g., 1-minute kWh -> average kW requires multiplying by 60).
 */
export function computeUnitConversionSpec(
  fromUnit: MeasurementUnit,
  toUnit: MeasurementUnit,
  intervalMinutes: number | null
): { factor: number; requiresInterval: boolean; formulaNote: string } {
  if (fromUnit === toUnit) {
    return {
      factor: 1,
      requiresInterval: false,
      formulaNote: `Retained original unit ${fromUnit} (1:1 identity, no scaling applied).`,
    };
  }

  const fromEnergy = isEnergyUnit(fromUnit);
  const toEnergy = isEnergyUnit(toUnit);

  const energyScaleToKwh: Record<'Wh' | 'kWh' | 'MWh', number> = {
    Wh: 0.001,
    kWh: 1,
    MWh: 1000,
  };
  const powerScaleToKw: Record<'kW' | 'MW' | 'GW', number> = {
    kW: 1,
    MW: 1000,
    GW: 1_000_000,
  };

  if (!fromEnergy && !toEnergy) {
    const fKw = powerScaleToKw[fromUnit as 'kW' | 'MW' | 'GW'];
    const tKw = powerScaleToKw[toUnit as 'kW' | 'MW' | 'GW'];
    const factor = fKw / tKw;
    return {
      factor,
      requiresInterval: false,
      formulaNote: `Power scaling: 1 ${fromUnit} = ${factor} ${toUnit} (P_${toUnit} = P_${fromUnit} × ${factor}).`,
    };
  }

  if (fromEnergy && toEnergy) {
    const fKwh = energyScaleToKwh[fromUnit as 'Wh' | 'kWh' | 'MWh'];
    const tKwh = energyScaleToKwh[toUnit as 'Wh' | 'kWh' | 'MWh'];
    const factor = fKwh / tKwh;
    return {
      factor,
      requiresInterval: false,
      formulaNote: `Energy scaling: 1 ${fromUnit} = ${factor} ${toUnit} (E_${toUnit} = E_${fromUnit} × ${factor}).`,
    };
  }

  const dtMin = intervalMinutes && intervalMinutes > 0 ? intervalMinutes : 60;
  const dtHours = dtMin / 60;

  if (fromEnergy && !toEnergy) {
    const fKwh = energyScaleToKwh[fromUnit as 'Wh' | 'kWh' | 'MWh'];
    const tKw = powerScaleToKw[toUnit as 'kW' | 'MW' | 'GW'];
    // E_kWh over dtHours -> P_kW = E_kWh / dtHours
    const factor = fKwh / (dtHours * tKw);
    return {
      factor,
      requiresInterval: true,
      formulaNote: `Energy-to-Average-Power conversion over Δt = ${dtMin} min (${dtHours.toFixed(4)} h): P_${toUnit} = E_${fromUnit} × ${Number(factor.toPrecision(6))} (since P_avg = Energy / Δt_hours).`,
    };
  }

  // Power -> Energy per interval
  const fKw = powerScaleToKw[fromUnit as 'kW' | 'MW' | 'GW'];
  const tKwh = energyScaleToKwh[toUnit as 'Wh' | 'kWh' | 'MWh'];
  const factor = (fKw * dtHours) / tKwh;
  return {
    factor,
    requiresInterval: true,
    formulaNote: `Power-to-Interval-Energy conversion over Δt = ${dtMin} min (${dtHours.toFixed(4)} h): E_${toUnit} = P_${fromUnit} × ${Number(factor.toPrecision(6))}.`,
  };
}

function parseRawDelimitedText(text: string): { headers: string[]; rows: string[][] } {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    throw new Error('File must contain a header row and at least one data row.');
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map((h, idx) => {
    const clean = h.replace(/^"|"$/g, '').trim();
    return clean || `column_${idx + 1}`;
  });

  const rows: string[][] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i], delimiter);
    if (cells.length === 1 && cells[0].trim() === '') continue;
    const padded = new Array<string>(headers.length);
    for (let c = 0; c < headers.length; c++) {
      padded[c] = (cells[c] ?? '').replace(/^"|"$/g, '').trim();
    }
    rows.push(padded);
  }

  return { headers, rows };
}

function formatExcelCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return Number.isFinite(val.getTime()) ? val.toISOString() : '';
  }
  return String(val).trim();
}

function parseXlsxBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  baseFormat: 'XLSX' | 'ZIP' = 'XLSX',
  entryPrefix?: string
): RawTabularSource[] {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sources: RawTabularSource[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const nonEmptyRows = matrix.filter(
      (r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== '')
    );
    if (nonEmptyRows.length < 2) continue;

    const rawHeaderRow = nonEmptyRows[0];
    const colCount = rawHeaderRow.length;
    const headers = rawHeaderRow.map((cell, idx) => {
      const s = formatExcelCell(cell);
      return s || `column_${idx + 1}`;
    });

    const rows: string[][] = [];
    for (let i = 1; i < nonEmptyRows.length; i++) {
      const rowArr = nonEmptyRows[i];
      const padded = new Array<string>(colCount);
      for (let c = 0; c < colCount; c++) {
        padded[c] = formatExcelCell(rowArr[c]);
      }
      rows.push(padded);
    }

    const entryLabel = entryPrefix ? `${entryPrefix} :: ${sheetName}` : sheetName;
    sources.push({
      id: `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fileName,
      entryName: workbook.SheetNames.length > 1 || entryPrefix ? entryLabel : undefined,
      fileFormat: baseFormat,
      headers,
      rows,
    });
  }

  if (sources.length === 0) {
    throw new Error(`No populated tabular worksheets found in "${fileName}".`);
  }
  return sources;
}

export interface ExtractedUploadBundle {
  tabularSources: RawTabularSource[];
  metadataFiles: { fileName: string; content: string }[];
  skippedEntries: string[];
}

/**
 * Extracts raw tabular rows from CSV, XLSX/XLS, or ZIP archives (up to 30 entries)
 * without mutating or assuming header names.
 */
export async function extractTabularSourcesFromFile(input: {
  fileName: string;
  arrayBuffer?: ArrayBuffer;
  text?: string;
}): Promise<ExtractedUploadBundle> {
  const lower = input.fileName.toLowerCase();

  if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
    const text =
      input.text ??
      (input.arrayBuffer ? new TextDecoder('utf-8').decode(input.arrayBuffer) : '');
    const { headers, rows } = parseRawDelimitedText(text);
    return {
      tabularSources: [
        {
          id: `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: input.fileName,
          fileFormat: 'CSV',
          headers,
          rows,
        },
      ],
      metadataFiles: [],
      skippedEntries: [],
    };
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    if (!input.arrayBuffer) {
      throw new Error('Binary ArrayBuffer is required to parse XLSX spreadsheets.');
    }
    const sources = parseXlsxBuffer(input.arrayBuffer, input.fileName, 'XLSX');
    return {
      tabularSources: sources,
      metadataFiles: [],
      skippedEntries: [],
    };
  }

  if (lower.endsWith('.zip')) {
    if (!input.arrayBuffer) {
      throw new Error('Binary ArrayBuffer is required to extract ZIP archives.');
    }
    const zip = await JSZip.loadAsync(input.arrayBuffer);
    const tabularSources: RawTabularSource[] = [];
    const metadataFiles: { fileName: string; content: string }[] = [];
    const skippedEntries: string[] = [];

    const entries = Object.values(zip.files).filter((f) => !f.dir);
    if (entries.length > 40) {
      throw new Error('ZIP archive contains more than 40 files; please upload a smaller subset.');
    }

    for (const entry of entries) {
      // Sanitize against path traversal and macOS resource forks
      const cleanName = entry.name.split('/').pop() ?? entry.name;
      if (!cleanName || entry.name.includes('__MACOSX') || cleanName.startsWith('._')) {
        continue;
      }
      const lowerEntry = cleanName.toLowerCase();
      if (lowerEntry.endsWith('.csv') || lowerEntry.endsWith('.txt')) {
        const text = await entry.async('string');
        try {
          const { headers, rows } = parseRawDelimitedText(text);
          tabularSources.push({
            id: `src-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            fileName: cleanName,
            entryName: `${input.fileName} -> ${cleanName}`,
            fileFormat: 'ZIP',
            headers,
            rows,
          });
        } catch (err) {
          skippedEntries.push(
            `${cleanName}: ${err instanceof Error ? err.message : 'parse error'}`
          );
        }
      } else if (lowerEntry.endsWith('.xlsx') || lowerEntry.endsWith('.xls')) {
        const buf = await entry.async('arraybuffer');
        try {
          const sheets = parseXlsxBuffer(buf, cleanName, 'ZIP', `${input.fileName} -> ${cleanName}`);
          tabularSources.push(...sheets);
        } catch (err) {
          skippedEntries.push(
            `${cleanName}: ${err instanceof Error ? err.message : 'parse error'}`
          );
        }
      } else if (lowerEntry.endsWith('.json')) {
        const content = await entry.async('string');
        metadataFiles.push({ fileName: cleanName, content });
      } else {
        skippedEntries.push(`${cleanName} (unsupported format)`);
      }
    }

    if (tabularSources.length === 0 && metadataFiles.length === 0) {
      throw new Error(`No supported CSV, XLSX, or JSON metadata files found inside "${input.fileName}".`);
    }

    return { tabularSources, metadataFiles, skippedEntries };
  }

  if (lower.endsWith('.json')) {
    const content =
      input.text ??
      (input.arrayBuffer ? new TextDecoder('utf-8').decode(input.arrayBuffer) : '');
    return {
      tabularSources: [],
      metadataFiles: [{ fileName: input.fileName, content }],
      skippedEntries: [],
    };
  }

  throw new Error(
    `Unsupported file extension for "${input.fileName}". Supported formats: .csv, .xlsx, .xls, .zip, or .json metadata.`
  );
}

function inferNumericOrMissing(val: string): 'missing' | 'numeric' | 'non-numeric' {
  const t = val.trim();
  if (!t || ['nan', 'na', 'n/a', 'null', 'none', '-', '--'].includes(t.toLowerCase())) {
    return 'missing';
  }
  // Remove optional thousands commas carefully when pure numeric like "42,150.5"
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t;
  const num = Number(normalized);
  return Number.isFinite(num) ? 'numeric' : 'non-numeric';
}

function parseNumericCell(val: string): number | null {
  const t = val.trim();
  if (!t || ['nan', 'na', 'n/a', 'null', 'none', '-', '--'].includes(t.toLowerCase())) {
    return null;
  }
  const normalized = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function detectUnitFromHeader(header: string): MeasurementUnit | null {
  const h = header.toLowerCase();
  if (/\bmwh\b|\(mwh\)|_mwh\b/.test(h)) return 'MWh';
  if (/\bkwh\b|\(kwh\)|_kwh\b/.test(h)) return 'kWh';
  if (/\bwh\b|\(wh\)|_wh\b/.test(h)) return 'Wh';
  if (/\bgw\b|\(gw\)|_gw\b/.test(h)) return 'GW';
  if (/\bmw\b|\(mw\)|_mw\b/.test(h) || h.includes('actual total load')) return 'MW';
  if (/\bkw\b|\(kw\)|_kw\b/.test(h)) return 'kW';
  return null;
}

function detectMultanHousehold(fileName: string): { isMultan: boolean; householdId?: string } {
  const m = /(?:^|[^a-z0-9])house[\s_-]?(1[1-9]|20)(?:[^a-z0-9]|$)/i.exec(fileName);
  if (m) {
    return { isMultan: true, householdId: `House${m[1]}` };
  }
  return { isMultan: false };
}

function classifyColumnNameAndValues(
  name: string,
  sampleCells: string[]
): { inferredType: InferredColumnType; role: ColumnProfile['candidateRole'] } {
  let nonEmpty = 0;
  let tsCount = 0;
  let numCount = 0;
  let strCount = 0;

  for (const raw of sampleCells) {
    const t = raw.trim();
    if (!t || ['nan', 'na', 'n/a', 'null', 'none'].includes(t.toLowerCase())) continue;
    nonEmpty++;
    if (parseTimestampMs(t) !== null) tsCount++;
    else if (parseNumericCell(t) !== null) numCount++;
    else strCount++;
  }

  let inferredType: InferredColumnType = 'empty';
  if (nonEmpty > 0) {
    if (tsCount / nonEmpty >= 0.75) inferredType = 'timestamp';
    else if (numCount / nonEmpty >= 0.8) inferredType = 'numeric';
    else if (strCount / nonEmpty >= 0.8) inferredType = 'string';
    else inferredType = 'mixed';
  }

  const h = name.toLowerCase().trim();

  if (
    ['timestamp', 'time', 'datetime', 'date_time', 'utc_timestamp', 'local_time', 'mtu', 'mtu (utc)', 'mtu (cet/cest)', 'date'].includes(h) ||
    h.includes('timestamp') ||
    h.startsWith('mtu') ||
    (inferredType === 'timestamp' && (h.includes('time') || h.includes('date') || h === 'dt'))
  ) {
    return { inferredType: inferredType === 'empty' ? 'timestamp' : inferredType, role: 'timestamp' };
  }

  if (
    ['temperature', 'temp', 'temp_c', 't2m', 'air_temp', 'ambient_temp', 'tempc', 'dry_bulb'].includes(h) ||
    h.includes('temperature') ||
    /^temp([_\s(]|$)/.test(h)
  ) {
    return { inferredType, role: 'temperature' };
  }

  if (
    ['humidity', 'rh', 'rel_humidity', 'relative_humidity', 'hum'].includes(h) ||
    h.includes('humidity')
  ) {
    return { inferredType, role: 'humidity' };
  }

  if (
    ['pressure', 'press', 'atm_pressure', 'pressure_hpa', 'baro', 'slp', 'sp'].includes(h) ||
    h.includes('pressure')
  ) {
    return { inferredType, role: 'pressure' };
  }

  if (
    ['precipitation', 'precip', 'rain', 'rainfall', 'precip_mm', 'prcp'].includes(h) ||
    h.includes('precip') ||
    h.includes('rain')
  ) {
    return { inferredType, role: 'precipitation' };
  }

  if (['city', 'location', 'region', 'country', 'zone', 'bidding_zone'].includes(h)) {
    return { inferredType, role: 'city' };
  }

  if (['household_id', 'household', 'house', 'meter_id', 'meter'].includes(h)) {
    return { inferredType, role: 'household' };
  }

  if (
    ['wind', 'wind_speed', 'windspeed', 'solar', 'ghi', 'dni', 'dew_point', 'dewpoint', 'cloud', 'cloud_cover'].some((k) =>
      h.includes(k)
    )
  ) {
    return { inferredType, role: 'other-weather' };
  }

  if (
    [
      'demand',
      'load',
      'actual_load',
      'actual_total_load',
      'power',
      'total_power',
      'active_power',
      'p_total',
      'p_kw',
      'kw',
      'mw',
      'gw',
      'kwh',
      'mwh',
      'wh',
      'consumption',
      'usage',
      'use',
      'electricity',
      'energy',
      'appliances',
      'grid',
    ].includes(h) ||
    h.includes('actual total load') ||
    h.includes('demand') ||
    h.includes('total load') ||
    h.includes('consumption') ||
    h.includes('power') ||
    h.includes('energy') ||
    h.includes('load')
  ) {
    return { inferredType, role: 'demand' };
  }

  return { inferredType, role: 'ignore' };
}

/**
 * Performs comprehensive pre-cleaning inspection of any tabular upload (CSV / XLSX / ZIP entry)
 * without silently dropping rows or assuming fixed column names.
 */
export function inspectTabularSource(
  source: RawTabularSource,
  uploadSection: UploadSectionType,
  preferredUnit: MeasurementUnit
): FileInspectionSummary {
  const { headers, rows, fileName, entryName, fileFormat, id } = source;
  const sampleLimit = Math.min(rows.length, 200);

  const columnProfiles: ColumnProfile[] = headers.map((name, colIdx) => {
    let missingCount = 0;
    let nonEmptyCount = 0;
    const sampleValues: string[] = [];
    const evalSample: string[] = [];

    for (let r = 0; r < rows.length; r++) {
      const cell = (rows[r][colIdx] ?? '').trim();
      const status = inferNumericOrMissing(cell);
      if (cell === '' || ['nan', 'na', 'n/a', 'null', 'none'].includes(cell.toLowerCase())) {
        missingCount++;
      } else {
        nonEmptyCount++;
        if (sampleValues.length < 4) sampleValues.push(cell);
      }
      if (r < sampleLimit) evalSample.push(cell);
      else if (status !== 'missing' && evalSample.length < sampleLimit) evalSample.push(cell);
    }

    const { inferredType, role } = classifyColumnNameAndValues(name, evalSample);
    return {
      index: colIdx,
      name,
      inferredType,
      missingCount,
      nonEmptyCount,
      sampleValues,
      candidateRole: role,
    };
  });

  const tsCandidates = columnProfiles.filter((c) => c.candidateRole === 'timestamp' || c.inferredType === 'timestamp');
  const demandCandidates = columnProfiles.filter((c) => c.candidateRole === 'demand');
  const numericFallbacks = columnProfiles.filter((c) => c.inferredType === 'numeric');

  const tempCandidates = columnProfiles.filter((c) => c.candidateRole === 'temperature');
  const humCandidates = columnProfiles.filter((c) => c.candidateRole === 'humidity');
  const pressCandidates = columnProfiles.filter((c) => c.candidateRole === 'pressure');
  const precipCandidates = columnProfiles.filter((c) => c.candidateRole === 'precipitation');
  const otherWeatherCandidates = columnProfiles.filter((c) => c.candidateRole === 'other-weather');
  const cityCol = columnProfiles.find((c) => c.candidateRole === 'city')?.name;
  const householdCol = columnProfiles.find((c) => c.candidateRole === 'household')?.name;

  const timestampCol = tsCandidates[0]?.name ?? headers[0] ?? '';
  let demandCol = '';
  if (uploadSection !== 'pakistan-weather') {
    demandCol =
      demandCandidates[0]?.name ??
      numericFallbacks.find((c) => c.name !== timestampCol && c.candidateRole === 'ignore')?.name ??
      '';
  }

  const candidateMapping: ColumnMappingSelection = {
    timestampCol,
    demandCol,
    temperatureCol: tempCandidates[0]?.name,
    humidityCol: humCandidates[0]?.name,
    pressureCol: pressCandidates[0]?.name,
    precipitationCol: precipCandidates[0]?.name,
    extraWeatherCols: otherWeatherCandidates.map((c) => c.name),
    cityCol,
    householdCol,
  };

  // Detect ambiguity requiring confirmation
  const ambiguityReasons: string[] = [];
  if (tsCandidates.length === 0) {
    ambiguityReasons.push('No unmistakable timestamp column header detected; please verify timestamp column.');
  } else if (tsCandidates.length > 1) {
    ambiguityReasons.push(`Multiple timestamp-like columns detected (${tsCandidates.map((c) => c.name).join(', ')}).`);
  }

  if (uploadSection === 'pakistan-weather') {
    if (tempCandidates.length === 0 && humCandidates.length === 0 && pressCandidates.length === 0) {
      ambiguityReasons.push('No standard weather column names (temperature, humidity, pressure, precipitation) found; confirm variable mapping.');
    }
    if (tempCandidates.length > 1) {
      ambiguityReasons.push(`Multiple temperature columns detected (${tempCandidates.map((c) => c.name).join(', ')}).`);
    }
  } else {
    if (demandCandidates.length === 0) {
      ambiguityReasons.push(
        numericFallbacks.length > 0
          ? `No explicit demand/load header found; numeric fallback "${demandCol}" selected — please confirm electricity consumption column.`
          : 'No numeric electricity demand column detected.'
      );
    } else if (demandCandidates.length > 1) {
      ambiguityReasons.push(
        `Multiple candidate electricity columns detected (${demandCandidates.map((c) => c.name).join(', ')}); confirm target series.`
      );
    }
  }

  const detectedUnitHint = demandCol ? detectUnitFromHeader(demandCol) : null;
  if (uploadSection !== 'pakistan-weather' && detectedUnitHint && detectedUnitHint !== preferredUnit) {
    ambiguityReasons.push(
      `Selected header "${demandCol}" suggests unit "${detectedUnitHint}" while active upload unit is "${preferredUnit}". Confirm unit before ingesting.`
    );
  }
  if (uploadSection !== 'pakistan-weather' && isEnergyUnit(detectedUnitHint ?? preferredUnit)) {
    ambiguityReasons.push(
      `Energy unit (${detectedUnitHint ?? preferredUnit}) detected: confirm interval duration Δt before converting Energy → Average Power (kW / MW).`
    );
  }

  // Raw pre-cleaning statistics using candidate timestamp & primary numeric columns
  const tsIdx = headers.indexOf(timestampCol);
  const valColName = uploadSection === 'pakistan-weather' ? (candidateMapping.temperatureCol ?? '') : demandCol;
  const valIdx = valColName ? headers.indexOf(valColName) : -1;

  let firstTimestampRaw: string | null = null;
  let lastTimestampRaw: string | null = null;
  let firstTimestampMs: number | null = null;
  let lastTimestampMs: number | null = null;
  let missingValuesTotal = 0;
  let duplicateTimestampCount = 0;
  let invalidValueCount = 0;
  const seenTs = new Set<number>();
  const validTsList: number[] = [];

  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < headers.length; c++) {
      const cell = (rows[r][c] ?? '').trim();
      if (!cell || ['nan', 'na', 'n/a', 'null', 'none'].includes(cell.toLowerCase())) {
        missingValuesTotal++;
      }
    }

    if (tsIdx >= 0) {
      const rawTs = (rows[r][tsIdx] ?? '').trim();
      const parsedTs = parseTimestampMs(rawTs);
      if (parsedTs === null) {
        if (rawTs) invalidValueCount++;
      } else {
        if (firstTimestampRaw === null) firstTimestampRaw = rawTs;
        lastTimestampRaw = rawTs;
        if (firstTimestampMs === null || parsedTs < firstTimestampMs) firstTimestampMs = parsedTs;
        if (lastTimestampMs === null || parsedTs > lastTimestampMs) lastTimestampMs = parsedTs;
        if (seenTs.has(parsedTs)) duplicateTimestampCount++;
        else {
          seenTs.add(parsedTs);
          validTsList.push(parsedTs);
        }
      }
    }

    if (valIdx >= 0) {
      const rawVal = (rows[r][valIdx] ?? '').trim();
      if (rawVal && inferNumericOrMissing(rawVal) === 'non-numeric') {
        invalidValueCount++;
      }
    }
  }

  validTsList.sort((a, b) => a - b);
  const deltas: number[] = [];
  for (let i = 1; i < validTsList.length; i++) {
    const d = (validTsList[i] - validTsList[i - 1]) / 60000;
    if (d > 0) deltas.push(d);
  }
  let detectedSamplingMinutes: number | null = null;
  if (deltas.length > 0) {
    deltas.sort((a, b) => a - b);
    detectedSamplingMinutes = Number(deltas[Math.floor(deltas.length / 2)].toFixed(3));
  }

  const first20RawRows = rows.slice(0, 20).map((row) => {
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c] ?? '';
    }
    return obj;
  });

  const multanInfo = detectMultanHousehold(entryName ?? fileName);

  return {
    sourceId: id,
    fileName,
    entryName,
    fileFormat,
    uploadSection,
    rowCount: rows.length,
    columnCount: headers.length,
    headers,
    columnProfiles,
    firstTimestampRaw,
    lastTimestampRaw,
    firstTimestampIso: firstTimestampMs !== null ? new Date(firstTimestampMs).toISOString() : null,
    lastTimestampIso: lastTimestampMs !== null ? new Date(lastTimestampMs).toISOString() : null,
    missingValuesTotal,
    duplicateTimestampCount,
    invalidValueCount,
    detectedSamplingMinutes,
    detectedUnitHint,
    unitIsEnergy: isEnergyUnit(detectedUnitHint ?? preferredUnit),
    first20RawRows,
    candidateMapping,
    isAmbiguous: ambiguityReasons.length > 0,
    ambiguityReasons,
    isMultanHouseholdFile: multanInfo.isMultan,
    detectedHouseholdId: multanInfo.householdId,
  };
}

export interface IngestDatasetOptions {
  sourceType: DatasetRegion;
  mapping: ColumnMappingSelection;
  originalUnit: MeasurementUnit;
  targetUnit: MeasurementUnit;
  intervalMinutesForEnergyConversion?: number | null;
  missingDataMethod: MissingDataMethod;
  resamplingRule: ResamplingRule;
  metadata?: Partial<DatasetRegistryMetadata>;
}

function applyMissingDataTreatment(
  records: HistoricalRecord[],
  medianDeltaMin: number | null,
  method: MissingDataMethod
): { treated: HistoricalRecord[]; imputedCount: number; logNote: string | null } {
  if (method === 'drop-documented' || records.length < 2 || !medianDeltaMin || medianDeltaMin < 0.2) {
    return { treated: records, imputedCount: 0, logNote: null };
  }

  const stepMs = Math.round(medianDeltaMin * 60000);
  if (stepMs <= 0) return { treated: records, imputedCount: 0, logNote: null };

  const treated: HistoricalRecord[] = [records[0]];
  let imputedCount = 0;

  for (let i = 1; i < records.length; i++) {
    const prev = records[i - 1];
    const curr = records[i];
    const gapMs = curr.timestampMs - prev.timestampMs;
    const stepsFloat = gapMs / stepMs;
    const stepsRounded = Math.round(stepsFloat);

    if (stepsRounded >= 2 && stepsRounded <= 24 && Math.abs(stepsFloat - stepsRounded) <= 0.15) {
      for (let k = 1; k < stepsRounded; k++) {
        const interpTs = prev.timestampMs + k * stepMs;
        const alpha = k / stepsRounded;
        const demand =
          method === 'linear-interpolation'
            ? prev.demand + alpha * (curr.demand - prev.demand)
            : prev.demand;

        const interpRec: HistoricalRecord = {
          index: treated.length,
          timestampMs: interpTs,
          timestampIso: new Date(interpTs).toISOString(),
          demand: Math.max(0, demand),
          rawDemandOriginal: prev.rawDemandOriginal,
          imputed: true,
          city: prev.city,
          householdId: prev.householdId,
        };
        if (prev.temperature !== undefined && curr.temperature !== undefined) {
          interpRec.temperature =
            method === 'linear-interpolation'
              ? prev.temperature + alpha * (curr.temperature - prev.temperature)
              : prev.temperature;
        }
        if (prev.humidity !== undefined && curr.humidity !== undefined) {
          interpRec.humidity =
            method === 'linear-interpolation'
              ? prev.humidity + alpha * (curr.humidity - prev.humidity)
              : prev.humidity;
        }
        treated.push(interpRec);
        imputedCount++;
      }
    }
    treated.push({ ...curr, index: treated.length });
  }

  for (let i = 0; i < treated.length; i++) {
    treated[i].index = i;
  }

  return {
    treated,
    imputedCount,
    logNote:
      imputedCount > 0
        ? `Missing-data treatment (${method}): filled ${imputedCount} regular missing interval slots (capped at 24 consecutive steps).`
        : `Missing-data treatment (${method}): 0 fillable regular gaps found.`,
  };
}

function resampleRecords(
  records: HistoricalRecord[],
  rule: ResamplingRule
): { resampled: HistoricalRecord[]; logNote: string | null } {
  if (rule === 'none' || records.length === 0) {
    return { resampled: records, logNote: null };
  }

  const bucketMinutes = rule === '15min-mean' ? 15 : rule === '30min-mean' ? 30 : 60;
  const bucketMs = bucketMinutes * 60000;
  const isSum = rule === 'hourly-sum';

  const buckets = new Map<number, HistoricalRecord[]>();
  for (const rec of records) {
    const key = Math.floor(rec.timestampMs / bucketMs) * bucketMs;
    const list = buckets.get(key);
    if (list) list.push(rec);
    else buckets.set(key, [rec]);
  }

  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  const resampled: HistoricalRecord[] = sortedKeys.map((bucketStart, idx) => {
    const grp = buckets.get(bucketStart)!;
    let demandSum = 0;
    let rawOrigSum = 0;
    let rawOrigCount = 0;
    let tempSum = 0;
    let tempCount = 0;
    let humSum = 0;
    let humCount = 0;
    let pressSum = 0;
    let pressCount = 0;
    let precipSum = 0;
    let precipCount = 0;
    let anyImputed = false;

    for (const r of grp) {
      demandSum += r.demand;
      if (r.rawDemandOriginal !== undefined) {
        rawOrigSum += r.rawDemandOriginal;
        rawOrigCount++;
      }
      if (r.temperature !== undefined) {
        tempSum += r.temperature;
        tempCount++;
      }
      if (r.humidity !== undefined) {
        humSum += r.humidity;
        humCount++;
      }
      if (r.pressureHpa !== undefined) {
        pressSum += r.pressureHpa;
        pressCount++;
      }
      if (r.precipitationMm !== undefined) {
        precipSum += r.precipitationMm;
        precipCount++;
      }
      if (r.imputed) anyImputed = true;
    }

    const aggDemand = isSum ? demandSum : demandSum / grp.length;
    const rec: HistoricalRecord = {
      index: idx,
      timestampMs: bucketStart,
      timestampIso: new Date(bucketStart).toISOString(),
      demand: aggDemand,
      rawDemandOriginal:
        rawOrigCount > 0 ? (isSum ? rawOrigSum : rawOrigSum / rawOrigCount) : undefined,
      imputed: anyImputed,
      city: grp[0].city,
      householdId: grp[0].householdId,
    };
    if (tempCount > 0) rec.temperature = tempSum / tempCount;
    if (humCount > 0) rec.humidity = humSum / humCount;
    if (pressCount > 0) rec.pressureHpa = pressSum / pressCount;
    if (precipCount > 0) rec.precipitationMm = precipSum; // rainfall sums over window
    return rec;
  });

  const label =
    rule === 'hourly-sum'
      ? 'Hourly Sum Aggregation (Energy)'
      : rule === 'hourly-mean'
      ? 'Hourly Mean Aggregation (Power)'
      : rule === '15min-mean'
      ? '15-Minute Mean Resampling'
      : '30-Minute Mean Resampling';

  return {
    resampled,
    logNote: `${label}: aggregated ${records.length.toLocaleString()} records into ${resampled.length.toLocaleString()} buckets.`,
  };
}

function computeIntervalDiagnostics(records: HistoricalRecord[]): {
  detectedIntervalMinutes: number | null;
  intervalConsistencyLabel: string;
  irregularIntervalCount: number;
  maxGapMinutes: number | null;
} {
  const deltasMin: number[] = [];
  for (let i = 1; i < records.length; i++) {
    const d = (records[i].timestampMs - records[i - 1].timestampMs) / 60000;
    if (d > 0) deltasMin.push(d);
  }
  if (deltasMin.length === 0) {
    return {
      detectedIntervalMinutes: null,
      intervalConsistencyLabel: 'Insufficient points',
      irregularIntervalCount: 0,
      maxGapMinutes: null,
    };
  }
  const sorted = [...deltasMin].sort((a, b) => a - b);
  const medianDelta = sorted[Math.floor(sorted.length / 2)];
  const detectedIntervalMinutes = Number(medianDelta.toFixed(3));
  const maxGapMinutes = Number(sorted[sorted.length - 1].toFixed(2));
  const tol = Math.max(0.25, medianDelta * 0.1);
  const consistentCount = deltasMin.filter((d) => Math.abs(d - medianDelta) <= tol).length;
  const irregularIntervalCount = deltasMin.length - consistentCount;
  const consistencyPct = (consistentCount / deltasMin.length) * 100;

  const intervalConsistencyLabel =
    consistencyPct >= 98
      ? `Regular (${detectedIntervalMinutes} min, ${consistencyPct.toFixed(1)}% uniform)`
      : `Irregular / Gaps (${detectedIntervalMinutes} min median, ${irregularIntervalCount} irregular intervals, max gap ${maxGapMinutes} min)`;

  return {
    detectedIntervalMinutes,
    intervalConsistencyLabel,
    irregularIntervalCount,
    maxGapMinutes,
  };
}

/**
 * Full cleaning, unit conversion, missing-data treatment, resampling, and validation
 * for any inspected electricity consumption source (CSV, XLSX, or ZIP entry).
 */
export function processIngestedDemandDataset(
  source: RawTabularSource,
  inspection: FileInspectionSummary,
  options: IngestDatasetOptions
): DatasetContainer {
  const { headers, rows } = source;
  const { mapping, originalUnit, targetUnit } = options;

  const tsIdx = headers.indexOf(mapping.timestampCol);
  const demandIdx = headers.indexOf(mapping.demandCol);
  if (tsIdx === -1) {
    throw new Error(`Confirmed timestamp column "${mapping.timestampCol}" not found in headers.`);
  }
  if (demandIdx === -1) {
    throw new Error(`Confirmed consumption column "${mapping.demandCol}" not found in headers.`);
  }

  const tempIdx = mapping.temperatureCol ? headers.indexOf(mapping.temperatureCol) : -1;
  const humIdx = mapping.humidityCol ? headers.indexOf(mapping.humidityCol) : -1;
  const pressIdx = mapping.pressureCol ? headers.indexOf(mapping.pressureCol) : -1;
  const precipIdx = mapping.precipitationCol ? headers.indexOf(mapping.precipitationCol) : -1;
  const cityIdx = mapping.cityCol ? headers.indexOf(mapping.cityCol) : -1;
  const hhIdx = mapping.householdCol ? headers.indexOf(mapping.householdCol) : -1;
  const extraIdxList = (mapping.extraWeatherCols ?? [])
    .map((name) => ({ name, idx: headers.indexOf(name) }))
    .filter((x) => x.idx !== -1);

  let missingTimestampCount = 0;
  let invalidTimestampCount = 0;
  let missingDemandCount = 0;
  let invalidDemandCount = 0;
  let negativeDemandCount = 0;
  let duplicateTimestampCount = 0;

  const seenTimestamps = new Set<number>();
  const rawValidRows: HistoricalRecord[] = [];
  let firstTimestampRaw: string | null = null;
  let lastTimestampRaw: string | null = null;

  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i];
    const rawTs = (cells[tsIdx] ?? '').trim();
    const rawDemand = (cells[demandIdx] ?? '').trim();

    if (!rawTs) {
      missingTimestampCount++;
      continue;
    }
    const tsMs = parseTimestampMs(rawTs);
    if (tsMs === null) {
      invalidTimestampCount++;
      continue;
    }

    if (firstTimestampRaw === null) firstTimestampRaw = rawTs;
    lastTimestampRaw = rawTs;

    if (!rawDemand || ['nan', 'na', 'n/a', 'null', 'none'].includes(rawDemand.toLowerCase())) {
      missingDemandCount++;
      continue;
    }
    const demandVal = parseNumericCell(rawDemand);
    if (demandVal === null) {
      invalidDemandCount++;
      continue;
    }
    if (demandVal < 0) {
      negativeDemandCount++;
      continue;
    }
    if (seenTimestamps.has(tsMs)) {
      duplicateTimestampCount++;
      continue;
    }
    seenTimestamps.add(tsMs);

    const record: HistoricalRecord = {
      index: rawValidRows.length,
      timestampMs: tsMs,
      timestampIso: new Date(tsMs).toISOString(),
      demand: demandVal,
      rawDemandOriginal: demandVal,
    };

    if (tempIdx !== -1 && cells[tempIdx]) {
      const v = parseNumericCell(cells[tempIdx]);
      if (v !== null) record.temperature = v;
    }
    if (humIdx !== -1 && cells[humIdx]) {
      const v = parseNumericCell(cells[humIdx]);
      if (v !== null) record.humidity = v;
    }
    if (pressIdx !== -1 && cells[pressIdx]) {
      const v = parseNumericCell(cells[pressIdx]);
      if (v !== null) record.pressureHpa = v;
    }
    if (precipIdx !== -1 && cells[precipIdx]) {
      const v = parseNumericCell(cells[precipIdx]);
      if (v !== null) record.precipitationMm = v;
    }
    if (extraIdxList.length > 0) {
      const extras: Record<string, number> = {};
      for (const ex of extraIdxList) {
        const v = parseNumericCell(cells[ex.idx] ?? '');
        if (v !== null) extras[ex.name] = v;
      }
      if (Object.keys(extras).length > 0) record.extraWeather = extras;
    }
    if (cityIdx !== -1 && cells[cityIdx]) record.city = cells[cityIdx];
    else if (inspection.isMultanHouseholdFile) record.city = 'Multan';

    if (hhIdx !== -1 && cells[hhIdx]) record.householdId = cells[hhIdx];
    else if (inspection.detectedHouseholdId) record.householdId = inspection.detectedHouseholdId;

    rawValidRows.push(record);
  }

  if (rawValidRows.length === 0) {
    throw new Error('No valid (timestamp, demand) observations remained after data cleaning.');
  }

  rawValidRows.sort((a, b) => a.timestampMs - b.timestampMs);
  for (let i = 0; i < rawValidRows.length; i++) {
    rawValidRows[i].index = i;
  }

  // Immutable snapshot of preserved raw chronological observations BEFORE unit conversion / imputation / resampling
  const rawRecordsPreserved: HistoricalRecord[] = rawValidRows.map((r) => ({ ...r }));
  const preDiag = computeIntervalDiagnostics(rawValidRows);

  // Unit conversion
  const intervalUsed =
    options.intervalMinutesForEnergyConversion ?? preDiag.detectedIntervalMinutes ?? 60;
  const convSpec = computeUnitConversionSpec(originalUnit, targetUnit, intervalUsed);

  let workingRecords = rawValidRows.map((r) => ({
    ...r,
    demand: r.demand * convSpec.factor,
  }));

  const cleaningHistory: string[] = [
    `Ingested ${rows.length.toLocaleString()} raw rows from ${source.entryName ?? source.fileName} (${source.fileFormat}).`,
    `Dropped during strict cleaning: ${missingTimestampCount + invalidTimestampCount} timestamp issues, ${missingDemandCount + invalidDemandCount + negativeDemandCount} invalid/missing/negative load rows, ${duplicateTimestampCount} duplicate timestamps.`,
    convSpec.formulaNote,
  ];

  // Missing-data treatment
  const missingTreat = applyMissingDataTreatment(
    workingRecords,
    preDiag.detectedIntervalMinutes,
    options.missingDataMethod
  );
  workingRecords = missingTreat.treated;
  if (missingTreat.logNote) cleaningHistory.push(missingTreat.logNote);

  // Resampling / aggregation
  const resamp = resampleRecords(workingRecords, options.resamplingRule);
  workingRecords = resamp.resampled;
  if (resamp.logNote) cleaningHistory.push(resamp.logNote);

  const postDiag = computeIntervalDiagnostics(workingRecords);
  const startIso = workingRecords[0].timestampIso;
  const endIso = workingRecords[workingRecords.length - 1].timestampIso;
  const spanHours =
    (workingRecords[workingRecords.length - 1].timestampMs - workingRecords[0].timestampMs) /
    3600000;

  const warnings: string[] = [];
  if (missingTimestampCount + invalidTimestampCount > 0) {
    warnings.push(
      `${missingTimestampCount + invalidTimestampCount} rows dropped due to missing or invalid timestamps.`
    );
  }
  if (missingDemandCount + invalidDemandCount + negativeDemandCount > 0) {
    warnings.push(
      `${missingDemandCount + invalidDemandCount + negativeDemandCount} rows dropped due to missing, non-numeric, or negative demand values.`
    );
  }
  if (duplicateTimestampCount > 0) {
    warnings.push(`${duplicateTimestampCount} duplicate timestamp rows were deduplicated.`);
  }
  if (isEnergyUnit(targetUnit) && options.resamplingRule === 'hourly-mean') {
    warnings.push(
      `Warning: Hourly mean was applied to an energy unit (${targetUnit}). For hourly energy totals use Hourly Sum, or convert interval energy to average power (kW/MW) first.`
    );
  }
  if (isPowerUnit(targetUnit) && options.resamplingRule === 'hourly-sum') {
    warnings.push(
      `Warning: Hourly sum was applied to a power unit (${targetUnit}); power averages physically via Hourly Mean.`
    );
  }
  if (workingRecords.length < 48) {
    warnings.push(
      `Only ${workingRecords.length} valid observations retained after cleaning/resampling (< 48 minimum required for statistical OU calibration and out-of-sample split).`
    );
  }

  const optionalColumnsPresent: string[] = [];
  if (tempIdx !== -1) optionalColumnsPresent.push('temperature');
  if (humIdx !== -1) optionalColumnsPresent.push('humidity');
  if (pressIdx !== -1) optionalColumnsPresent.push('pressure');
  if (precipIdx !== -1) optionalColumnsPresent.push('precipitation');
  if (cityIdx !== -1 || inspection.isMultanHouseholdFile) optionalColumnsPresent.push('city');
  if (hhIdx !== -1 || inspection.detectedHouseholdId) optionalColumnsPresent.push('household_id');
  for (const ex of extraIdxList) optionalColumnsPresent.push(ex.name);

  const columnTypes: Record<string, InferredColumnType> = {};
  for (const cp of inspection.columnProfiles) {
    columnTypes[cp.name] = cp.inferredType;
  }

  const validationChecklist: string[] = [
    `Timestamp parsing & chronological ordering: ${workingRecords.length.toLocaleString()} records verified`,
    `Physical unit confirmed: ${originalUnit} -> ${targetUnit} (${isPowerUnit(targetUnit) ? 'Power' : 'Energy'})`,
    `Non-negative finite values verified across all ${workingRecords.length.toLocaleString()} records`,
    workingRecords.length >= 48
      ? `Statistical sample sufficiency passed (${workingRecords.length} >= 48 observations)`
      : `Statistical sample sufficiency failed (${workingRecords.length} < 48 observations; calibration gated)`,
  ];
  const validationPassed = workingRecords.length >= 48;

  const officialSource = OFFICIAL_DATA_SOURCES.find((s) => s.id === options.sourceType);
  const uploadedAtIso = new Date().toISOString();
  const displayName = source.entryName ?? source.fileName;

  const metadata: DatasetRegistryMetadata = {
    datasetName: options.metadata?.datasetName?.trim() || displayName,
    country:
      options.metadata?.country?.trim() ||
      (options.sourceType === 'pakistan-rewdp' || options.sourceType === 'pakistan-neeca'
        ? 'Pakistan'
        : options.sourceType === 'international-entsoe'
        ? 'Europe (ENTSO-E)'
        : 'Unspecified'),
    cityOrRegion:
      options.metadata?.cityOrRegion?.trim() ||
      (inspection.isMultanHouseholdFile
        ? 'Multan'
        : options.sourceType === 'pakistan-rewdp'
        ? 'Multan / Lahore'
        : options.sourceType === 'pakistan-neeca'
        ? 'Pakistan National Grid'
        : 'ENTSO-E Bidding Zone'),
    sourceName: options.metadata?.sourceName?.trim() || officialSource?.title || 'Empirical Upload',
    sourceUrl: options.metadata?.sourceUrl?.trim() || officialSource?.url || '',
    uploadDateIso: uploadedAtIso,
    dataPeriod: `${startIso.slice(0, 16)} → ${endIso.slice(0, 16)}`,
    samplingFrequency: postDiag.detectedIntervalMinutes
      ? `${postDiag.detectedIntervalMinutes} min`
      : 'Irregular',
    measurementUnit: targetUnit,
    originalUnit,
    licenseInfo: options.metadata?.licenseInfo?.trim() || 'User-supplied / Official source terms',
    cleaningHistory,
  };

  const cleaning: DataCleaningSummary = {
    totalRowsRead: rows.length,
    validRowsKept: workingRecords.length,
    missingTimestampCount,
    invalidTimestampCount,
    missingDemandCount,
    invalidDemandCount,
    negativeDemandCount,
    duplicateTimestampCount,
    detectedIntervalMinutes: postDiag.detectedIntervalMinutes,
    intervalConsistencyLabel: postDiag.intervalConsistencyLabel,
    startIso,
    endIso,
    spanHours,
    optionalColumnsPresent,
    warnings,
    originalFileFormat: source.fileFormat,
    columnCount: headers.length,
    headers,
    columnTypes,
    firstTimestampRaw,
    lastTimestampRaw,
    irregularIntervalCount: postDiag.irregularIntervalCount,
    maxGapMinutes: postDiag.maxGapMinutes,
    imputedCount: missingTreat.imputedCount,
    missingDataMethod: options.missingDataMethod,
    resamplingRule: options.resamplingRule,
    originalUnit,
    intervalDurationMinutesUsed: convSpec.requiresInterval ? intervalUsed : null,
    unitConversionNote: convSpec.formulaNote,
    validationPassed,
    validationChecklist,
  };

  return {
    id: `ds-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: metadata.datasetName,
    sourceType: options.sourceType,
    unit: targetUnit,
    isSyntheticDemo: false,
    dataCategory: 'historical-empirical',
    uploadedAtIso,
    records: workingRecords,
    rawRecordsPreserved,
    first20RawRows: inspection.first20RawRows,
    columnProfiles: inspection.columnProfiles,
    metadata,
    weatherAligned: tempIdx !== -1 || humIdx !== -1 || pressIdx !== -1 || precipIdx !== -1,
    cleaning,
  };
}

/**
 * Parses standalone meteorological CSV/XLSX data (e.g. Multan weather station dataset)
 * for temporal alignment with household or grid demand datasets.
 */
export function processIngestedWeatherDataset(
  source: RawTabularSource,
  inspection: FileInspectionSummary,
  mapping: ColumnMappingSelection,
  metadataOverrides?: { cityOrRegion?: string; sourceUrl?: string }
): WeatherDatasetContainer {
  const { headers, rows } = source;
  const tsIdx = headers.indexOf(mapping.timestampCol);
  if (tsIdx === -1) {
    throw new Error(`Weather timestamp column "${mapping.timestampCol}" not found.`);
  }

  const tempIdx = mapping.temperatureCol ? headers.indexOf(mapping.temperatureCol) : -1;
  const humIdx = mapping.humidityCol ? headers.indexOf(mapping.humidityCol) : -1;
  const pressIdx = mapping.pressureCol ? headers.indexOf(mapping.pressureCol) : -1;
  const precipIdx = mapping.precipitationCol ? headers.indexOf(mapping.precipitationCol) : -1;

  // Capture any remaining numeric weather columns automatically or from extraWeatherCols
  const usedIdx = new Set([tsIdx, tempIdx, humIdx, pressIdx, precipIdx]);
  const extraWeatherIndices: { name: string; idx: number }[] = [];
  for (let c = 0; c < headers.length; c++) {
    if (usedIdx.has(c)) continue;
    const prof = inspection.columnProfiles[c];
    if (
      (mapping.extraWeatherCols && mapping.extraWeatherCols.includes(headers[c])) ||
      (prof && prof.inferredType === 'numeric' && prof.candidateRole !== 'city' && prof.candidateRole !== 'household')
    ) {
      extraWeatherIndices.push({ name: headers[c], idx: c });
    }
  }

  const seenTs = new Set<number>();
  const records: WeatherRecord[] = [];
  const availableVars = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i];
    const rawTs = (cells[tsIdx] ?? '').trim();
    const tsMs = parseTimestampMs(rawTs);
    if (tsMs === null || seenTs.has(tsMs)) continue;

    const rec: WeatherRecord = {
      index: records.length,
      timestampMs: tsMs,
      timestampIso: new Date(tsMs).toISOString(),
      otherVariables: {},
    };

    let hasAnyMetric = false;
    if (tempIdx !== -1 && cells[tempIdx]) {
      const v = parseNumericCell(cells[tempIdx]);
      if (v !== null) {
        rec.temperature = v;
        availableVars.add('temperature');
        hasAnyMetric = true;
      }
    }
    if (humIdx !== -1 && cells[humIdx]) {
      const v = parseNumericCell(cells[humIdx]);
      if (v !== null) {
        rec.humidity = v;
        availableVars.add('humidity');
        hasAnyMetric = true;
      }
    }
    if (pressIdx !== -1 && cells[pressIdx]) {
      const v = parseNumericCell(cells[pressIdx]);
      if (v !== null) {
        rec.pressureHpa = v;
        availableVars.add('pressure');
        hasAnyMetric = true;
      }
    }
    if (precipIdx !== -1 && cells[precipIdx]) {
      const v = parseNumericCell(cells[precipIdx]);
      if (v !== null) {
        rec.precipitationMm = v;
        availableVars.add('precipitation');
        hasAnyMetric = true;
      }
    }
    for (const ex of extraWeatherIndices) {
      const v = parseNumericCell(cells[ex.idx] ?? '');
      if (v !== null) {
        rec.otherVariables[ex.name] = v;
        availableVars.add(ex.name);
        hasAnyMetric = true;
      }
    }

    if (!hasAnyMetric) continue;
    seenTs.add(tsMs);
    records.push(rec);
  }

  if (records.length === 0) {
    throw new Error('No valid weather observations with numeric meteorological readings found.');
  }

  records.sort((a, b) => a.timestampMs - b.timestampMs);
  for (let i = 0; i < records.length; i++) records[i].index = i;

  const deltas: number[] = [];
  for (let i = 1; i < records.length; i++) {
    const d = (records[i].timestampMs - records[i - 1].timestampMs) / 60000;
    if (d > 0) deltas.push(d);
  }
  deltas.sort((a, b) => a - b);
  const detectedIntervalMinutes =
    deltas.length > 0 ? Number(deltas[Math.floor(deltas.length / 2)].toFixed(2)) : null;

  return {
    id: `wx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: source.entryName ?? source.fileName,
    fileFormat: source.fileFormat,
    country: 'Pakistan',
    cityOrRegion: metadataOverrides?.cityOrRegion?.trim() || 'Multan',
    sourceName: 'REWD-P / Meteorological Station Upload',
    sourceUrl: metadataOverrides?.sourceUrl?.trim() || 'https://energy.lums.edu.pk',
    uploadedAtIso: new Date().toISOString(),
    detectedIntervalMinutes,
    startIso: records[0].timestampIso,
    endIso: records[records.length - 1].timestampIso,
    availableVariables: Array.from(availableVars),
    totalRowsRead: rows.length,
    validRowsKept: records.length,
    records,
    rawHeaders: headers,
    first20RawRows: inspection.first20RawRows,
  };
}

/**
 * Aligns an electricity consumption dataset with a weather dataset using nearest-timestamp
 * binary matching within `maxToleranceMinutes`. Returns an updated DatasetContainer without
 * altering electricity demand measurements or model parameters.
 */
export function alignWeatherWithDemand(
  dataset: DatasetContainer,
  weather: WeatherDatasetContainer,
  maxToleranceMinutes = 45
): { updated: DatasetContainer; matchedCount: number } {
  const wx = weather.records;
  if (wx.length === 0 || dataset.records.length === 0) {
    throw new Error('Both electricity and weather datasets must contain valid observations.');
  }

  const tolMs = maxToleranceMinutes * 60000;
  let wxPtr = 0;
  let matchedCount = 0;

  const alignedRecords: HistoricalRecord[] = dataset.records.map((rec) => {
    while (wxPtr + 1 < wx.length && wx[wxPtr + 1].timestampMs <= rec.timestampMs) {
      wxPtr++;
    }

    let best = wx[wxPtr];
    let bestDiff = Math.abs(rec.timestampMs - best.timestampMs);
    if (wxPtr + 1 < wx.length) {
      const nextDiff = Math.abs(wx[wxPtr + 1].timestampMs - rec.timestampMs);
      if (nextDiff < bestDiff) {
        best = wx[wxPtr + 1];
        bestDiff = nextDiff;
      }
    }

    if (bestDiff > tolMs) {
      return { ...rec };
    }

    matchedCount++;
    return {
      ...rec,
      temperature: best.temperature ?? rec.temperature,
      humidity: best.humidity ?? rec.humidity,
      pressureHpa: best.pressureHpa ?? rec.pressureHpa,
      precipitationMm: best.precipitationMm ?? rec.precipitationMm,
      extraWeather:
        Object.keys(best.otherVariables).length > 0
          ? { ...(rec.extraWeather ?? {}), ...best.otherVariables }
          : rec.extraWeather,
    };
  });

  const optCols = new Set(dataset.cleaning.optionalColumnsPresent);
  for (const v of weather.availableVariables) optCols.add(v);

  const historyNote = `Weather aligned with "${weather.name}" (${weather.cityOrRegion}): ${matchedCount.toLocaleString()} / ${alignedRecords.length.toLocaleString()} observations matched within ±${maxToleranceMinutes} min.`;
  const prevMeta: DatasetRegistryMetadata = dataset.metadata ?? {
    datasetName: dataset.name,
    country: 'Pakistan',
    cityOrRegion: weather.cityOrRegion,
    sourceName: 'Empirical Upload',
    sourceUrl: '',
    uploadDateIso: dataset.uploadedAtIso,
    dataPeriod: `${dataset.cleaning.startIso ?? 'N/A'} → ${dataset.cleaning.endIso ?? 'N/A'}`,
    samplingFrequency: dataset.cleaning.detectedIntervalMinutes
      ? `${dataset.cleaning.detectedIntervalMinutes} min`
      : 'Irregular',
    measurementUnit: dataset.unit,
    originalUnit: dataset.cleaning.originalUnit ?? dataset.unit,
    licenseInfo: 'User-supplied',
    cleaningHistory: [],
  };

  return {
    matchedCount,
    updated: {
      ...dataset,
      records: alignedRecords,
      weatherAligned: matchedCount > 0,
      weatherDatasetName: weather.name,
      metadata: {
        ...prevMeta,
        cleaningHistory: [...prevMeta.cleaningHistory, historyNote],
      },
      cleaning: {
        ...dataset.cleaning,
        optionalColumnsPresent: Array.from(optCols),
      },
    },
  };
}

/**
 * Computes statistical correlation, linear sensitivity slope (unit / °C),
 * binned mean load curve, and scatter sample for Demand vs Temperature.
 */
export function computeDemandWeatherRelationship(
  records: HistoricalRecord[]
): DemandWeatherRelationship | null {
  const paired = records.filter(
    (r) => r.temperature !== undefined && Number.isFinite(r.temperature) && Number.isFinite(r.demand)
  );
  if (paired.length < 3) return null;

  let sumT = 0;
  let sumD = 0;
  for (const r of paired) {
    sumT += r.temperature!;
    sumD += r.demand;
  }
  const meanT = sumT / paired.length;
  const meanD = sumD / paired.length;

  let sTT = 0;
  let sDD = 0;
  let sTD = 0;
  for (const r of paired) {
    const dt = r.temperature! - meanT;
    const dd = r.demand - meanD;
    sTT += dt * dt;
    sDD += dd * dd;
    sTD += dt * dd;
  }

  const pearsonTempCorr = sTT > 1e-12 && sDD > 1e-12 ? sTD / Math.sqrt(sTT * sDD) : null;
  const linearSlopePerDegC = sTT > 1e-12 ? sTD / sTT : null;
  const linearIntercept = linearSlopePerDegC !== null ? meanD - linearSlopePerDegC * meanT : null;

  // Humidity correlation if present
  const humPaired = paired.filter((r) => r.humidity !== undefined && Number.isFinite(r.humidity));
  let pearsonHumidityCorr: number | null = null;
  if (humPaired.length >= 3) {
    let sh = 0;
    let sd = 0;
    for (const r of humPaired) {
      sh += r.humidity!;
      sd += r.demand;
    }
    const mh = sh / humPaired.length;
    const md = sd / humPaired.length;
    let shh = 0;
    let sdd = 0;
    let shd = 0;
    for (const r of humPaired) {
      const dh = r.humidity! - mh;
      const dd = r.demand - md;
      shh += dh * dh;
      sdd += dd * dd;
      shd += dh * dd;
    }
    if (shh > 1e-12 && sdd > 1e-12) {
      pearsonHumidityCorr = shd / Math.sqrt(shh * sdd);
    }
  }

  // Temperature bins (up to 6 equal-width bins)
  let minT = paired[0].temperature!;
  let maxT = paired[0].temperature!;
  for (const r of paired) {
    if (r.temperature! < minT) minT = r.temperature!;
    if (r.temperature! > maxT) maxT = r.temperature!;
  }

  const numBins = maxT - minT < 1e-6 ? 1 : 6;
  const binW = Math.max(1e-6, (maxT - minT) / numBins);
  const buckets: HistoricalRecord[][] = Array.from({ length: numBins }, () => []);
  for (const r of paired) {
    const idx =
      numBins === 1 ? 0 : Math.min(numBins - 1, Math.max(0, Math.floor((r.temperature! - minT) / binW)));
    buckets[idx].push(r);
  }

  const tempBins = buckets
    .map((grp, idx) => {
      if (grp.length === 0) return null;
      const lo = minT + idx * binW;
      const hi = lo + binW;
      let s = 0;
      let mn = grp[0].demand;
      let mx = grp[0].demand;
      for (const g of grp) {
        s += g.demand;
        if (g.demand < mn) mn = g.demand;
        if (g.demand > mx) mx = g.demand;
      }
      return {
        binLabel: `${lo.toFixed(1)}–${hi.toFixed(1)}°C`,
        tempMid: Number(((lo + hi) / 2).toFixed(2)),
        meanDemand: Number((s / grp.length).toFixed(3)),
        minDemand: Number(mn.toFixed(3)),
        maxDemand: Number(mx.toFixed(3)),
        count: grp.length,
      };
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);

  const stride = Math.max(1, Math.floor(paired.length / 240));
  const scatterSample: DemandWeatherRelationship['scatterSample'] = [];
  for (let i = 0; i < paired.length; i += stride) {
    const r = paired[i];
    scatterSample.push({
      temp: Number(r.temperature!.toFixed(2)),
      demand: Number(r.demand.toFixed(3)),
      humidity: r.humidity,
      timestampIso: r.timestampIso,
    });
  }

  return {
    alignedCount: paired.length,
    pearsonTempCorr,
    linearSlopePerDegC,
    linearIntercept,
    pearsonHumidityCorr,
    tempBins,
    scatterSample,
  };
}

/**
 * Parses uploaded JSON or key,value CSV metadata files into DatasetRegistryMetadata fields.
 */
export function parseMetadataUpload(fileName: string, content: string): Partial<DatasetRegistryMetadata> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json')) {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    return {
      datasetName: typeof parsed.datasetName === 'string' ? parsed.datasetName : typeof parsed.name === 'string' ? parsed.name : undefined,
      country: typeof parsed.country === 'string' ? parsed.country : undefined,
      cityOrRegion: typeof parsed.cityOrRegion === 'string' ? parsed.cityOrRegion : typeof parsed.city === 'string' ? parsed.city : undefined,
      sourceName: typeof parsed.sourceName === 'string' ? parsed.sourceName : typeof parsed.source === 'string' ? parsed.source : undefined,
      sourceUrl: typeof parsed.sourceUrl === 'string' ? parsed.sourceUrl : typeof parsed.url === 'string' ? parsed.url : undefined,
      licenseInfo: typeof parsed.licenseInfo === 'string' ? parsed.licenseInfo : typeof parsed.license === 'string' ? parsed.license : undefined,
      samplingFrequency: typeof parsed.samplingFrequency === 'string' ? parsed.samplingFrequency : undefined,
    };
  }

  // Key-value CSV metadata fallback
  const { headers, rows } = parseRawDelimitedText(content);
  const map: Record<string, string> = {};
  if (headers.length >= 2) {
    map[headers[0].toLowerCase()] = headers[1];
    for (const r of rows) {
      if (r[0]) map[r[0].toLowerCase()] = r[1] ?? '';
    }
  }
  return {
    datasetName: map.datasetname || map.dataset_name || map.name,
    country: map.country,
    cityOrRegion: map.cityorregion || map.city || map.region,
    sourceName: map.sourcename || map.source,
    sourceUrl: map.sourceurl || map.url,
    licenseInfo: map.licenseinfo || map.license,
    samplingFrequency: map.samplingfrequency || map.frequency,
  };
}

export function generateSampleWeatherCsvTemplate(): string {
  return [
    'timestamp,temperature_c,humidity_pct,pressure_hpa,precipitation_mm',
    '2025-06-01T00:00:00Z,31.2,46,1004.5,0.0',
    '2025-06-01T01:00:00Z,30.4,49,1004.8,0.0',
    '2025-06-01T02:00:00Z,29.6,52,1005.0,0.0',
    '2025-06-01T03:00:00Z,28.9,55,1005.2,0.0',
    '2025-06-01T04:00:00Z,28.4,57,1005.4,0.0',
    '2025-06-01T05:00:00Z,29.1,54,1005.6,0.0',
  ].join('\n');
}
