import {
  PrepaidRolloverInput,
  PrepaidRolloverMonthResult,
  PrepaidRolloverResult,
} from '../types/domain';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function isValidAmount(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

interface CreditLot {
  remainingEur: number;
  expiresAfterMonthIndex: number | null; // null = no caduca
}

/**
 * Modela planes de telecomunicaciones con cuota fija + saldo prepago con arrastre (rollover).
 * Reglas contables estrictas:
 * - Caja del mes = cuota fija + recarga realizada + excesos/fuera de bono facturados directo.
 * - Coste real del servicio del mes = cuota fija + consumo real de saldo + excesos/fuera de bono.
 * - El saldo acumulado NO se computa como gasto fijo mensual ni se duplica recarga + consumo.
 * - Invariante global: saldoInicial + cajaTotal - costeServicioTotal - saldoCaducado === saldoCierre.
 */
export function evaluatePrepaidRollover(
  input: PrepaidRolloverInput
): PrepaidRolloverResult {
  const errors: string[] = [];
  const unknownTerms: string[] = [];
  const globalWarnings: string[] = [];

  if (!isValidAmount(input.fixedMonthlyNetEur)) {
    errors.push('La cuota fija mensual neta debe ser un número finito mayor o igual a 0.');
  }
  const initialBalance = input.initialBalanceEur ?? 0;
  if (!isValidAmount(initialBalance)) {
    errors.push('El saldo inicial debe ser un número finito mayor o igual a 0.');
  }
  if (!Array.isArray(input.months) || input.months.length === 0) {
    errors.push('Debes incluir al menos un mes para simular el arrastre de saldo.');
  }

  if (input.balanceExpiryMonths === null || input.balanceExpiryMonths === undefined) {
    unknownTerms.push('Regla de caducidad/arrastre del saldo no confirmada.');
  } else if (!Number.isFinite(input.balanceExpiryMonths) || input.balanceExpiryMonths < 0) {
    errors.push('Los meses de caducidad de saldo deben ser null o un entero >= 0.');
  }

  if (input.minTopUpEur === null || input.minTopUpEur === undefined) {
    unknownTerms.push('Recarga mínima obligatoria no confirmada.');
  } else if (!isValidAmount(input.minTopUpEur)) {
    errors.push('La recarga mínima debe ser null o un importe >= 0.');
  }

  if (input.outOfBundleRatesKnown === false) {
    unknownTerms.push('Tarifas fuera de bono / excesos no confirmadas.');
  }
  if (input.callClassRatesKnown === false) {
    unknownTerms.push('Recargos por clases de llamada (especiales, 902, internacional, roaming) no confirmados.');
  }

  if (Array.isArray(input.months)) {
    input.months.forEach((m, idx) => {
      if (!isValidAmount(m.topUpEur)) {
        errors.push(`Mes ${idx + 1}: importe de recarga inválido.`);
      }
      if (!isValidAmount(m.usageEur)) {
        errors.push(`Mes ${idx + 1}: importe de consumo inválido.`);
      }
      if (m.outOfBundleEur !== undefined && !isValidAmount(m.outOfBundleEur)) {
        errors.push(`Mes ${idx + 1}: exceso fuera de bono inválido.`);
      }
      if (m.callClassSurchargesEur !== undefined && !isValidAmount(m.callClassSurchargesEur)) {
        errors.push(`Mes ${idx + 1}: recargo por clase de llamada inválido.`);
      }
    });
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      isPartialComparison: true,
      conclusiveSavingAllowed: false,
      unknownTerms,
      warnings: globalWarnings,
      months: [],
      totalFixedFeeEur: 0,
      totalTopUpsEur: 0,
      totalUsageEur: 0,
      totalDirectOverageEur: 0,
      totalCashOutflowEur: 0,
      totalServiceCostEur: 0,
      totalExpiredBalanceEur: 0,
      closingBalanceEur: 0,
      averageMonthlyCashOutflowEur: 0,
      averageMonthlyServiceCostEur: 0,
      invariantBalanced: false,
    };
  }

  const expiryMonths =
    typeof input.balanceExpiryMonths === 'number' && Number.isFinite(input.balanceExpiryMonths)
      ? Math.floor(input.balanceExpiryMonths)
      : null;

  const lots: CreditLot[] = [];
  if (initialBalance > 0) {
    lots.push({
      remainingEur: initialBalance,
      expiresAfterMonthIndex: expiryMonths !== null ? expiryMonths : null,
    });
  }

  const monthResults: PrepaidRolloverMonthResult[] = [];
  let totalFixedFee = 0;
  let totalTopUps = 0;
  let totalUsage = 0;
  let totalDirectOverage = 0;
  let totalCashOutflow = 0;
  let totalServiceCost = 0;
  let totalExpired = 0;

  for (let i = 0; i < input.months.length; i++) {
    const m = input.months[i];
    const monthWarnings: string[] = [];
    const openingBalance = round2(lots.reduce((sum, lot) => sum + lot.remainingEur, 0));

    if (
      m.topUpEur > 0 &&
      typeof input.minTopUpEur === 'number' &&
      m.topUpEur < input.minTopUpEur
    ) {
      monthWarnings.push(
        `Recarga (${m.topUpEur.toFixed(2)} €) inferior al mínimo contractual (${input.minTopUpEur.toFixed(2)} €).`
      );
    }

    if (m.topUpEur > 0) {
      lots.push({
        remainingEur: m.topUpEur,
        expiresAfterMonthIndex: expiryMonths !== null ? i + expiryMonths : null,
      });
    }

    // Consumir saldo disponible por FIFO
    let remainingUsage = m.usageEur;
    let usageFromBalance = 0;
    for (const lot of lots) {
      if (remainingUsage <= 0) break;
      if (lot.remainingEur <= 0) continue;
      const take = Math.min(lot.remainingEur, remainingUsage);
      lot.remainingEur = round2(lot.remainingEur - take);
      usageFromBalance = round2(usageFromBalance + take);
      remainingUsage = round2(remainingUsage - take);
    }

    // Si el consumo excede el saldo disponible, el resto pasa a exceso facturado directo
    let uncoveredUsage = remainingUsage > 0 ? remainingUsage : 0;
    if (uncoveredUsage > 0) {
      monthWarnings.push(
        `El consumo (${m.usageEur.toFixed(2)} €) supera el saldo disponible; ${uncoveredUsage.toFixed(2)} € pasan a exceso facturado directo.`
      );
    }

    const extraOverage = round2((m.outOfBundleEur || 0) + (m.callClassSurchargesEur || 0));
    const directOverage = round2(uncoveredUsage + extraOverage);

    // Caducidad de saldo al cierre del mes (si aplica)
    let expiredThisMonth = 0;
    for (const lot of lots) {
      if (lot.remainingEur > 0 && lot.expiresAfterMonthIndex !== null && i >= lot.expiresAfterMonthIndex) {
        expiredThisMonth = round2(expiredThisMonth + lot.remainingEur);
        lot.remainingEur = 0;
      }
    }
    if (expiredThisMonth > 0) {
      monthWarnings.push(`Caducan ${expiredThisMonth.toFixed(2)} € de saldo no consumido al cierre del mes.`);
    }

    const closingBalance = round2(lots.reduce((sum, lot) => sum + lot.remainingEur, 0));
    const cashOutflow = round2(input.fixedMonthlyNetEur + m.topUpEur + directOverage);
    const serviceCost = round2(input.fixedMonthlyNetEur + usageFromBalance + directOverage);

    totalFixedFee = round2(totalFixedFee + input.fixedMonthlyNetEur);
    totalTopUps = round2(totalTopUps + m.topUpEur);
    totalUsage = round2(totalUsage + usageFromBalance);
    totalDirectOverage = round2(totalDirectOverage + directOverage);
    totalCashOutflow = round2(totalCashOutflow + cashOutflow);
    totalServiceCost = round2(totalServiceCost + serviceCost);
    totalExpired = round2(totalExpired + expiredThisMonth);

    monthResults.push({
      monthIndex: i + 1,
      monthLabel: m.monthLabel || `Mes ${i + 1}`,
      openingBalanceEur: openingBalance,
      topUpEur: round2(m.topUpEur),
      usageFromBalanceEur: usageFromBalance,
      directOverageEur: directOverage,
      expiredBalanceEur: expiredThisMonth,
      closingBalanceEur: closingBalance,
      cashOutflowEur: cashOutflow,
      serviceCostEur: serviceCost,
      warnings: monthWarnings,
    });
  }

  const closingBalanceEur =
    monthResults.length > 0 ? monthResults[monthResults.length - 1].closingBalanceEur : round2(initialBalance);

  // Verificación de invariante contable: saldoInicial + cajaTotal - costeServicioTotal - caducado === saldoCierre
  const expectedClosing = round2(initialBalance + totalCashOutflow - totalServiceCost - totalExpired);
  const invariantBalanced = Math.abs(expectedClosing - closingBalanceEur) <= 0.01;

  const isPartialComparison = unknownTerms.length > 0;
  if (isPartialComparison) {
    globalWarnings.push(
      'Comparación parcial sin ahorro concluyente: faltan reglas contractuales de caducidad, recarga mínima o tarifas fuera de bono.'
    );
  }

  return {
    valid: true,
    errors: [],
    isPartialComparison,
    conclusiveSavingAllowed: !isPartialComparison && invariantBalanced,
    unknownTerms,
    warnings: globalWarnings,
    months: monthResults,
    totalFixedFeeEur: totalFixedFee,
    totalTopUpsEur: totalTopUps,
    totalUsageEur: totalUsage,
    totalDirectOverageEur: totalDirectOverage,
    totalCashOutflowEur: totalCashOutflow,
    totalServiceCostEur: totalServiceCost,
    totalExpiredBalanceEur: totalExpired,
    closingBalanceEur,
    averageMonthlyCashOutflowEur: round2(totalCashOutflow / monthResults.length),
    averageMonthlyServiceCostEur: round2(totalServiceCost / monthResults.length),
    invariantBalanced,
  };
}

/**
 * Caso sintético de referencia para verificar el modelo prepago con arrastre:
 * - Cuota fija neta: 40 €/mes
 * - Mes 1: recarga 30 €, consumo 18 € -> saldo cierre 12 € (caja 70 €, servicio 58 €)
 * - Mes 2: recarga 0 €, consumo 9 € -> saldo cierre 3 € (caja 40 €, servicio 49 €)
 * - Totales: caja 110 €, coste servicio 107 €, saldo vivo 3 €.
 */
export const SYNTHETIC_PREPAID_ROLLOVER_EXAMPLE: PrepaidRolloverInput = {
  fixedMonthlyNetEur: 40,
  initialBalanceEur: 0,
  balanceExpiryMonths: 3,
  minTopUpEur: 10,
  outOfBundleRatesKnown: true,
  callClassRatesKnown: true,
  months: [
    { monthLabel: 'Mes 1', topUpEur: 30, usageEur: 18 },
    { monthLabel: 'Mes 2', topUpEur: 0, usageEur: 9 },
  ],
};
