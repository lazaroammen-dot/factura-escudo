import {
  AiBillingUnit,
  EnterpriseTelecomCategory,
  EnterpriseTelecomOption,
  FiscalRegime,
  TaxPriceBasis,
  WholesaleNetwork,
} from '../types/domain';

export interface StructuredSupplierQuoteTemplate {
  schemaVersion: 'fe-quote-v1';
  _instructions: string;
  provider: string;
  offerName: string;
  category: EnterpriseTelecomCategory;
  quoteDate: string;
  validUntil: string;
  priceBasis: TaxPriceBasis;
  regionsAvailable: FiscalRegime[];
  wholesaleNetworks: WholesaleNetwork[];
  permanenceMonths: number;
  fiberMbps: number;
  includedSites: number;
  extraSiteFiberEurMonth: number | null;
  setupFeePerSiteEur: number | null;
  includedMobileLines: number;
  maxMobileLinesPerSite: number | null;
  includedMobileDataGbPerLine: number | null;
  extraMobileLineEurMonth: number | null;
  billingModel: 'por_cuenta' | 'por_usuario' | 'por_sede' | 'bajo_presupuesto';
  baseMonthlyEur: number | null;
  monthlyNoCommitmentEur: number | null;
  minExtensions: number;
  includedExtensions: number;
  perExtensionEurMonth: number | null;
  includedGeographicNumbers: number;
  extraGeographicNumberEurMonth: number | null;
  includedOutboundMinutesLabel: string;
  recordingIncludedOrExtra: 'incluida' | 'opcional_extra' | 'no_disponible';
  recordingAddonEurMonth: number | null;
  aiReceptionIncludedOrExtra: 'incluida' | 'opcional_extra' | 'no_disponible';
  aiReceptionAddonEurMonth: number | null;
  aiReceptionMonthlyNoCommitmentEur: number | null;
  aiBillingUnit: AiBillingUnit;
  includedAiMinutesMonth: number | null;
  extraAiMinuteEur: number | null;
  includedAiConversationsPerDay: number | null;
  extraAiConversationEur: number | null;
  crmIncludedOrExtra: 'incluido' | 'opcional_extra' | 'no_disponible';
  crmAddonPerUserEurMonth: number | null;
  fixedIpAvailable: 'incluida' | 'opcional_extra' | 'no_disponible';
  backup4g5g: 'incluido' | 'opcional_extra' | 'no_disponible';
  voipPbx: boolean;
  ivrAndQueues: boolean;
  schedulesAndForwarding: boolean;
  aiTranscriptionSummary: 'incluida' | 'opcional_extra' | 'no_disponible';
  callLogExport: boolean;
  exclusions: string[];
  notes: string;
}

const VALID_REGIMES: FiscalRegime[] = ['PENINSULA', 'BALEARES', 'CANARIAS', 'CEUTA', 'MELILLA'];
const VALID_NETWORKS: WholesaleNetwork[] = ['Movistar', 'Orange', 'Yoigo', 'Vodafone', 'Digi', 'Adamo'];

/**
 * Genera una plantilla JSON vacía y estructurada para introducir una futura respuesta
 * de proveedor en memoria local del navegador (sin enviar datos privados al servidor ni a Git).
 */
export function generateBlankSupplierQuoteTemplate(): StructuredSupplierQuoteTemplate {
  return {
    schemaVersion: 'fe-quote-v1',
    _instructions:
      'Rellena solo los campos confirmados en el presupuesto del proveedor. Deja en null cualquier concepto sin cotizar (el motor lo marcará como pendiente sin inventar 0 €). Este archivo se evalúa únicamente en tu navegador.',
    provider: '',
    offerName: '',
    category: 'paquete_integral',
    quoteDate: new Date().toISOString().slice(0, 10),
    validUntil: '',
    priceBasis: 'sin_impuestos',
    regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'],
    wholesaleNetworks: ['Movistar'],
    permanenceMonths: 12,
    fiberMbps: 1000,
    includedSites: 1,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: null,
    includedMobileLines: 1,
    maxMobileLinesPerSite: null,
    includedMobileDataGbPerLine: null,
    extraMobileLineEurMonth: null,
    billingModel: 'por_cuenta',
    baseMonthlyEur: null,
    monthlyNoCommitmentEur: null,
    minExtensions: 1,
    includedExtensions: 0,
    perExtensionEurMonth: null,
    includedGeographicNumbers: 1,
    extraGeographicNumberEurMonth: null,
    includedOutboundMinutesLabel: '',
    recordingIncludedOrExtra: 'no_disponible',
    recordingAddonEurMonth: null,
    aiReceptionIncludedOrExtra: 'no_disponible',
    aiReceptionAddonEurMonth: null,
    aiReceptionMonthlyNoCommitmentEur: null,
    aiBillingUnit: 'desconocido',
    includedAiMinutesMonth: null,
    extraAiMinuteEur: null,
    includedAiConversationsPerDay: null,
    extraAiConversationEur: null,
    crmIncludedOrExtra: 'no_disponible',
    crmAddonPerUserEurMonth: null,
    fixedIpAvailable: 'no_disponible',
    backup4g5g: 'no_disponible',
    voipPbx: false,
    ivrAndQueues: false,
    schedulesAndForwarding: false,
    aiTranscriptionSummary: 'no_disponible',
    callLogExport: false,
    exclusions: [],
    notes: '',
  };
}

function parseNullableNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseStructuredSupplierQuote(
  rawJson: string
): { ok: true; option: EnterpriseTelecomOption; warnings: string[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, errors: ['El archivo JSON de presupuesto está vacío.'] };
  }
  if (rawJson.length > 100_000) {
    return { ok: false, errors: ['El presupuesto JSON supera el límite permitido (100 KB).'] };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, errors: ['JSON malformado. Revisa las comillas y comas de la plantilla.'] };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: ['El presupuesto debe ser un objeto JSON válido.'] };
  }

  if (parsed.schemaVersion !== 'fe-quote-v1') {
    errors.push('Falta schemaVersion "fe-quote-v1" (descarga primero la plantilla oficial).');
  }

  const provider = String(parsed.provider || '').trim().slice(0, 80);
  const offerName = String(parsed.offerName || '').trim().slice(0, 120);
  if (provider.length < 2) errors.push('Debes indicar el nombre del proveedor (campo "provider").');
  if (offerName.length < 2) errors.push('Debes indicar el nombre de la oferta (campo "offerName").');

  const category = parsed.category;
  if (
    category !== 'conectividad_movil' &&
    category !== 'centralita_voip_ia' &&
    category !== 'paquete_integral'
  ) {
    errors.push('Categoría inválida (usa "conectividad_movil", "centralita_voip_ia" o "paquete_integral").');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const priceBasis: TaxPriceBasis =
    parsed.priceBasis === 'iva_21_incluido' ? 'iva_21_incluido' : 'sin_impuestos';

  const regionsRaw = Array.isArray(parsed.regionsAvailable) ? parsed.regionsAvailable : [];
  const regionsAvailable = regionsRaw.filter((r): r is FiscalRegime =>
    VALID_REGIMES.includes(r as FiscalRegime)
  );
  if (regionsAvailable.length === 0) {
    warnings.push('No se especificaron regiones válidas; se aplica PENINSULA y BALEARES por defecto.');
  }

  const netsRaw = Array.isArray(parsed.wholesaleNetworks) ? parsed.wholesaleNetworks : [];
  const wholesaleNetworks = netsRaw.filter((n): n is WholesaleNetwork =>
    VALID_NETWORKS.includes(n as WholesaleNetwork)
  );

  const quoteDate =
    typeof parsed.quoteDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.quoteDate)
      ? parsed.quoteDate
      : new Date().toISOString().slice(0, 10);
  const validUntil =
    typeof parsed.validUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.validUntil)
      ? parsed.validUntil
      : undefined;
  if (!validUntil) {
    warnings.push('Presupuesto sin fecha de validez (validUntil); confirma vigencia antes de firmar.');
  }

  const billingModel = ['por_cuenta', 'por_usuario', 'por_sede', 'bajo_presupuesto'].includes(
    String(parsed.billingModel)
  )
    ? (parsed.billingModel as EnterpriseTelecomOption['billingModel'])
    : 'por_cuenta';

  const aiBillingUnit: AiBillingUnit = [
    'minutos_mes',
    'conversaciones_dia',
    'no_aplica',
    'desconocido',
  ].includes(String(parsed.aiBillingUnit))
    ? (parsed.aiBillingUnit as AiBillingUnit)
    : 'desconocido';

  const option: EnterpriseTelecomOption = {
    id: `local-quote-${Date.now().toString(36)}`,
    category: category as EnterpriseTelecomCategory,
    provider,
    name: `${offerName} (Presupuesto local)`,
    verificationStatus: 'presupuesto_privado_local',
    priceBasis,
    verifiedAt: quoteDate,
    validUntil,
    sourceLabel: 'Presupuesto estructurado importado en sesión local (no guardado en servidor)',
    wholesaleNetworks: wholesaleNetworks.length > 0 ? wholesaleNetworks : ['Movistar'],
    regionsAvailable: regionsAvailable.length > 0 ? regionsAvailable : ['PENINSULA', 'BALEARES'],
    permanenceMonths: Math.max(0, Math.round(Number(parsed.permanenceMonths || 0))),
    fiberMbps: Math.max(0, Math.round(Number(parsed.fiberMbps || 0))),
    includedSites: Math.max(0, Math.round(Number(parsed.includedSites ?? 1))),
    extraSiteFiberEurMonth: parseNullableNum(parsed.extraSiteFiberEurMonth),
    setupFeePerSiteEur: parseNullableNum(parsed.setupFeePerSiteEur),
    includedMobileLines: Math.max(0, Math.round(Number(parsed.includedMobileLines || 0))),
    maxMobileLinesPerSite: parseNullableNum(parsed.maxMobileLinesPerSite),
    includedMobileDataGbPerLine: parseNullableNum(parsed.includedMobileDataGbPerLine),
    includedVoiceMinutesPerLine: 'ilimitadas',
    mobileDataLabel: parsed.includedMobileDataGbPerLine
      ? `${parsed.includedMobileDataGbPerLine} GB/línea según presupuesto`
      : 'Según presupuesto privado importado',
    extraMobileLineEurMonth: parseNullableNum(parsed.extraMobileLineEurMonth),
    contractEligibility: 'empresa_autonomo',
    roamingZone: 'segun_pliego',
    billingModel,
    minExtensions: Math.max(0, Math.round(Number(parsed.minExtensions || 0))),
    includedExtensions: Math.max(0, Math.round(Number(parsed.includedExtensions || 0))),
    baseMonthlyEur: parseNullableNum(parsed.baseMonthlyEur),
    monthlyNoCommitmentEur: parseNullableNum(parsed.monthlyNoCommitmentEur),
    perExtensionEurMonth: parseNullableNum(parsed.perExtensionEurMonth),
    includedGeographicNumbers: Math.max(0, Math.round(Number(parsed.includedGeographicNumbers || 0))),
    extraGeographicNumberEurMonth: parseNullableNum(parsed.extraGeographicNumberEurMonth),
    includedOutboundMinutesLabel:
      String(parsed.includedOutboundMinutesLabel || 'Según condiciones del presupuesto').slice(0, 120),
    recordingAddonEurMonth: parseNullableNum(parsed.recordingAddonEurMonth),
    aiReceptionAddonEurMonth: parseNullableNum(parsed.aiReceptionAddonEurMonth),
    aiReceptionMonthlyNoCommitmentEur: parseNullableNum(parsed.aiReceptionMonthlyNoCommitmentEur),
    aiBillingUnit,
    includedAiMinutesMonth: parseNullableNum(parsed.includedAiMinutesMonth),
    extraAiMinuteEur: parseNullableNum(parsed.extraAiMinuteEur),
    includedAiConversationsPerDay: parseNullableNum(parsed.includedAiConversationsPerDay),
    extraAiConversationEur: parseNullableNum(parsed.extraAiConversationEur),
    crmAddonPerUserEurMonth: parseNullableNum(parsed.crmAddonPerUserEurMonth),
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable:
        parsed.fixedIpAvailable === 'incluida' || parsed.fixedIpAvailable === 'opcional_extra'
          ? parsed.fixedIpAvailable
          : 'no_disponible',
      backup4g5g:
        parsed.backup4g5g === 'incluido' || parsed.backup4g5g === 'opcional_extra'
          ? parsed.backup4g5g
          : 'no_disponible',
      voipPbx: Boolean(parsed.voipPbx),
      geographicNumbers: Number(parsed.includedGeographicNumbers || 0) > 0 || Boolean(parsed.voipPbx),
      ivrAndQueues: Boolean(parsed.ivrAndQueues),
      schedulesAndForwarding: Boolean(parsed.schedulesAndForwarding),
      callRecording:
        parsed.recordingIncludedOrExtra === 'incluida' ||
        parsed.recordingIncludedOrExtra === 'opcional_extra'
          ? parsed.recordingIncludedOrExtra
          : 'no_disponible',
      analyticsReports: Boolean(parsed.voipPbx),
      aiCallReception:
        parsed.aiReceptionIncludedOrExtra === 'incluida' ||
        parsed.aiReceptionIncludedOrExtra === 'opcional_extra'
          ? parsed.aiReceptionIncludedOrExtra
          : 'no_disponible',
      aiTranscriptionSummary:
        parsed.aiTranscriptionSummary === 'incluida' ||
        parsed.aiTranscriptionSummary === 'opcional_extra'
          ? parsed.aiTranscriptionSummary
          : 'no_disponible',
      crmAndTickets:
        parsed.crmIncludedOrExtra === 'incluido' || parsed.crmIncludedOrExtra === 'opcional_extra'
          ? parsed.crmIncludedOrExtra
          : 'no_disponible',
      crmIntegrationsList: [],
      callLogExport: Boolean(parsed.callLogExport),
    },
    exclusions: Array.isArray(parsed.exclusions)
      ? parsed.exclusions.map((x) => String(x).slice(0, 220)).slice(0, 12)
      : [],
    notes: String(parsed.notes || 'Importado localmente en sesión del navegador.').slice(0, 300),
    isReferenceNoCommission: true,
    updatedAt: quoteDate,
  };

  return { ok: true, option, warnings };
}
