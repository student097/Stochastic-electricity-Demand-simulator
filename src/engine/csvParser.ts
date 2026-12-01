import {
  DataCleaningSummary,
  DatasetContainer,
  DatasetRegion,
  HistoricalRecord,
  MeasurementUnit,
} from './types';
import { createPRNG, sampleStandardNormal } from './prng';
import { computeExactOUCoefficients } from './stochastic';

export function detectDelimiter(headerLine: string): string {
  const commas = (headerLine.match(/,/g) ?? []).length;
  const semis = (headerLine.match(/;/g) ?? []).length;
  const tabs = (headerLine.match(/\t/g) ?? []).length;
  if (semis > commas && semis >= tabs) return ';';
  if (tabs > commas && tabs > semis) return '\t';
  return ',';
}

export function splitCsvLine(line: string, delimiter = ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseTimestampMs(raw: string): number | null {
  let cleaned = raw.trim().replace(/^"|"$/g, '');
  if (!cleaned) return null;

  // Reject purely numeric values, decimals, negative numbers, and comma-formatted numbers
  // (e.g., "1004.5", "33.0", "12.5", "48,500.0") which V8's Date.parse would otherwise
  // misinterpret as year/month-day strings.
  if (/^-?\d[\d,]*(\.\d+)?$/.test(cleaned)) {
    // Allow explicit 10-digit (seconds) or 13-digit (ms) Unix epoch integers for modern timestamps (>= 2000-01-01)
    if (/^\d{10}$/.test(cleaned)) {
      const sec = Number(cleaned);
      if (sec >= 946684800 && sec <= 4102444800) return sec * 1000;
    }
    if (/^\d{13}$/.test(cleaned)) {
      const ms = Number(cleaned);
      if (ms >= 946684800000 && ms <= 4102444800000) return ms;
    }
    return null;
  }

  // Handle ENTSO-E MTU interval format: "01.06.2025 00:00 - 01.06.2025 01:00"
  if (cleaned.includes(' - ')) {
    cleaned = cleaned.split(' - ')[0].trim();
  }

  // Handle European DD.MM.YYYY HH:MM(:SS)? format common in ENTSO-E exports
  const euMatch = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(cleaned);
  if (euMatch) {
    const [, dd, mm, yyyy, hh = '00', min = '00', ss = '00'] = euMatch;
    const iso = `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}Z`;
    const parsedEu = Date.parse(iso);
    return Number.isFinite(parsedEu) ? parsedEu : null;
  }

  // Require an actual date/time separator (-, /, :, or month letters) before calling Date.parse
  if (!(/[-/:]/.test(cleaned) || /[a-zA-Z]{3}/.test(cleaned))) {
    return null;
  }

  // Handle "YYYY-MM-DD HH:MM:SS" cleanly
  const normalized = cleaned.includes(' ') && !cleaned.includes('T')
    ? cleaned.replace(' ', 'T')
    : cleaned;

  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return parsed;
}

export function parseHistoricalCSV(
  csvText: string,
  options: {
    fileName: string;
    sourceType: DatasetRegion;
    unit: MeasurementUnit;
    isSyntheticDemo?: boolean;
  }
): DatasetContainer {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    throw new Error('CSV file must contain a header row and at least one data row.');
  }

  const delimiter = detectDelimiter(lines[0]);
  const rawHeaders = splitCsvLine(lines[0], delimiter).map((h) =>
    h.toLowerCase().replace(/^"|"$/g, '').trim()
  );

  // Locate required columns (timestamp, demand) with exact + ENTSO-E/REWD-P partial match
  let tsIdx = rawHeaders.findIndex((h) =>
    ['timestamp', 'time', 'datetime', 'date_time', 'utc_timestamp', 'mtu', 'mtu (utc)', 'mtu (cet/cest)'].includes(h)
  );
  if (tsIdx === -1) {
    tsIdx = rawHeaders.findIndex((h) => h.includes('timestamp') || h.startsWith('mtu') || h === 'date');
  }

  let demandIdx = rawHeaders.findIndex((h) =>
    ['demand', 'load', 'actual_load', 'actual_total_load', 'power', 'kw', 'mw', 'consumption', 'p_total'].includes(h)
  );
  if (demandIdx === -1) {
    demandIdx = rawHeaders.findIndex(
      (h) => h.includes('actual total load') || h.includes('demand') || h.includes('total load')
    );
  }

  if (tsIdx === -1) {
    throw new Error(
      `Missing required "timestamp" column. Found headers: ${rawHeaders.join(', ')}`
    );
  }
  if (demandIdx === -1) {
    throw new Error(
      `Missing required "demand" column. Found headers: ${rawHeaders.join(', ')}`
    );
  }

  const tempIdx = rawHeaders.findIndex((h) => ['temperature', 'temp', 'temp_c'].includes(h));
  const humIdx = rawHeaders.findIndex((h) => ['humidity', 'rh', 'rel_humidity'].includes(h));
  const cityIdx = rawHeaders.findIndex((h) => ['city', 'location', 'region', 'country'].includes(h));
  const hhIdx = rawHeaders.findIndex((h) => ['household_id', 'household', 'meter_id'].includes(h));

  const optionalColumnsPresent: string[] = [];
  if (tempIdx !== -1) optionalColumnsPresent.push('temperature');
  if (humIdx !== -1) optionalColumnsPresent.push('humidity');
  if (cityIdx !== -1) optionalColumnsPresent.push('city');
  if (hhIdx !== -1) optionalColumnsPresent.push('household_id');

  let missingTimestampCount = 0;
  let invalidTimestampCount = 0;
  let missingDemandCount = 0;
  let invalidDemandCount = 0;
  let negativeDemandCount = 0;
  let duplicateTimestampCount = 0;

  const seenTimestamps = new Set<number>();
  const validRows: HistoricalRecord[] = [];
  const totalRowsRead = lines.length - 1;

  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i], delimiter);
    if (cells.length === 1 && cells[0] === '') continue;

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

    if (!rawDemand || rawDemand.toLowerCase() === 'nan' || rawDemand.toLowerCase() === 'null') {
      missingDemandCount++;
      continue;
    }

    const demandVal = Number(rawDemand);
    if (!Number.isFinite(demandVal)) {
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
      index: validRows.length,
      timestampMs: tsMs,
      timestampIso: new Date(tsMs).toISOString(),
      demand: demandVal,
    };

    if (tempIdx !== -1 && cells[tempIdx]) {
      const v = Number(cells[tempIdx]);
      if (Number.isFinite(v)) record.temperature = v;
    }
    if (humIdx !== -1 && cells[humIdx]) {
      const v = Number(cells[humIdx]);
      if (Number.isFinite(v)) record.humidity = v;
    }
    if (cityIdx !== -1 && cells[cityIdx]) {
      record.city = cells[cityIdx];
    }
    if (hhIdx !== -1 && cells[hhIdx]) {
      record.householdId = cells[hhIdx];
    }

    validRows.push(record);
  }

  if (validRows.length === 0) {
    throw new Error('No valid (timestamp, demand) observations remained after data cleaning.');
  }

  // Sort chronologically
  validRows.sort((a, b) => a.timestampMs - b.timestampMs);
  for (let i = 0; i < validRows.length; i++) {
    validRows[i].index = i;
  }

  // Detect interval consistency
  const deltasMin: number[] = [];
  for (let i = 1; i < validRows.length; i++) {
    const diffMin = (validRows[i].timestampMs - validRows[i - 1].timestampMs) / 60000;
    if (diffMin > 0) deltasMin.push(diffMin);
  }

  let detectedIntervalMinutes: number | null = null;
  let intervalConsistencyLabel = 'Insufficient points';

  if (deltasMin.length > 0) {
    const sortedDeltas = [...deltasMin].sort((a, b) => a - b);
    const medianDelta = sortedDeltas[Math.floor(sortedDeltas.length / 2)];
    detectedIntervalMinutes = Number(medianDelta.toFixed(2));
    const consistentCount = deltasMin.filter((d) => Math.abs(d - medianDelta) <= 0.5).length;
    const consistencyPct = (consistentCount / deltasMin.length) * 100;
    if (consistencyPct >= 98) {
      intervalConsistencyLabel = `Regular (${detectedIntervalMinutes} min, ${consistencyPct.toFixed(1)}% uniform)`;
    } else {
      intervalConsistencyLabel = `Irregular / Gaps (${detectedIntervalMinutes} min median, ${consistencyPct.toFixed(1)}% uniform)`;
    }
  }

  const startIso = validRows[0].timestampIso;
  const endIso = validRows[validRows.length - 1].timestampIso;
  const spanHours = (validRows[validRows.length - 1].timestampMs - validRows[0].timestampMs) / 3600000;

  const warnings: string[] = [];
  if (missingTimestampCount + invalidTimestampCount > 0) {
    warnings.push(`${missingTimestampCount + invalidTimestampCount} rows dropped due to missing/invalid timestamps.`);
  }
  if (missingDemandCount + invalidDemandCount + negativeDemandCount > 0) {
    warnings.push(
      `${missingDemandCount + invalidDemandCount + negativeDemandCount} rows dropped due to missing, non-numeric, or negative demand values.`
    );
  }
  if (duplicateTimestampCount > 0) {
    warnings.push(`${duplicateTimestampCount} duplicate timestamp rows were deduplicated.`);
  }
  if (validRows.length < 48) {
    warnings.push('Fewer than 48 valid observations detected; parameter calibration and validation require longer series for statistical stability.');
  }

  const validationChecklist: string[] = [
    `Timestamp parsing: ${validRows.length} valid chronological timestamps`,
    `Demand values: all ${validRows.length} retained values finite & >= 0 (${options.unit})`,
    validRows.length >= 48
      ? `Sample size check passed: ${validRows.length} >= 48 observations`
      : `Sample size insufficient for OU calibration: ${validRows.length} < 48 observations`,
  ];
  const validationPassed = validRows.length >= 48;

  const cleaning: DataCleaningSummary = {
    totalRowsRead,
    validRowsKept: validRows.length,
    missingTimestampCount,
    invalidTimestampCount,
    missingDemandCount,
    invalidDemandCount,
    negativeDemandCount,
    duplicateTimestampCount,
    detectedIntervalMinutes,
    intervalConsistencyLabel,
    startIso,
    endIso,
    spanHours,
    optionalColumnsPresent,
    warnings,
    originalFileFormat: 'CSV',
    columnCount: rawHeaders.length,
    headers: rawHeaders,
    originalUnit: options.unit,
    validationPassed,
    validationChecklist,
  };

  const isSynth = Boolean(options.isSyntheticDemo);
  const uploadedAtIso = new Date().toISOString();

  return {
    id: `ds-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: options.fileName,
    sourceType: options.sourceType,
    unit: options.unit,
    isSyntheticDemo: isSynth,
    dataCategory: isSynth ? 'synthetic-demo' : 'historical-empirical',
    uploadedAtIso,
    records: validRows,
    rawRecordsPreserved: validRows.map((r) => ({ ...r })),
    metadata: {
      datasetName: options.fileName,
      country:
        options.sourceType === 'pakistan-rewdp' || options.sourceType === 'pakistan-neeca'
          ? 'Pakistan'
          : options.sourceType === 'international-entsoe'
          ? 'International (ENTSO-E Region)'
          : 'Unspecified',
      cityOrRegion: options.sourceType === 'pakistan-rewdp' ? 'Multan / Lahore' : 'Regional Grid',
      sourceName:
        options.sourceType === 'pakistan-rewdp'
          ? 'REWD-P (LUMS Energy Institute)'
          : options.sourceType === 'pakistan-neeca'
          ? 'NEECA Energy Information House'
          : options.sourceType === 'international-entsoe'
          ? 'ENTSO-E Transparency Platform (6.1.A)'
          : 'User Uploaded CSV',
      sourceUrl:
        options.sourceType === 'pakistan-rewdp'
          ? 'https://energy.lums.edu.pk'
          : options.sourceType === 'pakistan-neeca'
          ? 'https://neeca.gov.pk'
          : options.sourceType === 'international-entsoe'
          ? 'https://transparency.entsoe.eu'
          : '',
      uploadDateIso: uploadedAtIso,
      dataPeriod: `${startIso ?? 'N/A'} to ${endIso ?? 'N/A'}`,
      samplingFrequency: detectedIntervalMinutes ? `${detectedIntervalMinutes} min` : 'Irregular',
      measurementUnit: options.unit,
      originalUnit: options.unit,
      licenseInfo: isSynth ? 'Synthetic Pipeline Demonstration' : 'User supplied / Source terms apply',
      cleaningHistory: [
        `Parsed ${totalRowsRead} CSV rows (${validRows.length} valid retained, ${duplicateTimestampCount} duplicate timestamps dropped).`,
      ],
    },
    cleaning,
  };
}

/**
 * Generates a clean CSV template matching expected standard and optional columns.
 */
export function generateSampleCsvTemplate(): string {
  const lines = [
    'timestamp,demand,temperature,humidity,city,household_id',
    '2025-06-01T00:00:00Z,2.45,29.4,54,Lahore,HH-001',
    '2025-06-01T01:00:00Z,2.18,28.7,57,Lahore,HH-001',
    '2025-06-01T02:00:00Z,1.94,28.1,59,Lahore,HH-001',
    '2025-06-01T03:00:00Z,1.82,27.6,61,Lahore,HH-001',
    '2025-06-01T04:00:00Z,1.79,27.2,62,Lahore,HH-001',
    '2025-06-01T05:00:00Z,1.95,27.5,60,Lahore,HH-001',
  ];
  return lines.join('\n');
}

/**
 * Generates clearly labelled synthetic demonstration CSV datasets strictly for
 * testing/demonstrating pipeline equations when the researcher has not yet uploaded
 * local REWD-P or ENTSO-E CSV files. Never disguised as empirical measurements.
 */
export function generateSyntheticDemoDataset(
  region: 'pakistan-rewdp' | 'international-entsoe',
  days = 14
): DatasetContainer {
  const isPakistan = region === 'pakistan-rewdp';
  const seed = isPakistan ? 918273 : 451923;
  const rng = createPRNG(seed);

  const totalHours = days * 24;
  const dt = 1; // 1-hour resolution
  const startMs = Date.UTC(2025, 5, 1, 0, 0, 0);

  // Calibrated synthetic parameters reflecting residential kW (REWD-P style) vs grid MW (ENTSO-E style)
  const L = isPakistan ? 2.65 : 44500;
  const A = isPakistan ? 1.15 : 8200;
  const phi = isPakistan ? -2.35 : -1.75; // Pakistan evening residential AC peak vs European daytime industrial/commercial peak
  const theta = isPakistan ? 0.42 : 0.28;
  const sigma = isPakistan ? 0.38 : 1450;

  const { decay, condStd } = computeExactOUCoefficients(theta, sigma, dt);
  let x = 0;

  const rows: string[] = ['timestamp,demand,temperature,humidity,city,household_id'];

  for (let h = 0; h < totalHours; h++) {
    const tsMs = startMs + h * 3600000;
    const iso = new Date(tsMs).toISOString();
    const hourOfDay = h % 24;
    const dayOfWeek = Math.floor(h / 24) % 7;
    const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;

    const weekendEffect = isPakistan
      ? isWeekend ? 0.14 : -0.05
      : isWeekend ? -3400 : 1200;

    const semiDiurnal = isPakistan
      ? 0.35 * Math.sin((2 * Math.PI * hourOfDay) / 12 + 0.5)
      : 1900 * Math.sin((2 * Math.PI * hourOfDay) / 12 - 0.8);

    const m = L + weekendEffect + A * Math.sin((2 * Math.PI * hourOfDay) / 24 + phi) + semiDiurnal;

    if (h > 0) {
      x = x * decay + condStd * sampleStandardNormal(rng);
    }

    const demand = Math.max(0.05, m + x);
    const tempBase = isPakistan ? 34 : 18;
    const tempAmp = isPakistan ? 6.5 : 4.5;
    const temp = tempBase + tempAmp * Math.sin((2 * Math.PI * hourOfDay) / 24 - 2.1);
    const humidity = isPakistan ? 48 - 10 * Math.sin((2 * Math.PI * hourOfDay) / 24 - 2.1) : 64;
    const city = isPakistan ? 'Lahore (Synthetic Demo)' : 'DE-LU Grid (Synthetic Demo)';
    const hhId = isPakistan ? 'SYNTH-REWDP-01' : 'SYNTH-ENTSOE-01';

    rows.push(
      `${iso},${demand.toFixed(isPakistan ? 3 : 1)},${temp.toFixed(1)},${humidity.toFixed(0)},${city},${hhId}`
    );
  }

  return parseHistoricalCSV(rows.join('\n'), {
    fileName: isPakistan
      ? 'SYNTHETIC_DEMO_REWD-P_Pakistan_14d.csv'
      : 'SYNTHETIC_DEMO_ENTSO-E_TotalLoad_14d.csv',
    sourceType: region,
    unit: isPakistan ? 'kW' : 'MW',
    isSyntheticDemo: true,
  });
}
