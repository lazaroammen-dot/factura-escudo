/**
 * Extractor seguro y veraz de facturas PDF (sin fabricación de importes, consumos ni CP).
 * - Valida firma mágica %PDF- y tamaño máximo.
 * - Parsea separadores españoles (1.234,56 / 98,45 / 98.45 / abonos negativos -45,20).
 * - Devuelve trazabilidad por campo (source, confidence, requiresConfirmation) y missingRequiredFields.
 * - Nunca inventa 98,50 €, 28010, 4,6 kW, reparto 30/27/43 ni cuotas ficticias de 9,90 € / 48 €.
 */

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const PDF_PARSE_TIMEOUT_MS = 4000;

export function isValidPdfSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

/**
 * Parsea importes numéricos españoles o internacionales con signo opcional:
 * - "1.234,56" -> 1234.56
 * - "1,234.56" -> 1234.56
 * - "98,45"    -> 98.45
 * - "98.45"    -> 98.45
 * - "-45,20"   -> -45.2
 */
export function parseSpanishCurrency(raw) {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/[€\s]/g, '');
  if (!cleaned) return null;

  let sign = 1;
  if (cleaned.startsWith('-')) {
    sign = -1;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  if (!/^\d[\d.,]*$/.test(cleaned)) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // Formato europeo: 1.234,56
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato anglosajón: 1,234.56
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // 98,45 o 1,234 (si exactamente 3 dígitos tras coma y sin otra coma, cuidado; en España 2 decimales es lo habitual)
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3) {
      // Podría ser miles o 3 decimales (ej. kWh 1,235); en moneda tratamos coma decimal si < 10, si no miles
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    // "1.234" -> miles; "98.45" -> decimal
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? Number((sign * n).toFixed(4)) : null;
}

function fieldMeta(value, source, confidence, requiresConfirmation, note) {
  return {
    value: value === undefined ? null : value,
    source: value === null || value === undefined ? 'missing' : source,
    confidence: value === null || value === undefined ? 'none' : confidence,
    requiresConfirmation: value === null || value === undefined ? true : Boolean(requiresConfirmation),
    ...(note ? { note } : {}),
  };
}

function parseSpanishDateToIso(raw) {
  if (!raw) return null;
  const s = raw.trim();
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }
  const ymd = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

