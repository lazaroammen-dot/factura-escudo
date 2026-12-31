import jsQR from 'jsqr';
import { AuditInput } from '../types/domain';

function parseNum(value: string | null | undefined, fallback = 0): number {
  if (!value) return fallback;
  const normalized = value.replace(/\./g, '').replace(',', '.');
  const parsed = Number.parseFloat(value.includes(',') ? normalized : value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseDateDiffDays(ini?: string | null, fin?: string | null): number {
  if (!ini || !fin) return 30;
  const clean = (s: string) => {
    const digits = s.replace(/\D/g, '');
    if (digits.length === 8) {
      return new Date(
        Number(digits.slice(0, 4)),
        Number(digits.slice(4, 6)) - 1,
        Number(digits.slice(6, 8))
      );
    }
    return new Date(s);
  };
  const d1 = clean(ini);
  const d2 = clean(fin);
  const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
  if (!Number.isFinite(diff) || diff <= 0 || diff > 120) return 30;
  return diff;
}

/**
 * Parsea la URL oficial del código QR de la CNMC obligatorio en facturas eléctricas 2.0TD.
 * Ejemplo: https://comparador.cnmc.gob.es/facturaluz/inicio/?cups=ES0021000012345678AB&cp=28010&pP1=4.6&pP2=4.6&cfP1=110&cfP2=95&cfP3=145&iniF=20261101&finF=20261130&impTot=98.45
 */
export function parseCnmcQrUrl(rawText: string): AuditInput | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;

  let queryString = '';
  try {
    const u = new URL(trimmed);
    queryString = u.search;
    if (!queryString && u.hash.includes('?')) {
      queryString = u.hash.slice(u.hash.indexOf('?'));
    }
  } catch {
    if (trimmed.includes('cups=') || trimmed.includes('pP1=') || trimmed.includes('cfP1=')) {
      queryString = trimmed.startsWith('?') ? trimmed : `?${trimmed}`;
    } else {
      return null;
    }
  }

  const params = new URLSearchParams(queryString);
  const cups = (params.get('cups') || params.get('CUPS') || '').toUpperCase();
  const cp = (params.get('cp') || params.get('codPostal') || params.get('cod_postal') || '28010').replace(/\D/g, '').slice(0, 5);

  const pP1 = parseNum(params.get('pP1') || params.get('p1'), 4.6);
  const pP2 = parseNum(params.get('pP2') || params.get('p2'), pP1);
  const kwhP1 = parseNum(params.get('cfP1') || params.get('cP1') || params.get('eP1'), 0);
  const kwhP2 = parseNum(params.get('cfP2') || params.get('cP2') || params.get('eP2'), 0);
  const kwhP3 = parseNum(params.get('cfP3') || params.get('cP3') || params.get('eP3'), 0);
  const totalEur = parseNum(params.get('impTot') || params.get('importe') || params.get('imp'), 0);
  const days = parseDateDiffDays(params.get('iniF') || params.get('fIni'), params.get('finF') || params.get('fFin'));
  const hasBono = ['1', 's', 'si', 'true', 'y'].includes((params.get('bonoSocial') || params.get('bs') || '').toLowerCase());
  const surplus = parseNum(params.get('exc') || params.get('excedentes') || params.get('cfExc'), 0);
  const is30td = pP1 > 15 || pP2 > 15;

  if (!cups && kwhP1 + kwhP2 + kwhP3 === 0 && totalEur === 0) {
    return null;
  }

  const estimatedTotal = totalEur > 0 ? totalEur : Math.max(25, (kwhP1 + kwhP2 + kwhP3) * 0.2 + pP1 * 3.8);

  return {
    source: 'qr_cnmc',
    fileName: `QR_CNMC_${cups || 'FACTURA'}.url`,
    segment: is30td ? 'empresa' : 'hogar',
    supplyType: is30td ? 'luz_30td' : 'luz_20td',
    provider: params.get('idC') || params.get('comercializadora') || 'Detectada vía QR CNMC',
    cups: cups || 'Pendiente de lectura',
    postalCode: cp || '28010',
    billingDays: days,
    powerP1Kw: pP1,
    powerP2Kw: pP2,
    kwhP1: kwhP1 || 90,
    kwhP2: kwhP2 || 80,
    kwhP3: kwhP3 || 120,
    hasBonoSocial: hasBono,
    hasSolarSurplus: surplus > 0,
    surplusKwh: surplus,
    currentTotalEurPeriod: Number(estimatedTotal.toFixed(2)),
  };
}

/**
 * Decodifica un código QR directamente en el navegador a partir de un archivo de imagen
 * usando un <canvas> fuera de pantalla y jsQR (0 coste de API y privacidad total).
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
