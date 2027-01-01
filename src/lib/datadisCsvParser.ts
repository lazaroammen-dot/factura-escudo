import { AuditInput, DatadisCurveDiagnostics, ExtractedFieldMeta } from '../types/domain';

const SPANISH_FIXED_HOLIDAYS_MMDD = new Set([
  '01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25',
]);

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parseSpanishNumber(raw: string | undefined, delimiter: string): number | null {
  if (!raw) return null;
  let cleaned = raw.replace(/^"|"$/g, '').trim().replace(/\s/g, '');
  if (!cleaned) return null;
  if (delimiter === ';' || (cleaned.includes(',') && !cleaned.includes('.'))) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',') && cleaned.includes('.')) {
    cleaned =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseDateIso(raw: string): string | null {
  const s = raw.replace(/^"|"$/g, '').trim();
  const ymd = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

function isLastSundayOfMonth(dateIso: string, targetMonth: number): boolean {
  const [y, m, d] = dateIso.split('-').map(Number);
  if (m !== targetMonth) return false;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow !== 0) return false;
  const nextWeek = new Date(Date.UTC(y, m - 1, d + 7));
  return nextWeek.getUTCMonth() !== m - 1;
}

function expectedHoursForDate(dateIso: string): number {
  if (isLastSundayOfMonth(dateIso, 3)) return 23;
  if (isLastSundayOfMonth(dateIso, 10)) return 25;
  return 24;
}

function classify20TdPeriod(dateIso: string, hour: number): 'P1' | 'P2' | 'P3' {
  const [y, m, d] = dateIso.split('-').map(Number);
  const mmdd = dateIso.slice(5, 10);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow === 0 || dow === 6 || SPANISH_FIXED_HOLIDAYS_MMDD.has(mmdd)) {
    return 'P3';
  }
  if (hour < 8) return 'P3';
  if ((hour >= 10 && hour < 14) || (hour >= 18 && hour < 22)) return 'P1';
  return 'P2';
}

interface RawCurveRow {
  cups: string;
  dateIso: string;
  rawHour: string;
  kwh: number;
  surplus: number;
  dstHint?: string;
}

/**
 * Parsea curvas horarias oficiales CSV de Datadis / distribuidoras españolas en el navegador.
 * - Valida fechas de calendario reales.
 * - Detecta convención horaria a nivel de archivo (0–23, 1–24 o HH:MM).
 * - Detecta múltiples CUPS, filas duplicadas, huecos horarios y días DST de 23h/25h.
 * - Advierte sobre estacionalidad (<300 días) y NO inventa potencia contratada ni importe de factura.
 */