export function extractInvoiceFromPdfText(text, fileName, numPages = 1) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const warnings = [];

  // Detectar PDF escaneado / sin capa de texto legible
  if (clean.length < 40) {
    return {
      isScannedPdf: true,
      numPages,
      warnings: [
        'El PDF parece escaneado o sin capa de texto seleccionable. No realizamos OCR automático ficticio: introduce los datos manualmente o escanea el código QR oficial CNMC.',
      ],
      input: {
        source: 'pdf_upload',
        fileName,
        segment: 'hogar',
        supplyType: 'luz_20td',
        provider: '',
        postalCode: '',
        billingDays: 30,
        currentTotalEurPeriod: 0,
        requiresUserConfirmation: true,
        missingRequiredFields: ['postalCode', 'currentTotalEurPeriod', 'powerP1Kw', 'kwhP1'],
        extractionWarnings: [
          'PDF sin capa de texto legible (escaneado o imagen incrustada). Confirma los importes manualmente.',
        ],
        extractedFields: {
          postalCode: fieldMeta(null, 'missing', 'none', true, 'No encontrado en PDF'),
          currentTotalEurPeriod: fieldMeta(null, 'missing', 'none', true, 'No encontrado en PDF'),
        },
      },
    };
  }

  if (numPages > 1) {
    warnings.push(`Documento multipágina (${numPages} páginas): verifica que el importe total y los consumos correspondan al resumen principal.`);
  }

  // CUPS
  const cupsMatch = clean.match(/\bES\s?0\d{3}\s?\d{4}\s?\d{4}\s?\d{4}\s?[A-Z0-9]{2,4}\b/i);
  const cups = cupsMatch ? cupsMatch[0].replace(/\s+/g, '').toUpperCase() : undefined;

  // Código postal (preferir patrón explícito junto a municipio/C.P., nunca inventar 28010)
  const cpExplicit = clean.match(/(?:c\.?\s*p\.?|c[oó]digo\s+postal)\s*[:\-]?\s*((?:0[1-9]|[1-4]\d|5[0-2])\d{3})\b/i);
  const cpFallback = clean.match(/\b((?:0[1-9]|[1-4]\d|5[0-2])\d{3})\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}/);
  const postalCode = cpExplicit ? cpExplicit[1] : cpFallback ? cpFallback[1] : '';

  // Número de factura y fecha
  const invNumMatch = clean.match(/(?:n[º°o.]?\s*(?:de\s+)?factura|factura\s*n[º°o.]?)\s*[:\-]?\s*([A-Z0-9/-]{4,32})/i);
  const invoiceNumber = invNumMatch ? invNumMatch[1] : undefined;

  const invDateMatch = clean.match(/(?:fecha\s+(?:de\s+)?(?:emisi[oó]n|factura))\s*[:\-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})/i);
  const invoiceDate = invDateMatch ? parseSpanishDateToIso(invDateMatch[1]) || undefined : undefined;

  // Días de facturación
  const periodRange = clean.match(/(?:del|desde)\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})\s+(?:al|hasta)\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i);
  let billingDays = null;
  if (periodRange) {
    const d1 = parseSpanishDateToIso(periodRange[1]);
    const d2 = parseSpanishDateToIso(periodRange[2]);
    if (d1 && d2) {
      const diff = Math.round((Date.parse(d2) - Date.parse(d1)) / 86_400_000);
      if (diff >= 1 && diff <= 366) billingDays = diff;
    }
  }
  if (billingDays === null) {
    const daysMatch = clean.match(/(\d{1,3})\s*d[ií]as\s+de\s+facturaci[oó]n/i);
    if (daysMatch) {
      const d = Number.parseInt(daysMatch[1], 10);
      if (d >= 1 && d <= 366) billingDays = d;
    }
  }

  // Importe total (con soporte de miles/decimales españoles y abonos negativos)
  const totalMatches = [
    ...clean.matchAll(
      /(?:total\s+(?:factura|a\s+pagar|importe)|importe\s+total(?:\s+factura)?)\s*:?\s*([-+]?\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|[-+]?\d+[.,]\d{2})\s*€?/gi
    ),
  ];
  const rawTotal = totalMatches.length > 0 ? totalMatches[totalMatches.length - 1][1] : null;
  const parsedTotal = rawTotal ? parseSpanishCurrency(rawTotal) : null;
  const isCreditNote =
    (parsedTotal !== null && parsedTotal < 0) ||
    /\b(factura\s+rectificativa|abono|nota\s+de\s+cr[eé]dito)\b/i.test(clean);

  if (isCreditNote) {
    warnings.push('Detectada factura rectificativa o abono (importe negativo): revisar antes de comparar tarifas anuales.');
  }

  // Clasificación de suministro
  const hasTelecoSignals = /\b(fibra|ftth|m[oó]vil|movil|gigas|portabilidad|centralita|voip)\b/i.test(clean);
  const hasGasSignals = /\b(gas\s+natural|rl\.?[1-4]|t[eé]rmino\s+fijo\s+gas|pcs\s+kwh)\b/i.test(clean);
  const hasElecSignals = /\b(2\.?0\s?td|3\.?0\s?td|6\.?1\s?td|potencia\s+contratada|peaje\s+de\s+acceso|energ[ií]a\s+reactiva|cups)\b/i.test(clean);

  if ((hasElecSignals && hasGasSignals) || (hasElecSignals && hasTelecoSignals)) {
    warnings.push('La factura parece combinar varios suministros (tarifa dual/mixta): confirma el suministro y el importe parcial antes de comparar.');
  }

  const isTeleco = hasTelecoSignals && !hasElecSignals;
  const isGas = !isTeleco && hasGasSignals && !hasElecSignals;
  const is30td = /\b3\.?0\s?td\b/i.test(clean) || /\b6\.?1\s?td\b/i.test(clean);
  const hasBonoSocial = /\bbono\s+social\b/i.test(clean);

  // Detección de menciones de servicios adicionales o reactiva SIN inventar 9,90 € ni 48 €
  const vampireMatch = clean.match(
    /(servielectric|servigas|ok\s+luz|protecci[oó]n\s+de?\s?pagos|asistencia\s+24h|mantenimiento\s+integral)/i
  );
  let vampireMonthlyEur;
  if (vampireMatch) {
    const aroundIdx = vampireMatch.index ?? 0;
    const slice = clean.slice(aroundIdx, aroundIdx + 90);
    const priceNear = slice.match(/(\d{1,3}[.,]\d{2})\s*€/);
    if (priceNear) {
      vampireMonthlyEur = parseSpanishCurrency(priceNear[1]) ?? undefined;
    } else {
      warnings.push(
        `Se detectó la mención «${vampireMatch[0]}», pero no su importe exacto. Confirma el coste mensual si procede.`
      );
    }
  }

  let reactivePenaltyEur;
  const reactiveAmountMatch = clean.match(/energ[ií]a\s+reactiva[^\d]{0,35}(\d{1,4}(?:[.,]\d{3})*[.,]\d{2})\s*€/i);
  if (reactiveAmountMatch) {
    reactivePenaltyEur = parseSpanishCurrency(reactiveAmountMatch[1]) ?? undefined;
  } else if (/energ[ií]a\s+reactiva/i.test(clean)) {
    warnings.push('Se menciona energía reactiva en el PDF, pero no se pudo leer su importe exacto; revísalo manualmente.');
  }

  const detectProvider = () => {
    if (isTeleco) {
      if (/\bmovistar\b/i.test(clean)) return 'Movistar';
      if (/\bo2\b/i.test(clean)) return 'O2';
      if (/\bvodafone\b/i.test(clean)) return 'Vodafone';
      if (/\borange\b/i.test(clean)) return 'Orange';
      if (/\bdigi\b/i.test(clean)) return 'DIGI';
      return '';
    }
    if (/\biberdrola\b/i.test(clean)) return 'Iberdrola';
    if (/\bendesa\b/i.test(clean)) return 'Endesa';
    if (/\bnaturgy\b/i.test(clean)) return 'Naturgy';
    if (/\brepsol\b/i.test(clean)) return 'Repsol';
    if (/\boctopus\b/i.test(clean)) return 'Octopus Energy';
    if (/\btotalenergies\b/i.test(clean)) return 'TotalEnergies';
    return '';
  };
  const provider = detectProvider();

  const missingRequiredFields = [];
  if (!postalCode) missingRequiredFields.push('postalCode');
  if (parsedTotal === null) missingRequiredFields.push('currentTotalEurPeriod');

  if (isTeleco) {
    const fiberMatch = clean.match(/(1\s?gb|1000\s?mb|600\s?mb|500\s?mb|300\s?mb)/i);
    const currentFiberMbps = fiberMatch
      ? /1\s?gb|1000/i.test(fiberMatch[1])
        ? 1000
        : /600/i.test(fiberMatch[1])
          ? 600
          : /500/i.test(fiberMatch[1])
            ? 500
            : 300
      : undefined;
    const linesMatch = clean.match(/(\d{1,2})\s+l[ií]neas?\s+m[oó]vil/i);
    const currentMobileLines = linesMatch ? Number.parseInt(linesMatch[1], 10) : undefined;
    if (!currentFiberMbps) missingRequiredFields.push('currentFiberMbps');
    if (!currentMobileLines) missingRequiredFields.push('currentMobileLines');

    return {
      isScannedPdf: false,
      numPages,
      warnings,
      input: {
        source: 'pdf_upload',
        fileName,
        segment: /\b(empresa|s\.?l\.?|s\.?a\.?|centralita|cif)\b/i.test(clean) ? 'empresa' : 'hogar',
        supplyType: 'teleco',
        provider: provider || 'Sin identificar',
        cups,
        postalCode,
        billingDays: billingDays ?? 30,
        invoiceNumber,
        invoiceDate,
        isCreditNote,
        currentFiberMbps,
        currentMobileLines,
        currentTotalEurPeriod: parsedTotal ?? 0,
        missingRequiredFields,
        requiresUserConfirmation: true,
        extractionWarnings: warnings,
        extractedFields: {
          provider: fieldMeta(provider || null, 'pdf_text', provider ? 'medium' : 'none', !provider),
          postalCode: fieldMeta(postalCode || null, 'pdf_text', cpExplicit ? 'high' : 'medium', !cpExplicit),
          currentTotalEurPeriod: fieldMeta(parsedTotal, 'pdf_text', parsedTotal !== null ? 'medium' : 'none', true),
          currentFiberMbps: fieldMeta(currentFiberMbps ?? null, 'pdf_text', currentFiberMbps ? 'medium' : 'none', true),
          currentMobileLines: fieldMeta(currentMobileLines ?? null, 'pdf_text', currentMobileLines ? 'medium' : 'none', true),
          invoiceNumber: fieldMeta(invoiceNumber ?? null, 'pdf_text', invoiceNumber ? 'high' : 'none', !invoiceNumber),
          invoiceDate: fieldMeta(invoiceDate ?? null, 'pdf_text', invoiceDate ? 'high' : 'none', !invoiceDate),
        },
      },
    };
  }

  if (isGas) {
    const tollMatch = clean.match(/\b(RL\.?[1-3])\b/i);
    const gasToll = tollMatch ? tollMatch[1].toUpperCase().replace(/^RL(\d)$/, 'RL.$1') : undefined;
    const gasKwhMatch = clean.match(/consumo[^\d]{0,25}(\d{1,5}(?:[.,]\d{1,2})?)\s*kWh/i);
    const gasKwhPeriod = gasKwhMatch ? parseSpanishCurrency(gasKwhMatch[1]) ?? undefined : undefined;
    if (!gasToll) missingRequiredFields.push('gasToll');
    if (gasKwhPeriod === undefined) missingRequiredFields.push('gasKwhPeriod');

    return {
      isScannedPdf: false,
      numPages,
      warnings,
      input: {
        source: 'pdf_upload',
        fileName,
        segment: 'hogar',
        supplyType: 'gas',
        provider: provider || 'Sin identificar',
        cups,
        postalCode,
        billingDays: billingDays ?? 30,
        invoiceNumber,
        invoiceDate,
        isCreditNote,
        gasToll,
        gasKwhPeriod,
        vampireServiceName: vampireMatch ? vampireMatch[0] : undefined,
        vampireMonthlyEur,
        currentTotalEurPeriod: parsedTotal ?? 0,
        missingRequiredFields,
        requiresUserConfirmation: true,
        extractionWarnings: warnings,
        extractedFields: {
          provider: fieldMeta(provider || null, 'pdf_text', provider ? 'medium' : 'none', !provider),
          postalCode: fieldMeta(postalCode || null, 'pdf_text', cpExplicit ? 'high' : 'medium', !cpExplicit),
          gasToll: fieldMeta(gasToll ?? null, 'pdf_text', gasToll ? 'high' : 'none', !gasToll),
          gasKwhPeriod: fieldMeta(gasKwhPeriod ?? null, 'pdf_text', gasKwhPeriod !== undefined ? 'medium' : 'none', true),
          currentTotalEurPeriod: fieldMeta(parsedTotal, 'pdf_text', parsedTotal !== null ? 'medium' : 'none', true),
          invoiceNumber: fieldMeta(invoiceNumber ?? null, 'pdf_text', invoiceNumber ? 'high' : 'none', !invoiceNumber),
          invoiceDate: fieldMeta(invoiceDate ?? null, 'pdf_text', invoiceDate ? 'high' : 'none', !invoiceDate),
        },
      },
    };
  }

  // Electricidad (2.0TD / 3.0TD): leer potencias y consumos por periodo SIN fabricar 30/27/43 ni 4,6 kW
  const powerP1Match = clean.match(/(?:potencia\s+(?:contratada\s+)?(?:p1|punta)?)\s*[:\-]?\s*(\d{1,3}[.,]\d{1,3})\s*kW/i);
  const powerP2Match = clean.match(/(?:potencia\s+(?:contratada\s+)?(?:p2|valle))\s*[:\-]?\s*(\d{1,3}[.,]\d{1,3})\s*kW/i);
  const powerP1Kw = powerP1Match ? parseSpanishCurrency(powerP1Match[1]) ?? undefined : undefined;
  const powerP2Kw = powerP2Match ? parseSpanishCurrency(powerP2Match[1]) ?? undefined : undefined;

  const p1KwhMatch = clean.match(/(?:consumo\s+)?(?:p1|punta)\s*[:\-]?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*kWh/i);
  const p2KwhMatch = clean.match(/(?:consumo\s+)?(?:p2|llano)\s*[:\-]?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*kWh/i);
  const p3KwhMatch = clean.match(/(?:consumo\s+)?(?:p3|valle)\s*[:\-]?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*kWh/i);

  const kwhP1 = p1KwhMatch ? parseSpanishCurrency(p1KwhMatch[1]) ?? undefined : undefined;
  const kwhP2 = p2KwhMatch ? parseSpanishCurrency(p2KwhMatch[1]) ?? undefined : undefined;
  const kwhP3 = p3KwhMatch ? parseSpanishCurrency(p3KwhMatch[1]) ?? undefined : undefined;

  if (powerP1Kw === undefined) missingRequiredFields.push('powerP1Kw');
  if (kwhP1 === undefined && kwhP2 === undefined && kwhP3 === undefined) {
    missingRequiredFields.push('kwhP1', 'kwhP2', 'kwhP3');
  }

  return {
    isScannedPdf: false,
    numPages,
    warnings,
    input: {
      source: 'pdf_upload',
      fileName,
      segment: is30td ? 'empresa' : 'hogar',
      supplyType: is30td ? 'luz_30td' : 'luz_20td',
      provider: provider || 'Sin identificar',
      cups,
      postalCode,
      billingDays: billingDays ?? 30,
      invoiceNumber,
      invoiceDate,
      isCreditNote,
      powerP1Kw,
      powerP2Kw: powerP2Kw ?? powerP1Kw,
      hasMeasuredMaximeter: false,
      kwhP1,
      kwhP2,
      kwhP3,
      hasBonoSocial,
      reactivePenaltyEur,
      vampireServiceName: vampireMatch ? vampireMatch[0] : undefined,
      vampireMonthlyEur,
      currentTotalEurPeriod: parsedTotal ?? 0,
      missingRequiredFields,
      requiresUserConfirmation: true,
      extractionWarnings: warnings,
      extractedFields: {
        provider: fieldMeta(provider || null, 'pdf_text', provider ? 'medium' : 'none', !provider),
        cups: fieldMeta(cups ?? null, 'pdf_text', cups ? 'high' : 'none', !cups),
        postalCode: fieldMeta(postalCode || null, 'pdf_text', cpExplicit ? 'high' : 'medium', !cpExplicit),
        billingDays: fieldMeta(billingDays, 'pdf_text', billingDays !== null ? 'high' : 'none', billingDays === null),
        powerP1Kw: fieldMeta(powerP1Kw ?? null, 'pdf_text', powerP1Kw !== undefined ? 'medium' : 'none', true),
        kwhP1: fieldMeta(kwhP1 ?? null, 'pdf_text', kwhP1 !== undefined ? 'medium' : 'none', true),
        kwhP2: fieldMeta(kwhP2 ?? null, 'pdf_text', kwhP2 !== undefined ? 'medium' : 'none', true),
        kwhP3: fieldMeta(kwhP3 ?? null, 'pdf_text', kwhP3 !== undefined ? 'medium' : 'none', true),
        currentTotalEurPeriod: fieldMeta(parsedTotal, 'pdf_text', parsedTotal !== null ? 'medium' : 'none', true),
        invoiceNumber: fieldMeta(invoiceNumber ?? null, 'pdf_text', invoiceNumber ? 'high' : 'none', !invoiceNumber),
        invoiceDate: fieldMeta(invoiceDate ?? null, 'pdf_text', invoiceDate ? 'high' : 'none', !invoiceDate),
      },
    },
  };
}
