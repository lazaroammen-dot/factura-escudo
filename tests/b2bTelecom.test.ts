import { describe, expect, test } from 'bun:test';
import {
  B2B_TELECOM_SAMPLE_INVOICES,
  INITIAL_ENTERPRISE_TELECOM_CATALOG,
} from '../src/data/b2bTelecomSeed';
import { ALL_INITIAL_TARIFFS, SAMPLE_INVOICES } from '../src/data/spanishMarketSeed';
import {
  DEFAULT_B2B_TELECOM_PRESET_1SEDE,
  DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
  evaluateEnterpriseTelecom,
  toNetEur,
} from '../src/lib/b2bTelecomEngine';
import { DEMO_CNMC_QR_URL, parseCnmcQrUrl } from '../src/lib/cnmcQrParser';
import {
  generateSampleDatadisCsv,
  parseDistributorHourlyCsv,
} from '../src/lib/datadisCsvParser';
import {
  estimateTelecomReal12MonthsEur,
  runForensicAudit,
} from '../src/lib/forensicEngine';
import { decodeStudyParam, encodeStudyParam } from '../src/lib/shareableStudy';
import { resolvePostalTaxInfo } from '../src/lib/spanishTaxAndGeo';
import { EnterpriseTelecomOption, TelecomTariff } from '../src/types/domain';

