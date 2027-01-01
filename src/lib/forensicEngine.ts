import { BRAND_CONFIG } from '../config/brand';
import { INITIAL_ENTERPRISE_TELECOM_CATALOG } from '../data/b2bTelecomSeed';
import {
  AnyTariff,
  AuditFinding,
  AuditInput,
  AuditRecommendation,
  AuditResult,
  ComboComparisonResult,
  ElectricityTariff,
  EnterpriseTelecomEvaluation,
  EnterpriseTelecomOption,
  FiscalRegime,
  GasTariff,
  PostalTaxInfo,
  TariffCatalogMeta,
  TelecomTariff,
} from '../types/domain';
import { evaluateEnterpriseTelecom } from './b2bTelecomEngine';
import { resolvePostalTaxInfo } from './spanishTaxAndGeo';

export const METER_RENTAL_EUR_MONTH = 0.81;
export const GAS_METER_RENTAL_EUR_MONTH = 0.58;
export const GAS_HYDROCARBON_TAX_EUR_KWH = 0.00234;

function safeNonNegative(n: unknown, fallback = 0): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return n < 0 ? 0 : n;
}

export function isTariffActiveAndVerified(
  tariff: TariffCatalogMeta,
  referenceDateIso = new Date().toISOString().slice(0, 10)
): boolean {
  if (tariff.verificationStatus && tariff.verificationStatus !== 'verificado_publico') {
    return false;
  }
  if (tariff.validUntil && tariff.validUntil < referenceDateIso) {
    return false;
  }
  return true;
}

export function getTaxRateForElectricity(tax: PostalTaxInfo, isBusiness: boolean): number {
  return isBusiness ? tax.businessElectricityTaxRate : tax.electricityTaxRate;
}

export function estimateElectricityAnnualBreakdown(
  tariff: ElectricityTariff,
  params: {
    powerP1Kw: number;
    powerP2Kw: number;
    powerP3Kw?: number;
    powerP4Kw?: number;
    powerP5Kw?: number;
    powerP6Kw?: number;
    kwhP1Year: number;
    kwhP2Year: number;
    kwhP3Year: number;
    kwhP4Year?: number;
    kwhP5Year?: number;
    kwhP6Year?: number;
    surplusKwhYear?: number;
    taxInfo: PostalTaxInfo;
    isBusiness: boolean;
  }
): {
  energyCostEur: number;
  powerCostEur: number;
  surplusCreditAppliedEur: number;
  virtualBatteryFeeEur: number;
  annualNetBaseEur: number;
  annualTotalWithTaxEur: number;
} {
  const k1 = safeNonNegative(params.kwhP1Year);
  const k2 = safeNonNegative(params.kwhP2Year);
  const k3 = safeNonNegative(params.kwhP3Year);
  const k4 = safeNonNegative(params.kwhP4Year);
  const k5 = safeNonNegative(params.kwhP5Year);
  const k6 = safeNonNegative(params.kwhP6Year);

  const p1 = safeNonNegative(params.powerP1Kw);
  const p2 = safeNonNegative(params.powerP2Kw);
  const p3 = safeNonNegative(params.powerP3Kw);
  const p4 = safeNonNegative(params.powerP4Kw);
  const p5 = safeNonNegative(params.powerP5Kw);
  const p6 = safeNonNegative(params.powerP6Kw);

  const energyCost =
    k1 * safeNonNegative(tariff.priceP1) +
    k2 * safeNonNegative(tariff.priceP2) +
    k3 * safeNonNegative(tariff.priceP3) +
    (tariff.vertical === 'luz_30td'
      ? k4 * safeNonNegative(tariff.priceP4 ?? tariff.priceP3) +
        k5 * safeNonNegative(tariff.priceP5 ?? tariff.priceP3) +
        k6 * safeNonNegative(tariff.priceP6 ?? tariff.priceP3)
      : 0);

  const powerCost =
    p1 * safeNonNegative(tariff.powerP1Year) +
    p2 * safeNonNegative(tariff.powerP2Year) +
    (tariff.vertical === 'luz_30td'
      ? p3 * safeNonNegative(tariff.powerP3Year ?? 0) +
        p4 * safeNonNegative(tariff.powerP4Year ?? 0) +
        p5 * safeNonNegative(tariff.powerP5Year ?? 0) +
        p6 * safeNonNegative(tariff.powerP6Year ?? 0)
      : 0);

  const rawSurplusCredit =
    safeNonNegative(params.surplusKwhYear) * safeNonNegative(tariff.surplusPrice);

  // RD 244/2019: la compensación simplificada nunca puede dejar negativo el término de energía.
  // Solo una Batería Virtual (con su cuota mensual asociada) permite compensar excedente restante contra potencia/base.
  const simplifiedCredit = Math.min(energyCost, rawSurplusCredit);
  const remainingSurplus = Math.max(0, rawSurplusCredit - simplifiedCredit);
  const virtualBatteryExtraCredit = tariff.virtualBattery ? Math.min(powerCost, remainingSurplus) : 0;
  const virtualBatteryFee = tariff.virtualBattery ? safeNonNegative(tariff.virtualBatteryMonthlyFeeEur) * 12 : 0;

  const billableEnergy = Math.max(0, energyCost - simplifiedCredit);
  const billablePower = Math.max(0, powerCost - virtualBatteryExtraCredit);
  const subtotalWithIee = (billableEnergy + billablePower) * (1 + params.taxInfo.ieeRate);
  const annualNetBase = subtotalWithIee + METER_RENTAL_EUR_MONTH * 12 + virtualBatteryFee;
  const vatRate = getTaxRateForElectricity(params.taxInfo, params.isBusiness);
  const annualTotal = annualNetBase * (1 + vatRate);

  return {
    energyCostEur: Number(energyCost.toFixed(2)),
    powerCostEur: Number(powerCost.toFixed(2)),
    surplusCreditAppliedEur: Number((simplifiedCredit + virtualBatteryExtraCredit).toFixed(2)),
    virtualBatteryFeeEur: Number(virtualBatteryFee.toFixed(2)),
    annualNetBaseEur: Number(annualNetBase.toFixed(2)),
    annualTotalWithTaxEur: Number(annualTotal.toFixed(2)),
  };
}

