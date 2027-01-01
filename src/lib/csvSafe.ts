/**
 * Utilidades de exportación CSV seguras (RFC-4180 + neutralización de inyección de fórmulas
 * para Excel, LibreOffice Calc y Google Sheets).
 */

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

export function neutralizeCsvFormula(value: string): string {
  if (!value) return '';
  if (FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(value: unknown, delimiter = ';'): string {
  if (value === null || value === undefined) return '';
  let str: string;
  if (typeof value === 'number') {
    str = Number.isFinite(value) ? String(value) : '';
  } else {
    str = neutralizeCsvFormula(String(value));
  }

  const mustQuote =
    str.includes(delimiter) ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r');

  if (!mustQuote) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildSafeCsv(headers: string[], rows: unknown[][], delimiter = ';'): string {
  const headerLine = headers.map((h) => escapeCsvCell(h, delimiter)).join(delimiter);
  const bodyLines = rows.map((row) =>
    row.map((cell) => escapeCsvCell(cell, delimiter)).join(delimiter)
  );
  return '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');
}