describe('Telecomunicaciones Empresariales B2B', () => {
  test('Caso 1 sede / 5 líneas móviles sin VoIP ni IA (Madrid IVA 21%)', () => {
    const evals = evaluateEnterpriseTelecom(
      INITIAL_ENTERPRISE_TELECOM_CATALOG,
      DEFAULT_B2B_TELECOM_PRESET_1SEDE
    );

    const o2_600 = evals.find((e) => e.id === 'b2b-conn-o2-600');
    expect(o2_600).toBeDefined();
    expect(o2_600!.verificationStatus).toBe('verificado_publico');
    expect(o2_600!.canComputeExactCost).toBe(true);
    expect(o2_600!.meetsAllRequirements).toBe(true);
    expect(o2_600!.taxName).toBe('IVA');
    expect(o2_600!.taxRatePercent).toBe(21);
    expect(o2_600!.totalMonthlyWithTaxEur).toBe(63.0);
    expect(o2_600!.year1TotalWithTaxEur).toBe(756.0);
    expect(o2_600!.annualSavingWithTaxEur).toBe(1020.0);

    // Orden: verificado_publico equivalente antes que ejemplo_sintetico
    const first = evals[0];
    expect(first.verificationStatus).toBe('verificado_publico');
    expect(first.id).toBe('b2b-conn-o2-600');

    // Las fichas de presupuesto pendiente deben quedar al final con valores null
    const pending = evals.find((e) => e.id === 'b2b-quote-multisede-pro');
    expect(pending).toBeDefined();
    expect(pending!.canComputeExactCost).toBe(false);
    expect(pending!.totalMonthlyWithTaxEur).toBeNull();
    expect(pending!.year1TotalWithTaxEur).toBeNull();
    expect(pending!.annualSavingWithTaxEur).toBeNull();
  });

  test('Caso empresa multisede (3 sedes, 12 líneas, VoIP 12 ext., IA 250m, CRM, grabación) en Canarias IGIC 7%', () => {
    const evals = evaluateEnterpriseTelecom(
      INITIAL_ENTERPRISE_TELECOM_CATALOG,
      DEFAULT_B2B_TELECOM_PRESET_MULTISEDE
    );

    const o2ZadarmaMicro = evals.find(
      (e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-zadarma-microempresa'
    );
    expect(o2ZadarmaMicro).toBeDefined();
    expect(o2ZadarmaMicro!.meetsAllRequirements).toBe(true);
    expect(o2ZadarmaMicro!.verificationStatus).toBe('verificado_publico');
    expect(o2ZadarmaMicro!.taxName).toBe('IGIC');
    expect(o2ZadarmaMicro!.taxRatePercent).toBe(7);
    // O2 1Gb: (3*38 + 9*10)/1.21 = 204/1.21 = 168.595...
    // Zadarma Micro: 18 base + 2*2 extra ext = 22; 150 min IA * 0.07 = 10.50
    // Total neto = 201.09504... -> Año 1 IGIC 7% = 2582.06 €
    expect(o2ZadarmaMicro!.connectivityNetMonthlyEur).toBe(168.6);
    expect(o2ZadarmaMicro!.pbxAndExtensionsNetMonthlyEur).toBe(22.0);
    expect(o2ZadarmaMicro!.aiAndCrmNetMonthlyEur).toBe(10.5);
    expect(o2ZadarmaMicro!.year1TotalWithTaxEur).toBe(2582.06);
    expect(o2ZadarmaMicro!.annualSavingWithTaxEur).toBe(5697.94);

    const o2ZadarmaEmpresa = evals.find(
      (e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-zadarma-empresa'
    );
    expect(o2ZadarmaEmpresa).toBeDefined();
    expect(o2ZadarmaEmpresa!.meetsAllRequirements).toBe(true);
    // 168.59504 + 36 + 50*0.07 = 208.09504 -> Año 1 IGIC 7% = 2671.94
    expect(o2ZadarmaEmpresa!.year1TotalWithTaxEur).toBe(2671.94);

    const o2RingoverBiz = evals.find(
      (e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-ringover-business-airo'
    );
    expect(o2RingoverBiz).toBeDefined();
    expect(o2RingoverBiz!.meetsAllRequirements).toBe(true);
    // 168.59504 + 12*49 (588) + 100 Airo = 856.59504 -> Año 1 IGIC 7% = 10998.68
    expect(o2RingoverBiz!.year1TotalWithTaxEur).toBe(10998.68);
    expect(o2RingoverBiz!.annualSavingWithTaxEur).toBe(-2718.68);

    // Ringover SMART carece de IVR/colas y CRM nativo: NO debe inventar ahorro
    const o2RingoverSmart = evals.find(
      (e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-ringover-smart'
    );
    expect(o2RingoverSmart).toBeDefined();
    expect(o2RingoverSmart!.meetsAllRequirements).toBe(false);
    expect(o2RingoverSmart!.missingCapabilities.length).toBeGreaterThanOrEqual(2);
    expect(o2RingoverSmart!.annualSavingWithTaxEur).toBeNull();

    // Sin permanencia: conmuta a tarifas monthlyNoCommitmentEur con permanencia 0
    const noPermEvals = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      noPermanenceOnly: true,
    });
    const microNoPerm = noPermEvals.find(
      (e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-zadarma-microempresa'
    );
    expect(microNoPerm!.permanenceMonths).toBe(0);
    // Base mensual libre 22 € + 4 € extra ext = 26 € (en vez de 22 €)
    expect(microNoPerm!.pbxAndExtensionsNetMonthlyEur).toBe(26.0);
    const bizNoPerm = noPermEvals.find(
      (e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-ringover-business-airo'
    );
    expect(bizNoPerm!.permanenceMonths).toBe(0);
    // 12 * 69 = 828 € (en vez de 588 €)
    expect(bizNoPerm!.pbxAndExtensionsNetMonthlyEur).toBe(828.0);
  });

  test('Impuestos regionales: IVA 21% vs IGIC 7% Canarias vs IPSI 4% Ceuta/Melilla', () => {
    expect(toNetEur(63, 'iva_21_incluido')).toBeCloseTo(52.0661, 3);
    expect(toNetEur(63, 'sin_impuestos')).toBe(63);

    const madrid = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      postalCode: '28010',
    }).find((e) => e.id === 'b2b-conn-o2-600')!;

    const canarias = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      postalCode: '35001',
    }).find((e) => e.id === 'b2b-conn-o2-600')!;

    const ceuta = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      postalCode: '51001',
    }).find((e) => e.id === 'b2b-conn-o2-600')!;

    expect(madrid.taxName).toBe('IVA');
    expect(madrid.totalMonthlyWithTaxEur).toBe(63.0);

    expect(canarias.taxName).toBe('IGIC');
    expect(canarias.totalMonthlyWithTaxEur).toBe(55.71);

    expect(ceuta.taxName).toBe('IPSI');
    expect(ceuta.totalMonthlyWithTaxEur).toBe(54.15);

    // Tarifas sin impuestos (Zadarma Microempresa + O2) en Madrid vs Canarias vs Melilla
    const multMadrid = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      postalCode: '28010',
    }).find((e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-zadarma-microempresa')!;
    const multMelilla = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      postalCode: '52001',
    }).find((e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-zadarma-microempresa')!;
    const multCanarias = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
      postalCode: '38001',
    }).find((e) => e.id === 'b2b-conn-o2-1gb__b2b-pbx-zadarma-microempresa')!;

    expect(multMadrid.taxRatePercent).toBe(21);
    expect(multCanarias.taxRatePercent).toBe(7);
    expect(multMelilla.taxRatePercent).toBe(4);
    expect(multMadrid.totalMonthlyWithTaxEur!).toBeGreaterThan(multCanarias.totalMonthlyWithTaxEur!);
    expect(multCanarias.totalMonthlyWithTaxEur!).toBeGreaterThan(multMelilla.totalMonthlyWithTaxEur!);
  });

  test('Guardrails anti-ahorro inventado, campos sin cotización e higiene del catálogo', () => {
    // 1) Sin gasto actual -> annualSavingWithTaxEur === null
    const noSpend = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      currentMonthlySpendWithTaxEur: undefined,
    }).find((e) => e.id === 'b2b-conn-o2-600')!;
    expect(noSpend.annualSavingWithTaxEur).toBeNull();

    const zeroSpend = evaluateEnterpriseTelecom(INITIAL_ENTERPRISE_TELECOM_CATALOG, {
      ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
      currentMonthlySpendWithTaxEur: 0,
    }).find((e) => e.id === 'b2b-conn-o2-600')!;
    expect(zeroSpend.annualSavingWithTaxEur).toBeNull();

    // 2) Ficha con precio base null -> canComputeExactCost false y todos los importes null
    const unquotedCustom: EnterpriseTelecomOption = {
      ...INITIAL_ENTERPRISE_TELECOM_CATALOG.find((x) => x.id === 'b2b-synth-partner-pyme')!,
      id: 'b2b-test-null-base',
      baseMonthlyEur: null,
      setupFeePerSiteEur: null,
    };
    const resNull = evaluateEnterpriseTelecom([unquotedCustom], DEFAULT_B2B_TELECOM_PRESET_1SEDE);
    expect(resNull[0].canComputeExactCost).toBe(false);
    expect(resNull[0].totalMonthlyWithTaxEur).toBeNull();
    expect(resNull[0].year1TotalWithTaxEur).toBeNull();
    expect(resNull[0].annualSavingWithTaxEur).toBeNull();

    // 3) Si se pide IP fija / backup 4G-5G, ninguna tarifa pública verificada lo cubre -> NO inventar ahorro
    const auditFixedIp = runForensicAudit(
      {
        ...B2B_TELECOM_SAMPLE_INVOICES[1].input,
        b2bTelecomProfile: {
          ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
          needsFixedIpOrBackup: true,
        },
      },
      ALL_INITIAL_TARIFFS,
      50,
      INITIAL_ENTERPRISE_TELECOM_CATALOG
    );
    expect(auditFixedIp.honestAdvice).toBe('NO_CAMBIAR_YA_OPTIMO');
    expect(auditFixedIp.bestAnnualSavingEur).toBe(0);
    expect(auditFixedIp.findings.some((f) => f.id === 'b2b-fixed-ip-quote')).toBe(true);

    // 4) Higiene del catálogo: todo verificado_publico tiene https:// y fecha; sintéticos/pendientes no suplantan marcas
    const realBrandsRegex = /\b(movistar|o2|orange|vodafone|digi|m[aá]sm[oó]vil|yoigo|zadarma|ringover|adamo|jazztel)\b/i;
    for (const item of INITIAL_ENTERPRISE_TELECOM_CATALOG) {
      if (item.verificationStatus === 'verificado_publico') {
        expect(item.sourceUrl?.startsWith('https://')).toBe(true);
        expect(item.verifiedAt.length).toBe(10);
      } else {
        expect(realBrandsRegex.test(item.provider)).toBe(false);
      }
    }
  });
});

