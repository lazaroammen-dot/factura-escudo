import { parseSpanishCurrency } from './invoiceExtractor.js';

/**
 * Parser CSV RFC-4180 que respeta comillas dobles, separadores dentro de comillas y saltos de línea.
 */
export function parseCsvLineRfc4180(line, delimiter) {
  const fields = [];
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
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

export function normalizeRefKey(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s\-·]/g, '');
}

/**
 * Concilia un CSV de liquidación contra la cartera de un tenant concreto.
 * - Respeta comillas y decimales españoles (1.234,56).
 * - Nunca realiza match parcial ambiguo con `.includes()`: exige coincidencia exacta normalizada
 *   y marca `ambiguo` si existen múltiples expedientes con la misma referencia.
 */
export function reconcileSettlementCsv(csvText, expedientes) {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  let exactCount = 0;
  let discrepancyCount = 0;
  let clawbackCount = 0;
  let orphanCount = 0;
  let ambiguousCount = 0;
  let totalExpectedEur = 0;
  let totalReportedEur = 0;

  for (const line of lines) {
    const delimiter = line.includes(';') ? ';' : ',';
    const parts = parseCsvLineRfc4180(line, delimiter);
    if (parts.length < 3) continue;
    const first = parts[0];
    if (/^cups|^id|^referencia/i.test(first)) continue;

    const reportedGrossEur = parseSpanishCurrency(parts[2]) ?? 0;
    const statusRaw = String(parts[3] || 'ACTIVO').toUpperCase();
    const normInput = normalizeRefKey(first);
    if (!normInput) continue;

    const matches = expedientes.filter(
      (e) => normalizeRefKey(e.cupsOrLine) === normInput || normalizeRefKey(e.id) === normInput
    );

    totalReportedEur += reportedGrossEur;

    if (matches.length === 0) {
      orphanCount += 1;
      items.push({
        cupsOrLine: first,
        expectedGrossEur: 0,
        reportedGrossEur,
        diffEur: reportedGrossEur,
        outcome: 'huerfano',
      });
      continue;
    }

    if (matches.length > 1) {
      ambiguousCount += 1;
      items.push({
        cupsOrLine: first,
        expectedGrossEur: 0,
        reportedGrossEur,
        diffEur: 0,
        outcome: 'ambiguo',
        candidateIds: matches.map((m) => m.id),
      });
      continue;
    }

    const matched = matches[0];
    const expected = Number(matched.grossCommissionEur || 0);
    totalExpectedEur += expected;
    const diffEur = Number((reportedGrossEur - expected).toFixed(2));

    if (statusRaw.includes('BAJA') || statusRaw.includes('DECOM') || reportedGrossEur < 0) {
      clawbackCount += 1;
      items.push({
        cupsOrLine: first,
        matchedExpedienteId: matched.id,
        clientName: matched.clientName,
        expectedGrossEur: expected,
        reportedGrossEur,
        diffEur,
        outcome: 'decomision',
        suggestedStatus: 'decomision',
      });
    } else if (Math.abs(diffEur) <= 1) {
      exactCount += 1;
      items.push({
        cupsOrLine: first,
        matchedExpedienteId: matched.id,
        clientName: matched.clientName,
        expectedGrossEur: expected,
        reportedGrossEur,
        diffEur,
        outcome: 'exacto',
        suggestedStatus: 'liquidado',
      });
    } else {
      discrepancyCount += 1;
      items.push({
        cupsOrLine: first,
        matchedExpedienteId: matched.id,
        clientName: matched.clientName,
        expectedGrossEur: expected,
        reportedGrossEur,
        diffEur,
        outcome: 'discrepancia',
        suggestedStatus: 'liquidado',
      });
    }
  }

  return {
    summary: {
      exactCount,
      discrepancyCount,
      clawbackCount,
      orphanCount,
      ambiguousCount,
      totalExpectedEur: Number(totalExpectedEur.toFixed(2)),
      totalReportedEur: Number(totalReportedEur.toFixed(2)),
    },
    items,
  };
}
