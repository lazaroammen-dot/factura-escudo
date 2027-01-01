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
  TelecomTariff,
} from '../types/domain';
import { evaluateEnterpriseTelecom } from './b2bTelecomEngine';
import { resolvePostalTaxInfo } from './spanishTaxAndGeo';

export const METER_RENTAL_EUR_MONTH = 0.81;

export function getTaxRateForElectricity(tax: PostalTaxInfo, isBusiness: boolean): number {
  return isBusiness ? tax.businessElectricityTaxRate : tax.electricityTaxRate;
}

export function estimateElectricityAnnualEur(
  tariff: ElectricityTariff,
  params: {
    powerP1Kw: number;
    powerP2Kw: number;
    kwhP1Year: number;
    kwhP2Year: number;
    kwhP3Year: number;
    surplusKwhYear?: number;
    taxInfo: PostalTaxInfo;
    isBusiness: boolean;
  }
): number {
  const energyCost =
    params.kwhP1Year * tariff.priceP1 +
    params.kwhP2Year * tariff.priceP2 +
    params.kwhP3Year * tariff.priceP3;
  const powerCost = params.powerP1Kw * tariff.powerP1Year + params.powerP2Kw * tariff.powerP2Year;
  const surplusCredit =
    params.surplusKwhYear && tariff.surplusPrice
      ? params.surplusKwhYear * tariff.surplusPrice
      : 0;
  const subtotalWithIee = Math.max(0, energyCost - surplusCredit + powerCost) * (1 + params.taxInfo.ieeRate);
  const base = subtotalWithIee + METER_RENTAL_EUR_MONTH * 12;
  const vatRate = getTaxRateForElectricity(params.taxInfo, params.isBusiness);
  return Number((base * (1 + vatRate)).toFixed(2));
}

export function estimateGasAnnualEur(
  tariff: GasTariff,
  kwhYear: number,
  taxInfo: PostalTaxInfo
): number {
  const hydrocarbonTax = kwhYear * 0.00234;
  const base = tariff.fixedEurMonth * 12 + kwhYear * tariff.energyEurKwh + hydrocarbonTax + 0.58 * 12;
  return Number((base * (1 + taxInfo.gasTaxRate)).toFixed(2));
}

/**
 * Calcula el coste REAL a 12 meses de un paquete de telecomunicaciones
 * (sumando meses promocionales + meses post-promoción + cuota de instalación/alta).
 */