describe('Regresiones existentes (Energía, Gas, Teleco hogar, QR, Datadis, Enlace anónimo)', () => {
  test('Luz 2.0TD detector de servicio vampiro y Escudo Bono Social', () => {
    const vampireSample = SAMPLE_INVOICES.find((s) => s.id === 'sample-hogar-vampiro');
    expect(vampireSample).toBeDefined();
    const auditVampire = runForensicAudit(vampireSample!.input, ALL_INITIAL_TARIFFS, 50);
    expect(auditVampire.vampireAnnualCostEur).toBeGreaterThan(0);
    expect(auditVampire.recommendations.length).toBeGreaterThan(0);

    const bonoSample = SAMPLE_INVOICES.find((s) => s.input.hasBonoSocial);
    expect(bonoSample).toBeDefined();
    const auditBono = runForensicAudit(bonoSample!.input, ALL_INITIAL_TARIFFS, 50);
    expect(auditBono.honestAdvice).toBe('NO_CAMBIAR_BONO_SOCIAL');
  });

  test('Luz 3.0TD penalización energía reactiva', () => {
    const bizSample = SAMPLE_INVOICES.find((s) => s.input.supplyType === 'luz_30td');
    expect(bizSample).toBeDefined();
    const auditBiz = runForensicAudit(bizSample!.input, ALL_INITIAL_TARIFFS, 50);
    expect(auditBiz.reactiveAnnualPenaltyEur).toBeGreaterThan(0);
    expect(auditBiz.findings.some((f) => f.id === 'reactive-penalty')).toBe(true);
  });

  test('Gas TUR referencia incluida sin comisión', () => {
    const gasAudit = runForensicAudit(
      {
        source: 'manual',
        segment: 'hogar',
        supplyType: 'gas',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        gasToll: 'RL.2',
        gasKwhPeriod: 650,
        currentTotalEurPeriod: 88,
      },
      ALL_INITIAL_TARIFFS,
      50
    );
    expect(gasAudit.recommendations.some((r) => r.tariffId === 'gas-tur-referencia' && r.isReferenceNoCommission)).toBe(true);
  });

  test('Teleco hogar Adamo promo 2 meses = 340 €/año real', () => {
    const adamo = ALL_INITIAL_TARIFFS.find((t): t is TelecomTariff => t.id === 'tel-adamo-1gb');
    expect(adamo).toBeDefined();
    const taxMadrid = resolvePostalTaxInfo('28010');
    const real = estimateTelecomReal12MonthsEur(adamo!, taxMadrid);
    expect(real.annualTotalWithTax).toBe(340.0);
  });

  test('QR oficial CNMC y curva CSV Datadis 720h', () => {
    const parsedQr = parseCnmcQrUrl(DEMO_CNMC_QR_URL);
    expect(parsedQr).not.toBeNull();
    expect(parsedQr!.source).toBe('qr_cnmc');

    const csv = generateSampleDatadisCsv();
    const parsedCsv = parseDistributorHourlyCsv(csv, 'datadis_test.csv');
    expect(parsedCsv).not.toBeNull();
    expect(parsedCsv!.hourlyRecordsCount).toBe(720);
  });

  test('Enlace compartido ?estudio= ida y vuelta con perfil B2B y cero PII/CUPS', () => {
    const sample = B2B_TELECOM_SAMPLE_INVOICES[1].input;
    const encoded = encodeStudyParam(sample);
    const decoded = decodeStudyParam(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.cups).toBeUndefined();
    expect(decoded!.fileName).toBeUndefined();
    expect(decoded!.b2bTelecomProfile?.sitesCount).toBe(3);
    expect(decoded!.b2bTelecomProfile?.extensionsCount).toBe(12);
    expect(decoded!.b2bTelecomProfile?.estimatedAiMinutesMonth).toBe(250);
    expect(decoded!.b2bTelecomProfile?.needsCrmAndTickets).toBe(true);
  });
});