export function estimateElectricityAnnualEur(
  tariff: ElectricityTariff,
  params: {
    powerP1Kw: number;
    powerP2Kw: number;
    powerP3Kw?: number;
    powerP4Kw?: number;
    powerP5Kw?: number;
    powerP6Kw?: number;
    kwhP1Year: number;
    kwhP2Year: number;
    kwhP3Year: number;
    kwhP4Year?: number;
    kwhP5Year?: number;
    kwhP6Year?: number;
    surplusKwhYear?: number;
    taxInfo: PostalTaxInfo;
    isBusiness: boolean;
  }
): number {
  return estimateElectricityAnnualBreakdown(tariff, params).annualTotalWithTaxEur;
}

export function estimateGasAnnualBreakdown(
  tariff: GasTariff,
  kwhYear: number,
  taxInfo: PostalTaxInfo
): { annualNetBaseEur: number; annualTotalWithTaxEur: number } {
  const safeKwh = safeNonNegative(kwhYear);
  const hydrocarbonTax = safeKwh * GAS_HYDROCARBON_TAX_EUR_KWH;
  const base =
    safeNonNegative(tariff.fixedEurMonth) * 12 +
    safeKwh * safeNonNegative(tariff.energyEurKwh) +
    hydrocarbonTax +
    GAS_METER_RENTAL_EUR_MONTH * 12;
  return {
    annualNetBaseEur: Number(base.toFixed(2)),
    annualTotalWithTaxEur: Number((base * (1 + taxInfo.gasTaxRate)).toFixed(2)),
  };
}

export function estimateGasAnnualEur(
  tariff: GasTariff,
  kwhYear: number,
  taxInfo: PostalTaxInfo
): number {
  return estimateGasAnnualBreakdown(tariff, kwhYear, taxInfo).annualTotalWithTaxEur;
}

/**
 * Calcula el coste REAL a 12 meses y TCO a 24 meses de un paquete de telecomunicaciones
 * (meses promocionales + meses post-promoción + cuota de instalación/alta, ajustado a fiscalidad regional).
 */
export function estimateTelecomReal12MonthsEur(
  tariff: TelecomTariff,
  taxInfo: PostalTaxInfo
): {
  annualNetBaseEur: number;
  annualTotalWithTax: number;
  realMonthlyWithTax: number;
  year2AnnualWithTax: number;
  tco24MonthsWithTax: number;
} {
  const pMonths = Math.max(0, Math.min(12, safeNonNegative(tariff.promoMonths)));
  const stdMonths = 12 - pMonths;
  const isBaseSinImpuestos = tariff.priceBasis === 'sin_impuestos';

  const rawYear1 =
    pMonths * safeNonNegative(tariff.promoPriceEurMonth) +
    stdMonths * safeNonNegative(tariff.standardPriceEurMonth) +
    safeNonNegative(tariff.routerOrInstallFee);
  const rawYear2 = safeNonNegative(tariff.standardPriceEurMonth) * 12;

  const year1Net = isBaseSinImpuestos ? rawYear1 : rawYear1 / 1.21;
  const year2Net = isBaseSinImpuestos ? rawYear2 : rawYear2 / 1.21;

  const annual = year1Net * (1 + taxInfo.telecomTaxRate);
  const year2 = year2Net * (1 + taxInfo.telecomTaxRate);

  return {
    annualNetBaseEur: Number(year1Net.toFixed(2)),
    annualTotalWithTax: Number(annual.toFixed(2)),
    realMonthlyWithTax: Number((annual / 12).toFixed(2)),
    year2AnnualWithTax: Number(year2.toFixed(2)),
    tco24MonthsWithTax: Number((annual + year2).toFixed(2)),
  };
}