export function estimateTelecomReal12MonthsEur(
  tariff: TelecomTariff,
  taxInfo: PostalTaxInfo
): { annualTotalWithTax: number; realMonthlyWithTax: number; year2AnnualWithTax: number } {
  const pMonths = Math.max(0, Math.min(12, tariff.promoMonths));
  const stdMonths = 12 - pMonths;
  // Las tarifas B2C de teleco en España suelen publicarse con IVA 21% incluido.
  // Si es Canarias/Ceuta/Melilla ajustamos proporcionalmente desde base sin IVA 21%.
  const priceAdjust = (1 + taxInfo.telecomTaxRate) / 1.21;
  const annual =
    (pMonths * tariff.promoPriceEurMonth + stdMonths * tariff.standardPriceEurMonth + tariff.routerOrInstallFee) *
    priceAdjust;
  const year2 = tariff.standardPriceEurMonth * 12 * priceAdjust;
  return {
    annualTotalWithTax: Number(annual.toFixed(2)),
    realMonthlyWithTax: Number((annual / 12).toFixed(2)),
    year2AnnualWithTax: Number(year2.toFixed(2)),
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
  const elTariffs = tariffs.filter(
    (t): t is ElectricityTariff =>
      t.vertical === 'luz_20td' && t.regionsAvailable.includes(taxInfo.regime)
  );
  const telTariffs = tariffs.filter(
    (t): t is TelecomTariff =>
      t.vertical === 'teleco' &&
      t.segment === 'hogar' &&
      t.regionsAvailable.includes(taxInfo.regime) &&
      t.fiberMbps >= params.fiberMbps &&
      t.mobileLines >= params.mobileLines
  );

  const safeTelTariffs =
    telTariffs.length > 0
      ? telTariffs
      : tariffs.filter((t): t is TelecomTariff => t.vertical === 'teleco' && t.segment === 'hogar');

  const kwhP1 = params.kwhYear * 0.28;
  const kwhP2 = params.kwhYear * 0.26;
  const kwhP3 = params.kwhYear * 0.46;

  // Mejor opción libre (sin obligación de compartir compañía)
  const rankedEl = [...elTariffs]
    .map((t) => ({
      t,
      annual: estimateElectricityAnnualEur(t, {
        powerP1Kw: params.powerKw,
        powerP2Kw: params.powerKw,
        kwhP1Year: kwhP1,
        kwhP2Year: kwhP2,
        kwhP3Year: kwhP3,
        taxInfo,
        isBusiness: false,
      }),
    }))
    .sort((a, b) => a.annual - b.annual);

  const rankedTel = [...safeTelTariffs]
    .map((t) => ({
      t,
      cost: estimateTelecomReal12MonthsEur(t, taxInfo),
    }))
    .sort((a, b) => a.cost.annualTotalWithTax - b.cost.annualTotalWithTax);

  const bestFreeEl = rankedEl[0];
  const bestFreeTel = rankedTel[0];

  // Buscar packs convergentes reales (mismo grupo: Visalia o Pepephone/Pepeenergy)
  const candidates: ComboComparisonResult['convergent'][] = [];
  for (const el of elTariffs) {
    if (!el.crossBundleProviderId) continue;
    const matchTel = safeTelTariffs.find((t) => t.crossBundleGroup === el.crossBundleProviderId);
    if (!matchTel) continue;
    const elAnnual = estimateElectricityAnnualEur(el, {
      powerP1Kw: params.powerKw,
      powerP2Kw: params.powerKw,
      kwhP1Year: kwhP1,
      kwhP2Year: kwhP2,
      kwhP3Year: kwhP3,
      taxInfo,
      isBusiness: false,
    });
    const telCost = estimateTelecomReal12MonthsEur(matchTel, taxInfo).annualTotalWithTax;
    const discountAnnual = ((el.crossDiscountTelecoEurMonth || 0) + (matchTel.crossDiscountEnergyEurMonth || 0)) * 12;
    const total = Math.max(0, Number((elAnnual + telCost - discountAnnual).toFixed(2)));
    candidates.push({
      groupName: el.crossBundleProviderId === 'pepephone' ? 'Grupo Pepephone + Pepeenergy' : 'Pack Cuota Fija Visalia',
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
  const convergent = candidates[0] || {
    groupName: 'Pack Convergente no disponible en este CP',
    energyProvider: bestFreeEl.t.provider,
    energyTariff: bestFreeEl.t.name,
    energyAnnualEur: bestFreeEl.annual,
    telecomProvider: bestFreeTel.t.provider,
    telecomTariff: bestFreeTel.t.name,
    telecomAnnualEur: bestFreeTel.cost.annualTotalWithTax,
    bundleDiscountAnnualEur: 0,
    totalAnnualEur: Number((bestFreeEl.annual + bestFreeTel.cost.annualTotalWithTax).toFixed(2)),
    totalMonthlyEur: Number(((bestFreeEl.annual + bestFreeTel.cost.annualTotalWithTax) / 12).toFixed(2)),
  };

  const freeTotal = Number((bestFreeEl.annual + bestFreeTel.cost.annualTotalWithTax).toFixed(2));
  const diff = Number(Math.abs(convergent.totalAnnualEur - freeTotal).toFixed(2));

  return {
    convergent,
    freeCombo: {
      energyProvider: bestFreeEl.t.provider,
      energyTariff: bestFreeEl.t.name,
      energyAnnualEur: bestFreeEl.annual,
      telecomProvider: bestFreeTel.t.provider,
      telecomTariff: bestFreeTel.t.name,
      telecomAnnualEur: bestFreeTel.cost.annualTotalWithTax,
      totalAnnualEur: freeTotal,
      totalMonthlyEur: Number((freeTotal / 12).toFixed(2)),
    },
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
  const annualFactor = 365 / Math.max(15, Math.min(366, input.billingDays || 30));
  const normalizedAnnualCurrentEur = Number((input.currentTotalEurPeriod * annualFactor).toFixed(2));
  const normalizedMonthlyCurrentEur = Number((normalizedAnnualCurrentEur / 12).toFixed(2));

  const findings: AuditFinding[] = [];
  let powerOptimizationSavingEur = 0;
  let vampireAnnualCostEur = 0;
  let reactiveAnnualPenaltyEur = 0;
  let b2bTelecomEvaluations: EnterpriseTelecomEvaluation[] | undefined;

  if (input.source === 'datadis_csv' && input.hourlyRecordsCount) {
    const k1 = input.kwhP1 || 0;
    const k2 = input.kwhP2 || 0;
    const k3 = input.kwhP3 || 0;
    const totalKwh = Math.max(0.1, k1 + k2 + k3);
    const p1Pct = Math.round((k1 / totalKwh) * 100);
    const p2Pct = Math.round((k2 / totalKwh) * 100);
    const p3Pct = Math.max(0, 100 - p1Pct - p2Pct);
    findings.push({
      id: 'datadis-hourly-precision',
      severity: 'ok',
      title: `Curva real procesada: ${input.hourlyRecordsCount.toLocaleString('es-ES')} lecturas horarias`,
      description: `Reparto exacto 2.0TD detectado: Punta ${p1Pct}% · Llano ${p2Pct}% · Valle ${p3Pct}%. Pico horario máximo registrado: ${(input.powerPeakMeasuredKw || 0).toFixed(2)} kW.`,
      estimatedAnnualImpactEur: 0,
    });
  }

  // 1) Detector de Servicios Vampiro
  if (input.vampireMonthlyEur && input.vampireMonthlyEur > 0) {
    vampireAnnualCostEur = Number((input.vampireMonthlyEur * 12).toFixed(2));
    findings.push({
      id: 'vampire-service',
      severity: 'critical',
      title: `Servicio «vampiro» detectado: ${input.vampireServiceName || 'Mantenimiento / Seguro accesorio'}`,
      description: `Te están facturando ${input.vampireMonthlyEur.toFixed(2)} €/mes por un servicio adicional que no es obligatorio para tener suministro ni suele cubrir averías eléctricas comunes.`,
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

  let recommendations: AuditRecommendation[] = [];

  if (input.supplyType === 'luz_20td' || input.supplyType === 'luz_30td') {
    const isBusiness = input.supplyType === 'luz_30td' || input.segment === 'empresa';
    const powerP1 = input.powerP1Kw || (isBusiness ? 20 : 4.6);
    const powerP2 = input.powerP2Kw || powerP1;
    const kwhP1Y = (input.kwhP1 || 90) * annualFactor;
    const kwhP2Y = (input.kwhP2 || 80) * annualFactor;
    const kwhP3Y = (input.kwhP3 || 120) * annualFactor;
    const surplusY = (input.surplusKwh || 0) * annualFactor;

    // Optimización de potencia 2.0TD
    if (input.supplyType === 'luz_20td' && !input.hasBonoSocial) {
      const peakMeasured = input.powerPeakMeasuredKw || (powerP1 > 4.6 ? 3.4 : powerP1 * 0.85);
      if (powerP1 - peakMeasured >= 1.1 && powerP1 >= 4.6) {
        const excessKw = Math.min(2.3, Number((powerP1 - Math.max(3.45, Math.ceil(peakMeasured * 10) / 10)).toFixed(2)));
        if (excessKw >= 0.8) {
          powerOptimizationSavingEur = Number((excessKw * 38 * 1.27).toFixed(2));
          findings.push({
            id: 'overpower-20td',
            severity: 'warning',
            title: `Sobrepotencia detectada (${powerP1} kW contratados vs ~${peakMeasured.toFixed(1)} kW pico real)`,
            description: `Bajar la potencia en torno a ${excessKw.toFixed(1)} kW en periodo P1/P2 puede recortar una cuota fija que pagas incluso estando de vacaciones.`,
            estimatedAnnualImpactEur: powerOptimizationSavingEur,
          });
        }
      }
    }

    // Penalizaciones B2B 3.0TD
    if (input.supplyType === 'luz_30td') {
      if (input.reactivePenaltyEur && input.reactivePenaltyEur > 0) {
        reactiveAnnualPenaltyEur = Number((input.reactivePenaltyEur * annualFactor).toFixed(2));
        findings.push({
          id: 'reactive-penalty',
          severity: 'critical',
          title: 'Penalización por energía reactiva (kVArh)',
          description: `Pagas ~${input.reactivePenaltyEur.toFixed(2)} €/factura en reactiva. Instalar o revisar una batería de condensadores suele amortizarse en menos de 12 meses.`,
          estimatedAnnualImpactEur: reactiveAnnualPenaltyEur,
        });
      }
      if (input.excessPowerPenaltyEur && input.excessPowerPenaltyEur > 0) {
        const excessAnnual = Number((input.excessPowerPenaltyEur * annualFactor).toFixed(2));
        powerOptimizationSavingEur += excessAnnual;
        findings.push({
          id: 'maximetro-excess',
          severity: 'warning',
          title: 'Excesos de potencia por maxímetro',
          description: `Tu demanda pico (${input.powerPeakMeasuredKw || powerP1 + 2} kW) supera la potencia contratada (${powerP1} kW). Reequilibrar los 6 tramos elimina recargos mensuales.`,
          estimatedAnnualImpactEur: excessAnnual,
        });
      }
    }

    const eligible = catalog.filter(
      (t): t is ElectricityTariff =>
        (t.vertical === 'luz_20td' || t.vertical === 'luz_30td') &&
        t.vertical === input.supplyType &&
        t.regionsAvailable.includes(taxInfo.regime as FiscalRegime)
    );

    const optimalPowerP1 =
      powerOptimizationSavingEur > 0 && input.supplyType === 'luz_20td'
        ? Math.max(3.45, powerP1 - 1.15)
        : powerP1;

    recommendations = eligible
      .map((t) => {
        const ann = estimateElectricityAnnualEur(t, {
          powerP1Kw: optimalPowerP1,
          powerP2Kw: Math.min(powerP2, optimalPowerP1),
          kwhP1Year: kwhP1Y,
          kwhP2Year: kwhP2Y,
          kwhP3Year: kwhP3Y,
          surplusKwhYear: surplusY,
          taxInfo,
          isBusiness,
        });
        const saving = Number((normalizedAnnualCurrentEur - ann).toFixed(2));
        return {
          tariffId: t.id,
          provider: t.provider,
          name: t.name,
          estimatedAnnualCostEur: ann,
          estimatedMonthlyCostEur: Number((ann / 12).toFixed(2)),
          estimatedAnnualSavingEur: saving,
          isReferenceNoCommission: t.isReferenceNoCommission,
          estimatedChannelCommissionEur: t.estimatedChannelCommissionEur,
          clawbackMonths: t.clawbackMonths,
          permanenceMonths: t.permanenceMonths,
          badge: t.virtualBattery
            ? 'Ideal Placas Solares'
            : t.isReferenceNoCommission
              ? 'Referencia Oficial'
              : t.permanenceMonths === 0
                ? 'Sin Permanencia'
                : 'Tarifa Empresa 12m',
        };
      })
      .sort((a, b) => a.estimatedAnnualCostEur - b.estimatedAnnualCostEur)
      .slice(0, 5);
  } else if (input.supplyType === 'gas') {
    const toll = input.gasToll || 'RL.2';
    const kwhYear = (input.gasKwhPeriod || 650) * annualFactor;
    if (!taxInfo.hasCanalizedGas) {
      findings.push({
        id: 'gas-region-note',
        severity: 'warning',
        title: `Disponibilidad de gas canalizado en ${taxInfo.province}`,
        description: 'En Canarias, Ceuta y Melilla la red de gas natural canalizado es limitada o inexistente. Verifica suministro por propano/eléctrico.',
        estimatedAnnualImpactEur: 0,
      });
    }
    const eligibleGas = catalog.filter((t): t is GasTariff => t.vertical === 'gas');
    recommendations = eligibleGas
      .map((t) => {
        const ann = estimateGasAnnualEur(t, kwhYear, taxInfo);
        const saving = Number((normalizedAnnualCurrentEur - ann).toFixed(2));
        return {
          tariffId: t.id,
          provider: t.provider,
          name: `${t.name} (${toll})`,
          estimatedAnnualCostEur: ann,
          estimatedMonthlyCostEur: Number((ann / 12).toFixed(2)),
          estimatedAnnualSavingEur: saving,
          isReferenceNoCommission: t.isReferenceNoCommission,
          estimatedChannelCommissionEur: t.estimatedChannelCommissionEur,
          clawbackMonths: t.clawbackMonths,
          permanenceMonths: t.permanenceMonths,
          badge: t.isReferenceNoCommission ? 'TUR Referencia Sin Comisión' : 'Precio Fijo 12m',
        };
      })
      .sort((a, b) => a.estimatedAnnualCostEur - b.estimatedAnnualCostEur)
      .slice(0, 5);
  } else {
    // Telefonía
    const minLines = Math.max(1, (input.currentMobileLines || 1) - (input.orphanLinesCount || 0));
    if (input.orphanLinesCount && input.orphanLinesCount > 0 && input.orphanLineMonthlyEur) {
      const orphanAnnual = Number((input.orphanLinesCount * input.orphanLineMonthlyEur * 12).toFixed(2));
      vampireAnnualCostEur += orphanAnnual;
      findings.push({
        id: 'orphan-lines',
        severity: 'critical',
        title: `${input.orphanLinesCount} línea adicional sin uso detectada`,
        description: `Dar de baja o consolidar líneas móviles secundarias infrautilizadas libera ${orphanAnnual.toFixed(0)} €/año inmediatos.`,
        estimatedAnnualImpactEur: orphanAnnual,
      });
    }

    if (input.currentPostPromoPrice && input.currentPromoPrice && input.currentPostPromoPrice > input.currentPromoPrice) {
      const jump = (input.currentPostPromoPrice - input.currentPromoPrice) * 12;
      findings.push({
        id: 'post-promo-trap',
        severity: 'warning',
        title: 'Sobrecoste por fin de promoción',
        description: `Has pasado de ${input.currentPromoPrice.toFixed(2)} €/mes a ${input.currentPostPromoPrice.toFixed(2)} €/mes (+${jump.toFixed(0)} €/año respecto a la cuota gancho).`,
        estimatedAnnualImpactEur: Number(jump.toFixed(2)),
      });
    }

    if (input.segment === 'empresa' && input.b2bTelecomProfile) {
      const profile = {
        ...input.b2bTelecomProfile,
        postalCode: input.postalCode,
        currentMonthlySpendWithTaxEur:
          input.b2bTelecomProfile.currentMonthlySpendWithTaxEur ?? normalizedMonthlyCurrentEur,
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
            'Las tarifas públicas verificadas de bajo coste (ej. O2) no incluyen SLA empresarial, IP fija estática ni backup 4G/5G automático. Las alternativas corporativas aparecen marcadas como presupuesto pendiente.',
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
            'No inventamos precios ni ahorros en soluciones sin tarifario público cerrado. Completa sus importes en Panel Partner → Teleco Empresas B2B tras recibir oferta firmada.',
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
          estimatedMonthlyCostEur: ev.effectiveMonthlyYear1WithTaxEur!,
          estimatedAnnualSavingEur: ev.annualSavingWithTaxEur ?? 0,
          isReferenceNoCommission: ev.isReferenceNoCommission,
          estimatedChannelCommissionEur: ev.estimatedChannelCommissionEur,
          clawbackMonths: ev.clawbackMonths,
          permanenceMonths: ev.permanenceMonths,
          badge:
            ev.verificationStatus === 'verificado_publico'
              ? ev.meetsAllRequirements
                ? 'Precio público verificado'
                : 'Verificado (parcial)'
              : 'Ejemplo sintético',
        }));
    } else {
      const eligibleTel = catalog.filter(
        (t): t is TelecomTariff =>
          t.vertical === 'teleco' &&
          t.regionsAvailable.includes(taxInfo.regime) &&
          (input.segment === 'empresa' ? true : t.segment === 'hogar') &&
          t.mobileLines >= Math.min(2, minLines)
      );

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
            estimatedMonthlyCostEur: real.realMonthlyWithTax,
            estimatedAnnualSavingEur: saving,
            isReferenceNoCommission: t.isReferenceNoCommission,
            estimatedChannelCommissionEur: t.estimatedChannelCommissionEur,
            clawbackMonths: t.clawbackMonths,
            permanenceMonths: t.permanenceMonths,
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
  const bestAnnualSavingEur = bestOffer ? Math.max(0, bestOffer.estimatedAnnualSavingEur) : 0;

  const appliedTaxRate =
    input.supplyType === 'teleco'
      ? taxInfo.telecomTaxRate
      : input.supplyType === 'gas'
        ? taxInfo.gasTaxRate
        : input.segment === 'empresa'
          ? taxInfo.businessElectricityTaxRate
          : taxInfo.electricityTaxRate;
  let honestAdvice: AuditResult['honestAdvice'] = 'CAMBIAR';
  let honestReason = `Hemos encontrado una alternativa con un ahorro estimado de ${bestAnnualSavingEur.toFixed(0)} €/año (${(bestAnnualSavingEur / 12).toFixed(0)} €/mes), ya aplicado ${taxInfo.taxName} ${(appliedTaxRate * 100).toFixed(0)}% en ${taxInfo.province}.`;

  if (input.hasBonoSocial) {
    honestAdvice = 'NO_CAMBIAR_BONO_SOCIAL';
    honestReason = 'Tienes Bono Social activo. Preferimos perder una comisión antes que hacerte perder tu descuento oficial del Gobierno.';
  } else if (!bestOffer && b2bTelecomEvaluations) {
    honestAdvice = 'NO_CAMBIAR_YA_OPTIMO';
    honestReason =
      'No existe todavía ninguna oferta con precio público cerrado para este perfil empresarial; los resultados requieren cotización privada real antes de estimar ahorro.';
  } else if (bestAnnualSavingEur < honestyThreshold && vampireAnnualCostEur < honestyThreshold) {
    honestAdvice = 'NO_CAMBIAR_YA_OPTIMO';
    honestReason = `Tu contrato actual ya es muy competitivo: el ahorro máximo detectado (${bestAnnualSavingEur.toFixed(0)} €/año) no supera nuestro umbral honesto de ${honestyThreshold} €/año. No te recomendamos cambiarte hoy.`;
  } else if (findings.length === 0) {
    findings.push({
      id: 'tariff-spread',
      severity: 'warning',
      title: 'Margen de mejora en precio unitario',
      description: 'No detectamos seguros ocultos ni recargos graves, pero tu tarifa actual está por encima de las mejores ofertas vigentes del mercado.',
      estimatedAnnualImpactEur: bestAnnualSavingEur,
    });
  }

  const sourceLabels: Record<AuditInput['source'], string> = {
    qr_cnmc: 'Datos leídos con precisión matemática del QR oficial CNMC (privacidad local en navegador).',
    pdf_upload: 'Texto y conceptos extraídos automáticamente de tu PDF de factura sin almacenar DNI ni IBAN.',
    image_ocr: 'Datos pre-leídos desde tu imagen de factura. Revisa si deseas ajustar algún valor antes de tramitar.',
    datadis_csv: 'Curva horaria oficial de contador inteligente (CSV Datadis / distribuidora) procesada localmente en tu navegador.',
    shared_link: 'Estudio técnico cargado desde un enlace compartido anónimo (sin CUPS ni datos personales).',
    sample: 'Caso real de demostración cargado en 1 clic para comprobar el motor forense.',
    manual: 'Cálculo generado a partir de tu estimación manual de consumo.',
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
