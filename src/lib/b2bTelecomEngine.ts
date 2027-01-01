import {
  B2BTelecomRequirements,
  EnterpriseTelecomEvaluation,
  EnterpriseTelecomOption,
  PostalTaxInfo,
  PriceVerificationStatus,
  TaxPriceBasis,
  WholesaleNetwork,
} from '../types/domain';
import { resolvePostalTaxInfo } from './spanishTaxAndGeo';

/**
 * Convierte un importe de tarifa a base imponible neta (sin impuestos indirectos).
 * - 'iva_21_incluido': divide por 1,21 (ej. tarifas públicas peninsulares O2).
 * - 'sin_impuestos': devuelve el importe tal cual (ej. tarifas B2B Zadarma/Ringover).
 */
export function toNetEur(amount: number, priceBasis: TaxPriceBasis): number {
  return priceBasis === 'iva_21_incluido' ? amount / 1.21 : amount;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function statusRank(status: PriceVerificationStatus): number {
  if (status === 'verificado_publico') return 0;
  if (status === 'ejemplo_sintetico') return 1;
  return 2;
}

function mergeNetworks(components: EnterpriseTelecomOption[]): WholesaleNetwork[] {
  const set = new Set<WholesaleNetwork>();
  for (const c of components) {
    for (const net of c.wholesaleNetworks) {
      set.add(net);
    }
  }
  return Array.from(set);
}

function computeWorstVerificationStatus(
  components: EnterpriseTelecomOption[]
): PriceVerificationStatus {
  if (components.some((c) => c.verificationStatus === 'presupuesto_pendiente')) {
    return 'presupuesto_pendiente';
  }
  if (components.some((c) => c.verificationStatus === 'ejemplo_sintetico')) {
    return 'ejemplo_sintetico';
  }
  return 'verificado_publico';
}

function checkCapabilities(
  components: EnterpriseTelecomOption[],
  req: B2BTelecomRequirements
): { missing: string[]; meetsAll: boolean } {
  const missing: string[] = [];
  const sites = Math.max(1, req.sitesCount || 1);
  const mobileLines = Math.max(0, req.mobileLinesCount || 0);
  const conn = components.find(
    (c) => c.category === 'conectividad_movil' || c.category === 'paquete_integral'
  );
  const pbx = components.find(
    (c) => c.category === 'centralita_voip_ia' || c.category === 'paquete_integral'
  );

  // Cobertura y conectividad
  if (!conn) {
    missing.push('No incluye conectividad de fibra ni líneas móviles');
  } else {
    if (conn.fiberMbps < req.minFiberMbps) {
      missing.push(`Velocidad de fibra (${conn.fiberMbps} Mb) inferior a ${req.minFiberMbps} Mb`);
    }
    if (sites > 1 && !conn.features.multiSiteCapable) {
      missing.push('No admite contratación multisede');
    }
    if (mobileLines > conn.includedMobileLines && conn.extraMobileLineEurMonth === null && conn.verificationStatus !== 'presupuesto_pendiente') {
      missing.push('Sin tarifa unitaria pública para líneas móviles adicionales');
    }
    if (req.needsFixedIpOrBackup) {
      const hasIp = conn.features.fixedIpAvailable !== 'no_disponible';
      const hasBackup = conn.features.backup4g5g !== 'no_disponible';
      if (!hasIp || !hasBackup) {
        missing.push('Sin IP fija estática ni backup 4G/5G garantizado');
      }
    }
  }

  // Centralita virtual VoIP, numeración, IVR, horarios, grabación
  const needsPbxLayer =
    req.needsCentralitaVoip ||
    req.needsIvrQueues ||
    req.needsSchedulesForwarding ||
    req.needsCallRecording ||
    req.needsAiReception ||
    req.needsTranscriptionSummary ||
    req.needsCrmAndTickets ||
    req.needsCallLogExport;

  if (needsPbxLayer) {
    if (!pbx || !pbx.features.voipPbx) {
      missing.push('No incluye centralita virtual VoIP');
    } else {
      if (req.needsIvrQueues && !pbx.features.ivrAndQueues) {
        missing.push('Sin IVR ni colas de llamadas avanzadas');
      }
      if (req.needsSchedulesForwarding && !pbx.features.schedulesAndForwarding) {
        missing.push('Sin reglas de horarios ni desvíos inteligentes');
      }
      if (req.needsCallRecording && pbx.features.callRecording === 'no_disponible') {
        missing.push('Sin grabación de llamadas');
      }
      if (req.needsAiReception && pbx.features.aiCallReception === 'no_disponible') {
        missing.push('Sin recepción de llamadas por IA');
      }
      if (req.needsTranscriptionSummary && pbx.features.aiTranscriptionSummary === 'no_disponible') {
        missing.push('Sin transcripción ni resumen IA');
      }
      if (req.needsCrmAndTickets && pbx.features.crmAndTickets === 'no_disponible') {
        missing.push('Sin integración nativa con CRM o tickets');
      }
      if (req.needsCallLogExport && !pbx.features.callLogExport) {
        missing.push('Sin exportación de registros de llamadas');
      }
    }
  }

  if (req.noPermanenceOnly) {
    const hasMandatoryCommitment = components.some(
      (c) => c.permanenceMonths > 0 && c.monthlyNoCommitmentEur === undefined
    );
    if (hasMandatoryCommitment) {
      missing.push('Exige permanencia mínima sin opción mensual libre');
    }
  }

  return {
    missing,
    meetsAll: missing.length === 0,
  };
}

function buildPendingEvaluation(
  id: string,
  title: string,
  components: EnterpriseTelecomOption[],
  taxInfo: PostalTaxInfo,
  req: B2BTelecomRequirements,
  reasons: string[]
): EnterpriseTelecomEvaluation {
  const { missing, meetsAll } = checkCapabilities(components, req);
  const sourcesMap = new Map<string, { label: string; url?: string; verifiedAt: string }>();
  for (const c of components) {
    sourcesMap.set(c.id, { label: c.sourceLabel, url: c.sourceUrl, verifiedAt: c.verifiedAt });
  }
  const exclusions = Array.from(new Set(components.flatMap((c) => c.exclusions)));
  const maxPerm = Math.max(0, ...components.map((c) => c.permanenceMonths));
  const totalComm = components.reduce((sum, c) => sum + (c.estimatedChannelCommissionEur || 0), 0);
  const maxClawback = Math.max(0, ...components.map((c) => c.clawbackMonths || 0));

  return {
    id,
    title,
    providersLabel: components.map((c) => c.provider).join(' + '),
    isCompositeStack: components.length > 1,
    components,
    verificationStatus: computeWorstVerificationStatus(components),
    canComputeExactCost: false,
    pendingQuoteReasons: reasons,
    meetsAllRequirements: meetsAll,
    missingCapabilities: missing,
    permanenceMonths: maxPerm,
    networks: mergeNetworks(components),
    connectivityNetMonthlyEur: null,
    pbxAndExtensionsNetMonthlyEur: null,
    aiAndCrmNetMonthlyEur: null,
    setupNetOneTimeEur: null,
    totalNetMonthlyEur: null,
    taxName: taxInfo.taxName,
    taxRatePercent: Math.round(taxInfo.telecomTaxRate * 100),
    monthlyTaxEur: null,
    totalMonthlyWithTaxEur: null,
    year1TotalWithTaxEur: null,
    effectiveMonthlyYear1WithTaxEur: null,
    annualSavingWithTaxEur: null,
    exclusions,
    sourcesSummary: Array.from(sourcesMap.values()),
    estimatedChannelCommissionEur: totalComm,
    clawbackMonths: maxClawback,
    isReferenceNoCommission: components.every((c) => c.isReferenceNoCommission),
  };
}

function evaluateComponents(
  id: string,
  title: string,
  components: EnterpriseTelecomOption[],
  taxInfo: PostalTaxInfo,
  req: B2BTelecomRequirements
): EnterpriseTelecomEvaluation {
  const sites = Math.max(1, Math.round(req.sitesCount || 1));
  const mobileLines = Math.max(0, Math.round(req.mobileLinesCount || 0));
  const extensions = req.needsCentralitaVoip
    ? Math.max(1, Math.round(req.extensionsCount || mobileLines || 1))
    : Math.max(0, Math.round(req.extensionsCount || 0));
  const geoNums = Math.max(0, Math.round(req.geographicNumbersCount || 0));
  const aiMinutes = req.needsAiReception ? Math.max(0, Math.round(req.estimatedAiMinutesMonth || 0)) : 0;

  const pendingReasons: string[] = [];

  for (const c of components) {
    if (c.verificationStatus === 'presupuesto_pendiente' || c.billingModel === 'bajo_presupuesto') {
      pendingReasons.push(`${c.provider}: requiere presupuesto privado cerrado`);
    }
    if (c.baseMonthlyEur === null) {
      pendingReasons.push(`${c.provider}: falta cuota fija base`);
    }
  }

  if (pendingReasons.length > 0) {
    return buildPendingEvaluation(id, title, components, taxInfo, req, Array.from(new Set(pendingReasons)));
  }

  const conn = components.find(
    (c) => c.category === 'conectividad_movil' || c.category === 'paquete_integral'
  );
  const pbx = components.find(
    (c) => c.category === 'centralita_voip_ia' || c.category === 'paquete_integral'
  );
  const isUnified = Boolean(conn && pbx && conn.id === pbx.id);

  let connectivityNet = 0;
  let pbxNet = 0;
  let aiAndCrmNet = 0;
  let setupNet = 0;
  let maxEffectivePerm = 0;

  // --- Conectividad + Líneas móviles + Altas ---
  if (conn) {
    const useNoCommitment = req.noPermanenceOnly && typeof conn.monthlyNoCommitmentEur === 'number';
    const baseAmount = useNoCommitment ? conn.monthlyNoCommitmentEur! : conn.baseMonthlyEur!;
    const effectivePerm = useNoCommitment ? 0 : conn.permanenceMonths;
    maxEffectivePerm = Math.max(maxEffectivePerm, effectivePerm);

    if (conn.setupFeePerSiteEur === null) {
      pendingReasons.push(`${conn.provider}: coste de alta por sede sin cotizar`);
    } else {
      setupNet += toNetEur(conn.setupFeePerSiteEur, conn.priceBasis) * sites;
    }

    const extraSites = Math.max(0, sites - Math.max(1, conn.includedSites || 1));
    if (extraSites > 0) {
      if (conn.extraSiteFiberEurMonth === null) {
        pendingReasons.push(`${conn.provider}: falta precio por sede adicional`);
      } else {
        connectivityNet += toNetEur(conn.extraSiteFiberEurMonth, conn.priceBasis) * extraSites;
      }
    }

    // Para modelos por_sede (ej. O2), cada sede incluye conn.includedMobileLines líneas móviles.
    const includedMobileTotal =
      conn.billingModel === 'por_sede'
        ? Math.max(0, conn.includedMobileLines) * sites
        : Math.max(0, conn.includedMobileLines);
    const extraMobileLines = Math.max(0, mobileLines - includedMobileTotal);

    if (extraMobileLines > 0) {
      if (conn.extraMobileLineEurMonth === null) {
        pendingReasons.push(`${conn.provider}: falta precio por línea móvil adicional`);
      } else {
        connectivityNet += toNetEur(conn.extraMobileLineEurMonth, conn.priceBasis) * extraMobileLines;
      }
    }

    connectivityNet += toNetEur(baseAmount, conn.priceBasis);
  }

  // --- Centralita VoIP, extensiones, numeración geográfica, grabación, IA, CRM ---
  if (pbx) {
    const useNoCommitment = req.noPermanenceOnly && typeof pbx.monthlyNoCommitmentEur === 'number';
    const effectivePerm = useNoCommitment ? 0 : pbx.permanenceMonths;
    maxEffectivePerm = Math.max(maxEffectivePerm, effectivePerm);

    if (!isUnified) {
      if (pbx.setupFeePerSiteEur === null) {
        pendingReasons.push(`${pbx.provider}: coste de alta centralita sin cotizar`);
      } else {
        setupNet += toNetEur(pbx.setupFeePerSiteEur, pbx.priceBasis);
      }
    }

    const billableExt = Math.max(pbx.minExtensions || 0, extensions);

    if (pbx.billingModel === 'por_usuario') {
      // En modelos por usuario (ej. Ringover), la tarifa mensual se aplica por cada extensión/usuario
      const unitRate = useNoCommitment
        ? pbx.monthlyNoCommitmentEur!
        : (pbx.perExtensionEurMonth ?? pbx.baseMonthlyEur);
      if (unitRate === null) {
        pendingReasons.push(`${pbx.provider}: falta precio por usuario/extensión`);
      } else {
        pbxNet += toNetEur(unitRate, pbx.priceBasis) * billableExt;
      }
    } else {
      // En paquetes por cuenta (ej. Zadarma), si no es unificado sumamos su cuota base
      if (!isUnified) {
        const baseAmount = useNoCommitment ? pbx.monthlyNoCommitmentEur! : pbx.baseMonthlyEur!;
        pbxNet += toNetEur(baseAmount, pbx.priceBasis);
      }
      const extraExt = Math.max(0, billableExt - (pbx.includedExtensions || 0));
      if (extraExt > 0) {
        if (pbx.perExtensionEurMonth === null) {
          pendingReasons.push(`${pbx.provider}: falta precio por extensión adicional`);
        } else {
          pbxNet += toNetEur(pbx.perExtensionEurMonth, pbx.priceBasis) * extraExt;
        }
      }
    }

    // Números fijos / geográficos (consideramos los incluidos en conectividad + centralita)
    const geoIncluded = (conn && !isUnified ? conn.includedGeographicNumbers : 0) + (pbx.includedGeographicNumbers || 0);
    // Para modelos por usuario tipo Ringover (1 número fijo por usuario incl. hasta minExtensions): si es por_usuario con minExtensions=3, includedGeographicNumbers ya está reflejado
    const extraGeo = Math.max(0, geoNums - geoIncluded);
    if (extraGeo > 0) {
      if (pbx.extraGeographicNumberEurMonth === null) {
        // Si no hay tarifa de número extra pero solo es conectividad, se anota pendiente si hace falta numeración extra
        if (req.needsCentralitaVoip) {
          pendingReasons.push(`${pbx.provider}: falta precio por número geográfico adicional`);
        }
      } else {
        pbxNet += toNetEur(pbx.extraGeographicNumberEurMonth, pbx.priceBasis) * extraGeo;
      }
    }

    // Grabación
    if (req.needsCallRecording && pbx.features.callRecording === 'opcional_extra') {
      aiAndCrmNet += toNetEur(pbx.recordingAddonEurMonth || 0, pbx.priceBasis);
    }

    // Recepción IA + exceso de minutos
    if (req.needsAiReception && pbx.features.aiCallReception !== 'no_disponible') {
      if (pbx.features.aiCallReception === 'opcional_extra') {
        aiAndCrmNet += toNetEur(pbx.aiReceptionAddonEurMonth || 0, pbx.priceBasis);
      }
      const overageMin = Math.max(0, aiMinutes - (pbx.includedAiMinutesMonth || 0));
      if (overageMin > 0) {
        if (pbx.extraAiMinuteEur === null) {
          pendingReasons.push(`${pbx.provider}: falta coste por minuto IA adicional`);
        } else {
          aiAndCrmNet += toNetEur(pbx.extraAiMinuteEur, pbx.priceBasis) * overageMin;
        }
      }
    }

    // CRM y Tickets
    if (req.needsCrmAndTickets && pbx.features.crmAndTickets === 'opcional_extra') {
      aiAndCrmNet += toNetEur(pbx.crmAddonPerUserEurMonth || 0, pbx.priceBasis) * Math.max(1, billableExt);
    }
  } else if (req.needsCentralitaVoip === false && geoNums > (conn?.includedGeographicNumbers || 0)) {
    // En 1 sede o multisede sin VoIP, los números incluidos por sede suelen ser 1 por cada sede en O2
    const connGeoTotal = conn && conn.billingModel === 'por_sede'
      ? conn.includedGeographicNumbers * sites
      : (conn?.includedGeographicNumbers || 0);
    if (geoNums > connGeoTotal && conn?.extraGeographicNumberEurMonth !== null && conn?.extraGeographicNumberEurMonth !== undefined) {
      pbxNet += toNetEur(conn.extraGeographicNumberEurMonth, conn.priceBasis) * (geoNums - connGeoTotal);
    }
  }

  if (pendingReasons.length > 0) {
    return buildPendingEvaluation(id, title, components, taxInfo, req, Array.from(new Set(pendingReasons)));
  }

  const { missing, meetsAll } = checkCapabilities(components, req);
  const taxRate = taxInfo.telecomTaxRate;

  const rawTotalNetMonthly = connectivityNet + pbxNet + aiAndCrmNet;
  const totalNetMonthlyEur = round2(rawTotalNetMonthly);
  const monthlyTaxEur = round2(rawTotalNetMonthly * taxRate);
  const totalMonthlyWithTaxEur = round2(rawTotalNetMonthly * (1 + taxRate));
  const year1TotalWithTaxEur = round2((rawTotalNetMonthly * 12 + setupNet) * (1 + taxRate));
  const effectiveMonthlyYear1WithTaxEur = round2(year1TotalWithTaxEur / 12);

  // Nunca inventar ahorro cuando no existe gasto actual válido o la opción no cubre todos los requisitos
  let annualSavingWithTaxEur: number | null = null;
  if (
    meetsAll &&
    typeof req.currentMonthlySpendWithTaxEur === 'number' &&
    req.currentMonthlySpendWithTaxEur > 0
  ) {
    annualSavingWithTaxEur = round2(req.currentMonthlySpendWithTaxEur * 12 - year1TotalWithTaxEur);
  }

  const sourcesMap = new Map<string, { label: string; url?: string; verifiedAt: string }>();
  for (const c of components) {
    sourcesMap.set(c.id, { label: c.sourceLabel, url: c.sourceUrl, verifiedAt: c.verifiedAt });
  }
  const exclusions = Array.from(new Set(components.flatMap((c) => c.exclusions)));
  const totalComm = components.reduce((sum, c) => sum + (c.estimatedChannelCommissionEur || 0), 0);
  const maxClawback = Math.max(0, ...components.map((c) => c.clawbackMonths || 0));

  return {
    id,
    title,
    providersLabel: components.map((c) => c.provider).join(' + '),
    isCompositeStack: components.length > 1,
    components,
    verificationStatus: computeWorstVerificationStatus(components),
    canComputeExactCost: true,
    pendingQuoteReasons: [],
    meetsAllRequirements: meetsAll,
    missingCapabilities: missing,
    permanenceMonths: maxEffectivePerm,
    networks: mergeNetworks(components),
    connectivityNetMonthlyEur: round2(connectivityNet),
    pbxAndExtensionsNetMonthlyEur: round2(pbxNet),
    aiAndCrmNetMonthlyEur: round2(aiAndCrmNet),
    setupNetOneTimeEur: round2(setupNet),
    totalNetMonthlyEur,
    taxName: taxInfo.taxName,
    taxRatePercent: Math.round(taxRate * 100),
    monthlyTaxEur,
    totalMonthlyWithTaxEur,
    year1TotalWithTaxEur,
    effectiveMonthlyYear1WithTaxEur,
    annualSavingWithTaxEur,
    exclusions,
    sourcesSummary: Array.from(sourcesMap.values()),
    estimatedChannelCommissionEur: totalComm,
    clawbackMonths: maxClawback,
    isReferenceNoCommission: components.every((c) => c.isReferenceNoCommission),
  };
}

/**
 * Motor comparador de Telecomunicaciones Empresariales.
 * Combina paquetes integrales, conectividad sola (si no se pide VoIP/IA/CRM/grabación)
 * y arquitecturas compuestas (conectividad verificada + centralita VoIP/IA verificada de tercero).
 * Nunca inventa precios ni ahorros ante campos sin cotizar o `presupuesto_pendiente`.
 */
export function evaluateEnterpriseTelecom(
  catalog: EnterpriseTelecomOption[],
  req: B2BTelecomRequirements,
  referenceDateIso = new Date().toISOString().slice(0, 10)
): EnterpriseTelecomEvaluation[] {
  const taxInfo = resolvePostalTaxInfo(req.postalCode);
  const visibleCatalog = catalog.filter((item) => {
    if (!item.regionsAvailable.includes(taxInfo.regime)) return false;
    if (item.validUntil && item.validUntil < referenceDateIso) return false;
    if (item.verificationStatus === 'presupuesto_pendiente' && !req.includePendingQuotes) return false;
    if (item.verificationStatus === 'ejemplo_sintetico' && !req.includeSyntheticExamples) return false;
    return true;
  });

  const needsPbxLayer =
    req.needsCentralitaVoip ||
    req.needsIvrQueues ||
    req.needsSchedulesForwarding ||
    req.needsCallRecording ||
    req.needsAiReception ||
    req.needsTranscriptionSummary ||
    req.needsCrmAndTickets ||
    req.needsCallLogExport;

  const evaluations: EnterpriseTelecomEvaluation[] = [];

  const connectivityOptions = visibleCatalog.filter((c) => c.category === 'conectividad_movil');
  const pbxOptions = visibleCatalog.filter((c) => c.category === 'centralita_voip_ia');
  const integralOptions = visibleCatalog.filter((c) => c.category === 'paquete_integral');

  // 1) Paquetes integrales (incluidos ejemplos sintéticos y presupuestos pendientes)
  for (const item of integralOptions) {
    evaluations.push(evaluateComponents(item.id, item.name, [item], taxInfo, req));
  }

  if (!needsPbxLayer) {
    // 2) Conectividad + móvil sola cuando no se requiere VoIP/IA/CRM/grabación
    for (const conn of connectivityOptions) {
      evaluations.push(evaluateComponents(conn.id, conn.name, [conn], taxInfo, req));
    }
  } else {
    // 3) Stacks compuestos: Conectividad verificada/editable + Centralita VoIP/IA de tercero
    // Para evitar explosión combinatoria si el Partner añade muchos, tomamos las conectividades
    // con coste calculable que cubran velocidad (o la mejor por defecto) y las combinamos con cada centralita.
    const pricedConn = connectivityOptions.filter((c) => c.verificationStatus !== 'presupuesto_pendiente');
    const bestConnCandidates = pricedConn.filter((c) => c.fiberMbps >= req.minFiberMbps);
    const chosenConns = bestConnCandidates.length > 0 ? bestConnCandidates.slice(0, 2) : pricedConn.slice(0, 1);

    for (const conn of chosenConns) {
      for (const pbx of pbxOptions) {
        evaluations.push(
          evaluateComponents(
            `${conn.id}__${pbx.id}`,
            `${conn.provider} (${conn.fiberMbps} Mb) + ${pbx.provider} — ${pbx.name}`,
            [conn, pbx],
            taxInfo,
            req
          )
        );
      }
    }

    // Si no hubiera conectividad disponible, al menos evaluamos centralitas solas para visibilidad
    if (chosenConns.length === 0) {
      for (const pbx of pbxOptions) {
        evaluations.push(evaluateComponents(pbx.id, pbx.name, [pbx], taxInfo, req));
      }
    }
  }

  // Orden estricto:
  // 1) Exactas y cumplen todos los requisitos (verificado_publico antes que ejemplo_sintetico; menor coste Año 1 primero)
  // 2) Exactas parciales (verificado_publico antes que ejemplo_sintetico; menor coste Año 1 primero)
  // 3) Presupuestos pendientes al final (nunca mezclados como ahorro calculado)
  return evaluations.sort((a, b) => {
    if (a.canComputeExactCost !== b.canComputeExactCost) {
      return a.canComputeExactCost ? -1 : 1;
    }
    if (a.canComputeExactCost && b.canComputeExactCost) {
      if (a.meetsAllRequirements !== b.meetsAllRequirements) {
        return a.meetsAllRequirements ? -1 : 1;
      }
      const rankDiff = statusRank(a.verificationStatus) - statusRank(b.verificationStatus);
      if (rankDiff !== 0) return rankDiff;
      const diffCost = (a.year1TotalWithTaxEur ?? Number.POSITIVE_INFINITY) - (b.year1TotalWithTaxEur ?? Number.POSITIVE_INFINITY);
      if (Math.abs(diffCost) > 0.01) return diffCost;
      return 0;
    }
    return statusRank(a.verificationStatus) - statusRank(b.verificationStatus);
  });
}

export const DEFAULT_B2B_TELECOM_PRESET_1SEDE: B2BTelecomRequirements = {
  postalCode: '28010',
  sitesCount: 1,
  minFiberMbps: 600,
  operationType: 'portabilidad',
  mobileLinesCount: 5,
  minMobileGb: 50,
  needsFixedIpOrBackup: false,
  needsCentralitaVoip: false,
  extensionsCount: 0,
  geographicNumbersCount: 1,
  needsIvrQueues: false,
  needsSchedulesForwarding: false,
  needsCallRecording: false,
  needsAiReception: false,
  estimatedAiMinutesMonth: 0,
  needsTranscriptionSummary: false,
  needsCrmAndTickets: false,
  needsCallLogExport: false,
  noPermanenceOnly: false,
  includePendingQuotes: true,
  includeSyntheticExamples: true,
  currentMonthlySpendWithTaxEur: 148,
};

export const DEFAULT_B2B_TELECOM_PRESET_MULTISEDE: B2BTelecomRequirements = {
  postalCode: '35001',
  sitesCount: 3,
  minFiberMbps: 1000,
  operationType: 'portabilidad',
  mobileLinesCount: 12,
  minMobileGb: 60,
  needsFixedIpOrBackup: false,
  needsCentralitaVoip: true,
  extensionsCount: 12,
  geographicNumbersCount: 3,
  needsIvrQueues: true,
  needsSchedulesForwarding: true,
  needsCallRecording: true,
  needsAiReception: true,
  estimatedAiMinutesMonth: 250,
  needsTranscriptionSummary: true,
  needsCrmAndTickets: true,
  needsCallLogExport: true,
  noPermanenceOnly: false,
  includePendingQuotes: true,
  includeSyntheticExamples: true,
  currentMonthlySpendWithTaxEur: 690,
};
