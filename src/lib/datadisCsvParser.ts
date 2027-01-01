import { AuditInput } from '../types/domain';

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

function parseSpanishNumber(raw: string | undefined, delimiter: string): number {
  if (!raw) return 0;
  let cleaned = raw.replace(/^"|"$/g, '').trim().replace(/\s/g, '');
  if (!cleaned) return 0;
  if (delimiter === ';' || (cleaned.includes(',') && !cleaned.includes('.'))) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',') && cleaned.includes('.')) {
    cleaned = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  }
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseDateIso(raw: string): string | null {
  const s = raw.replace(/^"|"$/g, '').trim();
  const ymd = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return null;
}

function parseHour0to23(raw: string): number | null {
  const s = raw.replace(/^"|"$/g, '').trim();
  const hm = s.match(/^(\d{1,2}):\d{2}/);
  if (hm) {
    const h = Number.parseInt(hm[1], 10);
    return h >= 0 && h <= 23 ? h : null;
  }
  if (/^\d{1,2}$/.test(s)) {
    const n = Number.parseInt(s, 10);
    // Datadis y distribuidoras españolas suelen usar horas 1..24 (1 = 00:00–01:00)
    if (n >= 1 && n <= 24) return n - 1;
    if (n === 0) return 0;
  }
  return null;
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

/**
 * Parsea curvas horarias oficiales CSV de Datadis / e-distribución / i-DE / UFD / Viesgo
 * íntegramente en el navegador (privacidad local, 0 € de backend).
 */
export function parseDistributorHourlyCsv(csvText: string, fileName?: string): AuditInput | null {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 25) return null;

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

  if (idxFecha === -1 || idxHora === -1 || idxKwh === -1) return null;

  let kwhP1 = 0;
  let kwhP2 = 0;
  let kwhP3 = 0;
  let surplusTotal = 0;
  let maxHourlyKwh = 0;
  let validRows = 0;
  let cups: string | undefined;
  const distinctDates = new Set<string>();

  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const parts = splitCsvLine(lines[i], delimiter);
    const dateIso = parseDateIso(parts[idxFecha] || '');
    const hour = parseHour0to23(parts[idxHora] || '');
    if (!dateIso || hour === null) continue;

    const kwh = Math.max(0, parseSpanishNumber(parts[idxKwh], delimiter));
    const surplus = idxSurplus !== -1 ? Math.max(0, parseSpanishNumber(parts[idxSurplus], delimiter)) : 0;

    if (!cups && idxCups !== -1) {
      const candidateCups = (parts[idxCups] || '').replace(/\s+/g, '').toUpperCase();
      if (/^ES0\d{14,}/.test(candidateCups)) {
        cups = candidateCups;
      }
    }

    const period = classify20TdPeriod(dateIso, hour);
    if (period === 'P1') kwhP1 += kwh;
    else if (period === 'P2') kwhP2 += kwh;
    else kwhP3 += kwh;

    surplusTotal += surplus;
    if (kwh > maxHourlyKwh) maxHourlyKwh = kwh;
    distinctDates.add(dateIso);
    validRows += 1;
  }

  if (validRows < 24) return null;

  const billingDays = Math.max(15, Math.min(366, distinctDates.size || Math.round(validRows / 24)));
  const totalKwh = kwhP1 + kwhP2 + kwhP3;
  const suggestedPower = Math.max(4.6, Math.ceil((maxHourlyKwh + 1.4) * 10) / 10);
  // Estimación de factura actual orientativa con precio incumbente (~0,168 €/kWh + 40 €/kW·año + impuestos)
  const estCurrentBase = totalKwh * 0.168 + suggestedPower * (40 + 18) * (billingDays / 365);
  const estCurrentWithTax = Number((estCurrentBase * 1.05113 * 1.21).toFixed(2));

  return {
    source: 'datadis_csv',
    fileName,
    hourlyRecordsCount: validRows,
    segment: 'hogar',
    supplyType: 'luz_20td',
    provider: 'Curva Horaria Distribuidora',
    cups,
    postalCode: '28010',
    billingDays,
    powerP1Kw: Number(suggestedPower.toFixed(2)),
    powerP2Kw: Number(suggestedPower.toFixed(2)),
    powerPeakMeasuredKw: Number(maxHourlyKwh.toFixed(2)),
    kwhP1: Number(kwhP1.toFixed(1)),
    kwhP2: Number(kwhP2.toFixed(1)),
    kwhP3: Number(kwhP3.toFixed(1)),
    hasSolarSurplus: surplusTotal > 1,
    surplusKwh: surplusTotal > 0 ? Number(surplusTotal.toFixed(1)) : undefined,
    currentTotalEurPeriod: Math.max(20, estCurrentWithTax),
  };
}

/**
 * Genera una curva CSV realista de 30 días (720 lecturas horarias) en formato Datadis
 * para probar al instante el motor forense de contadores inteligentes.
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

      // Pico real único controlado (~3,18 kW) muy por debajo de una potencia típica de 5,75 kW
      if (day === 14 && hour0 === 20) {
        kwh = 3.18;
      }

      const formatted = kwh.toFixed(3).replace('.', ',');
      rows.push(`${cups};${dateStr};${h};${formatted};Real;0,000`);
    }
  }

  return rows.join('\n');
}
