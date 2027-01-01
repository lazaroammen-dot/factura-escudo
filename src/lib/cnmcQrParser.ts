import jsQR from 'jsqr';
import { AuditInput, ExtractedFieldMeta } from '../types/domain';

const ALLOWED_CNMC_HOSTS = new Set([
  'comparador.cnmc.gob.es',
  'www.cnmc.gob.es',
  'cnmc.gob.es',
]);

function isAllowedCnmcHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (ALLOWED_CNMC_HOSTS.has(lower)) return true;
  return lower.endsWith('.cnmc.gob.es');
}

function parseOptionalNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim().replace(/\s+/g, '');
  if (!trimmed) return null;

  let normalized = trimmed;
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized =
      normalized.lastIndexOf(',') > normalized.lastIndexOf('.')
        ? normalized.replace(/\./g, '').replace(',', '.')
        : normalized.replace(/,/g, '');
  } else if (normalized.includes(',')) {
    normalized = normalized.replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '');
  }

  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseStrictIsoDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const s = raw.trim();
  let y = 0;
  let m = 0;
  let d = 0;

  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const es = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);

  if (compact) {
    y = Number(compact[1]);
    m = Number(compact[2]);
    d = Number(compact[3]);
  } else if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else if (es) {
    d = Number(es[1]);
    m = Number(es[2]);
    y = Number(es[3]);
  } else {
    return null;
  }

  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function parseDateDiffDays(ini?: string | null, fin?: string | null): { days: number | null; warning?: string } {
  if (!ini && !fin) return { days: null };
  const d1 = parseStrictIsoDate(ini);
  const d2 = parseStrictIsoDate(fin);
  if (!d1 || !d2) {
    return { days: null, warning: 'Fechas de facturación del QR inválidas o incompletas.' };
  }
  const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
  if (!Number.isFinite(diff) || diff <= 0 || diff > 366) {
    return { days: null, warning: 'El rango de fechas del QR no es coherente (debe ser entre 1 y 366 días).' };
  }
  return { days: diff };
}

function fieldMeta<T>(
  value: T | null,
  confidence: ExtractedFieldMeta<T>['confidence'],
  note?: string
): ExtractedFieldMeta<T> {
  return {
    value,
    source: value === null ? 'missing' : 'qr_cnmc',
    confidence: value === null ? 'none' : confidence,
    requiresConfirmation: value === null || confidence !== 'high',
    note,
  };
}

/**
 * Parsea la URL oficial del código QR de la CNMC obligatorio en facturas eléctricas.
 * Valida esquema HTTPS y dominio oficial *.cnmc.gob.es, preserva ceros reales (0 kWh / 0 €)
 * y nunca fabrica importes ni consumos cuando faltan parámetros.
 */