export function parseDistributorHourlyCsv(csvText: string, fileName?: string): AuditInput | null {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 24) return null;

  let headerIdx = -1;
  let delimiter = ';';
  let cols: string[] = [];

  for (let i = 0; i < Math.min(8, lines.length); i += 1) {
    const candidateDel = lines[i].includes(';') ? ';' : ',';
    const parts = splitCsvLine(lines[i], candidateDel).map(normalizeHeader);
    const hasFecha = parts.some((p) => p.includes('fecha') || p.includes('date'));
    const hasHora = parts.some((p) => p.includes('hora') || p.includes('hour') || p.includes('time'));
    const hasKwh = parts.some((p) => p.includes('consumo') || p.includes('kwh') || p.includes('aekwh'));
    if (hasFecha && hasHora && hasKwh) {
      headerIdx = i;
      delimiter = candidateDel;
      cols = parts;
      break;
    }
  }

  if (headerIdx === -1) return null;

  const idxCups = cols.findIndex((p) => p.includes('cups'));
  const idxFecha = cols.findIndex((p) => p.includes('fecha') || p.includes('date'));
  const idxHora = cols.findIndex((p) => p.includes('hora') || p.includes('hour') || p.includes('time'));
  const idxKwh = cols.findIndex((p) => p.includes('consumo') || p === 'kwh' || p.includes('aekwh'));
  const idxSurplus = cols.findIndex(
    (p) => p.includes('excedente') || p.includes('vertido') || p.includes('askwh') || p.includes('generacion')
  );
  const idxDst = cols.findIndex(
    (p) => p.includes('verano') || p.includes('dst') || p.includes('bandera') || p.includes('estacion')
  );

  if (idxFecha === -1 || idxHora === -1 || idxKwh === -1) return null;

  const rawRows: RawCurveRow[] = [];
  const cupsSet = new Set<string>();
  let sawColonHour = false;
  let minIntHour = Infinity;
  let maxIntHour = -Infinity;

  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const parts = splitCsvLine(lines[i], delimiter);
    const dateIso = parseDateIso(parts[idxFecha] || '');
    const rawHour = (parts[idxHora] || '').replace(/^"|"$/g, '').trim();
    const kwhVal = parseSpanishNumber(parts[idxKwh], delimiter);
    if (!dateIso || !rawHour || kwhVal === null || kwhVal < 0) continue;

    const surplusVal = idxSurplus !== -1 ? parseSpanishNumber(parts[idxSurplus], delimiter) : 0;
    const surplus = surplusVal !== null && surplusVal > 0 ? surplusVal : 0;

    let rowCups = '';
    if (idxCups !== -1) {
      const candidateCups = (parts[idxCups] || '').replace(/\s+/g, '').toUpperCase();
      if (/^ES0\d{14,}/.test(candidateCups)) {
        rowCups = candidateCups;
        cupsSet.add(candidateCups);
      }
    }

    if (/^\d{1,2}:\d{2}/.test(rawHour)) {
      sawColonHour = true;
    } else if (/^\d{1,2}$/.test(rawHour)) {
      const n = Number.parseInt(rawHour, 10);
      if (n < minIntHour) minIntHour = n;
      if (n > maxIntHour) maxIntHour = n;
    } else {
      continue;
    }

    rawRows.push({
      cups: rowCups,
      dateIso,
      rawHour,
      kwh: kwhVal,
      surplus,
      dstHint: idxDst !== -1 ? (parts[idxDst] || '').trim() : undefined,
    });
  }

  if (rawRows.length < 23) return null;

  const hourConvention: DatadisCurveDiagnostics['hourConvention'] = sawColonHour
    ? 'hh:mm'
    : minIntHour === 0 && maxIntHour <= 23
      ? '0-23'
      : '1-24';

  const cupsDetectedList = Array.from(cupsSet);
  const multipleCupsDetected = cupsDetectedList.length > 1;
  const primaryCups = cupsDetectedList[0];

  const filteredRows = multipleCupsDetected
    ? rawRows.filter((r) => !r.cups || r.cups === primaryCups)
    : rawRows;

  // Deduplicación respetando horas DST repetidas en el último domingo de octubre
  const seenKeys = new Map<string, number>();
  let duplicateRowsRemoved = 0;
  let kwhP1 = 0;
  let kwhP2 = 0;
  let kwhP3 = 0;
  let surplusTotal = 0;
  let maxHourlyKwh = 0;
  let validRows = 0;
  const hoursByDate = new Map<string, number>();

  for (const row of filteredRows) {
    let hour0to23: number | null = null;
    let isExplicit25thHour = false;

    if (hourConvention === 'hh:mm') {
      const hm = row.rawHour.match(/^(\d{1,2}):\d{2}/);
      if (hm) {
        const h = Number.parseInt(hm[1], 10);
        if (h >= 0 && h <= 23) hour0to23 = h;
      }
    } else if (/^\d{1,2}$/.test(row.rawHour)) {
      const n = Number.parseInt(row.rawHour, 10);
      if (hourConvention === '0-23') {
        if (n >= 0 && n <= 23) hour0to23 = n;
      } else {
        if (n >= 1 && n <= 24) hour0to23 = n - 1;
        else if (n === 25 && isLastSundayOfMonth(row.dateIso, 10)) {
          hour0to23 = 2;
          isExplicit25thHour = true;
        }
      }
    }

    if (hour0to23 === null) continue;

    const isOctDstDay = isLastSundayOfMonth(row.dateIso, 10);
    const slotKey = isExplicit25thHour
      ? `${row.dateIso}|H25`
      : `${row.dateIso}|H${hour0to23}|${row.dstHint || ''}`;

    const priorCount = seenKeys.get(slotKey) ?? 0;
    const allowSecondDstOccurrence = isOctDstDay && hour0to23 === 2 && priorCount === 1 && !isExplicit25thHour;
    if (priorCount >= 1 && !allowSecondDstOccurrence) {
      duplicateRowsRemoved += 1;
      continue;
    }
    seenKeys.set(slotKey, priorCount + 1);

    const period = classify20TdPeriod(row.dateIso, hour0to23);
    if (period === 'P1') kwhP1 += row.kwh;
    else if (period === 'P2') kwhP2 += row.kwh;
    else kwhP3 += row.kwh;

    surplusTotal += row.surplus;
    if (row.kwh > maxHourlyKwh) maxHourlyKwh = row.kwh;
    hoursByDate.set(row.dateIso, (hoursByDate.get(row.dateIso) ?? 0) + 1);
    validRows += 1;
  }

  if (validRows < 23) return null;

  let dst23hDays = 0;
  let dst25hDays = 0;
  let missingHoursEstimated = 0;

  for (const [dateIso, count] of hoursByDate.entries()) {
    const expected = expectedHoursForDate(dateIso);
    if (expected === 23 && count === 23) dst23hDays += 1;
    if (expected === 25 && count === 25) dst25hDays += 1;
    if (count < expected) {
      missingHoursEstimated += expected - count;
    }
  }

  const distinctDays = hoursByDate.size;
  const seasonalityWarning = distinctDays < 300;
  const warnings: string[] = [];

  if (multipleCupsDetected) {
    warnings.push(
      `Se detectaron ${cupsDetectedList.length} CUPS distintos en el CSV; se ha aislado únicamente ${primaryCups} para evitar mezclar suministros.`
    );
  }
  if (duplicateRowsRemoved > 0) {
    warnings.push(`Se descartaron ${duplicateRowsRemoved} registros horarios duplicados.`);
  }
  if (missingHoursEstimated > 0) {
    warnings.push(`Faltan aproximadamente ${missingHoursEstimated} horas en el rango de fechas analizado.`);
  }
  if (seasonalityWarning) {
    warnings.push(
      `La curva cubre ${distinctDays} días (<300 días): la anualización puede verse afectada por estacionalidad invierno/verano.`
    );
  }
  warnings.push(
    'Un CSV horario (kWh/hora) no contiene tu potencia contratada, código postal ni importe facturado real; confirma esos campos con tu última factura antes de aceptar un ahorro.'
  );

  const curveDiagnostics: DatadisCurveDiagnostics = {
    validRows,
    distinctDays,
    hourConvention,
    duplicateRowsRemoved,
    missingHoursEstimated,
    dst23hDays,
    dst25hDays,
    multipleCupsDetected,
    cupsDetectedList,
    seasonalityWarning,
    maxHourlyKwhObserved: Number(maxHourlyKwh.toFixed(3)),
  };

  const missingRequiredFields = ['postalCode', 'powerP1Kw', 'powerP2Kw', 'currentTotalEurPeriod'];
  const extractedFields: Record<string, ExtractedFieldMeta> = {
    cups: {
      value: primaryCups ?? null,
      source: primaryCups ? 'datadis_csv' : 'missing',
      confidence: primaryCups ? 'high' : 'none',
      requiresConfirmation: !primaryCups || multipleCupsDetected,
    },
    billingDays: {
      value: distinctDays,
      source: 'datadis_csv',
      confidence: missingHoursEstimated > 0 ? 'medium' : 'high',
      requiresConfirmation: missingHoursEstimated > 0,
    },
    kwhP1: { value: Number(kwhP1.toFixed(2)), source: 'datadis_csv', confidence: 'high', requiresConfirmation: false },
    kwhP2: { value: Number(kwhP2.toFixed(2)), source: 'datadis_csv', confidence: 'high', requiresConfirmation: false },
    kwhP3: { value: Number(kwhP3.toFixed(2)), source: 'datadis_csv', confidence: 'high', requiresConfirmation: false },
    postalCode: { value: null, source: 'missing', confidence: 'none', requiresConfirmation: true, note: 'No incluido en CSV Datadis' },
    powerP1Kw: { value: null, source: 'missing', confidence: 'none', requiresConfirmation: true, note: 'Confirmar con tu factura (no se infiere desde kWh horario)' },
    powerP2Kw: { value: null, source: 'missing', confidence: 'none', requiresConfirmation: true, note: 'Confirmar con tu factura' },
    currentTotalEurPeriod: { value: null, source: 'missing', confidence: 'none', requiresConfirmation: true, note: 'Introduce el importe real facturado en este periodo' },
  };

  return {
    source: 'datadis_csv',
    fileName,
    hourlyRecordsCount: validRows,
    segment: 'hogar',
    supplyType: 'luz_20td',
    provider: 'Curva Horaria Distribuidora',
    cups: primaryCups,
    postalCode: '28010',
    billingDays: Math.max(1, Math.min(366, distinctDays)),
    extractedFields,
    missingRequiredFields,
    requiresUserConfirmation: true,
    extractionWarnings: warnings,
    curveDiagnostics,
    powerP1Kw: undefined,
    powerP2Kw: undefined,
    powerPeakMeasuredKw: undefined, // El máximo horario en kWh NO equivale a maxímetro cuartohorario en kW
    hasMeasuredMaximeter: false,
    kwhP1: Number(kwhP1.toFixed(2)),
    kwhP2: Number(kwhP2.toFixed(2)),
    kwhP3: Number(kwhP3.toFixed(2)),
    hasSolarSurplus: surplusTotal > 0,
    surplusKwh: surplusTotal > 0 ? Number(surplusTotal.toFixed(2)) : 0,
    currentTotalEurPeriod: 0,
  };
}

