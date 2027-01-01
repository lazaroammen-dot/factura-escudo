import { describe, expect, test } from 'bun:test';
import { extractInvoiceFromPdfText, parseSpanishCurrency } from '../server/invoiceExtractor.js';
import {
  buildDemoPvpcCurve,
  computeBest4hWindowByTimestamp,
  normalizeReePvpcValues,
} from '../server/pvpc.js';
import { reconcileSettlementCsv } from '../server/reconcile.js';
import { ALL_INITIAL_TARIFFS } from '../src/data/spanishMarketSeed';
import { parseCnmcQrUrl } from '../src/lib/cnmcQrParser';
import { buildSafeCsv, escapeCsvCell } from '../src/lib/csvSafe';
import { parseDistributorHourlyCsv } from '../src/lib/datadisCsvParser';
import {
  computeBundleVsFreeCombo,
  estimateElectricityAnnualBreakdown,
  runForensicAudit,
} from '../src/lib/forensicEngine';
import { resolvePostalTaxInfo } from '../src/lib/spanishTaxAndGeo';
import { AnyTariff, ElectricityTariff } from '../src/types/domain';

describe('P1 Extraction Accuracy (PDF, CNMC QR, Datadis CSV) & PVPC DST', () => {
  test('Spanish currency parser handles thousands dots, decimal commas, and negative credit notes', () => {
    expect(parseSpanishCurrency('1.234,56')).toBe(1234.56);
    expect(parseSpanishCurrency('-45,20')).toBe(-45.2);
    expect(parseSpanishCurrency('98.45')).toBe(98.45);
    expect(parseSpanishCurrency('12.500')).toBe(12500);
    expect(parseSpanishCurrency('invalid')).toBeNull();
  });

  test('PDF extractor detects scanned PDFs, credit notes, and never fabricates defaults on incomplete text', () => {
    const scanned = extractInvoiceFromPdfText('   ', 'escaneada.pdf', 2);
    expect(scanned.isScannedPdf).toBe(true);
    expect(scanned.input.requiresUserConfirmation).toBe(true);
    expect(scanned.input.currentTotalEurPeriod).toBe(0);
    expect(scanned.input.powerP1Kw).toBeUndefined();

    const creditNote = extractInvoiceFromPdfText(
      'Factura Rectificativa ABONO Nº AB-2026-10 Fecha: 15/11/2026 CUPS ES0021000012345678AB CP 28010 Total factura -45,20 €',
      'abono.pdf',
      1
    );
    expect(creditNote.input.isCreditNote).toBe(true);
    expect(creditNote.input.currentTotalEurPeriod).toBe(-45.2);

    const partial = extractInvoiceFromPdfText(
      'Endesa Energía CUPS ES0021000012345678AB CP 28010 Total a pagar 1.234,56 €',
      'parcial.pdf',
      2
    );
    expect(partial.input.currentTotalEurPeriod).toBe(1234.56);
    expect(partial.input.kwhP1).toBeUndefined();
    expect(partial.input.vampireMonthlyEur).toBeUndefined();
    expect(partial.input.missingRequiredFields).toContain('powerP1Kw');
    expect(partial.input.requiresUserConfirmation).toBe(true);
  });

  test('CNMC QR parser validates official HTTPS host, calendar dates, and preserves real 0 kWh', () => {
    // Host malicioso rechazado
    const evil = parseCnmcQrUrl('https://evil.example/facturaluz/?cups=ES0021000012345678AB&cp=28010&impTot=90');
    expect(evil).toBeNull();

    // Fecha inválida (31 febrero) genera advertencia y marca billingDays pendiente
    const badDate = parseCnmcQrUrl(
      'https://comparador.cnmc.gob.es/facturaluz/inicio/?cups=ES0021000012345678AB&cp=28010&pP1=4.6&pP2=4.6&cfP1=0&cfP2=0&cfP3=0&iniF=20260231&finF=20260330&impTot=24.50'
    );
    expect(badDate).not.toBeNull();
    expect(badDate!.kwhP1).toBe(0);
    expect(badDate!.kwhP2).toBe(0);
    expect(badDate!.kwhP3).toBe(0);
    expect(badDate!.missingRequiredFields).toContain('billingDays');
    expect(badDate!.requiresUserConfirmation).toBe(true);

    // QR completo con 0 kWh preserva ceros y no requiere confirmación
    const zeroKwhValid = parseCnmcQrUrl(
      'https://comparador.cnmc.gob.es/facturaluz/inicio/?cups=ES0021000012345678AB&cp=28010&pP1=3.45&pP2=3.45&cfP1=0&cfP2=0&cfP3=0&iniF=20261101&finF=20261201&impTot=21.40'
    );
    expect(zeroKwhValid).not.toBeNull();
    expect(zeroKwhValid!.kwhP1).toBe(0);
    expect(zeroKwhValid!.kwhP2).toBe(0);
    expect(zeroKwhValid!.kwhP3).toBe(0);
    expect(zeroKwhValid!.currentTotalEurPeriod).toBe(21.4);
    expect(zeroKwhValid!.requiresUserConfirmation).toBe(false);
  });

  test('Datadis CSV parser handles 0-23 vs 1-24, multi-CUPS isolation, duplicates, DST 25h, and never fabricates power or bill total', () => {
    const rows: string[] = ['CUPS;Fecha;Hora;Consumo_kWh'];
    // Día DST otoño 2026-10-25 (25 horas en formato 1..25) + 1 fila duplicada + 1 fila de otro CUPS
    for (let h = 1; h <= 25; h += 1) {
      rows.push(`ES0021000011112222AA;2026-10-25;${h};0,500`);
    }
    // Duplicado exacto de hora 10
    rows.push('ES0021000011112222AA;2026-10-25;10;0,500');
    // Segundo CUPS mezclado en el mismo archivo
    rows.push('ES0021000099998888BB;2026-10-25;10;99,000');

    const parsed = parseDistributorHourlyCsv(rows.join('\n'), 'dst_multi.csv');
    expect(parsed).not.toBeNull();
    expect(parsed!.curveDiagnostics?.dst25hDays).toBe(1);
    expect(parsed!.curveDiagnostics?.duplicateRowsRemoved).toBe(1);
    expect(parsed!.curveDiagnostics?.multipleCupsDetected).toBe(true);
    expect(parsed!.curveDiagnostics?.hourConvention).toBe('1-24');
    expect(parsed!.curveDiagnostics?.seasonalityWarning).toBe(true);
    // Suma solo las 25h del primer CUPS (25 * 0.5 = 12.5 kWh), NO las 99 kWh del segundo CUPS ni el duplicado
    expect((parsed!.kwhP1 ?? 0) + (parsed!.kwhP2 ?? 0) + (parsed!.kwhP3 ?? 0)).toBeCloseTo(12.5, 2);
    // Nunca fabrica potencia ni importe facturado
    expect(parsed!.powerP1Kw).toBeUndefined();
    expect(parsed!.hasMeasuredMaximeter).toBe(false);
    expect(parsed!.currentTotalEurPeriod).toBe(0);
    expect(parsed!.requiresUserConfirmation).toBe(true);
  });

  test('PVPC preserves 25h autumn DST without losing repeated hour and computes consecutive 4h window by timestamp', () => {
    const startMs = Date.parse('2026-10-25T00:00:00+02:00');
    const entries = Array.from({ length: 25 }, (_, i) => {
      const ts = startMs + i * 3600_000;
      const dt = new Date(ts).toISOString();
      const price = i >= 2 && i <= 5 ? 0.05 : 0.22;
      return { datetime: dt, value: price * 1000 };
    });

    const normalized = normalizeReePvpcValues(entries, '2026-10-25');
    expect(normalized.length).toBe(25);
    const bestWindow = computeBest4hWindowByTimestamp(normalized);
    expect(bestWindow).toContain('–');

    const demo = buildDemoPvpcCurve('2026-10-25');
    expect(demo.isDemoData).toBe(true);
    expect(demo.isLiveRee).toBe(false);
  });
});