export function computeBundleVsFreeCombo(
  tariffs: AnyTariff[],
  params: {
    postalCode: string;
    kwhYear: number;
    powerKw: number;
    fiberMbps: number;
    mobileLines: number;
  }
): ComboComparisonResult {
  const taxInfo = resolvePostalTaxInfo(params.postalCode);
  const safeKwh = safeNonNegative(params.kwhYear);
  const safePower = safeNonNegative(params.powerKw);
  const safeFiber = safeNonNegative(params.fiberMbps);
  const safeLines = Math.max(1, Math.round(safeNonNegative(params.mobileLines, 1)));

  const elTariffs = tariffs.filter(
    (t): t is ElectricityTariff =>
      t.vertical === 'luz_20td' &&
      isTariffActiveAndVerified(t) &&
      t.regionsAvailable.includes(taxInfo.regime)
  );
  const telTariffs = tariffs.filter(
    (t): t is TelecomTariff =>
      t.vertical === 'teleco' &&
      t.segment === 'hogar' &&
      isTariffActiveAndVerified(t) &&
      t.regionsAvailable.includes(taxInfo.regime) &&
      t.fiberMbps >= safeFiber &&
      t.mobileLines >= safeLines
  );

  if (elTariffs.length === 0 || telTariffs.length === 0) {
    const reasons: string[] = [];
    if (elTariffs.length === 0) {
      reasons.push(`Sin tarifas eléctricas 2.0TD verificadas disponibles para ${taxInfo.province} (${taxInfo.regime}).`);
    }
    if (telTariffs.length === 0) {
      reasons.push(
        `Sin ofertas hogar verificadas en ${taxInfo.province} que cubran ≥${safeFiber} Mb y ≥${safeLines} líneas móviles.`
      );
    }
    return {
      compatible: false,
      incompatibilityReason: reasons.join(' '),
      annualDifferenceEur: 0,
    };
  }

  const kwhP1 = safeKwh * 0.28;
  const kwhP2 = safeKwh * 0.26;
  const kwhP3 = safeKwh * 0.46;

  const rankedEl = [...elTariffs]
    .map((t) => ({
      t,
      annual: estimateElectricityAnnualEur(t, {
        powerP1Kw: safePower,
        powerP2Kw: safePower,
        kwhP1Year: kwhP1,
        kwhP2Year: kwhP2,
        kwhP3Year: kwhP3,
        taxInfo,
        isBusiness: false,
      }),
    }))
    .sort((a, b) => a.annual - b.annual);

  const rankedTel = [...telTariffs]
    .map((t) => ({
      t,
      cost: estimateTelecomReal12MonthsEur(t, taxInfo),
    }))
    .sort((a, b) => a.cost.annualTotalWithTax - b.cost.annualTotalWithTax);

  const bestFreeEl = rankedEl[0];
  const bestFreeTel = rankedTel[0];

  // Buscar packs convergentes reales del mismo grupo SIN doble conteo del descuento cruzado
  const candidates: NonNullable<ComboComparisonResult['convergent']>[] = [];
  for (const el of elTariffs) {
    if (!el.crossBundleProviderId) continue;
    const matchTel = telTariffs.find((t) => t.crossBundleGroup === el.crossBundleProviderId);
    if (!matchTel) continue;
    const elAnnual = estimateElectricityAnnualEur(el, {
      powerP1Kw: safePower,
      powerP2Kw: safePower,
      kwhP1Year: kwhP1,
      kwhP2Year: kwhP2,
      kwhP3Year: kwhP3,
      taxInfo,
      isBusiness: false,
    });
    const telCost = estimateTelecomReal12MonthsEur(matchTel, taxInfo).annualTotalWithTax;
    // El descuento convergente es único por paquete (evita sumar el mismo descuento en luz y en teleco)
    const monthlyBundleDiscount = Math.max(
      safeNonNegative(el.crossDiscountTelecoEurMonth),
      safeNonNegative(matchTel.crossDiscountEnergyEurMonth)
    );
    const discountAnnual = Number((monthlyBundleDiscount * 12).toFixed(2));
    const total = Math.max(0, Number((elAnnual + telCost - discountAnnual).toFixed(2)));
    candidates.push({
      groupName: el.crossBundleProviderId === 'pepephone' ? 'Grupo Pepephone + Pepeenergy' : `Pack Convergente ${el.provider}`,
      energyProvider: el.provider,
      energyTariff: el.name,
      energyAnnualEur: elAnnual,
      telecomProvider: matchTel.provider,
      telecomTariff: matchTel.name,
      telecomAnnualEur: telCost,
      bundleDiscountAnnualEur: discountAnnual,
      totalAnnualEur: total,
      totalMonthlyEur: Number((total / 12).toFixed(2)),
    });
  }

  candidates.sort((a, b) => a.totalAnnualEur - b.totalAnnualEur);
  const freeTotal = Number((bestFreeEl.annual + bestFreeTel.cost.annualTotalWithTax).toFixed(2));
  const freeCombo = {
    energyProvider: bestFreeEl.t.provider,
    energyTariff: bestFreeEl.t.name,
    energyAnnualEur: bestFreeEl.annual,
    telecomProvider: bestFreeTel.t.provider,
    telecomTariff: bestFreeTel.t.name,
    telecomAnnualEur: bestFreeTel.cost.annualTotalWithTax,
    totalAnnualEur: freeTotal,
    totalMonthlyEur: Number((freeTotal / 12).toFixed(2)),
  };

  if (candidates.length === 0) {
    return {
      compatible: true,
      incompatibilityReason: `No hay pack convergente luz+fibra compatible con tus requisitos en ${taxInfo.province}; solo se muestra el combo libre equivalente.`,
      freeCombo,
      winner: 'libre',
      annualDifferenceEur: 0,
    };
  }

  const convergent = candidates[0];
  const diff = Number(Math.abs(convergent.totalAnnualEur - freeTotal).toFixed(2));

  return {
    compatible: true,
    convergent,
    freeCombo,
    winner: convergent.totalAnnualEur < freeTotal ? 'convergente' : 'libre',
    annualDifferenceEur: diff,
  };
}