/**
 * Genera una curva CSV realista de 30 días (720 lecturas horarias) en formato Datadis
 * para probar el motor de contadores inteligentes.
 */
export function generateSampleDatadisCsv(): string {
  const rows: string[] = ['CUPS;Fecha;Hora;Consumo_kWh;Metodo_obtencion;Excedentes_kWh'];
  const cups = 'ES0021000077889911AB';

  for (let day = 1; day <= 30; day += 1) {
    const dateStr = `2026-11-${String(day).padStart(2, '0')}`;
    const dow = new Date(Date.UTC(2026, 10, day)).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;

    for (let h = 1; h <= 24; h += 1) {
      const hour0 = h - 1;
      let kwh = 0.24;
      if (hour0 < 7) {
        kwh = 0.42 + ((day + hour0) % 4) * 0.08;
      } else if (hour0 === 2 || hour0 === 3) {
        kwh = 0.92;
      } else if (hour0 >= 10 && hour0 < 14) {
        kwh = isWeekend ? 0.58 + (day % 3) * 0.14 : 0.34 + ((day + hour0) % 3) * 0.06;
      } else if (hour0 >= 18 && hour0 < 22) {
        kwh = 0.62 + ((day + h) % 4) * 0.09;
      } else if (hour0 === 22 || hour0 === 23) {
        kwh = 0.74 + (day % 3) * 0.11;
      }

      if (day === 14 && hour0 === 20) {
        kwh = 3.18;
      }

      const formatted = kwh.toFixed(3).replace('.', ',');
      rows.push(`${cups};${dateStr};${h};${formatted};Real;0,000`);
    }
  }

  return rows.join('\n');
}