describe('P1 Forensic Economic Engine, Taxes, Solar Cap, CSV Safety & Reconciler', () => {
  test('0 kWh empty home preserves zero energy consumption and never suggests power downgrade without measured maximeter', () => {
    const res = runForensicAudit(
      {
        source: 'manual',
        segment: 'hogar',
        supplyType: 'luz_20td',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        powerP1Kw: 5.75,
        powerP2Kw: 5.75,
        kwhP1: 0,
        kwhP2: 0,
        kwhP3: 0,
        hasMeasuredMaximeter: false,
        currentTotalEurPeriod: 35,
      },
      ALL_INITIAL_TARIFFS
    );

    expect(res.powerOptimizationSavingEur).toBe(0);
    expect(res.findings.some((f) => f.id === 'overpower-20td')).toBe(false);
    // Con 0 kWh el coste anual estimado debe ser puramente término fijo + alquiler + impuestos (~300-400 €), no con 290 kWh inventados
    expect(res.recommendations.length).toBeGreaterThan(0);
    expect(res.recommendations[0].estimatedAnnualCostEur).toBeLessThan(450);

    // Con maxímetro real confirmado sí detecta sobrepotencia
    const withMaximeter = runForensicAudit(
      {
        source: 'manual',
        segment: 'hogar',
        supplyType: 'luz_20td',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        powerP1Kw: 5.75,
        powerP2Kw: 5.75,
        powerPeakMeasuredKw: 3.1,
        hasMeasuredMaximeter: true,
        kwhP1: 80,
        kwhP2: 70,
        kwhP3: 100,
        currentTotalEurPeriod: 110,
      },
      ALL_INITIAL_TARIFFS
    );
    expect(withMaximeter.powerOptimizationSavingEur).toBeGreaterThan(0);
    expect(withMaximeter.findings.some((f) => f.id === 'overpower-20td')).toBe(true);
  });

  test('NaN, negative, or unconfirmed inputs block recommendations and return 0 saving', () => {
    const res = runForensicAudit(
      {
        source: 'pdf_upload',
        segment: 'hogar',
        supplyType: 'luz_20td',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        powerP1Kw: 4.6,
        powerP2Kw: 4.6,
        kwhP1: Number.NaN,
        kwhP2: -20,
        kwhP3: 100,
        currentTotalEurPeriod: -15,
        isCreditNote: true,
      },
      ALL_INITIAL_TARIFFS
    );
    expect(res.honestAdvice).toBe('REQUIERE_CONFIRMACION_DATOS');
    expect(res.bestAnnualSavingEur).toBe(0);
  });

  test('3.0TD blocks recommendation without 6-period breakdown and computes accurately when all 6 periods are present', () => {
    const incomplete30 = runForensicAudit(
      {
        source: 'manual',
        segment: 'empresa',
        supplyType: 'luz_30td',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        powerP1Kw: 20,
        powerP2Kw: 20,
        kwhP1: 900,
        kwhP2: 800,
        kwhP3: 700,
        currentTotalEurPeriod: 980,
      },
      ALL_INITIAL_TARIFFS
    );
    expect(incomplete30.honestAdvice).toBe('REQUIERE_REVISION_TECNICA');
    expect(incomplete30.recommendations.length).toBe(0);
    expect(incomplete30.bestAnnualSavingEur).toBe(0);

    const complete30 = runForensicAudit(
      {
        source: 'manual',
        segment: 'empresa',
        supplyType: 'luz_30td',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        powerP1Kw: 20,
        powerP2Kw: 20,
        powerP3Kw: 20,
        powerP4Kw: 20,
        powerP5Kw: 20,
        powerP6Kw: 25,
        kwhP1: 450,
        kwhP2: 450,
        kwhP3: 450,
        kwhP4: 450,
        kwhP5: 450,
        kwhP6: 750,
        currentTotalEurPeriod: 1150,
      },
      ALL_INITIAL_TARIFFS
    );
    expect(complete30.recommendations.length).toBeGreaterThan(0);
    expect(complete30.recommendations[0].estimatedAnnualNetCostEur).toBeGreaterThan(0);
    expect(complete30.recommendations[0].estimatedAnnualNetCostEur!).toBeLessThan(
      complete30.recommendations[0].estimatedAnnualCostEur
    );
  });

  test('Gas strictly filters by accessToll and blocks canalized gas offers in Canarias (IGIC)', () => {
    const rl1Peninsula = runForensicAudit(
      {
        source: 'manual',
        segment: 'hogar',
        supplyType: 'gas',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        gasToll: 'RL.1',
        gasKwhPeriod: 200,
        currentTotalEurPeriod: 45,
      },
      ALL_INITIAL_TARIFFS
    );
    expect(rl1Peninsula.recommendations.length).toBeGreaterThan(0);
    expect(rl1Peninsula.recommendations.every((r) => r.name.includes('RL.1'))).toBe(true);

    const canariasGas = runForensicAudit(
      {
        source: 'manual',
        segment: 'hogar',
        supplyType: 'gas',
        provider: 'Actual',
        postalCode: '35001',
        billingDays: 30,
        gasToll: 'RL.2',
        gasKwhPeriod: 500,
        currentTotalEurPeriod: 80,
      },
      ALL_INITIAL_TARIFFS
    );
    expect(canariasGas.recommendations.length).toBe(0);
    expect(canariasGas.honestAdvice).toBe('REQUIERE_REVISION_TECNICA');
  });

  test('Telecom enforces segment, real 5 mobile lines without clamping to 2, and combo returns incompatible without fallback', () => {
    const fiveLinesBiz = runForensicAudit(
      {
        source: 'manual',
        segment: 'empresa',
        supplyType: 'teleco',
        provider: 'Operador Actual',
        postalCode: '28010',
        billingDays: 30,
        currentFiberMbps: 1000,
        currentMobileLines: 5,
        currentTotalEurPeriod: 190,
      },
      ALL_INITIAL_TARIFFS
    );
    // No ofrece tarifas hogar ni recorta 5 líneas a 2
    expect(fiveLinesBiz.recommendations.length).toBe(0);
    expect(fiveLinesBiz.findings.some((f) => f.id === 'telecom-no-equivalent-match')).toBe(true);

    const comboIncompatible = computeBundleVsFreeCombo(ALL_INITIAL_TARIFFS, {
      postalCode: '28010',
      kwhYear: 3500,
      powerKw: 4.6,
      fiberMbps: 1000,
      mobileLines: 5,
    });
    expect(comboIncompatible.compatible).toBe(false);
    expect(comboIncompatible.freeCombo).toBeUndefined();
    expect(comboIncompatible.convergent).toBeUndefined();
  });

  test('Solar simplified compensation caps credit at energyCost (never reduces fixed power without Virtual Battery)', () => {
    const taxPen = resolvePostalTaxInfo('28010');
    const baseTariff: ElectricityTariff = {
      id: 'sol-test',
      vertical: 'luz_20td',
      provider: 'Test',
      name: 'Test Solar',
      tariffType: 'Fija 24h',
      priceP1: 0.15,
      priceP2: 0.15,
      priceP3: 0.15,
      powerP1Year: 40,
      powerP2Year: 20,
      surplusPrice: 0.1,
      virtualBattery: false,
      permanenceMonths: 0,
      greenEnergy: true,
      isReferenceNoCommission: false,
      notes: '',
      score: 9,
      updatedAt: '2026-12-28',
      regionsAvailable: ['PENINSULA'],
    };

    // 100 kWh consumo (= 15 € energía) vs 10.000 kWh excedente (= 1.000 € excedente bruto)
    const simplified = estimateElectricityAnnualBreakdown(baseTariff, {
      powerP1Kw: 4.6,
      powerP2Kw: 4.6,
      kwhP1Year: 50,
      kwhP2Year: 25,
      kwhP3Year: 25,
      surplusKwhYear: 10000,
      taxInfo: taxPen,
      isBusiness: false,
    });
    // Crédito limitado exactamente al coste de energía (15 €); la potencia (276 €) permanece íntegra
    expect(simplified.surplusCreditAppliedEur).toBe(15);
    expect(simplified.powerCostEur).toBe(276);
    expect(simplified.annualNetBaseEur).toBeGreaterThan(280);
  });

  test('Expired and unverified tariffs are excluded from definitive ranking', () => {
    const expiredCheap: AnyTariff = {
      ...(ALL_INITIAL_TARIFFS.find((t) => t.vertical === 'luz_20td') as ElectricityTariff),
      id: 'expired-super-cheap',
      name: 'Oferta Caducada',
      priceP1: 0.01,
      priceP2: 0.01,
      priceP3: 0.01,
      validUntil: '2020-01-01',
      verificationStatus: 'verificado_publico',
    };
    const res = runForensicAudit(
      {
        source: 'manual',
        segment: 'hogar',
        supplyType: 'luz_20td',
        provider: 'Actual',
        postalCode: '28010',
        billingDays: 30,
        powerP1Kw: 4.6,
        powerP2Kw: 4.6,
        kwhP1: 100,
        kwhP2: 100,
        kwhP3: 100,
        currentTotalEurPeriod: 120,
      },
      [expiredCheap, ...ALL_INITIAL_TARIFFS]
    );
    expect(res.recommendations.some((r) => r.tariffId === 'expired-super-cheap')).toBe(false);
  });

  test('CSV export neutralizes formula injection (= + - @ \\t \\r) and RFC-4180 reconciler detects ambiguity', () => {
    expect(escapeCsvCell('=CMD|\' /C calc\'!A0', ';')).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell('+SUM(A1:A2)', ';')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-2+3', ';')).toBe("'-2+3");
    expect(escapeCsvCell('@HYPERLINK("http://evil")', ';')).toContain("'@HYPERLINK");
    const csv = buildSafeCsv(['Nombre', 'Notas'], [['=1+1', 'Texto; con "comillas"']], ';');
    expect(csv).toContain("'=1+1");
    expect(csv).toContain('"Texto; con ""comillas"""');

    // Conciliador detecta coincidencia ambigua cuando dos expedientes comparten el mismo CUPS normalizado
    const report = reconcileSettlementCsv(
      'CUPS_O_LINEA;IMPORTE_BRUTO;ESTADO\n"ES0021000012345678AB";"80,50";ACTIVO',
      [
        { id: 'EXP-1', clientName: 'A', cupsOrLine: 'ES0021000012345678AB', grossCommissionEur: 80.5 },
        { id: 'EXP-2', clientName: 'B', cupsOrLine: 'ES0021 0000 1234 5678 AB', grossCommissionEur: 80.5 },
      ]
    );
    expect(report.summary.ambiguousCount).toBe(1);
    expect(report.items[0].outcome).toBe('ambiguo');
    expect(report.items[0].matchedExpedienteId).toBeUndefined();
  });
});
