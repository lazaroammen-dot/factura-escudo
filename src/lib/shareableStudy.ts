import { AuditInput } from '../types/domain';

interface CompactStudyPayload {
  v: 1 | 2;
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
  b2b?: {
    sc: number;
    fm: number;
    op: 'p' | 'a' | 'm';
    ml: number;
    mg: number;
    ip?: 1;
    vp?: 1;
    ex: number;
    gn: number;
    iv?: 1;
    sh?: 1;
    rc?: 1;
    ai?: 1;
    am?: number;
    tr?: 1;
    cr?: 1;
    lx?: 1;
    np?: 1;
    pq?: 1;
    sy?: 1;
    cu?: number;
  };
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
 * Codifica un estudio técnico en Base64URL (v2).
 * AVISO DE PRIVACIDAD: Base64URL es una codificación legible, NO cifrado.
 * - Nunca incluye CUPS, nombre, teléfono, email ni nombre de archivo.
 * - Con `maskPostalCode = true` generaliza el código postal a la capital de provincia (XX001)
 *   para reducir riesgo de reidentificación por combinación CP + consumo + importe.
 */
export function encodeStudyParam(
  input: AuditInput,
  options?: { maskPostalCode?: boolean }
): string {
  const b = input.b2bTelecomProfile;
  const cleanCp = (input.postalCode || '28010').replace(/\D/g, '').slice(0, 5) || '28010';
  const cpOut = options?.maskPostalCode && cleanCp.length === 5 ? `${cleanCp.slice(0, 2)}001` : cleanCp;

  const payload: CompactStudyPayload = {
    v: 2,
    seg: input.segment === 'empresa' ? 'e' : 'h',
    sup: input.supplyType,
    prov: (input.provider || 'Actual').slice(0, 60),
    cp: cpOut,
    days: Math.round(input.billingDays || 30),
    tot: Number((input.currentTotalEurPeriod || 0).toFixed(2)),
    p1: input.powerP1Kw,
    p2: input.powerP2Kw,
    pk: input.hasMeasuredMaximeter ? input.powerPeakMeasuredKw : undefined,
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
    b2b: b
      ? {
          sc: Math.max(1, Math.round(b.sitesCount || 1)),
          fm: Math.max(100, Math.round(b.minFiberMbps || 600)),
          op: b.operationType === 'alta_nueva' ? 'a' : b.operationType === 'mixta' ? 'm' : 'p',
          ml: Math.max(0, Math.round(b.mobileLinesCount || 0)),
          mg: Math.max(0, Math.round(b.minMobileGb || 0)),
          ip: b.needsFixedIpOrBackup ? 1 : undefined,
          vp: b.needsCentralitaVoip ? 1 : undefined,
          ex: Math.max(0, Math.round(b.extensionsCount || 0)),
          gn: Math.max(0, Math.round(b.geographicNumbersCount || 0)),
          iv: b.needsIvrQueues ? 1 : undefined,
          sh: b.needsSchedulesForwarding ? 1 : undefined,
          rc: b.needsCallRecording ? 1 : undefined,
          ai: b.needsAiReception ? 1 : undefined,
          am: b.estimatedAiMinutesMonth || undefined,
          tr: b.needsTranscriptionSummary ? 1 : undefined,
          cr: b.needsCrmAndTickets ? 1 : undefined,
          lx: b.needsCallLogExport ? 1 : undefined,
          np: b.noPermanenceOnly ? 1 : undefined,
          pq: b.includePendingQuotes ? 1 : undefined,
          sy: b.includeSyntheticExamples ? 1 : undefined,
          cu: typeof b.currentMonthlySpendWithTaxEur === 'number' ? b.currentMonthlySpendWithTaxEur : undefined,
        }
      : undefined,
  };
  return utf8ToBase64Url(JSON.stringify(payload));
}

export function decodeStudyParam(raw: string): AuditInput | null {
  try {
    if (!raw || raw.length > 3500) return null;
    const parsed = JSON.parse(base64UrlToUtf8(raw)) as Partial<CompactStudyPayload>;
    if (!parsed || (parsed.v !== 1 && parsed.v !== 2)) return null;
    if (!['luz_20td', 'luz_30td', 'gas', 'teleco'].includes(String(parsed.sup))) return null;

    const cp = typeof parsed.cp === 'string' && /^\d{5}$/.test(parsed.cp) ? parsed.cp : '28010';
    const b = parsed.b2b;

    return {
      source: 'shared_link',
      segment: parsed.seg === 'e' ? 'empresa' : 'hogar',
      supplyType: parsed.sup as AuditInput['supplyType'],
      provider: typeof parsed.prov === 'string' ? parsed.prov.slice(0, 60) : 'Actual',
      postalCode: cp,
      billingDays: Number.isFinite(Number(parsed.days)) ? Math.max(1, Math.min(366, Number(parsed.days))) : 30,
      currentTotalEurPeriod: Number.isFinite(Number(parsed.tot)) ? Math.max(0, Number(parsed.tot)) : 0,
      powerP1Kw: typeof parsed.p1 === 'number' ? parsed.p1 : undefined,
      powerP2Kw: typeof parsed.p2 === 'number' ? parsed.p2 : undefined,
      powerPeakMeasuredKw: typeof parsed.pk === 'number' ? parsed.pk : undefined,
      hasMeasuredMaximeter: typeof parsed.pk === 'number' && parsed.pk > 0,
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
      b2bTelecomProfile: b
        ? {
            postalCode: cp,
            sitesCount: Math.max(1, Number(b.sc) || 1),
            minFiberMbps: Math.max(100, Number(b.fm) || 600),
            operationType: b.op === 'a' ? 'alta_nueva' : b.op === 'm' ? 'mixta' : 'portabilidad',
            mobileLinesCount: Math.max(0, Number(b.ml) || 0),
            minMobileGb: Math.max(0, Number(b.mg) || 0),
            needsFixedIpOrBackup: b.ip === 1,
            needsCentralitaVoip: b.vp === 1,
            extensionsCount: Math.max(0, Number(b.ex) || 0),
            geographicNumbersCount: Math.max(0, Number(b.gn) || 0),
            needsIvrQueues: b.iv === 1,
            needsSchedulesForwarding: b.sh === 1,
            needsCallRecording: b.rc === 1,
            needsAiReception: b.ai === 1,
            estimatedAiMinutesMonth: Math.max(0, Number(b.am) || 0),
            needsTranscriptionSummary: b.tr === 1,
            needsCrmAndTickets: b.cr === 1,
            needsCallLogExport: b.lx === 1,
            noPermanenceOnly: b.np === 1,
            includePendingQuotes: b.pq === 1,
            includeSyntheticExamples: b.sy === 1,
            currentMonthlySpendWithTaxEur: typeof b.cu === 'number' ? b.cu : undefined,
          }
        : undefined,
    };
  } catch {
    return null;
  }
}