export function runForensicAudit(
  input: AuditInput,
  catalog: AnyTariff[],
  honestyThreshold = BRAND_CONFIG.defaults.honestyThresholdEurYear,
  enterpriseTelecomCatalog: EnterpriseTelecomOption[] = INITIAL_ENTERPRISE_TELECOM_CATALOG
): AuditResult {
  const taxInfo = resolvePostalTaxInfo(input.postalCode);
  const safeBillingDays =
    typeof input.billingDays === 'number' && Number.isFinite(input.billingDays) && input.billingDays >= 1
      ? Math.max(1, Math.min(366, input.billingDays))
      : 30;
  const annualFactor = 365 / safeBillingDays;

  const hasValidCurrentTotal =
    typeof input.currentTotalEurPeriod === 'number' &&
    Number.isFinite(input.currentTotalEurPeriod) &&
    input.currentTotalEurPeriod > 0;

  const normalizedAnnualCurrentEur = hasValidCurrentTotal
    ? Number((input.currentTotalEurPeriod * annualFactor).toFixed(2))
    : 0;
  const normalizedMonthlyCurrentEur = hasValidCurrentTotal
    ? Number((normalizedAnnualCurrentEur / 12).toFixed(2))
    : 0;

  const findings: AuditFinding[] = [];
  let powerOptimizationSavingEur = 0;
  let vampireAnnualCostEur = 0;
  let reactiveAnnualPenaltyEur = 0;
  let b2bTelecomEvaluations: EnterpriseTelecomEvaluation[] | undefined;

  // Advertencias de extracción / calidad de datos
  if (input.extractionWarnings && input.extractionWarnings.length > 0) {
    findings.push({
      id: 'extraction-warnings',
      severity: 'warning',
      title: 'Revisar datos extraídos antes de tomar decisiones',
      description: input.extractionWarnings.join(' '),
      estimatedAnnualImpactEur: 0,
    });
  }

  if (input.isCreditNote || (Number.isFinite(input.currentTotalEurPeriod) && input.currentTotalEurPeriod < 0)) {
    findings.push({
      id: 'credit-note-detected',
      severity: 'warning',
      title: 'Factura rectificativa / abono detectado',
      description:
        'Un documento con importe negativo o abono no representa el coste recurrente del suministro y no puede anualizarse para calcular ahorro.',
      estimatedAnnualImpactEur: 0,
    });
  }

  if (input.source === 'datadis_csv' && input.hourlyRecordsCount) {
    const k1 = safeNonNegative(input.kwhP1);
    const k2 = safeNonNegative(input.kwhP2);
    const k3 = safeNonNegative(input.kwhP3);
    const totalKwh = k1 + k2 + k3;
    const p1Pct = totalKwh > 0 ? Math.round((k1 / totalKwh) * 100) : 0;
    const p2Pct = totalKwh > 0 ? Math.round((k2 / totalKwh) * 100) : 0;
    const p3Pct = totalKwh > 0 ? Math.max(0, 100 - p1Pct - p2Pct) : 0;
    const maxHourly = input.curveDiagnostics?.maxHourlyKwhObserved ?? 0;
    findings.push({
      id: 'datadis-hourly-precision',
      severity: 'ok',
      title: `Curva real procesada: ${input.hourlyRecordsCount.toLocaleString('es-ES')} lecturas horarias`,
      description: `Reparto 2.0TD calculado: Punta ${p1Pct}% · Llano ${p2Pct}% · Valle ${p3Pct}%. Consumo máximo en una hora: ${maxHourly.toFixed(2)} kWh/h (referencia orientativa; no sustituye al maxímetro cuartohorario).`,
      estimatedAnnualImpactEur: 0,
    });
  }

  // 1) Detector de Servicios Vampiro (solo si tienen importe real confirmado > 0)
  if (typeof input.vampireMonthlyEur === 'number' && Number.isFinite(input.vampireMonthlyEur) && input.vampireMonthlyEur > 0) {
    vampireAnnualCostEur = Number((input.vampireMonthlyEur * 12).toFixed(2));
    findings.push({
      id: 'vampire-service',
      severity: 'critical',
      title: `Servicio adicional detectado: ${input.vampireServiceName || 'Mantenimiento / Seguro accesorio'}`,
      description: `Importe declarado de ${input.vampireMonthlyEur.toFixed(2)} €/mes por un servicio adicional opcional. Verifica si realmente lo necesitas o puedes darlo de baja sin penalización.`,
      estimatedAnnualImpactEur: vampireAnnualCostEur,
    });
  }

  // 2) Escudo Bono Social
  if (input.hasBonoSocial) {
    findings.push({
      id: 'bono-social-shield',
      severity: 'ok',
      title: 'Escudo Bono Social activado',
      description: 'Detectamos descuento social oficial en tu factura. Salir del PVPC te haría perder la ayuda del Gobierno. Nuestra recomendación honesta es NO cambiar de compañía.',
      estimatedAnnualImpactEur: 0,
    });
  }

  const missingRequired = input.missingRequiredFields ?? [];
  const isB2bTelecomWithSpend =
    input.supplyType === 'teleco' &&
    input.segment === 'empresa' &&
    Boolean(input.b2bTelecomProfile);

  const blockedByMissingConfirmation =
    Boolean(input.isCreditNote) ||
    (!isB2bTelecomWithSpend && !hasValidCurrentTotal) ||
    Boolean(input.requiresUserConfirmation) ||
    missingRequired.length > 0;

  let recommendations: AuditRecommendation[] = [];
  let requiresTechnicalReview = false;
  let technicalReviewReason = '';

  if (input.supplyType === 'luz_20td' || input.supplyType === 'luz_30td') {
    const isBusiness = input.supplyType === 'luz_30td' || input.segment === 'empresa';
    const hasPowerP1 = typeof input.powerP1Kw === 'number' && Number.isFinite(input.powerP1Kw) && input.powerP1Kw >= 0;
    const powerP1 = hasPowerP1 ? input.powerP1Kw! : 0;
    const powerP2 =
      typeof input.powerP2Kw === 'number' && Number.isFinite(input.powerP2Kw) && input.powerP2Kw >= 0
        ? input.powerP2Kw
        : powerP1;

    // Preservar ceros reales (0 kWh en vivienda vacía NO se sustituye por 90/80/120)
    const kwhP1Y = safeNonNegative(input.kwhP1) * annualFactor;
    const kwhP2Y = safeNonNegative(input.kwhP2) * annualFactor;
    const kwhP3Y = safeNonNegative(input.kwhP3) * annualFactor;
    const kwhP4Y = safeNonNegative(input.kwhP4) * annualFactor;
    const kwhP5Y = safeNonNegative(input.kwhP5) * annualFactor;
    const kwhP6Y = safeNonNegative(input.kwhP6) * annualFactor;
    const surplusY = safeNonNegative(input.surplusKwh) * annualFactor;

    // Optimización de potencia 2.0TD: SOLO con lectura real de maxímetro confirmada
    if (
      input.supplyType === 'luz_20td' &&
      !input.hasBonoSocial &&
      input.hasMeasuredMaximeter === true &&
      typeof input.powerPeakMeasuredKw === 'number' &&
      Number.isFinite(input.powerPeakMeasuredKw) &&
      input.powerPeakMeasuredKw > 0 &&
      powerP1 > 0
    ) {
      const peakMeasured = input.powerPeakMeasuredKw;
      if (powerP1 - peakMeasured >= 1.1 && powerP1 >= 4.6) {
        const targetPower = Math.max(3.45, Math.ceil((peakMeasured * 1.1) * 10) / 10);
        const excessKw = Math.min(2.3, Number(Math.max(0, powerP1 - targetPower).toFixed(2)));
        if (excessKw >= 0.8) {
          const vatRate = getTaxRateForElectricity(taxInfo, isBusiness);
          powerOptimizationSavingEur = Number(
            (excessKw * 34 * (1 + taxInfo.ieeRate) * (1 + vatRate)).toFixed(2)
          );
          findings.push({
            id: 'overpower-20td',
            severity: 'warning',
            title: `Sobrepotencia medida por maxímetro (${powerP1} kW contratados vs ${peakMeasured.toFixed(2)} kW pico real)`,
            description: `Con margen de seguridad del 10%, ajustar ~${excessKw.toFixed(1)} kW en P1 podría ahorrar ~${powerOptimizationSavingEur.toFixed(0)} €/año adicionales (no sumados a la comparativa de tarifa para evitar doble cómputo). Verifica el histórico de 12 meses de tu distribuidora antes de bajar potencia.`,
            estimatedAnnualImpactEur: powerOptimizationSavingEur,
          });
        }
      }
    }

    // Penalizaciones y validación 6 periodos en 3.0TD
    if (input.supplyType === 'luz_30td') {
      if (typeof input.reactivePenaltyEur === 'number' && Number.isFinite(input.reactivePenaltyEur) && input.reactivePenaltyEur > 0) {
        reactiveAnnualPenaltyEur = Number((input.reactivePenaltyEur * annualFactor).toFixed(2));
        findings.push({
          id: 'reactive-penalty',
          severity: 'critical',
          title: 'Penalización por energía reactiva (kVArh)',
          description: `Pagas ~${input.reactivePenaltyEur.toFixed(2)} €/factura en reactiva (~${reactiveAnnualPenaltyEur.toFixed(0)} €/año). Instalar o revisar una batería de condensadores requiere estudio técnico eléctrico.`,
          estimatedAnnualImpactEur: reactiveAnnualPenaltyEur,
        });
      }
      if (typeof input.excessPowerPenaltyEur === 'number' && Number.isFinite(input.excessPowerPenaltyEur) && input.excessPowerPenaltyEur > 0) {
        const excessAnnual = Number((input.excessPowerPenaltyEur * annualFactor).toFixed(2));
        powerOptimizationSavingEur += excessAnnual;
        findings.push({
          id: 'maximetro-excess',
          severity: 'warning',
          title: 'Excesos de potencia por maxímetro',
          description: `Se han detectado recargos de potencia de ${input.excessPowerPenaltyEur.toFixed(2)} €/factura. Optimizar los 6 periodos de potencia (P1–P6) exige revisar la curva cuartohoraria de 12 meses.`,
          estimatedAnnualImpactEur: excessAnnual,
        });
      }

      const hasSixPeriodEnergy =
        input.kwhP4 !== undefined && input.kwhP5 !== undefined && input.kwhP6 !== undefined;
      const hasSixPeriodPower =
        input.powerP3Kw !== undefined &&
        input.powerP4Kw !== undefined &&
        input.powerP5Kw !== undefined &&
        input.powerP6Kw !== undefined;

      if (!hasSixPeriodEnergy || !hasSixPeriodPower) {
        requiresTechnicalReview = true;
        technicalReviewReason =
          'Los suministros 3.0TD (>15 kW) facturan 6 periodos de energía y 6 de potencia (P1–P6) además de reactiva y excesos cuartohorarios. Completa los 6 periodos o solicita estudio técnico personalizado antes de recomendar un cambio.';
        findings.push({
          id: '30td-requires-6-periods',
          severity: 'warning',
          title: 'Tarifa 3.0TD incompleta: faltan los 6 periodos (P1–P6)',
          description: technicalReviewReason,
          estimatedAnnualImpactEur: 0,
        });
      }
    }

    if (!requiresTechnicalReview && !blockedByMissingConfirmation && hasPowerP1) {
      const eligible = catalog.filter(
        (t): t is ElectricityTariff =>
          (t.vertical === 'luz_20td' || t.vertical === 'luz_30td') &&
          t.vertical === input.supplyType &&
          isTariffActiveAndVerified(t) &&
          t.regionsAvailable.includes(taxInfo.regime as FiscalRegime)
      );

      recommendations = eligible
        .map((t) => {
          const breakdown = estimateElectricityAnnualBreakdown(t, {
            powerP1Kw: powerP1,
            powerP2Kw: powerP2,
            powerP3Kw: input.powerP3Kw,
            powerP4Kw: input.powerP4Kw,
            powerP5Kw: input.powerP5Kw,
            powerP6Kw: input.powerP6Kw,
            kwhP1Year: kwhP1Y,
            kwhP2Year: kwhP2Y,
            kwhP3Year: kwhP3Y,
            kwhP4Year: kwhP4Y,
            kwhP5Year: kwhP5Y,
            kwhP6Year: kwhP6Y,
            surplusKwhYear: surplusY,
            taxInfo,
            isBusiness,
          });
          const ann = breakdown.annualTotalWithTaxEur;
          const saving = Number((normalizedAnnualCurrentEur - ann).toFixed(2));
          return {
            tariffId: t.id,
            provider: t.provider,
            name: t.name,
            estimatedAnnualCostEur: ann,
            estimatedAnnualNetCostEur: breakdown.annualNetBaseEur,
            estimated24MonthsCostEur: Number((ann * 2).toFixed(2)),
            estimatedMonthlyCostEur: Number((ann / 12).toFixed(2)),
            estimatedAnnualSavingEur: saving,
            isReferenceNoCommission: t.isReferenceNoCommission,
            estimatedChannelCommissionEur: t.estimatedChannelCommissionEur ?? 0,
            clawbackMonths: t.clawbackMonths ?? 0,
            permanenceMonths: t.permanenceMonths,
            verificationStatus: t.verificationStatus,
            verifiedAt: t.verifiedAt,
            badge: t.virtualBattery
              ? 'Placas Solares + BV'
              : t.isReferenceNoCommission
                ? 'Referencia Oficial'
                : t.permanenceMonths === 0
                  ? 'Sin Permanencia'
                  : 'Tarifa 12m',
          };
        })
        .sort((a, b) => a.estimatedAnnualCostEur - b.estimatedAnnualCostEur)
        .slice(0, 5);
    }
  } else if (input.supplyType === 'gas') {
    const toll = input.gasToll || 'RL.2';
    const kwhYear = safeNonNegative(input.gasKwhPeriod) * annualFactor;

    if (!taxInfo.hasCanalizedGas) {
      requiresTechnicalReview = true;
      technicalReviewReason = `No existe red general de gas natural canalizado compatible en ${taxInfo.province} (${taxInfo.regime}). No se muestran tarifas de gas canalizado para evitar comparativas erróneas.`;
      findings.push({
        id: 'gas-region-note',
        severity: 'warning',
        title: `Sin cobertura estándar de gas canalizado en ${taxInfo.province}`,
        description: technicalReviewReason,
        estimatedAnnualImpactEur: 0,
      });
    } else if (!blockedByMissingConfirmation) {
      const eligibleGas = catalog.filter(
        (t): t is GasTariff =>
          t.vertical === 'gas' &&
          t.accessToll === toll &&
          isTariffActiveAndVerified(t) &&
          (!t.regionsAvailable || t.regionsAvailable.includes(taxInfo.regime))
      );

      if (eligibleGas.length === 0) {
        findings.push({
          id: 'gas-no-matching-toll',
          severity: 'warning',
          title: `Sin tarifas verificadas para peaje ${toll} en ${taxInfo.province}`,
          description: `No hay tarifas vigentes de gas para el peaje ${toll} en el catálogo verificado.`,
          estimatedAnnualImpactEur: 0,
        });
      }

      recommendations = eligibleGas
        .map((t) => {
          const breakdown = estimateGasAnnualBreakdown(t, kwhYear, taxInfo);
          const ann = breakdown.annualTotalWithTaxEur;
          const saving = Number((normalizedAnnualCurrentEur - ann).toFixed(2));
          return {
            tariffId: t.id,
            provider: t.provider,
            name: `${t.name} (${t.accessToll})`,
            estimatedAnnualCostEur: ann,
            estimatedAnnualNetCostEur: breakdown.annualNetBaseEur,
            estimated24MonthsCostEur: Number((ann * 2).toFixed(2)),
            estimatedMonthlyCostEur: Number((ann / 12).toFixed(2)),
            estimatedAnnualSavingEur: saving,
            isReferenceNoCommission: t.isReferenceNoCommission,
            estimatedChannelCommissionEur: t.estimatedChannelCommissionEur ?? 0,
            clawbackMonths: t.clawbackMonths ?? 0,
            permanenceMonths: t.permanenceMonths,
            verificationStatus: t.verificationStatus,
            verifiedAt: t.verifiedAt,
            badge: t.isReferenceNoCommission ? 'TUR Referencia Sin Comisión' : 'Precio Fijo 12m',
          };
        })
        .sort((a, b) => a.estimatedAnnualCostEur - b.estimatedAnnualCostEur)
        .slice(0, 5);
    }
  } else {
    // Telefonía
    const requestedLines = safeNonNegative(input.currentMobileLines, 1);
    const orphanCount = safeNonNegative(input.orphanLinesCount, 0);
    const minLines = Math.max(1, Math.round(requestedLines - orphanCount));
    const minFiberMbps = safeNonNegative(input.currentFiberMbps, 0);

    if (orphanCount > 0 && typeof input.orphanLineMonthlyEur === 'number' && input.orphanLineMonthlyEur > 0) {
      const orphanAnnual = Number((orphanCount * input.orphanLineMonthlyEur * 12).toFixed(2));
      vampireAnnualCostEur += orphanAnnual;
      findings.push({
        id: 'orphan-lines',
        severity: 'critical',
        title: `${orphanCount} línea adicional sin uso detectada`,
        description: `Consolidar líneas móviles secundarias infrautilizadas libera ${orphanAnnual.toFixed(0)} €/año.`,
        estimatedAnnualImpactEur: orphanAnnual,
      });
    }

    if (
      typeof input.currentPostPromoPrice === 'number' &&
      typeof input.currentPromoPrice === 'number' &&
      input.currentPostPromoPrice > input.currentPromoPrice
    ) {
      const jump = (input.currentPostPromoPrice - input.currentPromoPrice) * 12;
      findings.push({
        id: 'post-promo-trap',
        severity: 'warning',
        title: 'Sobrecoste por fin de promoción',
        description: `Has pasado de ${input.currentPromoPrice.toFixed(2)} €/mes a ${input.currentPostPromoPrice.toFixed(2)} €/mes (+${jump.toFixed(0)} €/año respecto a la cuota promocional).`,
        estimatedAnnualImpactEur: Number(jump.toFixed(2)),
      });
    }

    if (isB2bTelecomWithSpend && input.b2bTelecomProfile) {
      const profile = {
        ...input.b2bTelecomProfile,
        postalCode: input.postalCode,
        currentMonthlySpendWithTaxEur:
          input.b2bTelecomProfile.currentMonthlySpendWithTaxEur ??
          (hasValidCurrentTotal ? normalizedMonthlyCurrentEur : undefined),
      };
      b2bTelecomEvaluations = evaluateEnterpriseTelecom(enterpriseTelecomCatalog, profile);
      const exactFull = b2bTelecomEvaluations.filter((e) => e.canComputeExactCost && e.meetsAllRequirements);
      const pendingList = b2bTelecomEvaluations.filter((e) => !e.canComputeExactCost);

      if (profile.needsFixedIpOrBackup) {
        findings.push({
          id: 'b2b-fixed-ip-quote',
          severity: 'warning',
          title: 'IP fija / backup 4G-5G requieren cotización privada de operador',
          description:
            'Las tarifas públicas verificadas básicas no incluyen SLA empresarial, IP fija estática ni backup 4G/5G automático. Las alternativas corporativas aparecen marcadas como presupuesto pendiente.',
          estimatedAnnualImpactEur: 0,
        });
      }

      if (profile.needsCentralitaVoip || profile.needsAiReception || profile.needsCrmAndTickets || profile.needsCallRecording) {
        findings.push({
          id: 'b2b-third-party-pbx-note',
          severity: 'ok',
          title: 'Centralita VoIP, grabación e IA de proveedores terceros comparables',
          description:
            'Las funciones de centralita virtual, recepción de llamadas por IA, transcripción y CRM se evalúan como servicios/complementos de terceros (no son una centralita ni IA propia de FacturaEscudo). Revisa el RGPD si grabas llamadas.',
          estimatedAnnualImpactEur: 0,
        });
      }

      if (pendingList.length > 0) {
        findings.push({
          id: 'b2b-pending-quotes',
          severity: 'warning',
          title: `${pendingList.length} alternativa(s) B2B pendiente(s) de cotización real`,
          description:
            'No inventamos precios ni ahorros en soluciones sin tarifario público cerrado. Completa sus importes tras recibir oferta firmada.',
          estimatedAnnualImpactEur: 0,
        });
      }

      if (exactFull.length === 0) {
        findings.push({
          id: 'b2b-no-full-verified-match',
          severity: 'warning',
          title: 'Sin tarifa pública cerrada que cubra todos los requisitos marcados',
          description:
            'Algunas soluciones solo cubren parte de las prestaciones o requieren presupuesto privado. Se muestran abajo con sus carencias explícitas sin inflar ahorros.',
          estimatedAnnualImpactEur: 0,
        });
      }

      recommendations = b2bTelecomEvaluations
        .filter((ev) => ev.canComputeExactCost && ev.totalMonthlyWithTaxEur !== null && ev.year1TotalWithTaxEur !== null)
        .slice(0, 5)
        .map((ev) => ({
          tariffId: ev.id,
          provider: ev.providersLabel,
          name: `${ev.title} (${ev.effectiveMonthlyYear1WithTaxEur!.toFixed(2)} €/m real año 1)`,
          estimatedAnnualCostEur: ev.year1TotalWithTaxEur!,
          estimatedAnnualNetCostEur:
            ev.totalNetMonthlyEur !== null
              ? Number((ev.totalNetMonthlyEur * 12 + (ev.setupNetOneTimeEur ?? 0)).toFixed(2))
              : undefined,
          estimated24MonthsCostEur:
            ev.totalMonthlyWithTaxEur !== null
              ? Number((ev.year1TotalWithTaxEur! + ev.totalMonthlyWithTaxEur * 12).toFixed(2))
              : undefined,
          estimatedMonthlyCostEur: ev.effectiveMonthlyYear1WithTaxEur!,
          estimatedAnnualSavingEur: ev.annualSavingWithTaxEur ?? 0,
          isReferenceNoCommission: ev.isReferenceNoCommission,
          estimatedChannelCommissionEur: ev.estimatedChannelCommissionEur,
          clawbackMonths: ev.clawbackMonths,
          permanenceMonths: ev.permanenceMonths,
          verificationStatus: ev.verificationStatus,
          badge:
            ev.verificationStatus === 'verificado_publico'
              ? ev.meetsAllRequirements
                ? 'Precio público verificado'
                : 'Verificado (parcial)'
              : 'Ejemplo sintético',
        }));
    } else if (!blockedByMissingConfirmation) {
      // Filtrado estricto: mismo segmento (nunca hogar para empresa), cobertura regional, líneas reales (sin recortar a 2) y velocidad mínima
      const eligibleTel = catalog.filter(
        (t): t is TelecomTariff =>
          t.vertical === 'teleco' &&
          t.segment === input.segment &&
          isTariffActiveAndVerified(t) &&
          Boolean(t.regionsAvailable?.includes(taxInfo.regime)) &&
          t.mobileLines >= minLines &&
          t.fiberMbps >= minFiberMbps
      );

      if (eligibleTel.length === 0) {
        findings.push({
          id: 'telecom-no-equivalent-match',
          severity: 'warning',
          title: `Sin oferta estándar equivalente (${input.segment}, ${minFiberMbps} Mb, ${minLines} líneas en ${taxInfo.province})`,
          description:
            'No existen paquetes estándar verificados que igualen tu segmento, cobertura, velocidad de fibra y número de líneas. Para más de 2 líneas o perfiles empresa, utiliza el configurador B2B para solicitar presupuesto real.',
          estimatedAnnualImpactEur: 0,
        });
      }

      const origin = (input.currentOperator || '').toLowerCase();
      recommendations = eligibleTel
        .filter((t) => {
          if (!t.antiOperatorOrigin || t.antiOperatorOrigin.length === 0) return true;
          return t.antiOperatorOrigin.some((op) => origin.includes(op.toLowerCase()));
        })
        .map((t) => {
          const real = estimateTelecomReal12MonthsEur(t, taxInfo);
          const saving = Number((normalizedAnnualCurrentEur - real.annualTotalWithTax).toFixed(2));
          return {
            tariffId: t.id,
            provider: t.provider,
            name: `${t.name} (${real.realMonthlyWithTax.toFixed(2)} €/mes real 12m)`,
            estimatedAnnualCostEur: real.annualTotalWithTax,
            estimatedAnnualNetCostEur: real.annualNetBaseEur,
            estimated24MonthsCostEur: real.tco24MonthsWithTax,
            estimatedMonthlyCostEur: real.realMonthlyWithTax,
            estimatedAnnualSavingEur: saving,
            isReferenceNoCommission: t.isReferenceNoCommission,
            estimatedChannelCommissionEur: t.estimatedChannelCommissionEur ?? 0,
            clawbackMonths: t.clawbackMonths ?? 0,
            permanenceMonths: t.permanenceMonths,
            verificationStatus: t.verificationStatus,
            verifiedAt: t.verifiedAt,
            badge: t.antiOperatorOrigin?.length
              ? 'Oferta Anti-Operador'
              : t.isReferenceNoCommission
                ? 'Referencia Sin Comisión'
                : t.permanenceMonths === 0
                  ? 'Sin Permanencia'
                  : `Permanencia ${t.permanenceMonths}m`,
          };
        })
        .sort((a, b) => a.estimatedAnnualCostEur - b.estimatedAnnualCostEur)
        .slice(0, 5);
    }
  }

  let bestOffer: AuditRecommendation | undefined = recommendations[0];
  if (b2bTelecomEvaluations) {
    const verifiedMatch = b2bTelecomEvaluations.find(
      (ev) =>
        ev.canComputeExactCost &&
        ev.meetsAllRequirements &&
        ev.verificationStatus === 'verificado_publico' &&
        ev.year1TotalWithTaxEur !== null &&
        ev.effectiveMonthlyYear1WithTaxEur !== null
    );
    bestOffer = verifiedMatch
      ? recommendations.find((r) => r.tariffId === verifiedMatch.id)
      : undefined;
  }

  const bestAnnualOfferEur = bestOffer ? bestOffer.estimatedAnnualCostEur : normalizedAnnualCurrentEur;
  const bestAnnualSavingEur =
    !blockedByMissingConfirmation && !requiresTechnicalReview && bestOffer
      ? Math.max(0, bestOffer.estimatedAnnualSavingEur)
      : 0;

  const appliedTaxRate =
    input.supplyType === 'teleco'
      ? taxInfo.telecomTaxRate
      : input.supplyType === 'gas'
        ? taxInfo.gasTaxRate
        : input.segment === 'empresa'
          ? taxInfo.businessElectricityTaxRate
          : taxInfo.electricityTaxRate;

  let honestAdvice: AuditResult['honestAdvice'] = 'CAMBIAR';
  let honestReason = `Hemos encontrado una alternativa equivalente con un ahorro estimado de ${bestAnnualSavingEur.toFixed(0)} €/año (${(bestAnnualSavingEur / 12).toFixed(0)} €/mes), ya aplicado ${taxInfo.taxName} ${(appliedTaxRate * 100).toFixed(0)}% en ${taxInfo.province}.`;

  if (input.hasBonoSocial) {
    honestAdvice = 'NO_CAMBIAR_BONO_SOCIAL';
    honestReason =
      'Tienes Bono Social activo. Preferimos perder una comisión antes que hacerte perder tu descuento oficial del Gobierno.';
  } else if (blockedByMissingConfirmation) {
    honestAdvice = 'REQUIERE_CONFIRMACION_DATOS';
    honestReason = input.isCreditNote
      ? 'El documento detectado es un abono o factura rectificativa. Sube una factura periódica estándar para comparar tarifas.'
      : `Faltan datos indispensables por confirmar (${missingRequired.join(', ') || 'importe / potencia / consumo'}). Completa o confirma los campos en el editor antes de aceptar cualquier cálculo de ahorro.`;
  } else if (requiresTechnicalReview) {
    honestAdvice = 'REQUIERE_REVISION_TECNICA';
    honestReason = technicalReviewReason;
  } else if (!bestOffer && b2bTelecomEvaluations) {
    honestAdvice = 'NO_CAMBIAR_YA_OPTIMO';
    honestReason =
      'No existe todavía ninguna oferta con precio público cerrado para este perfil empresarial; los resultados requieren cotización privada real antes de estimar ahorro.';
  } else if (!bestOffer) {
    honestAdvice = 'NO_CAMBIAR_YA_OPTIMO';
    honestReason =
      'No se ha encontrado ninguna oferta vigente y verificada equivalente para tu código postal y características de suministro.';
  } else if (bestAnnualSavingEur < honestyThreshold && vampireAnnualCostEur < honestyThreshold) {
    honestAdvice = 'NO_CAMBIAR_YA_OPTIMO';
    honestReason = `Tu contrato actual ya es competitivo: el ahorro máximo detectado (${bestAnnualSavingEur.toFixed(0)} €/año) no supera nuestro umbral honesto de ${honestyThreshold} €/año. No te recomendamos cambiarte hoy.`;
  } else if (findings.length === 0) {
    findings.push({
      id: 'tariff-spread',
      severity: 'warning',
      title: 'Margen de mejora en precio unitario',
      description: 'No detectamos recargos adicionales, pero tu tarifa actual está por encima de las mejores ofertas verificadas vigentes.',
      estimatedAnnualImpactEur: bestAnnualSavingEur,
    });
  }

  const sourceLabels: Record<AuditInput['source'], string> = {
    qr_cnmc: 'Datos leídos del QR oficial CNMC en tu navegador (verificados por campo).',
    pdf_upload: 'Campos extraídos del texto del PDF sin almacenamiento permanente; revisa los campos pendientes si los hubiera.',
    image_ocr: 'Imagen procesada solo mediante lectura de QR en navegador (sin OCR sintético).',
    datadis_csv: 'Curva horaria CSV procesada en tu navegador. Confirma potencia contratada, CP e importe facturado real.',
    shared_link: 'Estudio cargado desde enlace codificado en Base64 (no cifrado; sin CUPS ni teléfono).',
    sample: 'Caso sintético de demostración cargado para probar el motor de cálculo.',
    manual: 'Cálculo generado a partir de los datos introducidos manualmente.',
  };

  return {
    id: `AUD-${Date.now().toString(36).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    input,
    taxInfo,
    normalizedAnnualCurrentEur,
    normalizedMonthlyCurrentEur,
    bestAnnualOfferEur,
    bestAnnualSavingEur,
    powerOptimizationSavingEur,
    vampireAnnualCostEur,
    reactiveAnnualPenaltyEur,
    honestAdvice,
    honestReason,
    findings,
    recommendations,
    b2bTelecomEvaluations,
    extractedNotice: sourceLabels[input.source],
  };
}