export function parseCnmcQrUrl(rawText: string): AuditInput | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed || trimmed.length > 2048) return null;

  let queryString = '';
  let validatedHost = false;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' || !isAllowedCnmcHost(u.hostname)) {
        return null;
      }
      validatedHost = true;
      queryString = u.search;
      if (!queryString && u.hash.includes('?')) {
        queryString = u.hash.slice(u.hash.indexOf('?'));
      }
    } catch {
      return null;
    }
  } else if (
    (trimmed.startsWith('?') || trimmed.includes('cups=')) &&
    !trimmed.includes('://') &&
    !/^[a-z]+:/i.test(trimmed)
  ) {
    queryString = trimmed.startsWith('?') ? trimmed : `?${trimmed}`;
  } else {
    return null;
  }

  const params = new URLSearchParams(queryString);
  const rawCups = (params.get('cups') || params.get('CUPS') || '').replace(/\s+/g, '').toUpperCase();
  const cupsValid = /^ES\d{16}[A-Z]{2}[0-9A-Z]{0,2}$/.test(rawCups);
  const cups = cupsValid ? rawCups : undefined;

  const rawCp = (params.get('cp') || params.get('codPostal') || params.get('cod_postal') || '').replace(/\D/g, '');
  const cpValid = /^\d{5}$/.test(rawCp) && Number(rawCp.slice(0, 2)) >= 1 && Number(rawCp.slice(0, 2)) <= 52;
  const postalCode = cpValid ? rawCp : '';

  const pP1 = parseOptionalNumber(params.get('pP1') || params.get('p1'));
  const pP2Raw = parseOptionalNumber(params.get('pP2') || params.get('p2'));
  const pP2 = pP2Raw !== null ? pP2Raw : pP1;
  const pP3 = parseOptionalNumber(params.get('pP3') || params.get('p3'));
  const pP4 = parseOptionalNumber(params.get('pP4') || params.get('p4'));
  const pP5 = parseOptionalNumber(params.get('pP5') || params.get('p5'));
  const pP6 = parseOptionalNumber(params.get('pP6') || params.get('p6'));

  const kwhP1 = parseOptionalNumber(params.get('cfP1') || params.get('cP1') || params.get('eP1'));
  const kwhP2 = parseOptionalNumber(params.get('cfP2') || params.get('cP2') || params.get('eP2'));
  const kwhP3 = parseOptionalNumber(params.get('cfP3') || params.get('cP3') || params.get('eP3'));
  const kwhP4 = parseOptionalNumber(params.get('cfP4') || params.get('cP4') || params.get('eP4'));
  const kwhP5 = parseOptionalNumber(params.get('cfP5') || params.get('cP5') || params.get('eP5'));
  const kwhP6 = parseOptionalNumber(params.get('cfP6') || params.get('cP6') || params.get('eP6'));

  const totalEur = parseOptionalNumber(params.get('impTot') || params.get('importe') || params.get('imp'));
  const pMax = parseOptionalNumber(params.get('pMaxP1') || params.get('pMax') || params.get('potMax'));
  const surplus = parseOptionalNumber(params.get('exc') || params.get('excedentes') || params.get('cfExc'));
  const hasBono = ['1', 's', 'si', 'true', 'y'].includes((params.get('bonoSocial') || params.get('bs') || '').toLowerCase());

  const dateInfo = parseDateDiffDays(params.get('iniF') || params.get('fIni'), params.get('finF') || params.get('fFin'));

  // Debe existir al menos un parámetro eléctrico real válido en el QR
  if (!cups && pP1 === null && kwhP1 === null && kwhP2 === null && kwhP3 === null && totalEur === null) {
    return null;
  }

  const warnings: string[] = [];
  if (!validatedHost) {
    warnings.push('Cadena de parámetros QR sin URL HTTPS oficial de la CNMC; revisa los datos extraídos.');
  }
  if (rawCups && !cupsValid) {
    warnings.push('El código CUPS del QR no cumple el formato español estándar (ES + 16 dígitos + 2 letras).');
  }
  if (rawCp && !cpValid) {
    warnings.push('El código postal del QR no es válido (01000–52999).');
  }
  if (dateInfo.warning) {
    warnings.push(dateInfo.warning);
  }
  const isCreditNote = totalEur !== null && totalEur < 0;
  if (isCreditNote) {
    warnings.push('El QR corresponde a una factura rectificativa o abono con importe negativo.');
  }

  const maxPower = Math.max(pP1 ?? 0, pP2 ?? 0, pP3 ?? 0, pP4 ?? 0, pP5 ?? 0, pP6 ?? 0);
  const is30td = maxPower > 15 || pP3 !== null || kwhP4 !== null;

  const missingRequiredFields: string[] = [];
  if (!postalCode) missingRequiredFields.push('postalCode');
  if (dateInfo.days === null) missingRequiredFields.push('billingDays');
  if (pP1 === null || pP1 < 0) missingRequiredFields.push('powerP1Kw');
  if (pP2 === null || pP2 < 0) missingRequiredFields.push('powerP2Kw');
  if (kwhP1 === null && kwhP2 === null && kwhP3 === null) missingRequiredFields.push('kwhBreakdown');
  if (totalEur === null || totalEur <= 0) missingRequiredFields.push('currentTotalEurPeriod');

  const extractedFields: Record<string, ExtractedFieldMeta> = {
    cups: fieldMeta(cups ?? null, 'high'),
    postalCode: fieldMeta(postalCode || null, 'high'),
    billingDays: fieldMeta(dateInfo.days, 'high'),
    powerP1Kw: fieldMeta(pP1 !== null && pP1 >= 0 ? pP1 : null, 'high'),
    powerP2Kw: fieldMeta(pP2 !== null && pP2 >= 0 ? pP2 : null, pP2Raw !== null ? 'high' : 'medium'),
    kwhP1: fieldMeta(kwhP1 !== null && kwhP1 >= 0 ? kwhP1 : null, 'high'),
    kwhP2: fieldMeta(kwhP2 !== null && kwhP2 >= 0 ? kwhP2 : null, 'high'),
    kwhP3: fieldMeta(kwhP3 !== null && kwhP3 >= 0 ? kwhP3 : null, 'high'),
    currentTotalEurPeriod: fieldMeta(totalEur, 'high'),
  };
  if (pMax !== null && pMax > 0) {
    extractedFields.powerPeakMeasuredKw = fieldMeta(pMax, 'high', 'Lectura de potencia máxima demandada incluida en QR CNMC');
  }

  return {
    source: 'qr_cnmc',
    fileName: `QR_CNMC_${cups || 'FACTURA'}.url`,
    segment: is30td ? 'empresa' : 'hogar',
    supplyType: is30td ? 'luz_30td' : 'luz_20td',
    provider: params.get('idC') || params.get('comercializadora') || 'Detectada vía QR CNMC',
    cups,
    postalCode: postalCode || '28010',
    billingDays: dateInfo.days ?? 30,
    isCreditNote,
    extractedFields,
    missingRequiredFields,
    requiresUserConfirmation: missingRequiredFields.length > 0 || !validatedHost || isCreditNote,
    extractionWarnings: warnings,
    powerP1Kw: pP1 !== null && pP1 >= 0 ? pP1 : undefined,
    powerP2Kw: pP2 !== null && pP2 >= 0 ? pP2 : undefined,
    powerP3Kw: pP3 !== null && pP3 >= 0 ? pP3 : undefined,
    powerP4Kw: pP4 !== null && pP4 >= 0 ? pP4 : undefined,
    powerP5Kw: pP5 !== null && pP5 >= 0 ? pP5 : undefined,
    powerP6Kw: pP6 !== null && pP6 >= 0 ? pP6 : undefined,
    powerPeakMeasuredKw: pMax !== null && pMax > 0 ? pMax : undefined,
    hasMeasuredMaximeter: pMax !== null && pMax > 0,
    kwhP1: kwhP1 !== null && kwhP1 >= 0 ? kwhP1 : undefined,
    kwhP2: kwhP2 !== null && kwhP2 >= 0 ? kwhP2 : undefined,
    kwhP3: kwhP3 !== null && kwhP3 >= 0 ? kwhP3 : undefined,
    kwhP4: kwhP4 !== null && kwhP4 >= 0 ? kwhP4 : undefined,
    kwhP5: kwhP5 !== null && kwhP5 >= 0 ? kwhP5 : undefined,
    kwhP6: kwhP6 !== null && kwhP6 >= 0 ? kwhP6 : undefined,
    hasBonoSocial: hasBono,
    hasSolarSurplus: surplus !== null && surplus > 0,
    surplusKwh: surplus !== null && surplus >= 0 ? surplus : undefined,
    currentTotalEurPeriod: totalEur !== null ? Number(totalEur.toFixed(2)) : 0,
  };
}

/**
 * Decodifica un código QR directamente en el navegador a partir de un archivo de imagen
 * usando un <canvas> fuera de pantalla y jsQR (0 coste de API y privacidad local).
 */
export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        resolve(code ? code.data : null);
      };
      img.onerror = () => resolve(null);
      img.src = String(reader.result);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export const DEMO_CNMC_QR_URL =
  'https://comparador.cnmc.gob.es/facturaluz/inicio/?cups=ES0021000077889900AA&cp=28010&pP1=5.75&pP2=4.6&cfP1=108&cfP2=94&cfP3=148&iniF=20261101&finF=20261130&impTot=118.40';
