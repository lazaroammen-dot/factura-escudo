import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { INITIAL_ENTERPRISE_TELECOM_CATALOG } from '../src/data/b2bTelecomSeed';
import {
  DEFAULT_B2B_TELECOM_PRESET_1SEDE,
  DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
  evaluateEnterpriseTelecom,
} from '../src/lib/b2bTelecomEngine';
import {
  evaluatePrepaidRollover,
  SYNTHETIC_PREPAID_ROLLOVER_EXAMPLE,
} from '../src/lib/prepaidTelecomModel';
import {
  generateBlankSupplierQuoteTemplate,
  parseStructuredSupplierQuote,
} from '../src/lib/quoteTemplate';
import { EnterpriseTelecomOption } from '../src/types/domain';

describe('P1 B2B Telecom Engine Precision, Distinct Units, Limits, Prepaid Rollover & Commission Leak Checks', () => {
  test('Never treats null optional addon prices (recording, AI, CRM) as 0 EUR: marks pending instead', () => {
    const customPbx: EnterpriseTelecomOption = {
      ...INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-pbx-zadarma-estandar')!,
      id: 'b2b-pbx-null-addons',
      provider: 'PBX Sin Tarifas Addon',
      recordingAddonEurMonth: null,
      aiReceptionAddonEurMonth: null,
      crmAddonPerUserEurMonth: null,
      features: {
        ...INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-pbx-zadarma-estandar')!.features,
        callRecording: 'opcional_extra',
        aiCallReception: 'opcional_extra',
        crmAndTickets: 'opcional_extra',
      },
    };
    const conn = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-conn-o2-600')!;

    const evals = evaluateEnterpriseTelecom([conn, customPbx], {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      sitesCount: 1,
      mobileLinesCount: 3,
      extensionsCount: 3,
      geographicNumbersCount: 1,
      needsCallRecording: true,
      needsAiReception: true,
      needsCrmAndTickets: true,
      includePendingQuotes: true,
      includeSyntheticExamples: false,
    });

    const target = evals.find((e) => e.id.includes('b2b-pbx-null-addons'));
    expect(target).toBeDefined();
    expect(target!.canComputeExactCost).toBe(false);
    expect(target!.totalMonthlyWithTaxEur).toBeNull();
    expect(target!.annualSavingWithTaxEur).toBeNull();
    expect(target!.pendingQuoteReasons.some((r) => r.includes('grabación'))).toBe(true);
    expect(target!.pendingQuoteReasons.some((r) => r.includes('recepción IA'))).toBe(true);
    expect(target!.pendingQuoteReasons.some((r) => r.includes('CRM'))).toBe(true);
  });

  test('Extra geographic numbers without unit tariff are ALWAYS marked pending (even without VoIP)', () => {
    const conn = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-conn-o2-600')!;
    // O2 incluye 1 número fijo por sede y tiene extraGeographicNumberEurMonth = null
    const evals = evaluateEnterpriseTelecom([conn], {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      sitesCount: 1,
      geographicNumbersCount: 3,
      needsCentralitaVoip: false,
    });
    expect(evals.length).toBe(1);
    expect(evals[0].canComputeExactCost).toBe(false);
    expect(evals[0].pendingQuoteReasons.some((r) => r.includes('número(s) geográfico(s) adicional(es)'))).toBe(true);
  });

  test('Evaluates ALL eligible connectivity candidates (no .slice(0,2) cutoff) without commission preference', () => {
    const baseConn = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-conn-o2-1gb')!;
    const pbx = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-pbx-zadarma-microempresa')!;
    const c1: EnterpriseTelecomOption = {
      ...baseConn,
      id: 'conn-expensive-high-comm-1',
      provider: 'CaroUno',
      baseMonthlyEur: 90,
      extraMobileLineEurMonth: 15,
      estimatedChannelCommissionEur: 500,
    };
    const c2: EnterpriseTelecomOption = {
      ...baseConn,
      id: 'conn-expensive-high-comm-2',
      provider: 'CaroDos',
      baseMonthlyEur: 85,
      extraMobileLineEurMonth: 15,
      estimatedChannelCommissionEur: 450,
    };
    const c3: EnterpriseTelecomOption = {
      ...baseConn,
      id: 'conn-mid-3',
      provider: 'MedioTres',
      baseMonthlyEur: 60,
      extraMobileLineEurMonth: 10,
      estimatedChannelCommissionEur: 200,
    };
    const c4Cheapest: EnterpriseTelecomOption = {
      ...baseConn,
      id: 'conn-cheapest-zero-comm-4',
      provider: 'BaratoCuatro',
      baseMonthlyEur: 30,
      extraMobileLineEurMonth: 5,
      estimatedChannelCommissionEur: 0,
      isReferenceNoCommission: true,
    };

    const evals = evaluateEnterpriseTelecom([c1, c2, c3, c4Cheapest, pbx], {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      sitesCount: 1,
      mobileLinesCount: 4,
      extensionsCount: 4,
      geographicNumbersCount: 1,
      needsAiReception: false,
      includePendingQuotes: false,
      includeSyntheticExamples: false,
    });

    // Debe incluir los 4 stacks y poner BaratoCuatro PRIMERO
    expect(evals.length).toBe(4);
    expect(evals[0].id).toBe('conn-cheapest-zero-comm-4__b2b-pbx-zadarma-microempresa');
    expect(evals[0].tco24MonthsWithTaxEur).toBeGreaterThan(evals[0].year1TotalWithTaxEur!);
  });

  test('Enforces per-site mobile line limit (O2 max 5 lines/site: 1 main + 4 extra)', () => {
    const o2 = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-conn-o2-1gb')!;
    const ok5 = evaluateEnterpriseTelecom([o2], {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      sitesCount: 1,
      mobileLinesCount: 5,
      minFiberMbps: 600,
      minMobileGb: 50,
    });
    expect(ok5[0].meetsAllRequirements).toBe(true);

    const fail8 = evaluateEnterpriseTelecom([o2], {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      sitesCount: 1,
      mobileLinesCount: 8,
      minFiberMbps: 600,
      minMobileGb: 50,
    });
    expect(fail8[0].meetsAllRequirements).toBe(false);
    expect(fail8[0].missingCapabilities.some((m) => m.includes('límite máximo de líneas móviles por sede'))).toBe(true);
    expect(fail8[0].annualSavingWithTaxEur).toBeNull();
  });

  test('Ringover Airo Starter distinguishes annual (100 EUR) vs monthly (120 EUR) and conversations/day vs minutes/month', () => {
    const o2 = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-conn-o2-1gb')!;
    const ringover = INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-pbx-ringover-business-airo')!;

    // Sin estimatedAiConversationsPerDay -> NO convierte minutos a conversaciones; marca pendiente
    const pendingUnit = evaluateEnterpriseTelecom([o2, ringover], {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      postalCode: '28010',
      sitesCount: 1,
      mobileLinesCount: 3,
      extensionsCount: 3,
      geographicNumbersCount: 1,
      needsAiReception: true,
      estimatedAiMinutesMonth: 250,
      estimatedAiConversationsPerDay: undefined,
      billingPeriodMode: 'anual',
    });
    expect(pendingUnit[0].canComputeExactCost).toBe(false);
    expect(pendingUnit[0].pendingQuoteReasons.some((r) => r.includes('conversaciones/día'))).toBe(true);

    // Con 25 conv/día (exceso 5 conv/día × 0.39 € × 30 días = 58.50 €/mes) en modalidad anual vs mensual
    const annual = evaluateEnterpriseTelecom([o2, ringover], {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      postalCode: '28010',
      sitesCount: 1,
      mobileLinesCount: 3,
      extensionsCount: 3,
      geographicNumbersCount: 1,
      needsAiReception: true,
      estimatedAiConversationsPerDay: 25,
      billingPeriodMode: 'anual',
      noPermanenceOnly: false,
    })[0];
    expect(annual.canComputeExactCost).toBe(true);
    expect(annual.comparisonPrecision).toBe('estimacion_orientativa');
    // AI net: 100 € anual + 58.50 € exceso = 158.50 €
    expect(annual.aiAndCrmNetMonthlyEur).toBe(158.5);
    // PBX net: 3 * 49 = 147 €
    expect(annual.pbxAndExtensionsNetMonthlyEur).toBe(147);

    const monthly = evaluateEnterpriseTelecom([o2, ringover], {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      postalCode: '28010',
      sitesCount: 1,
      mobileLinesCount: 3,
      extensionsCount: 3,
      geographicNumbersCount: 1,
      needsAiReception: true,
      estimatedAiConversationsPerDay: 25,
      billingPeriodMode: 'mensual',
      noPermanenceOnly: true,
    })[0];
    expect(monthly.canComputeExactCost).toBe(true);
    // AI net mensual: 120 € + 58.50 € = 178.50 €; PBX net mensual: 3 * 69 = 207 €
    expect(monthly.aiAndCrmNetMonthlyEur).toBe(178.5);
    expect(monthly.pbxAndExtensionsNetMonthlyEur).toBe(207);
    expect(monthly.permanenceMonths).toBe(0);
  });

  test('Handles 0, negative and NaN inputs safely without inventing savings', () => {
    const res = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      sitesCount: Number.NaN,
      mobileLinesCount: -5,
      currentMonthlySpendWithTaxEur: Number.NaN,
      includePendingQuotes: false,
      includeSyntheticExamples: false,
    });
    expect(res.length).toBeGreaterThan(0);
    for (const ev of res) {
      expect(ev.annualSavingWithTaxEur).toBeNull();
    }
  });

  test('Prepaid rollover model matches exact synthetic case: cash 110 EUR, service 107 EUR, closing balance 3 EUR', () => {
    const res = evaluatePrepaidRollover(SYNTHETIC_PREPAID_ROLLOVER_EXAMPLE);
    expect(res.valid).toBe(true);
    expect(res.invariantBalanced).toBe(true);
    expect(res.isPartialComparison).toBe(false);
    expect(res.conclusiveSavingAllowed).toBe(true);

    // Mes 1: fija 40 + recarga 30 = caja 70; fija 40 + consumo 18 = servicio 58; cierre 12
    expect(res.months[0].cashOutflowEur).toBe(70);
    expect(res.months[0].serviceCostEur).toBe(58);
    expect(res.months[0].closingBalanceEur).toBe(12);

    // Mes 2: fija 40 + recarga 0 = caja 40; fija 40 + consumo 9 = servicio 49; cierre 3
    expect(res.months[1].cashOutflowEur).toBe(40);
    expect(res.months[1].serviceCostEur).toBe(49);
    expect(res.months[1].closingBalanceEur).toBe(3);

    // Totales exactos
    expect(res.totalCashOutflowEur).toBe(110);
    expect(res.totalServiceCostEur).toBe(107);
    expect(res.closingBalanceEur).toBe(3);
    expect(res.totalExpiredBalanceEur).toBe(0);
  });

  test('Prepaid rollover handles expiry, min top-up warnings, out-of-bundle surcharges, unknown terms & invalid inputs', () => {
    // Caducidad inmediata (0 meses de arrastre) + recarga por debajo de mínimo + fuera de bono
    const expiring = evaluatePrepaidRollover({
      fixedMonthlyNetEur: 40,
      balanceExpiryMonths: 0,
      minTopUpEur: 20,
      outOfBundleRatesKnown: true,
      callClassRatesKnown: true,
      months: [
        { topUpEur: 15, usageEur: 10, outOfBundleEur: 4, callClassSurchargesEur: 2 },
      ],
    });
    expect(expiring.valid).toBe(true);
    expect(expiring.totalExpiredBalanceEur).toBe(5);
    expect(expiring.closingBalanceEur).toBe(0);
    expect(expiring.totalCashOutflowEur).toBe(61); // 40 + 15 + 6
    expect(expiring.totalServiceCostEur).toBe(56); // 40 + 10 + 6
    expect(expiring.invariantBalanced).toBe(true);
    expect(expiring.months[0].warnings.some((w) => w.includes('mínimo contractual'))).toBe(true);

    // Reglas desconocidas -> comparación parcial sin ahorro concluyente
    const unknown = evaluatePrepaidRollover({
      fixedMonthlyNetEur: 40,
      balanceExpiryMonths: null,
      minTopUpEur: null,
      outOfBundleRatesKnown: false,
      callClassRatesKnown: false,
      months: [{ topUpEur: 30, usageEur: 18 }],
    });
    expect(unknown.valid).toBe(true);
    expect(unknown.isPartialComparison).toBe(true);
    expect(unknown.conclusiveSavingAllowed).toBe(false);
    expect(unknown.unknownTerms.length).toBe(4);

    // Negativos / NaN rechazados
    const invalid = evaluatePrepaidRollover({
      fixedMonthlyNetEur: -10,
      balanceExpiryMonths: 3,
      minTopUpEur: 10,
      months: [{ topUpEur: Number.NaN, usageEur: 5 }],
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);
  });

  test('Local structured supplier quote template roundtrip validates cleanly and preserves null pending fields', () => {
    const blank = generateBlankSupplierQuoteTemplate();
    const filled = {
      ...blank,
      provider: 'Operador Privado Ejemplo',
      offerName: 'Oferta Corporativa 1 Gbps',
      validUntil: '2027-09-30',
      baseMonthlyEur: 75,
      setupFeePerSiteEur: 0,
      extraMobileLineEurMonth: 9,
      recordingIncludedOrExtra: 'opcional_extra',
      recordingAddonEurMonth: null, // pendiente -> no inventar 0
    };
    const parsed = parseStructuredSupplierQuote(JSON.stringify(filled));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.option.verificationStatus).toBe('presupuesto_privado_local');
      expect(parsed.option.estimatedChannelCommissionEur).toBeUndefined();
      expect(parsed.option.recordingAddonEurMonth).toBeNull();
    }

    const bad = parseStructuredSupplierQuote('{"schemaVersion":"wrong"}');
    expect(bad.ok).toBe(false);
  });

  test('Public catalog JSON contains ZERO private commissions or clawback fields', () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'data', 'publicCatalog.v1.json'),
      'utf8'
    );
    expect(raw).not.toContain('estimatedChannelCommissionEur');
    expect(raw).not.toContain('clawbackMonths');
  });
});
