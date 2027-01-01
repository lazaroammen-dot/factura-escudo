import { AuditInput } from '../types/domain';

interface CompactStudyPayload {
  v: 1;
  seg: 'h' | 'e';
  sup: AuditInput['supplyType'];
  prov: string;
  cp: string;
  days: number;
  tot: number;
  p1?: number;
  p2?: number;
  pk?: number;
  k1?: number;
  k2?: number;
  k3?: number;
  hcnt?: number;
  reac?: number;
  excp?: number;
  bono?: 1;
  sol?: 1;
  surp?: number;
  vamp?: number;
  gtoll?: AuditInput['gasToll'];
  gkwh?: number;
  fib?: number;
  mob?: number;
  ppro?: number;
  pstd?: number;
}

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUtf8(b64u: string): string {
  const normalized = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Codifica un estudio técnico anónimo en Base64URL.
 * PRIVACIDAD: nunca incluye CUPS, nombre de archivo ni datos personales.
 */
export function encodeStudyParam(input: AuditInput): string {
  const payload: CompactStudyPayload = {
    v: 1,
    seg: input.segment === 'empresa' ? 'e' : 'h',
    sup: input.supplyType,
    prov: (input.provider || 'Actual').slice(0, 60),
    cp: (input.postalCode || '28010').replace(/\D/g, '').slice(0, 5) || '28010',
    days: Math.round(input.billingDays || 30),
    tot: Number((input.currentTotalEurPeriod || 0).toFixed(2)),
    p1: input.powerP1Kw,
    p2: input.powerP2Kw,
    pk: input.powerPeakMeasuredKw,
    k1: input.kwhP1,
    k2: input.kwhP2,
    k3: input.kwhP3,
    hcnt: input.hourlyRecordsCount,
    reac: input.reactivePenaltyEur,
    excp: input.excessPowerPenaltyEur,
    bono: input.hasBonoSocial ? 1 : undefined,
    sol: input.hasSolarSurplus ? 1 : undefined,
    surp: input.surplusKwh,
    vamp: input.vampireMonthlyEur,
    gtoll: input.gasToll,
    gkwh: input.gasKwhPeriod,
    fib: input.currentFiberMbps,
    mob: input.currentMobileLines,
    ppro: input.currentPromoPrice,
    pstd: input.currentPostPromoPrice,
  };
  return utf8ToBase64Url(JSON.stringify(payload));
}

export function decodeStudyParam(raw: string): AuditInput | null {
  try {
    if (!raw || raw.length > 2000) return null;
    const parsed = JSON.parse(base64UrlToUtf8(raw)) as Partial<CompactStudyPayload>;
    if (!parsed || parsed.v !== 1) return null;
    if (!['luz_20td', 'luz_30td', 'gas', 'teleco'].includes(String(parsed.sup))) return null;

    return {
      source: 'shared_link',
      segment: parsed.seg === 'e' ? 'empresa' : 'hogar',
      supplyType: parsed.sup as AuditInput['supplyType'],
      provider: typeof parsed.prov === 'string' ? parsed.prov.slice(0, 60) : 'Actual',
      postalCode: typeof parsed.cp === 'string' && /^\d{5}$/.test(parsed.cp) ? parsed.cp : '28010',
      billingDays: Number.isFinite(Number(parsed.days)) ? Math.max(15, Math.min(366, Number(parsed.days))) : 30,
      currentTotalEurPeriod: Number.isFinite(Number(parsed.tot)) ? Math.max(1, Number(parsed.tot)) : 95,
      powerP1Kw: typeof parsed.p1 === 'number' ? parsed.p1 : undefined,
      powerP2Kw: typeof parsed.p2 === 'number' ? parsed.p2 : undefined,
      powerPeakMeasuredKw: typeof parsed.pk === 'number' ? parsed.pk : undefined,
      kwhP1: typeof parsed.k1 === 'number' ? parsed.k1 : undefined,
      kwhP2: typeof parsed.k2 === 'number' ? parsed.k2 : undefined,
      kwhP3: typeof parsed.k3 === 'number' ? parsed.k3 : undefined,
      hourlyRecordsCount: typeof parsed.hcnt === 'number' ? parsed.hcnt : undefined,
      reactivePenaltyEur: typeof parsed.reac === 'number' ? parsed.reac : undefined,
      excessPowerPenaltyEur: typeof parsed.excp === 'number' ? parsed.excp : undefined,
      hasBonoSocial: parsed.bono === 1,
      hasSolarSurplus: parsed.sol === 1,
      surplusKwh: typeof parsed.surp === 'number' ? parsed.surp : undefined,
      vampireMonthlyEur: typeof parsed.vamp === 'number' ? parsed.vamp : undefined,
      gasToll: parsed.gtoll,
      gasKwhPeriod: typeof parsed.gkwh === 'number' ? parsed.gkwh : undefined,
      currentFiberMbps: typeof parsed.fib === 'number' ? parsed.fib : undefined,
      currentMobileLines: typeof parsed.mob === 'number' ? parsed.mob : undefined,
      currentPromoPrice: typeof parsed.ppro === 'number' ? parsed.ppro : undefined,
      currentPostPromoPrice: typeof parsed.pstd === 'number' ? parsed.pstd : undefined,
    };
  } catch {
    return null;
  }
}
