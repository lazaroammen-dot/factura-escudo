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

function isFiniteNonNeg(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

function statusRank(status: PriceVerificationStatus): number {
  if (status === 'verificado_publico') return 0;
  if (status === 'presupuesto_privado_local') return 1;
  if (status === 'ejemplo_sintetico') return 2;
  return 3;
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
  if (components.some((c) => c.verificationStatus === 'presupuesto_privado_local')) {
    return 'presupuesto_privado_local';
  }
  return 'verificado_publico';
}

function checkCapabilities(
  components: EnterpriseTelecomOption[],
  req: B2BTelecomRequirements
): { missing: string[]; eligibilityWarnings: string[]; meetsAll: boolean } {
  const missing: string[] = [];
  const eligibilityWarnings: string[] = [];
  const sites = Math.max(1, Math.round(Number.isFinite(req.sitesCount) ? req.sitesCount : 1));
  const mobileLines = Math.max(0, Math.round(Number.isFinite(req.mobileLinesCount) ? req.mobileLinesCount : 0));
  const minFiberMbps = Math.max(0, Number.isFinite(req.minFiberMbps) ? req.minFiberMbps : 0);
  const minMobileGb = Math.max(0, Number.isFinite(req.minMobileGb) ? req.minMobileGb : 0);

  const conn = components.find(
    (c) => c.category === 'conectividad_movil' || c.category === 'paquete_integral'
  );
  const pbx = components.find(
    (c) => c.category === 'centralita_voip_ia' || c.category === 'paquete_integral'
  );

  // Cobertura, velocidad, límites por sede, datos y elegibilidad contractual
  if (!conn) {
    missing.push('No incluye conectividad de fibra ni líneas móviles');
  } else {
    if (conn.fiberMbps < minFiberMbps) {
      missing.push(`Velocidad de fibra (${conn.fiberMbps} Mb) inferior a ${minFiberMbps} Mb`);
    }
    if (sites > 1 && !conn.features.multiSiteCapable) {
      missing.push('No admite contratación multisede');
    }
    if (
      typeof conn.maxMobileLinesPerSite === 'number' &&
      Number.isFinite(conn.maxMobileLinesPerSite) &&
      mobileLines > conn.maxMobileLinesPerSite * sites
    ) {
      missing.push(
        `Supera el límite máximo de líneas móviles por sede (${conn.maxMobileLinesPerSite} líneas/sede × ${sites} sede(s) = ${conn.maxMobileLinesPerSite * sites} máx.)`
      );
    }
    if (
      mobileLines > 0 &&
      typeof conn.includedMobileDataGbPerLine === 'number' &&
      Number.isFinite(conn.includedMobileDataGbPerLine) &&
      minMobileGb > conn.includedMobileDataGbPerLine
    ) {
      missing.push(
        `Datos móviles incluidos por línea (${conn.includedMobileDataGbPerLine} GB) inferiores a ${minMobileGb} GB exigidos`
      );
    }
    if (
      mobileLines > conn.includedMobileLines &&
      conn.extraMobileLineEurMonth === null &&
      conn.verificationStatus !== 'presupuesto_pendiente'
    ) {
      missing.push('Sin tarifa unitaria pública para líneas móviles adicionales');
    }
    if (req.needsFixedIpOrBackup) {
      const hasIp = conn.features.fixedIpAvailable !== 'no_disponible';
      const hasBackup = conn.features.backup4g5g !== 'no_disponible';
      if (!hasIp || !hasBackup) {
        missing.push('Sin IP fija estática ni backup 4G/5G garantizado');
      }
    }
    if (conn.contractEligibility === 'residencial_sin_sla') {
      if (req.requireBusinessSlaContract) {
        missing.push('Tarifa general/residencial sin contrato empresarial ni SLA garantizado');
      } else {
        eligibilityWarnings.push(
          `${conn.provider}: tarifa pública de carácter general (sin SLA empresarial ni titularidad corporativa avanzada).`
        );
      }
    }
  }

  for (const c of components) {
    if (c.roamingZone === 'EEE_UE_sin_Suiza') {
      eligibilityWarnings.push(
        `${c.provider}: llamadas/roaming EEE/UE con exclusión expresa de Suiza y destinos especiales.`
      );
    }
  }

  // Centralita virtual VoIP, numeración, IVR, horarios, grabación, IA, CRM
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

  const wantsMonthly = req.noPermanenceOnly || req.billingPeriodMode === 'mensual';
  if (wantsMonthly) {
    const hasMandatoryCommitment = components.some(
      (c) =>
        c.permanenceMonths > 0 &&
        (c.monthlyNoCommitmentEur === undefined || c.monthlyNoCommitmentEur === null)
    );
    if (hasMandatoryCommitment) {
      missing.push('Exige permanencia anual sin modalidad mensual publicada');
    }
  }

  return {
    missing,
    eligibilityWarnings,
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
  const { missing, eligibilityWarnings, meetsAll } = checkCapabilities(components, req);
  const sourcesMap = new Map<string, { label: string; url?: string; verifiedAt: string }>();
  for (const c of components) {
    sourcesMap.set(c.id, { label: c.sourceLabel, url: c.sourceUrl, verifiedAt: c.verifiedAt });
  }
  const exclusions = Array.from(new Set(components.flatMap((c) => c.exclusions)));
  const maxPerm = Math.max(0, ...components.map((c) => c.permanenceMonths));

  return {
    id,
    title,
    providersLabel: components.map((c) => c.provider).join(' + '),
    isCompositeStack: components.length > 1,
    components,
    verificationStatus: computeWorstVerificationStatus(components),
    comparisonPrecision: 'parcial_o_pendiente',
    canComputeExactCost: false,
    pendingQuoteReasons: reasons,
    eligibilityWarnings,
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
    year2TotalWithTaxEur: null,
    tco24MonthsWithTaxEur: null,
    effectiveMonthlyYear1WithTaxEur: null,
    annualSavingWithTaxEur: null,
    exclusions,
    sourcesSummary: Array.from(sourcesMap.values()),
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    isReferenceNoCommission: components.every((c) => c.isReferenceNoCommission),
  };
}

function evaluateComponents(
  id: string,
  title: string,
  components: EnterpriseTelecomOption[],
  taxInfo: PostalTaxInfo,
  req: B2BTelecomRequirements,
  referenceDateIso: string
): EnterpriseTelecomEvaluation {
  const sites = Math.max(1, Math.round(Number.isFinite(req.sitesCount) && req.sitesCount > 0 ? req.sitesCount : 1));
  const mobileLines = Math.max(
    0,
    Math.round(Number.isFinite(req.mobileLinesCount) && req.mobileLinesCount >= 0 ? req.mobileLinesCount : 0)
  );
  const rawExt = Number.isFinite(req.extensionsCount) && req.extensionsCount >= 0 ? req.extensionsCount : 0;
  const extensions = req.needsCentralitaVoip
    ? Math.max(1, Math.round(rawExt || mobileLines || 1))
    : Math.round(rawExt);
  const geoNums = Math.max(
    0,
    Math.round(Number.isFinite(req.geographicNumbersCount) && req.geographicNumbersCount >= 0 ? req.geographicNumbersCount : 0)
  );
  const aiMinutes =
    req.needsAiReception && Number.isFinite(req.estimatedAiMinutesMonth) && req.estimatedAiMinutesMonth > 0
      ? Math.round(req.estimatedAiMinutesMonth)
      : 0;
  const aiConvPerDay =
    req.needsAiReception &&
    typeof req.estimatedAiConversationsPerDay === 'number' &&
    Number.isFinite(req.estimatedAiConversationsPerDay) &&
    req.estimatedAiConversationsPerDay >= 0
      ? req.estimatedAiConversationsPerDay
      : null;

  const useMonthlyBilling = Boolean(req.noPermanenceOnly || req.billingPeriodMode === 'mensual');
  const pendingReasons: string[] = [];
  let usedOrientativeEstimate = false;

  for (const c of components) {
    if (c.verificationStatus === 'presupuesto_pendiente' || c.billingModel === 'bajo_presupuesto') {
      pendingReasons.push(`${c.provider}: requiere presupuesto privado cerrado`);
    }
    if (c.verificationStatus === 'verificado_publico') {
      if (!c.sourceUrl || !c.verifiedAt) {
        pendingReasons.push(`${c.provider}: sin fuente oficial verificada vigente`);
      } else if (c.validUntil && c.validUntil < referenceDateIso) {
        pendingReasons.push(`${c.provider}: tarifa caducada (${c.validUntil}), requiere reverificación`);
      }
    }
    if (!isFiniteNonNeg(c.baseMonthlyEur)) {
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
    const hasMonthlyAlt = isFiniteNonNeg(conn.monthlyNoCommitmentEur);
    const applyMonthly = useMonthlyBilling && hasMonthlyAlt;
    if (useMonthlyBilling && conn.permanenceMonths > 0 && !hasMonthlyAlt) {
      pendingReasons.push(`${conn.provider}: falta tarifa mensual sin permanencia publicada`);
    }
    const baseAmount = applyMonthly ? conn.monthlyNoCommitmentEur! : conn.baseMonthlyEur!;
    const effectivePerm = applyMonthly ? 0 : conn.permanenceMonths;
    maxEffectivePerm = Math.max(maxEffectivePerm, effectivePerm);

    if (!isFiniteNonNeg(conn.setupFeePerSiteEur)) {
      pendingReasons.push(`${conn.provider}: coste de alta por sede sin cotizar`);
    } else {
      setupNet += toNetEur(conn.setupFeePerSiteEur, conn.priceBasis) * sites;
    }

    const extraSites = Math.max(0, sites - Math.max(1, conn.includedSites || 1));
    if (extraSites > 0) {
      if (!isFiniteNonNeg(conn.extraSiteFiberEurMonth)) {
        pendingReasons.push(`${conn.provider}: falta precio por sede adicional`);
      } else {
        connectivityNet += toNetEur(conn.extraSiteFiberEurMonth, conn.priceBasis) * extraSites;
      }
    }

    const includedMobileTotal =
      conn.billingModel === 'por_sede'
        ? Math.max(0, conn.includedMobileLines) * sites
        : Math.max(0, conn.includedMobileLines);
    const extraMobileLines = Math.max(0, mobileLines - includedMobileTotal);

    if (extraMobileLines > 0) {
      if (!isFiniteNonNeg(conn.extraMobileLineEurMonth)) {
        pendingReasons.push(`${conn.provider}: falta precio por línea móvil adicional`);
      } else {
        connectivityNet += toNetEur(conn.extraMobileLineEurMonth, conn.priceBasis) * extraMobileLines;
      }
    }

    connectivityNet += toNetEur(baseAmount, conn.priceBasis);
  }

  // --- Centralita VoIP, extensiones, numeración geográfica, grabación, IA, CRM ---
  if (pbx) {
    const hasMonthlyAlt = isFiniteNonNeg(pbx.monthlyNoCommitmentEur);
    const applyMonthly = useMonthlyBilling && hasMonthlyAlt;
    if (useMonthlyBilling && pbx.permanenceMonths > 0 && !hasMonthlyAlt) {
      pendingReasons.push(`${pbx.provider}: falta modalidad mensual sin compromiso publicada`);
    }
    const effectivePerm = applyMonthly ? 0 : pbx.permanenceMonths;
    maxEffectivePerm = Math.max(maxEffectivePerm, effectivePerm);

    if (!isUnified) {
      if (!isFiniteNonNeg(pbx.setupFeePerSiteEur)) {
        pendingReasons.push(`${pbx.provider}: coste de alta centralita sin cotizar`);
      } else {
        setupNet += toNetEur(pbx.setupFeePerSiteEur, pbx.priceBasis);
      }
    }

    const billableExt = Math.max(pbx.minExtensions || 0, extensions);

    if (pbx.billingModel === 'por_usuario') {
      const unitRate = applyMonthly
        ? pbx.monthlyNoCommitmentEur!
        : (isFiniteNonNeg(pbx.perExtensionEurMonth) ? pbx.perExtensionEurMonth : pbx.baseMonthlyEur);
      if (!isFiniteNonNeg(unitRate)) {
        pendingReasons.push(`${pbx.provider}: falta precio por usuario/extensión`);
      } else {
        pbxNet += toNetEur(unitRate, pbx.priceBasis) * billableExt;
      }
    } else {
      if (!isUnified) {
        const baseAmount = applyMonthly ? pbx.monthlyNoCommitmentEur! : pbx.baseMonthlyEur!;
        pbxNet += toNetEur(baseAmount, pbx.priceBasis);
      }
      const extraExt = Math.max(0, billableExt - (pbx.includedExtensions || 0));
      if (extraExt > 0) {
        if (!isFiniteNonNeg(pbx.perExtensionEurMonth)) {
          pendingReasons.push(`${pbx.provider}: falta precio por extensión adicional`);
        } else {
          pbxNet += toNetEur(pbx.perExtensionEurMonth, pbx.priceBasis) * extraExt;
        }
      }
    }

    // Numeración geográfica adicional: SIEMPRE pendiente si falta tarifa unitaria
    const connGeoIncluded =
      conn && !isUnified
        ? conn.billingModel === 'por_sede'
          ? (conn.includedGeographicNumbers || 0) * sites
          : conn.includedGeographicNumbers || 0
        : 0;
    const geoIncluded = connGeoIncluded + (pbx.includedGeographicNumbers || 0);
    const extraGeo = Math.max(0, geoNums - geoIncluded);
    if (extraGeo > 0) {
      if (!isFiniteNonNeg(pbx.extraGeographicNumberEurMonth)) {
        pendingReasons.push(`${pbx.provider}: falta tarifa por número geográfico adicional`);
      } else {
        pbxNet += toNetEur(pbx.extraGeographicNumberEurMonth, pbx.priceBasis) * extraGeo;
      }
    }

    // Grabación (NUNCA usar || 0 si es opcional_extra y coste null)
    if (req.needsCallRecording && pbx.features.callRecording === 'opcional_extra') {
      if (!isFiniteNonNeg(pbx.recordingAddonEurMonth)) {
        pendingReasons.push(`${pbx.provider}: falta tarifa del complemento de grabación de llamadas`);
      } else {
        aiAndCrmNet += toNetEur(pbx.recordingAddonEurMonth, pbx.priceBasis);
      }
    }

    // Recepción IA: respetar modalidad anual vs mensual y unidad real (minutos/mes vs conversaciones/día)
    if (req.needsAiReception && pbx.features.aiCallReception !== 'no_disponible') {
      if (pbx.features.aiCallReception === 'opcional_extra') {
        if (useMonthlyBilling) {
          const monthlyAiFee = isFiniteNonNeg(pbx.aiReceptionMonthlyNoCommitmentEur)
            ? pbx.aiReceptionMonthlyNoCommitmentEur
            : pbx.permanenceMonths === 0
              ? pbx.aiReceptionAddonEurMonth
              : null;
          if (!isFiniteNonNeg(monthlyAiFee)) {
            pendingReasons.push(
              `${pbx.provider}: falta cuota mensual sin compromiso del complemento de recepción IA`
            );
          } else {
            aiAndCrmNet += toNetEur(monthlyAiFee, pbx.priceBasis);
          }
        } else {
          if (!isFiniteNonNeg(pbx.aiReceptionAddonEurMonth)) {
            pendingReasons.push(`${pbx.provider}: falta cuota del complemento de recepción IA`);
          } else {
            aiAndCrmNet += toNetEur(pbx.aiReceptionAddonEurMonth, pbx.priceBasis);
          }
        }
      }

      const aiUnit = pbx.aiBillingUnit || 'desconocido';
      if (aiUnit === 'conversaciones_dia') {
        if (!isFiniteNonNeg(pbx.includedAiConversationsPerDay)) {
          pendingReasons.push(`${pbx.provider}: falta franquicia de conversaciones/día IA`);
        } else if (aiConvPerDay === null) {
          // Nunca convertir minutos/mes a conversaciones/día de forma inventada
          pendingReasons.push(
            `${pbx.provider}: tarifa IA por conversaciones/día (${pbx.includedAiConversationsPerDay} conv./día), no por minutos; indica conversaciones/día estimadas para valorar excesos`
          );
        } else {
          const dailyOverage = Math.max(0, aiConvPerDay - pbx.includedAiConversationsPerDay);
          if (dailyOverage > 0) {
            if (!isFiniteNonNeg(pbx.extraAiConversationEur)) {
              pendingReasons.push(`${pbx.provider}: falta coste por conversación IA adicional`);
            } else {
              // Proyección mensual estándar de 30 días (marcada explícitamente como estimación orientativa)
              aiAndCrmNet += toNetEur(pbx.extraAiConversationEur, pbx.priceBasis) * dailyOverage * 30;
              usedOrientativeEstimate = true;
            }
          }
        }
      } else if (aiUnit === 'minutos_mes') {
        if (!isFiniteNonNeg(pbx.includedAiMinutesMonth)) {
          pendingReasons.push(`${pbx.provider}: falta franquicia mensual de minutos IA`);
        } else {
          const overageMin = Math.max(0, aiMinutes - pbx.includedAiMinutesMonth);
          if (overageMin > 0) {
            if (!isFiniteNonNeg(pbx.extraAiMinuteEur)) {
              pendingReasons.push(`${pbx.provider}: falta coste por minuto IA adicional`);
            } else {
              aiAndCrmNet += toNetEur(pbx.extraAiMinuteEur, pbx.priceBasis) * overageMin;
            }
          }
        }
      } else {
        pendingReasons.push(
          `${pbx.provider}: unidad de tarificación IA desconocida (minutos vs conversaciones)`
        );
      }
    }

    // CRM y Tickets (NUNCA usar || 0 si es opcional_extra y coste null)
    if (req.needsCrmAndTickets && pbx.features.crmAndTickets === 'opcional_extra') {
      if (!isFiniteNonNeg(pbx.crmAddonPerUserEurMonth)) {
        pendingReasons.push(`${pbx.provider}: falta tarifa por usuario del complemento CRM/tickets`);
      } else {
        aiAndCrmNet += toNetEur(pbx.crmAddonPerUserEurMonth, pbx.priceBasis) * Math.max(1, billableExt);
      }
    }
  } else if (conn) {
    // Sin centralita VoIP: si el cliente pide más números geográficos de los incluidos, exigir tarifa o marcar pendiente
    const connGeoTotal =
      conn.billingModel === 'por_sede'
        ? (conn.includedGeographicNumbers || 0) * sites
        : conn.includedGeographicNumbers || 0;
    if (geoNums > connGeoTotal) {
      if (!isFiniteNonNeg(conn.extraGeographicNumberEurMonth)) {
        pendingReasons.push(
          `${conn.provider}: requiere ${geoNums - connGeoTotal} número(s) geográfico(s) adicional(es) sin tarifa pública`
        );
      } else {
        pbxNet += toNetEur(conn.extraGeographicNumberEurMonth, conn.priceBasis) * (geoNums - connGeoTotal);
      }
    }
  }

  if (pendingReasons.length > 0) {
    return buildPendingEvaluation(id, title, components, taxInfo, req, Array.from(new Set(pendingReasons)));
  }

  const { missing, eligibilityWarnings, meetsAll } = checkCapabilities(components, req);
  const taxRate = taxInfo.telecomTaxRate;

  const rawTotalNetMonthly = connectivityNet + pbxNet + aiAndCrmNet;
  const totalNetMonthlyEur = round2(rawTotalNetMonthly);
  const monthlyTaxEur = round2(rawTotalNetMonthly * taxRate);
  const totalMonthlyWithTaxEur = round2(rawTotalNetMonthly * (1 + taxRate));
  const year1TotalWithTaxEur = round2((rawTotalNetMonthly * 12 + setupNet) * (1 + taxRate));
  const year2TotalWithTaxEur = round2(rawTotalNetMonthly * 12 * (1 + taxRate));
  const tco24MonthsWithTaxEur = round2(year1TotalWithTaxEur + year2TotalWithTaxEur);
  const effectiveMonthlyYear1WithTaxEur = round2(year1TotalWithTaxEur / 12);

  // Nunca inventar ahorro cuando el gasto actual es inválido (<=0/NaN), falta equivalencia o es ejemplo sintético
  const worstStatus = computeWorstVerificationStatus(components);
  const hasValidCurrentSpend =
    typeof req.currentMonthlySpendWithTaxEur === 'number' &&
    Number.isFinite(req.currentMonthlySpendWithTaxEur) &&
    req.currentMonthlySpendWithTaxEur > 0;

  let annualSavingWithTaxEur: number | null = null;
  if (meetsAll && hasValidCurrentSpend && worstStatus !== 'ejemplo_sintetico') {
    annualSavingWithTaxEur = round2(req.currentMonthlySpendWithTaxEur! * 12 - year1TotalWithTaxEur);
  }

  const comparisonPrecision =
    !meetsAll || worstStatus === 'ejemplo_sintetico'
      ? 'parcial_o_pendiente'
      : usedOrientativeEstimate
        ? 'estimacion_orientativa'
        : 'exacto_verificado';

  const sourcesMap = new Map<string, { label: string; url?: string; verifiedAt: string }>();
  for (const c of components) {
    sourcesMap.set(c.id, { label: c.sourceLabel, url: c.sourceUrl, verifiedAt: c.verifiedAt });
  }
  const exclusions = Array.from(new Set(components.flatMap((c) => c.exclusions)));

  return {
    id,
    title,
    providersLabel: components.map((c) => c.provider).join(' + '),
    isCompositeStack: components.length > 1,
    components,
    verificationStatus: worstStatus,
    comparisonPrecision,
    canComputeExactCost: true,
    pendingQuoteReasons: [],
    eligibilityWarnings,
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
    year2TotalWithTaxEur,
    tco24MonthsWithTaxEur,
    effectiveMonthlyYear1WithTaxEur,
    annualSavingWithTaxEur,
    exclusions,
    sourcesSummary: Array.from(sourcesMap.values()),
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    isReferenceNoCommission: components.every((c) => c.isReferenceNoCommission),
  };
}

/**
 * Motor comparador de Telecomunicaciones Empresariales.
 * Evalúa TODAS las opciones de conectividad elegibles (sin recortes arbitrarios por orden
 * ni preferencia por comisiones), modela unidades reales (minutos/mes vs conversaciones/día),
 * límites por sede, anual vs mensual y TCO 12m/24m.
 */
export function evaluateEnterpriseTelecom(
  catalog: EnterpriseTelecomOption[],
  req: B2BTelecomRequirements,
  referenceDateIso = new Date().toISOString().slice(0, 10)
): EnterpriseTelecomEvaluation[] {
  const taxInfo = resolvePostalTaxInfo(req.postalCode);
  const visibleCatalog = catalog.filter((item) => {
    if (!item.regionsAvailable.includes(taxInfo.regime)) return false;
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

  // 1) Paquetes integrales
  for (const item of integralOptions) {
    evaluations.push(evaluateComponents(item.id, item.name, [item], taxInfo, req, referenceDateIso));
  }

  if (!needsPbxLayer) {
    // 2) Conectividad + móvil sola cuando no se requiere VoIP/IA/CRM/grabación
    for (const conn of connectivityOptions) {
      evaluations.push(evaluateComponents(conn.id, conn.name, [conn], taxInfo, req, referenceDateIso));
    }
  } else {
    // 3) Stacks compuestos: evaluar TODAS las conectividades cotizadas elegibles (sin .slice(0, 2) por orden)
    const pricedConn = connectivityOptions.filter((c) => c.verificationStatus !== 'presupuesto_pendiente');
    const speedMatching = pricedConn.filter((c) => c.fiberMbps >= (Number.isFinite(req.minFiberMbps) ? req.minFiberMbps : 0));
    const candidateConns = speedMatching.length > 0 ? speedMatching : pricedConn;

    for (const conn of candidateConns) {
      for (const pbx of pbxOptions) {
        evaluations.push(
          evaluateComponents(
            `${conn.id}__${pbx.id}`,
            `${conn.provider} (${conn.fiberMbps} Mb) + ${pbx.provider} — ${pbx.name}`,
            [conn, pbx],
            taxInfo,
            req,
            referenceDateIso
          )
        );
      }
    }

    if (candidateConns.length === 0) {
      for (const pbx of pbxOptions) {
        evaluations.push(evaluateComponents(pbx.id, pbx.name, [pbx], taxInfo, req, referenceDateIso));
      }
    }
  }

  // Ranking estrictamente neutral (CERO peso de comisiones):
  // 1) Coste exacto calculable antes que pendientes
  // 2) Cumple todos los requisitos antes que parciales
  // 3) Verificado público -> Presupuesto local -> Ejemplo sintético -> Pendiente
  // 4) Menor coste Año 1, desempate por menor TCO 24 meses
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
      const diffY1 =
        (a.year1TotalWithTaxEur ?? Number.POSITIVE_INFINITY) -
        (b.year1TotalWithTaxEur ?? Number.POSITIVE_INFINITY);
      if (Math.abs(diffY1) > 0.01) return diffY1;
      const diff24 =
        (a.tco24MonthsWithTaxEur ?? Number.POSITIVE_INFINITY) -
        (b.tco24MonthsWithTaxEur ?? Number.POSITIVE_INFINITY);
      if (Math.abs(diff24) > 0.01) return diff24;
      return a.title.localeCompare(b.title);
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
  requireBusinessSlaContract: false,
  needsCentralitaVoip: false,
  extensionsCount: 0,
  geographicNumbersCount: 1,
  needsIvrQueues: false,
  needsSchedulesForwarding: false,
  needsCallRecording: false,
  needsAiReception: false,
  estimatedAiMinutesMonth: 0,
  estimatedAiConversationsPerDay: 0,
  needsTranscriptionSummary: false,
  needsCrmAndTickets: false,
  needsCallLogExport: false,
  noPermanenceOnly: false,
  billingPeriodMode: 'anual',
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
  requireBusinessSlaContract: false,
  needsCentralitaVoip: true,
  extensionsCount: 12,
  geographicNumbersCount: 3,
  needsIvrQueues: true,
  needsSchedulesForwarding: true,
  needsCallRecording: true,
  needsAiReception: true,
  estimatedAiMinutesMonth: 250,
  estimatedAiConversationsPerDay: 18,
  needsTranscriptionSummary: true,
  needsCrmAndTickets: true,
  needsCallLogExport: true,
  noPermanenceOnly: false,
  billingPeriodMode: 'anual',
  includePendingQuotes: true,
  includeSyntheticExamples: true,
  currentMonthlySpendWithTaxEur: 690,
};
