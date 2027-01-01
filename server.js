import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { createRequire } from 'node:module';
import { metric } from '@vercel/functions';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse/lib/pdf-parse.js');

const IS_VERCEL = Boolean(process.env.VERCEL);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = IS_VERCEL ? '/tmp/factura-escudo-data' : path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const DIST_DIR = path.join(__dirname, 'dist');

function emitMetric(name, value, tags) {
  try {
    metric(name, value, tags);
  } catch {
    // No-op fuera de Vercel Functions o si el entorno no soporta métricas
  }
}

const DEFAULT_PARTNER_SETTINGS = {
  partnerName: 'Cliente Partner Backoffice (Energía + Telefonía)',
  partnerSplitPercent: 70,
  clawbackReservePercent: 12,
  honestyThresholdEurYear: 50,
  whatsappNumber: '34600000000',
  defaultAdvisorName: 'Equipo FacturaEscudo',
  notes: 'Acuerdo base 70% captador digital / 30% backoffice tramitación y códigos maestros.',
};

// Semilla inicial sincronizada con src/data/spanishMarketSeed.ts para operar 100% en Express
const ALL_REGIONS = ['PENINSULA', 'BALEARES', 'CANARIAS', 'CEUTA', 'MELILLA'];
const UPDATED = '2026-12-28';

const SEED_TARIFFS = [
  { id: 'luz-imagina-sin-horas', vertical: 'luz_20td', provider: 'Imagina Energía', name: 'Plan Sin Horas 24h', tariffType: 'Fija 24h', priceP1: 0.114, priceP2: 0.114, priceP3: 0.114, powerP1Year: 36.4, powerP2Year: 18.2, permanenceMonths: 0, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 75, clawbackMonths: 6, notes: 'Mismo precio estable todo el día sin preocuparte por el reloj. Energía 100% renovable.', score: 9.4, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-endesa-conecta', vertical: 'luz_20td', provider: 'Endesa', name: 'Conecta Luz Online', tariffType: 'Fija 24h', priceP1: 0.123, priceP2: 0.123, priceP3: 0.123, powerP1Year: 38.9, powerP2Year: 16.5, permanenceMonths: 0, greenEnergy: false, isReferenceNoCommission: false, estimatedChannelCommissionEur: 85, clawbackMonths: 9, notes: 'Precio fijo garantizado 12 meses. Contratación digital sin servicios extra obligatorios.', score: 8.9, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-octopus-relax', vertical: 'luz_20td', provider: 'Octopus Energy', name: 'Octopus Relax', tariffType: 'Fija 24h', priceP1: 0.126, priceP2: 0.126, priceP3: 0.126, powerP1Year: 34.2, powerP2Year: 12.6, permanenceMonths: 0, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 65, clawbackMonths: 6, notes: 'Una de las potencias más bajas del mercado; ideal para consumos bajos o segundas residencias.', score: 9.2, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'luz-octopus-solar', vertical: 'luz_20td', provider: 'Octopus Energy', name: 'Octopus Solar + Batería Virtual', tariffType: 'Solar + BV', priceP1: 0.159, priceP2: 0.119, priceP3: 0.088, powerP1Year: 34.5, powerP2Year: 12.8, surplusPrice: 0.08, virtualBattery: true, permanenceMonths: 0, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 95, clawbackMonths: 6, notes: 'Batería Virtual sin cuota mensual para acumular excedentes fotovoltaicos y reducir la factura a 0 €.', score: 9.5, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'luz-gana-tramos', vertical: 'luz_20td', provider: 'Gana Energía', name: 'Precio 3 Tramos Online', tariffType: 'Tramos 3P', priceP1: 0.172, priceP2: 0.118, priceP3: 0.084, powerP1Year: 35.1, powerP2Year: 14.9, permanenceMonths: 0, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 70, clawbackMonths: 6, notes: 'Muy rentable si desplazas lavadora, termo o recarga de vehículo eléctrico a horas valle.', score: 8.8, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-visalia-fija', vertical: 'luz_20td', provider: 'Visalia', name: 'Luz Fija Pack Ahorro', tariffType: 'Fija 24h', priceP1: 0.129, priceP2: 0.129, priceP3: 0.129, powerP1Year: 35.8, powerP2Year: 17.5, permanenceMonths: 0, greenEnergy: true, crossDiscountTelecoEurMonth: 3, crossBundleProviderId: 'visalia', isReferenceNoCommission: false, estimatedChannelCommissionEur: 80, clawbackMonths: 6, notes: 'Descuento cruzado de 3 €/mes en fibra y móvil si agrupas energía + telecomunicaciones en Visalia.', score: 8.7, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'luz-pepeenergy', vertical: 'luz_20td', provider: 'Pepeenergy', name: 'Luz Verde Coste + Dto. Fibra', tariffType: 'Indexada', priceP1: 0.168, priceP2: 0.114, priceP3: 0.089, powerP1Year: 33.4, powerP2Year: 13.0, permanenceMonths: 0, greenEnergy: true, crossDiscountTelecoEurMonth: 4, crossBundleProviderId: 'pepephone', isReferenceNoCommission: false, estimatedChannelCommissionEur: 55, clawbackMonths: 6, notes: 'Aplica 4 €/mes de descuento en facturas si tienes fibra y móvil activa con Pepephone.', score: 8.6, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'] },
  { id: 'luz-iberdrola-online', vertical: 'luz_20td', provider: 'Iberdrola', name: 'Plan Online 24h', tariffType: 'Fija 24h', priceP1: 0.132, priceP2: 0.132, priceP3: 0.132, powerP1Year: 39.2, powerP2Year: 17.8, permanenceMonths: 0, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 90, clawbackMonths: 12, notes: 'Respaldo de gran eléctrica con energía renovable certificada y facturación electrónica.', score: 8.2, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-totalenergies-aire', vertical: 'luz_20td', provider: 'TotalEnergies', name: 'A Tu Aire Siempre', tariffType: 'Fija 24h', priceP1: 0.128, priceP2: 0.128, priceP3: 0.128, powerP1Year: 36.9, powerP2Year: 15.8, permanenceMonths: 0, greenEnergy: false, isReferenceNoCommission: false, estimatedChannelCommissionEur: 80, clawbackMonths: 9, notes: 'Equilibrio sólido entre precio fijo de energía y término de potencia.', score: 8.4, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-plenitude-facil', vertical: 'luz_20td', provider: 'Plenitude', name: 'Tarifa Fácil 24h', tariffType: 'Fija 24h', priceP1: 0.121, priceP2: 0.121, priceP3: 0.121, powerP1Year: 37.2, powerP2Year: 17.1, permanenceMonths: 0, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 70, clawbackMonths: 6, notes: 'Muy competitiva para viviendas con consumo medio-alto de calefacción eléctrica.', score: 8.8, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'luz-pvpc-referencia', vertical: 'luz_20td', provider: 'PVPC Regulada (Referencia)', name: 'Tarifa Regulada PVPC (2.0TD)', tariffType: 'Regulada PVPC', priceP1: 0.214, priceP2: 0.146, priceP3: 0.098, powerP1Year: 31.8, powerP2Year: 10.6, permanenceMonths: 0, greenEnergy: false, isReferenceNoCommission: true, estimatedChannelCommissionEur: 0, clawbackMonths: 0, notes: 'Mostrada por transparencia independiente. Obligatoria para solicitar el Bono Social eléctrico.', score: 8.5, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-30td-audax', vertical: 'luz_30td', provider: 'Audax Renovables', name: 'Pyme Fija 3.0TD (6 Periodos)', tariffType: 'Tramos 3P', priceP1: 0.152, priceP2: 0.132, priceP3: 0.104, powerP1Year: 26.5, powerP2Year: 14.2, permanenceMonths: 12, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 680, clawbackMonths: 12, notes: 'Ideal para hostelería, panaderías y comercio con >15 kW. Incluye estudio de reactiva y maxímetro.', score: 9.1, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'] },
  { id: 'luz-30td-factor', vertical: 'luz_30td', provider: 'Factor Energía', name: 'Negocios Indexada + Gestión Reactiva', tariffType: 'Indexada', priceP1: 0.144, priceP2: 0.125, priceP3: 0.097, powerP1Year: 25.1, powerP2Year: 13.8, permanenceMonths: 12, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 820, clawbackMonths: 12, notes: 'Acceso a precio coste de mercado mayorista con fee fijo mínimo. Recomendada para naves y oficinas.', score: 9.3, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'luz-30td-endesa', vertical: 'luz_30td', provider: 'Endesa Empresas', name: 'Open Pyme 3.0TD Estable', tariffType: 'Fija 24h', priceP1: 0.139, priceP2: 0.139, priceP3: 0.139, powerP1Year: 28.9, powerP2Year: 15.1, permanenceMonths: 12, greenEnergy: false, isReferenceNoCommission: false, estimatedChannelCommissionEur: 590, clawbackMonths: 12, notes: 'Previsibilidad presupuestaria total para negocios multi-sede y comunidades de vecinos.', score: 8.5, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'luz-30td-naturgy', vertical: 'luz_30td', provider: 'Naturgy Empresas', name: 'Plan Pyme Eficiente 3.0TD', tariffType: 'Tramos 3P', priceP1: 0.158, priceP2: 0.134, priceP3: 0.109, powerP1Year: 27.4, powerP2Year: 14.5, permanenceMonths: 12, greenEnergy: true, isReferenceNoCommission: false, estimatedChannelCommissionEur: 620, clawbackMonths: 12, notes: 'Buena cobertura nacional y posibilidad de unificar factura de luz y gas industrial.', score: 8.6, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'gas-tur-referencia', vertical: 'gas', provider: 'TUR Regulada (Referencia)', name: 'Tarifa de Último Recurso (RL.1 / RL.2)', accessToll: 'RL.2', fixedEurMonth: 9.15, energyEurKwh: 0.056, permanenceMonths: 0, isReferenceNoCommission: true, estimatedChannelCommissionEur: 0, clawbackMonths: 0, notes: 'Referencia regulada oficial del Gobierno. Casi siempre la opción base más competitiva para hogares.', score: 9.6, updatedAt: UPDATED },
  { id: 'gas-naturgy-por-uso', vertical: 'gas', provider: 'Naturgy', name: 'Tarifa Por Uso Gas RL.2', accessToll: 'RL.2', fixedEurMonth: 11.4, energyEurKwh: 0.064, permanenceMonths: 0, isReferenceNoCommission: false, estimatedChannelCommissionEur: 55, clawbackMonths: 6, notes: 'Mercado libre sin permanencia con precio fijo 12 meses. Útil si quieres evitar revisiones trimestrales.', score: 8.4, updatedAt: UPDATED },
  { id: 'gas-endesa-conecta', vertical: 'gas', provider: 'Endesa', name: 'Conecta Gas RL.1 / RL.2', accessToll: 'RL.2', fixedEurMonth: 10.9, energyEurKwh: 0.062, permanenceMonths: 0, isReferenceNoCommission: false, estimatedChannelCommissionEur: 60, clawbackMonths: 6, notes: 'Una de las más competitivas del mercado libre sin cuota de mantenimiento obligatoria.', score: 8.6, updatedAt: UPDATED },
  { id: 'gas-totalenergies', vertical: 'gas', provider: 'TotalEnergies', name: 'A Tu Aire Gas', accessToll: 'RL.1', fixedEurMonth: 6.4, energyEurKwh: 0.066, permanenceMonths: 0, isReferenceNoCommission: false, estimatedChannelCommissionEur: 50, clawbackMonths: 6, notes: 'Fijo mensual muy contenido para pisos con agua caliente y cocina de gas (sin calefacción).', score: 8.3, updatedAt: UPDATED },
  { id: 'gas-repsol-mas', vertical: 'gas', provider: 'Repsol', name: 'Gas & Más Estable (RL.2 / RL.3)', accessToll: 'RL.3', fixedEurMonth: 14.5, energyEurKwh: 0.061, permanenceMonths: 0, isReferenceNoCommission: false, estimatedChannelCommissionEur: 75, clawbackMonths: 9, notes: 'Atractiva para consumos altos y negocios (hostelería, calderas comunitarias) + saldo en Waylet.', score: 8.5, updatedAt: UPDATED },
  { id: 'tel-digi-smart', vertical: 'teleco', segment: 'hogar', provider: 'DIGI', name: 'Fibra 600 Mb + Móvil 50 GB', fiberMbps: 600, mobileLines: 1, mobileGb: '50 GB acumulables', includesFixedPhone: false, promoPriceEurMonth: 25, promoMonths: 12, standardPriceEurMonth: 25, routerOrInstallFee: 0, permanenceMonths: 3, wholesaleNetworks: ['Digi', 'Movistar'], isReferenceNoCommission: true, estimatedChannelCommissionEur: 0, clawbackMonths: 0, notes: 'Referencia transparente sin comisión. Precio definitivo desde el primer día en zona Fibra Smart.', score: 9.5, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'] },
  { id: 'tel-o2-600', vertical: 'teleco', segment: 'hogar', provider: 'O2', name: 'Fibra 600 Mb + 60 GB + Fijo', fiberMbps: 600, mobileLines: 1, mobileGb: '60 GB', includesFixedPhone: true, promoPriceEurMonth: 35, promoMonths: 12, standardPriceEurMonth: 35, routerOrInstallFee: 0, permanenceMonths: 0, wholesaleNetworks: ['Movistar'], isReferenceNoCommission: true, estimatedChannelCommissionEur: 0, clawbackMonths: 0, notes: 'Referencia sin comisión sobre red directa Movistar, sin permanencia y sin subidas promocionales.', score: 9.2, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'tel-alemobil-500', vertical: 'teleco', segment: 'hogar', provider: 'Alemobil', name: 'Fibra 500 Mb + 2 Líneas Ilimitadas', fiberMbps: 500, mobileLines: 2, mobileGb: 'Ilimitados', includesFixedPhone: false, promoPriceEurMonth: 19.9, promoMonths: 12, standardPriceEurMonth: 29.9, routerOrInstallFee: 0, permanenceMonths: 12, wholesaleNetworks: ['Movistar', 'Orange'], isReferenceNoCommission: false, estimatedChannelCommissionEur: 85, clawbackMonths: 6, notes: 'Atención: cuota promo 12 meses (19,90 €) y luego 29,90 €. Aun así bate en coste real anual a casi todas.', score: 9.4, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'tel-orange-antidigi', vertical: 'teleco', segment: 'hogar', provider: 'Orange', name: 'Anti-Operador: Fibra 600 Mb + 2 Líneas (60+10 GB)', fiberMbps: 600, mobileLines: 2, mobileGb: '60 GB + 10 GB', includesFixedPhone: true, promoPriceEurMonth: 25, promoMonths: 12, standardPriceEurMonth: 50, routerOrInstallFee: 0, permanenceMonths: 12, wholesaleNetworks: ['Orange'], antiOperatorOrigin: ['DIGI', 'Lowi', 'Finetwork'], isReferenceNoCommission: false, estimatedChannelCommissionEur: 115, clawbackMonths: 6, notes: 'Oferta exclusiva de captación al portar desde DIGI/Lowi/Finetwork. Aviso: en mes 13 sube a 50 €/mes.', score: 9.0, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
  { id: 'tel-visalia-600', vertical: 'teleco', segment: 'hogar', provider: 'Visalia', name: 'Fibra 600 Mb + 100 GB', fiberMbps: 600, mobileLines: 1, mobileGb: '100 GB', includesFixedPhone: false, promoPriceEurMonth: 23.9, promoMonths: 12, standardPriceEurMonth: 28.9, routerOrInstallFee: 0, permanenceMonths: 12, wholesaleNetworks: ['Orange', 'Yoigo'], crossDiscountEnergyEurMonth: 3, crossBundleGroup: 'visalia', isReferenceNoCommission: false, estimatedChannelCommissionEur: 75, clawbackMonths: 6, notes: 'Incluye 3 €/mes de descuento cruzado al combinar con luz/gas Visalia (Pack Cuota Fija).', score: 8.9, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES'] },
  { id: 'tel-pepephone-1gb', vertical: 'teleco', segment: 'hogar', provider: 'Pepephone', name: 'Fibra 1 Gbps + 120 GB Acumulables', fiberMbps: 1000, mobileLines: 1, mobileGb: '120 GB acumulables', includesFixedPhone: false, promoPriceEurMonth: 38, promoMonths: 12, standardPriceEurMonth: 38, routerOrInstallFee: 0, permanenceMonths: 0, wholesaleNetworks: ['Yoigo', 'Orange'], crossDiscountEnergyEurMonth: 4, crossBundleGroup: 'pepephone', isReferenceNoCommission: false, estimatedChannelCommissionEur: 70, clawbackMonths: 4, notes: 'Sin permanencia y sin subidas. Descuenta 4 €/mes al vincular Pepeenergy.', score: 9.0, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'] },
  { id: 'tel-simyo-600', vertical: 'teleco', segment: 'hogar', provider: 'Simyo', name: 'Fibra 600 Mb + 100 GB', fiberMbps: 600, mobileLines: 1, mobileGb: '100 GB', includesFixedPhone: false, promoPriceEurMonth: 33.99, promoMonths: 12, standardPriceEurMonth: 33.99, routerOrInstallFee: 0, permanenceMonths: 3, wholesaleNetworks: ['Orange'], isReferenceNoCommission: false, estimatedChannelCommissionEur: 65, clawbackMonths: 4, notes: 'Estabilidad total sin trampa de subida tras el mes 12.', score: 8.7, updatedAt: UPDATED, regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'] },
  { id: 'tel-adamo-1gb', vertical: 'teleco', segment: 'hogar', provider: 'Adamo', name: 'Fibra 1 Gbps + GB Ilimitados (Promo 2m)', fiberMbps: 1000, mobileLines: 1, mobileGb: 'Ilimitados', includesFixedPhone: false, promoPriceEurMonth: 0, promoMonths: 2, standardPriceEurMonth: 34, routerOrInstallFee: 0, permanenceMonths: 12, wholesaleNetworks: ['Adamo', 'Orange'], isReferenceNoCommission: false, estimatedChannelCommissionEur: 90, clawbackMonths: 6, notes: 'Ejemplo perfecto del Coste Real 12m: 2 meses a 0 € + 10 meses a 34 € = 340 €/año (28,33 €/mes real).', score: 8.8, updatedAt: UPDATED, regionsAvailable: ['PENINSULA'] },
  { id: 'tel-sintetico-pyme', vertical: 'teleco', segment: 'empresa', provider: 'Plantilla Sintética Pyme (No oferta real)', name: 'Ejemplo Fibra 1 Gbps + 3 Líneas + Centralita', fiberMbps: 1000, mobileLines: 3, mobileGb: 'Ejemplo configurable', includesFixedPhone: true, includesCentralita: true, promoPriceEurMonth: 49, promoMonths: 12, standardPriceEurMonth: 69, routerOrInstallFee: 0, permanenceMonths: 12, wholesaleNetworks: ['Orange', 'Movistar'], isReferenceNoCommission: false, estimatedChannelCommissionEur: 240, clawbackMonths: 9, notes: 'Ejemplo sintético orientativo. Para comparativa B2B verificada usa la pestaña Teleco Empresas.', score: 8.5, updatedAt: UPDATED, regionsAvailable: ALL_REGIONS },
];

const SEED_EXPEDIENTES = [
  {
    id: 'EXP-2026-014',
    createdAt: '2026-11-18T10:20:00.000Z',
    clientName: 'Restaurante La Plaza SL',
    clientType: 'empresa',
    contactPhone: '612 345 678',
    contactEmail: 'admin@laplazasl.es',
    postalCode: '28004',
    supplyType: 'luz_30td',
    cupsOrLine: 'ES0022000098765432XY',
    currentProvider: 'Endesa (tarifa caducada)',
    targetProvider: 'Factor Energía',
    targetTariffName: 'Negocios Indexada + Gestión Reactiva',
    estimatedAnnualSavingEur: 2840,
    status: 'activo',
    grossCommissionEur: 820,
    partnerSplitPercent: 70,
    myNetCommissionEur: 574,
    clawbackMonths: 12,
    activationDate: '2026-11-26',
    clawbackEndDate: '2027-11-26',
    renewalAlertDate: '2027-10-15',
    rgpdAuditConsent: true,
    rgpdGuardianConsent: true,
    rgpdCommsConsent: true,
    sourceChannel: 'b2b_portal',
    notes: 'Incluye pre-contabilización mensual gratuita de 2 locales.',
  },
  {
    id: 'EXP-2026-015',
    createdAt: '2026-12-03T16:40:00.000Z',
    clientName: 'María José Navarro',
    clientType: 'hogar',
    contactPhone: '644 987 123',
    contactEmail: 'mjnavarro@ejemplo.es',
    postalCode: '46002',
    supplyType: 'luz_20td',
    cupsOrLine: 'ES0021000045678901ZZ',
    currentProvider: 'Iberdrola (con seguro oculto)',
    targetProvider: 'Imagina Energía',
    targetTariffName: 'Plan Sin Horas 24h',
    estimatedAnnualSavingEur: 318,
    status: 'liquidado',
    grossCommissionEur: 75,
    partnerSplitPercent: 70,
    myNetCommissionEur: 52.5,
    clawbackMonths: 6,
    activationDate: '2026-12-08',
    clawbackEndDate: '2027-06-08',
    renewalAlertDate: '2027-10-25',
    rgpdAuditConsent: true,
    rgpdGuardianConsent: true,
    rgpdCommsConsent: false,
    sourceChannel: 'web_auditor',
    notes: 'Se canceló servicio vampiro de 9,90 €/mes.',
  },
  {
    id: 'EXP-2026-016',
    createdAt: '2026-12-21T09:15:00.000Z',
    clientName: 'Clínica Dental Norte',
    clientType: 'empresa',
    contactPhone: '677 112 233',
    postalCode: '08008',
    supplyType: 'teleco',
    cupsOrLine: '930001122 · 3 líneas',
    currentProvider: 'Vodafone Empresas',
    targetProvider: 'Operador Pyme (Demo Sintética)',
    targetTariffName: 'Ejemplo Fibra 1 Gbps + 3 Líneas + Centralita',
    estimatedAnnualSavingEur: 492,
    status: 'tramitacion',
    grossCommissionEur: 240,
    partnerSplitPercent: 70,
    myNetCommissionEur: 168,
    clawbackMonths: 9,
    rgpdAuditConsent: true,
    rgpdGuardianConsent: true,
    rgpdCommsConsent: true,
    sourceChannel: 'whatsapp',
    notes: 'Portabilidad programada sin corte en horario comercial.',
  },
];

const SEED_B2B_INVOICES = [
  {
    id: 'B2B-101',
    createdAt: '2026-12-02T11:00:00.000Z',
    period: '2026-11',
    siteName: 'Restaurante Centro (Madrid)',
    supplyType: 'luz',
    pgcAccount: '628.0',
    pgcLabel: 'Suministro eléctrico',
    provider: 'Factor Energía',
    cupsOrRef: 'ES0022000098765432XY',
    postalCode: '28004',
    taxName: 'IVA',
    taxRatePercent: 21,
    baseImponible: 708.4,
    ieeOrSpecialTax: 36.22,
    taxAmount: 156.37,
    totalEur: 900.99,
    consumptionSummary: '3.550 kWh · 28 kW (3.0TD)',
    status: 'optimizada',
  },
  {
    id: 'B2B-102',
    createdAt: '2026-12-05T11:00:00.000Z',
    period: '2026-11',
    siteName: 'Restaurante Centro (Madrid)',
    supplyType: 'gas',
    pgcAccount: '628.1',
    pgcLabel: 'Gas natural / calefacción',
    provider: 'Repsol Gas',
    cupsOrRef: 'ES0217000033445566GH',
    postalCode: '28004',
    taxName: 'IVA',
    taxRatePercent: 21,
    baseImponible: 245.1,
    ieeOrSpecialTax: 9.8,
    taxAmount: 53.53,
    totalEur: 308.43,
    consumptionSummary: '3.680 kWh · RL.3',
    status: 'verificada',
  },
  {
    id: 'B2B-103',
    createdAt: '2026-12-07T09:30:00.000Z',
    period: '2026-11',
    siteName: 'Oficina Las Palmas',
    supplyType: 'teleco',
    pgcAccount: '629.4',
    pgcLabel: 'Telecomunicaciones e Internet',
    provider: 'Operador Pyme (Demo Sintética)',
    cupsOrRef: '928112233 · 3 líneas',
    postalCode: '35001',
    taxName: 'IGIC',
    taxRatePercent: 7,
    baseImponible: 49.0,
    ieeOrSpecialTax: 0,
    taxAmount: 3.43,
    totalEur: 52.43,
    consumptionSummary: 'Fibra 1 Gbps + Centralita',
    status: 'optimizada',
  },
  {
    id: 'B2B-104',
    createdAt: '2026-12-10T14:20:00.000Z',
    period: '2026-11',
    siteName: 'Almacén Valencia',
    supplyType: 'luz',
    pgcAccount: '628.0',
    pgcLabel: 'Suministro eléctrico',
    provider: 'Endesa Empresas',
    cupsOrRef: 'ES0021000088112233KL',
    postalCode: '46002',
    taxName: 'IVA',
    taxRatePercent: 21,
    baseImponible: 398.5,
    ieeOrSpecialTax: 20.37,
    taxAmount: 87.96,
    totalEur: 506.83,
    consumptionSummary: '1.640 kWh · Reactiva detectada',
    status: 'alerta_sobrecoste',
  },
];

const SEED_COLLABORATORS = [
  {
    id: 'COL-001',
    code: 'FINCAS-MAYOR',
    name: 'Administración de Fincas Mayor SL',
    category: 'fincas',
    commissionSharePercent: 25,
    contactPhone: '910 222 333',
    leadsCount: 1,
    createdAt: '2026-11-10T09:00:00.000Z',
  },
  {
    id: 'COL-002',
    code: 'GESTORIA-NORTE',
    name: 'Asesoría Fiscal Norte',
    category: 'gestoria',
    commissionSharePercent: 20,
    contactPhone: '934 555 666',
    leadsCount: 1,
    createdAt: '2026-11-22T12:00:00.000Z',
  },
  {
    id: 'COL-003',
    code: 'AMIGO-10',
    name: 'Canal Referidos Hogar',
    category: 'particular',
    commissionSharePercent: 15,
    contactPhone: '600 000 000',
    leadsCount: 0,
    createdAt: '2026-12-01T10:00:00.000Z',
  },
];

const B2B_VERIFIED_DATE = '2027-01-01';
const SEED_ENTERPRISE_TELECOM = [
  {
    id: 'b2b-conn-o2-600',
    category: 'conectividad_movil',
    provider: 'O2',
    name: 'Fibra 600 Mb por sede + Móvil 60 GB + Adicionales 5G+ (50 GB)',
    verificationStatus: 'verificado_publico',
    priceBasis: 'iva_21_incluido',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'O2 España — Tarifas públicas oficiales (Fibra/Móvil + Móvil 50 GB)',
    sourceUrl: 'https://o2online.es/fibra-y-movil/',
    wholesaleNetworks: ['Movistar'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 0,
    fiberMbps: 600,
    includedSites: 1,
    extraSiteFiberEurMonth: 35,
    setupFeePerSiteEur: 0,
    includedMobileLines: 1,
    mobileDataLabel: '60 GB principal + 50 GB por línea extra (5G+)',
    extraMobileLineEurMonth: 7,
    billingModel: 'por_sede',
    minExtensions: 0,
    includedExtensions: 0,
    baseMonthlyEur: 35,
    monthlyNoCommitmentEur: 35,
    perExtensionEurMonth: null,
    includedGeographicNumbers: 1,
    extraGeographicNumberEurMonth: null,
    includedOutboundMinutesLabel: 'Ilimitadas nacionales fijo y móvil',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 0,
    extraAiMinuteEur: null,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: false,
      geographicNumbers: true,
      ivrAndQueues: false,
      schedulesAndForwarding: false,
      callRecording: 'no_disponible',
      analyticsReports: false,
      aiCallReception: 'no_disponible',
      aiTranscriptionSummary: 'no_disponible',
      crmAndTickets: 'no_disponible',
      crmIntegrationsList: [],
      callLogExport: false,
    },
    exclusions: [
      'Tarifa de carácter general sin SLA empresarial, sin IP fija estática y sin backup 4G/5G integrado.',
      'No incluye centralita VoIP multipuesto; en multisede se combina con centralita cloud independiente.',
      'MultiSIM opcional: +5 €/mes (IVA 21% incl.) por dispositivo adicional. Excluye llamadas internacionales/especiales.',
    ],
    notes: 'Precio público verificado (35 € IVA incl. por sede con fibra 600 Mb + 60 GB + fijo; líneas extra 50 GB a 7 € IVA incl.). En Canarias/Ceuta/Melilla se descuenta el 21% IVA para aplicar IGIC/IPSI.',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-conn-o2-1gb',
    category: 'conectividad_movil',
    provider: 'O2',
    name: 'Fibra 1 Gbps por sede + Móvil 120 GB + Adicionales 5G+ (100 GB)',
    verificationStatus: 'verificado_publico',
    priceBasis: 'iva_21_incluido',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'O2 España — Tarifas públicas oficiales (Fibra 1 Gb + Móvil 100 GB)',
    sourceUrl: 'https://o2online.es/fibra-y-movil/',
    wholesaleNetworks: ['Movistar'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 0,
    fiberMbps: 1000,
    includedSites: 1,
    extraSiteFiberEurMonth: 38,
    setupFeePerSiteEur: 0,
    includedMobileLines: 1,
    mobileDataLabel: '120 GB principal + 100 GB por línea extra (5G+)',
    extraMobileLineEurMonth: 10,
    billingModel: 'por_sede',
    minExtensions: 0,
    includedExtensions: 0,
    baseMonthlyEur: 38,
    monthlyNoCommitmentEur: 38,
    perExtensionEurMonth: null,
    includedGeographicNumbers: 1,
    extraGeographicNumberEurMonth: null,
    includedOutboundMinutesLabel: 'Ilimitadas nacionales fijo y móvil',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 0,
    extraAiMinuteEur: null,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: false,
      geographicNumbers: true,
      ivrAndQueues: false,
      schedulesAndForwarding: false,
      callRecording: 'no_disponible',
      analyticsReports: false,
      aiCallReception: 'no_disponible',
      aiTranscriptionSummary: 'no_disponible',
      crmAndTickets: 'no_disponible',
      crmIntegrationsList: [],
      callLogExport: false,
    },
    exclusions: [
      'Sin SLA empresarial garantizado, sin IP fija estática ni respaldo 4G/5G automático.',
      'Sin centralita VoIP nativa ni integración CRM.',
      'MultiSIM opcional: +5 €/mes (IVA 21% incl.). Llamadas especiales/roaming fuera EEE no incluidas.',
    ],
    notes: 'Precio público verificado (38 € IVA incl. por sede fibra 1 Gbps + 120 GB + fijo; líneas adicionales 100 GB a 10 € IVA incl.; opción 150 GB a 15 € o 300 GB a 20 €).',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-pbx-zadarma-estandar',
    category: 'centralita_voip_ia',
    provider: 'Zadarma',
    name: 'Centralita Virtual Estándar (5 ext. base) + Agente IA por uso',
    verificationStatus: 'verificado_publico',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Zadarma España — Tarifas públicas PBX y Agente Voz IA',
    sourceUrl: 'https://zadarma.com/es/tariffs/plans/',
    wholesaleNetworks: ['Movistar', 'Orange'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 0,
    fiberMbps: 0,
    includedSites: 0,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: 0,
    includedMobileLines: 0,
    mobileDataLabel: 'No incluye fibra ni SIM (servicio VoIP en la nube)',
    extraMobileLineEurMonth: null,
    billingModel: 'por_cuenta',
    minExtensions: 1,
    includedExtensions: 5,
    baseMonthlyEur: 0,
    monthlyNoCommitmentEur: 0,
    perExtensionEurMonth: 2,
    includedGeographicNumbers: 0,
    extraGeographicNumberEurMonth: 1.7,
    includedOutboundMinutesLabel: 'Pago por uso (tarificación por segundos)',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 0,
    extraAiMinuteEur: 0.07,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'incluida',
      analyticsReports: true,
      aiCallReception: 'opcional_extra',
      aiTranscriptionSummary: 'opcional_extra',
      crmAndTickets: 'incluido',
      crmIntegrationsList: ['Teamsale CRM', 'Zoho', 'Salesforce', 'HubSpot', 'Zendesk', 'Slack', 'API'],
      callLogExport: true,
    },
    exclusions: [
      'No incluye conectividad de fibra ni líneas móviles (combinar con proveedor de red).',
      'Sin cuota solo si hay recarga de saldo trimestral (si no, mantenimiento 4 €/mes sin IVA).',
      'Grabación básica 200 MB (~14 h); llamadas salientes y números geográficos se pagan aparte.',
    ],
    notes: 'Servicio de proveedor tercero. Permite recepción IA desde 0,07 €/min (sin IVA) según modelo seleccionado en su panel.',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-pbx-zadarma-microempresa',
    category: 'centralita_voip_ia',
    provider: 'Zadarma',
    name: 'Paquete Microempresa UE (10 ext. + 2.000 min + 100 min IA)',
    verificationStatus: 'verificado_publico',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Zadarma España — Paquete Microempresa UE (comparativa oficial 2026)',
    sourceUrl: 'https://zadarma.com/es/blog/comparativa-centralita-virtual/',
    wholesaleNetworks: ['Movistar', 'Orange'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 12,
    fiberMbps: 0,
    includedSites: 0,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: 0,
    includedMobileLines: 0,
    mobileDataLabel: 'Servicio Cloud PBX + IA (combinar con fibra/móvil)',
    extraMobileLineEurMonth: null,
    billingModel: 'por_cuenta',
    minExtensions: 1,
    includedExtensions: 10,
    baseMonthlyEur: 18,
    monthlyNoCommitmentEur: 22,
    perExtensionEurMonth: 2,
    includedGeographicNumbers: 2,
    extraGeographicNumberEurMonth: 1.7,
    includedOutboundMinutesLabel: '2.000 min/mes fijos y móviles UE',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 100,
    extraAiMinuteEur: 0.07,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'incluida',
      analyticsReports: true,
      aiCallReception: 'incluida',
      aiTranscriptionSummary: 'incluida',
      crmAndTickets: 'incluido',
      crmIntegrationsList: ['Teamsale CRM', 'Zoho', 'Salesforce', 'HubSpot', 'MS Teams', 'Zendesk', 'API'],
      callLogExport: true,
    },
    exclusions: [
      'No incluye fibra por sede ni SIM móviles.',
      'Precio 18 €/mes requiere pago anual (12m); en pago mensual sin permanencia sube a 22 €/mes sin IVA.',
      'Incluye 2 GB grabación (~142 h), 400 min transcripción/reconocimiento voz y 100 min agente IA/mes.',
    ],
    notes: 'Centralita cloud + complementos IA ofrecidos por proveedor tercero. Portabilidad gratuita sujeta a prepago anual.',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-pbx-zadarma-empresa',
    category: 'centralita_voip_ia',
    provider: 'Zadarma',
    name: 'Paquete Empresa UE (20 ext. + 200 min IA + 1.000 min transcripción)',
    verificationStatus: 'verificado_publico',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Zadarma España — Paquete Empresa UE (comparativa oficial 2026)',
    sourceUrl: 'https://zadarma.com/es/blog/comparativa-centralita-virtual/',
    wholesaleNetworks: ['Movistar', 'Orange'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 12,
    fiberMbps: 0,
    includedSites: 0,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: 0,
    includedMobileLines: 0,
    mobileDataLabel: 'Servicio Cloud PBX + IA (combinar con fibra/móvil)',
    extraMobileLineEurMonth: null,
    billingModel: 'por_cuenta',
    minExtensions: 1,
    includedExtensions: 20,
    baseMonthlyEur: 36,
    monthlyNoCommitmentEur: 44,
    perExtensionEurMonth: 2,
    includedGeographicNumbers: 4,
    extraGeographicNumberEurMonth: 1.7,
    includedOutboundMinutesLabel: 'Bono amplio fijos y móviles UE (8 canales salientes)',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 200,
    extraAiMinuteEur: 0.07,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'incluida',
      analyticsReports: true,
      aiCallReception: 'incluida',
      aiTranscriptionSummary: 'incluida',
      crmAndTickets: 'incluido',
      crmIntegrationsList: ['Teamsale CRM', 'Zoho', 'Salesforce', 'HubSpot', 'MS Teams', 'Zendesk', 'API'],
      callLogExport: true,
    },
    exclusions: [
      'No incluye conectividad FTTH ni líneas móviles corporativas.',
      '36 €/mes en modalidad anual (12m); 44 €/mes sin compromiso.',
      'Grabación 5 GB (~354 h); exceso de agente IA facturado desde 0,07 €/min sin IVA.',
    ],
    notes: 'Solución cloud de tercero escalable multisede con 12 menús IVR, 8 canales salientes simultáneos y exportación API.',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-pbx-ringover-smart',
    category: 'centralita_voip_ia',
    provider: 'Ringover',
    name: 'Plan SMART Cloud PBX (Transcripción y Resumen IA incluidos)',
    verificationStatus: 'verificado_publico',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Ringover España — Tarifas públicas web oficial',
    sourceUrl: 'https://www.ringover.es/tarifas',
    wholesaleNetworks: ['Movistar', 'Orange'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 12,
    fiberMbps: 0,
    includedSites: 0,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: 0,
    includedMobileLines: 0,
    mobileDataLabel: 'Servicio Cloud PBX (combinar con fibra/móvil)',
    extraMobileLineEurMonth: null,
    billingModel: 'por_usuario',
    minExtensions: 3,
    includedExtensions: 0,
    baseMonthlyEur: 0,
    monthlyNoCommitmentEur: 34,
    perExtensionEurMonth: 24,
    includedGeographicNumbers: 3,
    extraGeographicNumberEurMonth: 5,
    includedOutboundMinutesLabel: 'Ilimitadas a +110 destinos EEE/UE (Suiza excluida)',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 100,
    includedAiMinutesMonth: 0,
    extraAiMinuteEur: 0.19,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: false,
      schedulesAndForwarding: true,
      callRecording: 'incluida',
      analyticsReports: true,
      aiCallReception: 'opcional_extra',
      aiTranscriptionSummary: 'incluida',
      crmAndTickets: 'no_disponible',
      crmIntegrationsList: [],
      callLogExport: true,
    },
    exclusions: [
      'Mínimo obligatorio de 3 usuarios (coste mínimo 72 €/mes anual o 102 €/mes mensual sin IVA).',
      'El plan SMART no incluye colas avanzadas prioritarias ni integraciones nativas con CRM/Helpdesk.',
      'Suiza excluida de llamadas ilimitadas; grabación conservada 6 meses (historial 6–12m RGPD).',
    ],
    notes: 'Centralita de proveedor tercero. Precio 24 €/usuario/mes (anual 12m) o 34 €/usuario/mes (mensual) sin IVA.',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-pbx-ringover-business-airo',
    category: 'centralita_voip_ia',
    provider: 'Ringover',
    name: 'Plan BUSINESS (+100 CRM, Colas) + Recepción IA Airo Starter',
    verificationStatus: 'verificado_publico',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Ringover España — Tarifas públicas BUSINESS y Airo Starter',
    sourceUrl: 'https://www.ringover.es/tarifas',
    wholesaleNetworks: ['Movistar', 'Orange'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 12,
    fiberMbps: 0,
    includedSites: 0,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: 0,
    includedMobileLines: 0,
    mobileDataLabel: 'Servicio Cloud PBX + IA + CRM (combinar con fibra/móvil)',
    extraMobileLineEurMonth: null,
    billingModel: 'por_usuario',
    minExtensions: 3,
    includedExtensions: 0,
    baseMonthlyEur: 0,
    monthlyNoCommitmentEur: 69,
    perExtensionEurMonth: 49,
    includedGeographicNumbers: 3,
    extraGeographicNumberEurMonth: 5,
    includedOutboundMinutesLabel: 'Ilimitadas a +110 destinos EEE/UE (Suiza excluida)',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 100,
    includedAiMinutesMonth: 1500,
    extraAiMinuteEur: 0.19,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'incluida',
      analyticsReports: true,
      aiCallReception: 'opcional_extra',
      aiTranscriptionSummary: 'incluida',
      crmAndTickets: 'incluido',
      crmIntegrationsList: ['HubSpot', 'Salesforce', 'Zoho', 'Odoo', 'Pipedrive', 'Zendesk', 'Freshdesk', 'Webhooks/API'],
      callLogExport: true,
    },
    exclusions: [
      'Mínimo 3 usuarios (49 €/u/mes anual 12m o 69 €/u/mes mensual sin IVA).',
      'Airo Starter (+100 €/mes anual 12m sin IVA; 120 €/mes mensual) cubre hasta 20 conv./día (10s–5min); exceso 0,39 €/conv. y salientes IA 0,19 €/min.',
      'No incluye conectividad de fibra ni SIM móviles; WhatsApp Airo requiere plan Unified y tarifas Meta aparte.',
    ],
    notes: 'Incluye +100 integraciones CRM/tickets, grabación 12m RGPD, colas hasta 20 llamadas simultáneas y CRM Autofill IA.',
    isReferenceNoCommission: true,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 0,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-quote-multisede-pro',
    category: 'paquete_integral',
    provider: 'Cotización Operador Empresas (Pendiente)',
    name: 'Proyecto Convergente Multisede (IP fija + Backup 4G/5G + SLA)',
    verificationStatus: 'presupuesto_pendiente',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Pendiente de cotización privada de canal B2B',
    wholesaleNetworks: ['Movistar', 'Orange', 'Vodafone'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 24,
    fiberMbps: 1000,
    includedSites: 1,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: null,
    includedMobileLines: 1,
    mobileDataLabel: 'A dimensionar según flota (datos compartidos o ilimitados)',
    extraMobileLineEurMonth: null,
    billingModel: 'bajo_presupuesto',
    minExtensions: 1,
    includedExtensions: 0,
    baseMonthlyEur: null,
    perExtensionEurMonth: null,
    includedGeographicNumbers: 1,
    extraGeographicNumberEurMonth: null,
    includedOutboundMinutesLabel: 'Según pliego corporativo',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 0,
    extraAiMinuteEur: null,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'incluida',
      backup4g5g: 'incluido',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'opcional_extra',
      analyticsReports: true,
      aiCallReception: 'opcional_extra',
      aiTranscriptionSummary: 'opcional_extra',
      crmAndTickets: 'opcional_extra',
      crmIntegrationsList: ['Según integrador (API / SIP / Teams)'],
      callLogExport: true,
    },
    exclusions: [
      'Sin precio público vinculante: requiere estudio de cobertura FTTH empresarial, IP fija, backup 4G/5G y SLA por sede.',
      'No se computa ahorro hasta adjuntar oferta real firmada en el Panel Partner.',
    ],
    notes: 'Usa esta ficha como referencia para solicitudes corporativas que exigen IP fija estática, SLA crítico o fibra dedicada.',
    isReferenceNoCommission: false,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 12,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-quote-ucaas-teams',
    category: 'centralita_voip_ia',
    provider: 'Cotización Integrador UCaaS / SIP (Pendiente)',
    name: 'Centralita Corporativa Direct Routing / Agente IA a Medida',
    verificationStatus: 'presupuesto_pendiente',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Pendiente de presupuesto a medida (sin tarifario público)',
    wholesaleNetworks: ['Movistar', 'Orange'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 12,
    fiberMbps: 0,
    includedSites: 0,
    extraSiteFiberEurMonth: null,
    setupFeePerSiteEur: null,
    includedMobileLines: 0,
    mobileDataLabel: 'No incluye conectividad física',
    extraMobileLineEurMonth: null,
    billingModel: 'bajo_presupuesto',
    minExtensions: 5,
    includedExtensions: 0,
    baseMonthlyEur: null,
    perExtensionEurMonth: null,
    includedGeographicNumbers: 0,
    extraGeographicNumberEurMonth: null,
    includedOutboundMinutesLabel: 'Bolsa de minutos SIP a dimensionar',
    recordingAddonEurMonth: 0,
    aiReceptionAddonEurMonth: 0,
    includedAiMinutesMonth: 0,
    extraAiMinuteEur: null,
    crmAddonPerUserEurMonth: 0,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'no_disponible',
      backup4g5g: 'no_disponible',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'opcional_extra',
      analyticsReports: true,
      aiCallReception: 'opcional_extra',
      aiTranscriptionSummary: 'opcional_extra',
      crmAndTickets: 'opcional_extra',
      crmIntegrationsList: ['Microsoft Teams Direct Routing', 'ERP/CRM vía API'],
      callLogExport: true,
    },
    exclusions: [
      'Requiere dimensionar canales SIP simultáneos, retención legal de grabaciones, flujos IVR y horas de puesta en marcha.',
    ],
    notes: 'Representa integradores UCaaS españoles que únicamente cotizan por proyecto.',
    isReferenceNoCommission: false,
    estimatedChannelCommissionEur: 0,
    clawbackMonths: 12,
    updatedAt: B2B_VERIFIED_DATE,
  },
  {
    id: 'b2b-synth-partner-pyme',
    category: 'paquete_integral',
    provider: 'Plantilla Sintética Partner (No oferta real)',
    name: 'Simulación Pack Canal Pyme (Fibra 1 Gbps + Móviles + PBX)',
    verificationStatus: 'ejemplo_sintetico',
    priceBasis: 'sin_impuestos',
    verifiedAt: B2B_VERIFIED_DATE,
    sourceLabel: 'Datos sintéticos editables para pruebas de distribución interna',
    wholesaleNetworks: ['Orange', 'Movistar'],
    regionsAvailable: ALL_REGIONS,
    permanenceMonths: 12,
    fiberMbps: 1000,
    includedSites: 1,
    extraSiteFiberEurMonth: 32,
    setupFeePerSiteEur: 0,
    includedMobileLines: 3,
    mobileDataLabel: 'Líneas móviles pyme (ejemplo 50–100 GB)',
    extraMobileLineEurMonth: 8,
    billingModel: 'por_cuenta',
    minExtensions: 1,
    includedExtensions: 3,
    baseMonthlyEur: 55,
    monthlyNoCommitmentEur: 69,
    perExtensionEurMonth: 6,
    includedGeographicNumbers: 1,
    extraGeographicNumberEurMonth: 2.5,
    includedOutboundMinutesLabel: 'Bono pyme ejemplo (sin vincular a operador real)',
    recordingAddonEurMonth: 9,
    aiReceptionAddonEurMonth: 45,
    includedAiMinutesMonth: 200,
    extraAiMinuteEur: 0.12,
    crmAddonPerUserEurMonth: 3,
    features: {
      portabilityIncluded: true,
      multiSiteCapable: true,
      fixedIpAvailable: 'opcional_extra',
      backup4g5g: 'opcional_extra',
      voipPbx: true,
      geographicNumbers: true,
      ivrAndQueues: true,
      schedulesAndForwarding: true,
      callRecording: 'opcional_extra',
      analyticsReports: true,
      aiCallReception: 'opcional_extra',
      aiTranscriptionSummary: 'opcional_extra',
      crmAndTickets: 'opcional_extra',
      crmIntegrationsList: ['Webhook genérico / CSV (según tarifa real)'],
      callLogExport: true,
    },
    exclusions: [
      'NO es una oferta comercial publicada ni vinculada a ningún operador.',
      'Sirve únicamente como plantilla editable en el Panel Partner hasta cargar tus acuerdos privados.',
    ],
    notes: 'Reemplaza sus importes y marca en el Panel Partner → Teleco Empresas B2B cuando tengas cotizaciones reales.',
    isReferenceNoCommission: false,
    estimatedChannelCommissionEur: 220,
    clawbackMonths: 9,
    updatedAt: B2B_VERIFIED_DATE,
  },
];

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial = {
      tariffs: SEED_TARIFFS,
      enterpriseTelecom: SEED_ENTERPRISE_TELECOM,
      expedientes: SEED_EXPEDIENTES,
      b2bInvoices: SEED_B2B_INVOICES,
      collaborators: SEED_COLLABORATORS,
      partnerSettings: DEFAULT_PARTNER_SETTINGS,
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
  }
}

function readStore() {
  ensureStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
    if (!Array.isArray(parsed.tariffs)) parsed.tariffs = SEED_TARIFFS;
    if (!Array.isArray(parsed.enterpriseTelecom) || parsed.enterpriseTelecom.length === 0) {
      parsed.enterpriseTelecom = SEED_ENTERPRISE_TELECOM;
    }
    if (!Array.isArray(parsed.expedientes)) parsed.expedientes = SEED_EXPEDIENTES;
    if (!Array.isArray(parsed.b2bInvoices)) parsed.b2bInvoices = SEED_B2B_INVOICES;
    if (!Array.isArray(parsed.collaborators)) parsed.collaborators = SEED_COLLABORATORS;
    if (!parsed.partnerSettings) parsed.partnerSettings = DEFAULT_PARTNER_SETTINGS;
    return parsed;
  } catch {
    return {
      tariffs: SEED_TARIFFS,
      enterpriseTelecom: SEED_ENTERPRISE_TELECOM,
      expedientes: SEED_EXPEDIENTES,
      b2bInvoices: SEED_B2B_INVOICES,
      collaborators: SEED_COLLABORATORS,
      partnerSettings: DEFAULT_PARTNER_SETTINGS,
    };
  }
}

function writeStore(next) {
  ensureStore();
  const tmpPath = path.join(DATA_DIR, 'store.tmp.json');
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function addMonthsIso(dateIso, months) {
  const d = new Date(dateIso);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

const SPANISH_FIXED_HOLIDAYS_MMDD = new Set([
  '01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25',
]);

let pvpcCache = { dateKey: '', expiresAt: 0, data: null };

function getMadridDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function formatMadridDateLabel(now = new Date()) {
  return now.toLocaleDateString('es-ES', {
    timeZone: 'Europe/Madrid',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function classify20TdPeriod(dateKey, hour) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const mmdd = dateKey.slice(5, 10);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (dow === 0 || dow === 6 || SPANISH_FIXED_HOLIDAYS_MMDD.has(mmdd)) {
    return 'valle';
  }
  if (hour < 8) return 'valle';
  if ((hour >= 10 && hour < 14) || (hour >= 18 && hour < 22)) return 'punta';
  return 'llano';
}

function computeBest4hWindow(hours) {
  if (!Array.isArray(hours) || hours.length < 4) return '02:00 – 06:00';
  let bestStart = 0;
  let bestSum = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= hours.length - 4; i += 1) {
    const sum =
      hours[i].priceEurKwh +
      hours[i + 1].priceEurKwh +
      hours[i + 2].priceEurKwh +
      hours[i + 3].priceEurKwh;
    if (sum < bestSum) {
      bestSum = sum;
      bestStart = i;
    }
  }
  return `${String(bestStart).padStart(2, '0')}:00 – ${String(bestStart + 4).padStart(2, '0')}:00`;
}

function buildPvpcCurve(dateKey = getMadridDateKey()) {
  const baseProfile = [
    0.132, 0.125, 0.121, 0.119, 0.122, 0.129, 0.141, 0.155,
    0.205, 0.221, 0.289, 0.296, 0.282, 0.264, 0.218, 0.194,
    0.198, 0.228, 0.292, 0.304, 0.285, 0.269, 0.211, 0.154,
  ];
  const hours = baseProfile.map((priceEurKwh, hour) => ({
    hour,
    priceEurKwh,
    period: classify20TdPeriod(dateKey, hour),
  }));
  const prices = hours.map((h) => h.priceEurKwh);
  const avgPrice = Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(3));
  const minPrice = Number(Math.min(...prices).toFixed(3));
  const maxPrice = Number(Math.max(...prices).toFixed(3));
  return {
    dateLabel: formatMadridDateLabel(),
    sourceNote: 'Curva horaria orientativa PVPC 2.0TD (Península, sin impuestos)',
    isLiveRee: false,
    updatedAtLabel: new Date().toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }),
    avgPrice,
    minPrice,
    maxPrice,
    bestHoursRange: computeBest4hWindow(hours),
    hours,
  };
}

async function fetchLiveReePvpc() {
  const dateKey = getMadridDateKey();
  if (pvpcCache.data && pvpcCache.dateKey === dateKey && Date.now() < pvpcCache.expiresAt) {
    return pvpcCache.data;
  }

  const startedAt = performance.now();
  try {
    const url = `https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real?start_date=${dateKey}T00:00&end_date=${dateKey}T23:59&time_trunc=hour`;
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      throw new Error(`REE HTTP ${response.status}`);
    }
    const json = await response.json();
    const series = Array.isArray(json?.included)
      ? json.included.find(
          (item) =>
            String(item?.id) === '1001' ||
            /pvpc/i.test(String(item?.type || item?.attributes?.title || ''))
        )
      : null;
    const rawValues = series?.attributes?.values;
    if (!Array.isArray(rawValues) || rawValues.length < 20) {
      throw new Error('Serie PVPC incompleta en respuesta REE');
    }

    const byHour = new Map();
    for (const entry of rawValues) {
      const dt = String(entry?.datetime || '');
      const m = dt.match(/T(\d{2}):/);
      const valMwh = Number(entry?.value);
      if (!m || !Number.isFinite(valMwh)) continue;
      const hour = Number(m[1]);
      if (hour < 0 || hour > 23) continue;
      byHour.set(hour, {
        hour,
        priceEurKwh: Number((valMwh / 1000).toFixed(4)),
        period: classify20TdPeriod(dateKey, hour),
      });
    }

    const hours = Array.from(byHour.values()).sort((a, b) => a.hour - b.hour);
    if (hours.length < 20) {
      throw new Error('Menos de 20 horas válidas tras normalizar REE');
    }

    const prices = hours.map((h) => h.priceEurKwh);
    const avgPrice = Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(3));
    const minPrice = Number(Math.min(...prices).toFixed(3));
    const maxPrice = Number(Math.max(...prices).toFixed(3));

    const data = {
      dateLabel: formatMadridDateLabel(),
      sourceNote: 'Datos oficiales Red Eléctrica (REE · ESIOS PVPC 2.0TD Península, sin impuestos)',
      isLiveRee: true,
      updatedAtLabel: new Date().toLocaleTimeString('es-ES', {
        timeZone: 'Europe/Madrid',
        hour: '2-digit',
        minute: '2-digit',
      }),
      avgPrice,
      minPrice,
      maxPrice,
      bestHoursRange: computeBest4hWindow(hours),
      hours,
    };

    pvpcCache = {
      dateKey,
      expiresAt: Date.now() + 30 * 60 * 1000,
      data,
    };

    emitMetric('ree.pvpc_fetch', 1, { outcome: 'success' });
    emitMetric('ree.pvpc_duration_ms', Math.round(performance.now() - startedAt), { outcome: 'success' });
    return data;
  } catch {
    const fallback = buildPvpcCurve(dateKey);
    pvpcCache = {
      dateKey,
      expiresAt: Date.now() + 5 * 60 * 1000,
      data: fallback,
    };
    emitMetric('ree.pvpc_fetch', 1, { outcome: 'fallback' });
    emitMetric('ree.pvpc_duration_ms', Math.round(performance.now() - startedAt), { outcome: 'fallback' });
    return fallback;
  }
}

function parseInvoiceText(text, fileName) {
  const clean = (text || '').replace(/\s+/g, ' ');
  const cupsMatch = clean.match(/\bES\s?0\d{3}\s?\d{4}\s?\d{4}\s?\d{4}\s?[A-Z0-9]{2,4}\b/i);
  const cups = cupsMatch ? cupsMatch[0].replace(/\s+/g, '').toUpperCase() : undefined;

  const cpMatch = clean.match(/\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/);
  const postalCode = cpMatch ? cpMatch[0] : '28010';

  const totalMatches = [...clean.matchAll(/(?:total\s+(?:factura|a\s+pagar|importe)|importe\s+total)[^\d]{0,18}(\d{1,4}[.,]\d{2})/gi)];
  const rawTotal = totalMatches.length > 0 ? totalMatches[totalMatches.length - 1][1] : null;
  const currentTotalEurPeriod = rawTotal ? Number.parseFloat(rawTotal.replace('.', '').replace(',', '.')) : 98.5;

  const isTeleco = /fibra|móvil|movil|gigas|portabilidad|líneas|lineas|centralita/i.test(clean);
  const isGas = !isTeleco && /\b(gas\s+natural|rl\.?[1-4]|término\s+fijo\s+gas|pcs\s+kwh)\b/i.test(clean);
  const is30td = /\b3\.?0\s?td\b/i.test(clean) || /\b6\.?1\s?td\b/i.test(clean) || /energía\s+reactiva|maxímetro/i.test(clean);
  const hasBonoSocial = /bono\s+social/i.test(clean);
  const hasReactive = /energía\s+reactiva|reactiva\s+exceso/i.test(clean);

  const vampireMatch = clean.match(/(servielectric|servigas|ok\s+luz|protección\s+de?\s?pagos|asistencia\s+24h|mantenimiento\s+integral)/i);
  const kwhMatches = [...clean.matchAll(/(\d{2,4}(?:[.,]\d{1,2})?)\s*kWh/gi)]
    .map((m) => Number.parseFloat(m[1].replace(',', '.')))
    .filter((v) => v > 5 && v < 25000);

  const totalKwh = kwhMatches.length > 0 ? Math.min(is30td ? 12000 : 1200, Math.max(...kwhMatches)) : is30td ? 3200 : 290;

  if (isTeleco) {
    return {
      source: 'pdf_upload',
      fileName,
      segment: /empresa|centralita|cif/i.test(clean) ? 'empresa' : 'hogar',
      supplyType: 'teleco',
      provider: /movistar/i.test(clean) ? 'Movistar' : /vodafone/i.test(clean) ? 'Vodafone' : /orange/i.test(clean) ? 'Orange' : 'Operador detectado',
      cups: cups || 'Línea PDF',
      postalCode,
      billingDays: 30,
      currentFiberMbps: /1\s?gb|1000\s?mb/i.test(clean) ? 1000 : 600,
      currentMobileLines: /2\s+líneas|2\s+lineas/i.test(clean) ? 2 : 1,
      currentPromoPrice: 29,
      currentPostPromoPrice: Number.isFinite(currentTotalEurPeriod) ? currentTotalEurPeriod : 59,
      currentOperator: /digi/i.test(clean) ? 'DIGI' : /lowi/i.test(clean) ? 'Lowi' : 'Tradicional',
      currentTotalEurPeriod: Number.isFinite(currentTotalEurPeriod) ? currentTotalEurPeriod : 59,
    };
  }

  if (isGas) {
    return {
      source: 'pdf_upload',
      fileName,
      segment: 'hogar',
      supplyType: 'gas',
      provider: /naturgy/i.test(clean) ? 'Naturgy' : /repsol/i.test(clean) ? 'Repsol' : /endesa/i.test(clean) ? 'Endesa' : 'Comercializadora de gas',
      cups,
      postalCode,
      billingDays: 30,
      gasToll: /rl\.?3/i.test(clean) ? 'RL.3' : /rl\.?1/i.test(clean) ? 'RL.1' : 'RL.2',
      gasKwhPeriod: totalKwh || 620,
      currentTotalEurPeriod: Number.isFinite(currentTotalEurPeriod) ? currentTotalEurPeriod : 76,
    };
  }

  const powerMatch = clean.match(/(?:potencia\s+(?:contratada|p1)?)[^\d]{0,16}(\d{1,2}[.,]\d{1,2})\s*kW/i);
  const powerKw = powerMatch ? Number.parseFloat(powerMatch[1].replace(',', '.')) : is30td ? 24 : 4.6;

  return {
    source: 'pdf_upload',
    fileName,
    segment: is30td ? 'empresa' : 'hogar',
    supplyType: is30td ? 'luz_30td' : 'luz_20td',
    provider: /iberdrola/i.test(clean) ? 'Iberdrola' : /endesa/i.test(clean) ? 'Endesa' : /naturgy/i.test(clean) ? 'Naturgy' : /repsol/i.test(clean) ? 'Repsol' : 'Detectada en PDF',
    cups,
    postalCode,
    billingDays: 30,
    powerP1Kw: powerKw,
    powerP2Kw: powerKw,
    kwhP1: Math.round(totalKwh * 0.3),
    kwhP2: Math.round(totalKwh * 0.27),
    kwhP3: Math.round(totalKwh * 0.43),
    hasBonoSocial,
    reactivePenaltyEur: hasReactive ? 48.0 : 0,
    vampireServiceName: vampireMatch ? vampireMatch[0] : undefined,
    vampireMonthlyEur: vampireMatch ? 9.9 : 0,
    currentTotalEurPeriod: Number.isFinite(currentTotalEurPeriod) ? currentTotalEurPeriod : is30td ? 980 : 98.5,
  };
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use((req, _res, next) => {
  if (IS_VERCEL && !req.url.startsWith('/api')) {
    req.url = `/api${req.url.startsWith('/') ? '' : '/'}${req.url}`;
  }
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

app.get('/api/health', (_req, res) => {
  const store = readStore();
  res.json({
    status: 'ok',
    mode: 'local_json_store',
    tariffsCount: store.tariffs.length,
    enterpriseTelecomCount: store.enterpriseTelecom.length,
    expedientesCount: store.expedientes.length,
    b2bCount: store.b2bInvoices.length,
    collaboratorsCount: store.collaborators.length,
  });
});

app.get('/api/b2b-telecom-catalog', (_req, res) => {
  const store = readStore();
  res.json(store.enterpriseTelecom);
});

app.post('/api/b2b-telecom-catalog', (req, res) => {
  const store = readStore();
  const body = req.body || {};
  const today = new Date().toISOString().slice(0, 10);
  const newId = String(body.id || `b2b-custom-${Date.now().toString(36)}`);
  const entry = {
    ...body,
    id: newId,
    updatedAt: today,
    verifiedAt: body.verifiedAt || today,
  };
  store.enterpriseTelecom.unshift(entry);
  writeStore(store);
  res.status(201).json(entry);
});

app.put('/api/b2b-telecom-catalog/:id', (req, res) => {
  const store = readStore();
  const idx = store.enterpriseTelecom.findIndex((item) => item.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Opción B2B de telecomunicaciones no encontrada' });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  store.enterpriseTelecom[idx] = {
    ...store.enterpriseTelecom[idx],
    ...(req.body || {}),
    id: store.enterpriseTelecom[idx].id,
    updatedAt: today,
  };
  writeStore(store);
  res.json(store.enterpriseTelecom[idx]);
});

app.post('/api/b2b-telecom-catalog/reset', (_req, res) => {
  const store = readStore();
  store.enterpriseTelecom = SEED_ENTERPRISE_TELECOM;
  writeStore(store);
  res.json(store.enterpriseTelecom);
});

app.get('/api/tariffs', (_req, res) => {
  const store = readStore();
  res.json(store.tariffs);
});

app.post('/api/tariffs', (req, res) => {
  const store = readStore();
  const body = req.body || {};
  const today = new Date().toISOString().slice(0, 10);
  const newId = String(body.id || `custom-${Date.now().toString(36)}`);
  const tariff = {
    ...body,
    id: newId,
    updatedAt: today,
  };
  store.tariffs.unshift(tariff);
  writeStore(store);
  res.status(201).json(tariff);
});

app.put('/api/tariffs/:id', (req, res) => {
  const store = readStore();
  const idx = store.tariffs.findIndex((t) => t.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Tarifa no encontrada' });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  store.tariffs[idx] = {
    ...store.tariffs[idx],
    ...(req.body || {}),
    id: store.tariffs[idx].id,
    updatedAt: today,
  };
  writeStore(store);
  res.json(store.tariffs[idx]);
});

app.post('/api/tariffs/reset', (_req, res) => {
  const store = readStore();
  store.tariffs = SEED_TARIFFS;
  writeStore(store);
  res.json(store.tariffs);
});

app.get('/api/pvpc-today', async (_req, res) => {
  res.json(await fetchLiveReePvpc());
});

app.post('/api/audit/pdf', upload.single('file'), async (req, res) => {
  const startedAt = performance.now();
  let outcome = 'error';
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No se ha recibido ningún archivo' });
      return;
    }
    const fileName = req.file.originalname || 'factura.pdf';
    const isPdf = req.file.mimetype === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
    let text = '';
    if (isPdf) {
      const parsed = await pdfParse(req.file.buffer);
      text = parsed.text || '';
    }
    const input = parseInvoiceText(text, fileName);
    if (!isPdf) {
      input.source = 'image_ocr';
    }
    outcome = 'success';
    emitMetric('audit.pdf_processed', 1, {
      outcome: 'success',
      supply_type: input.supplyType,
    });
    const safeSnippet = text.slice(0, 320).replace(/\d{8}[A-Z]/gi, '[DNI-OCULTO]').replace(/ES\d{2}[\s\d]{16,24}/gi, '[IBAN-OCULTO]');
    res.json({
      input,
      rawSnippet: safeSnippet,
      extractor: isPdf ? 'pdf_text_parser' : 'image_fallback_editable',
    });
  } catch (err) {
    emitMetric('audit.pdf_processed', 1, { outcome: 'error' });
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error leyendo factura' });
  } finally {
    emitMetric('audit.pdf_duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
});

app.get('/api/expedientes', (_req, res) => {
  const store = readStore();
  res.json(store.expedientes);
});

function computeCollaboratorCut(store, collaboratorCode, myNetCommissionEur) {
  if (!collaboratorCode) return { collaboratorCode: undefined, collaboratorCommissionEur: undefined };
  const norm = String(collaboratorCode).trim().toUpperCase();
  const col = store.collaborators.find((c) => c.code.toUpperCase() === norm);
  if (!col) return { collaboratorCode: norm, collaboratorCommissionEur: 0 };
  return {
    collaboratorCode: col.code,
    collaboratorCommissionEur: Number(((myNetCommissionEur * col.commissionSharePercent) / 100).toFixed(2)),
  };
}

app.post('/api/expedientes', (req, res) => {
  const store = readStore();
  const body = req.body || {};
  const split = Number(body.partnerSplitPercent ?? store.partnerSettings.partnerSplitPercent ?? 70);
  const gross = Number(body.grossCommissionEur ?? 0);
  const myNet = Number(((gross * split) / 100).toFixed(2));
  const now = new Date().toISOString();
  const clawbackMonths = Number(body.clawbackMonths ?? 6);
  const isActive = body.status === 'activo' || body.status === 'liquidado';
  const activationDate = isActive ? now.slice(0, 10) : undefined;
  const { collaboratorCode, collaboratorCommissionEur } = computeCollaboratorCut(
    store,
    body.collaboratorCode,
    myNet
  );

  const newExp = {
    id: `EXP-${new Date().getFullYear()}-${String(store.expedientes.length + 17).padStart(3, '0')}`,
    createdAt: now,
    clientName: String(body.clientName || 'Cliente Sin Nombre').slice(0, 120),
    clientType: body.clientType === 'empresa' ? 'empresa' : 'hogar',
    contactPhone: String(body.contactPhone || '').slice(0, 40),
    contactEmail: body.contactEmail ? String(body.contactEmail).slice(0, 120) : undefined,
    postalCode: String(body.postalCode || '28010').slice(0, 10),
    supplyType: body.supplyType || 'luz_20td',
    cupsOrLine: String(body.cupsOrLine || 'Pendiente').slice(0, 80),
    currentProvider: String(body.currentProvider || 'Actual').slice(0, 80),
    targetProvider: String(body.targetProvider || 'Pendiente').slice(0, 80),
    targetTariffName: String(body.targetTariffName || 'Tarifa optimizada').slice(0, 120),
    estimatedAnnualSavingEur: Number(body.estimatedAnnualSavingEur || 0),
    status: body.status || 'lead',
    grossCommissionEur: gross,
    partnerSplitPercent: split,
    myNetCommissionEur: myNet,
    clawbackMonths,
    activationDate,
    clawbackEndDate: activationDate && clawbackMonths > 0 ? addMonthsIso(activationDate, clawbackMonths) : undefined,
    renewalAlertDate: activationDate ? addMonthsIso(activationDate, 11) : undefined,
    rgpdAuditConsent: Boolean(body.rgpdAuditConsent),
    rgpdGuardianConsent: Boolean(body.rgpdGuardianConsent),
    rgpdCommsConsent: Boolean(body.rgpdCommsConsent),
    sourceChannel: body.sourceChannel || 'web_auditor',
    collaboratorCode,
    collaboratorCommissionEur,
    notes: body.notes ? String(body.notes).slice(0, 500) : '',
  };

  store.expedientes.unshift(newExp);
  writeStore(store);
  emitMetric('expedientes.created', 1, {
    client_type: newExp.clientType,
    supply_type: newExp.supplyType,
    source_channel: newExp.sourceChannel,
  });
  res.status(201).json(newExp);
});

app.patch('/api/expedientes/:id', (req, res) => {
  const store = readStore();
  const idx = store.expedientes.findIndex((e) => e.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Expediente no encontrado' });
    return;
  }
  const current = store.expedientes[idx];
  const body = req.body || {};
  const nextGross = body.grossCommissionEur !== undefined ? Number(body.grossCommissionEur) : current.grossCommissionEur;
  const nextSplit = body.partnerSplitPercent !== undefined ? Number(body.partnerSplitPercent) : current.partnerSplitPercent;
  const nextNet = Number(((nextGross * nextSplit) / 100).toFixed(2));
  const nextStatus = body.status || current.status;
  let activationDate = current.activationDate;
  let clawbackEndDate = current.clawbackEndDate;
  let renewalAlertDate = current.renewalAlertDate;

  if ((nextStatus === 'activo' || nextStatus === 'liquidado') && !activationDate) {
    activationDate = new Date().toISOString().slice(0, 10);
    if (current.clawbackMonths > 0) {
      clawbackEndDate = addMonthsIso(activationDate, current.clawbackMonths);
    }
    renewalAlertDate = addMonthsIso(activationDate, 11);
  }

  const nextColCode = body.collaboratorCode !== undefined ? body.collaboratorCode : current.collaboratorCode;
  const { collaboratorCode, collaboratorCommissionEur } = computeCollaboratorCut(
    store,
    nextColCode,
    nextNet
  );

  store.expedientes[idx] = {
    ...current,
    status: nextStatus,
    notes: body.notes !== undefined ? String(body.notes).slice(0, 500) : current.notes,
    grossCommissionEur: nextGross,
    partnerSplitPercent: nextSplit,
    myNetCommissionEur: nextNet,
    activationDate,
    clawbackEndDate,
    renewalAlertDate,
    collaboratorCode,
    collaboratorCommissionEur,
  };
  writeStore(store);
  res.json(store.expedientes[idx]);
});

app.delete('/api/expedientes/:id', (req, res) => {
  const store = readStore();
  store.expedientes = store.expedientes.filter((e) => e.id !== req.params.id);
  writeStore(store);
  res.json({ ok: true });
});

app.get('/api/collaborators', (_req, res) => {
  const store = readStore();
  const list = store.collaborators.map((c) => {
    const matched = store.expedientes.filter(
      (e) => e.collaboratorCode && e.collaboratorCode.toUpperCase() === c.code.toUpperCase()
    );
    return {
      ...c,
      leadsCount: matched.length,
    };
  });
  res.json(list);
});

app.post('/api/collaborators', (req, res) => {
  const store = readStore();
  const b = req.body || {};
  const rawCode = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '-').slice(0, 28);
  const code = rawCode || `REF-${Date.now().toString(36).toUpperCase()}`;
  if (store.collaborators.some((c) => c.code.toUpperCase() === code)) {
    res.status(409).json({ error: `Ya existe un colaborador con el código ${code}` });
    return;
  }
  const col = {
    id: `COL-${Date.now().toString(36).toUpperCase()}`,
    code,
    name: String(b.name || 'Colaborador').slice(0, 120),
    category: ['fincas', 'gestoria', 'inmobiliaria', 'instalador', 'particular'].includes(b.category) ? b.category : 'particular',
    commissionSharePercent: Math.max(5, Math.min(70, Number(b.commissionSharePercent ?? 20))),
    contactPhone: String(b.contactPhone || '').slice(0, 40),
    leadsCount: 0,
    createdAt: new Date().toISOString(),
  };
  store.collaborators.unshift(col);
  writeStore(store);
  res.status(201).json(col);
});

app.delete('/api/collaborators/:id', (req, res) => {
  const store = readStore();
  store.collaborators = store.collaborators.filter((c) => c.id !== req.params.id);
  writeStore(store);
  res.json({ ok: true });
});

function normalizeRefKey(raw) {
  return String(raw || '').toUpperCase().replace(/[\s\-·]/g, '');
}

app.post('/api/reconcile-settlement', (req, res) => {
  const store = readStore();
  const csvText = String(req.body?.csvText || '');
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  let exactCount = 0;
  let discrepancyCount = 0;
  let clawbackCount = 0;
  let orphanCount = 0;
  let totalExpectedEur = 0;
  let totalReportedEur = 0;

  for (const line of lines) {
    const delimiter = line.includes(';') ? ';' : ',';
    const parts = line.split(delimiter).map((p) => p.replace(/^"|"$/g, '').trim());
    if (parts.length < 3) continue;
    const first = parts[0];
    // Ignorar cabecera
    if (/^cups|^id|^referencia/i.test(first)) continue;

    const reportedRaw = (parts[2] || '0').replace(/\s|€/g, '').replace(',', '.');
    const reportedGrossEur = Number.parseFloat(reportedRaw) || 0;
    const statusRaw = String(parts[3] || 'ACTIVO').toUpperCase();
    const normInput = normalizeRefKey(first);

    const matched = store.expedientes.find(
      (e) =>
        normalizeRefKey(e.cupsOrLine) === normInput ||
        normalizeRefKey(e.id) === normInput ||
        (normInput.length >= 8 && normalizeRefKey(e.cupsOrLine).includes(normInput))
    );

    totalReportedEur += reportedGrossEur;

    if (!matched) {
      orphanCount += 1;
      items.push({
        cupsOrLine: first,
        expectedGrossEur: 0,
        reportedGrossEur,
        diffEur: reportedGrossEur,
        outcome: 'huerfano',
      });
      continue;
    }

    const expected = Number(matched.grossCommissionEur || 0);
    totalExpectedEur += expected;
    const diffEur = Number((reportedGrossEur - expected).toFixed(2));

    if (statusRaw.includes('BAJA') || statusRaw.includes('DECOM') || reportedGrossEur < 0) {
      clawbackCount += 1;
      items.push({
        cupsOrLine: first,
        matchedExpedienteId: matched.id,
        clientName: matched.clientName,
        expectedGrossEur: expected,
        reportedGrossEur,
        diffEur,
        outcome: 'decomision',
        suggestedStatus: 'decomision',
      });
    } else if (Math.abs(diffEur) <= 1) {
      exactCount += 1;
      items.push({
        cupsOrLine: first,
        matchedExpedienteId: matched.id,
        clientName: matched.clientName,
        expectedGrossEur: expected,
        reportedGrossEur,
        diffEur,
        outcome: 'exacto',
        suggestedStatus: 'liquidado',
      });
    } else {
      discrepancyCount += 1;
      items.push({
        cupsOrLine: first,
        matchedExpedienteId: matched.id,
        clientName: matched.clientName,
        expectedGrossEur: expected,
        reportedGrossEur,
        diffEur,
        outcome: 'discrepancia',
        suggestedStatus: 'liquidado',
      });
    }
  }

  emitMetric('settlement.reconciled', 1, { outcome: 'success' });
  emitMetric('settlement.rows_count', items.length);

  res.json({
    summary: {
      exactCount,
      discrepancyCount,
      clawbackCount,
      orphanCount,
      totalExpectedEur: Number(totalExpectedEur.toFixed(2)),
      totalReportedEur: Number(totalReportedEur.toFixed(2)),
    },
    items,
  });
});

app.post('/api/reconcile-settlement/apply', (req, res) => {
  const store = readStore();
  const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
  for (const upd of updates) {
    const idx = store.expedientes.findIndex((e) => e.id === upd.expedienteId);
    if (idx === -1) continue;
    const current = store.expedientes[idx];
    const nextGross = upd.grossCommissionEur !== undefined ? Number(upd.grossCommissionEur) : current.grossCommissionEur;
    const nextNet = Number(((nextGross * current.partnerSplitPercent) / 100).toFixed(2));
    const nextStatus = upd.status || current.status;
    let activationDate = current.activationDate;
    let clawbackEndDate = current.clawbackEndDate;
    let renewalAlertDate = current.renewalAlertDate;
    if ((nextStatus === 'activo' || nextStatus === 'liquidado') && !activationDate) {
      activationDate = new Date().toISOString().slice(0, 10);
      if (current.clawbackMonths > 0) clawbackEndDate = addMonthsIso(activationDate, current.clawbackMonths);
      renewalAlertDate = addMonthsIso(activationDate, 11);
    }
    const { collaboratorCode, collaboratorCommissionEur } = computeCollaboratorCut(
      store,
      current.collaboratorCode,
      nextNet
    );
    store.expedientes[idx] = {
      ...current,
      status: nextStatus,
      grossCommissionEur: nextGross,
      myNetCommissionEur: nextNet,
      activationDate,
      clawbackEndDate,
      renewalAlertDate,
      collaboratorCode,
      collaboratorCommissionEur,
    };
  }
  writeStore(store);
  res.json(store.expedientes);
});

app.get('/api/b2b-invoices', (_req, res) => {
  const store = readStore();
  res.json(store.b2bInvoices);
});

app.post('/api/b2b-invoices', (req, res) => {
  const store = readStore();
  const b = req.body || {};
  const record = {
    id: `B2B-${Date.now().toString(36).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    period: String(b.period || new Date().toISOString().slice(0, 7)),
    siteName: String(b.siteName || 'Sede Principal').slice(0, 120),
    supplyType: b.supplyType === 'gas' ? 'gas' : b.supplyType === 'teleco' ? 'teleco' : 'luz',
    pgcAccount: b.pgcAccount || (b.supplyType === 'gas' ? '628.1' : b.supplyType === 'teleco' ? '629.4' : '628.0'),
    pgcLabel: b.pgcLabel || (b.supplyType === 'gas' ? 'Gas natural / calefacción' : b.supplyType === 'teleco' ? 'Telecomunicaciones e Internet' : 'Suministro eléctrico'),
    provider: String(b.provider || 'Comercializadora').slice(0, 80),
    cupsOrRef: String(b.cupsOrRef || 'ES00...').slice(0, 80),
    postalCode: String(b.postalCode || '28010').slice(0, 10),
    taxName: b.taxName || 'IVA',
    taxRatePercent: Number(b.taxRatePercent ?? 21),
    baseImponible: Number(b.baseImponible ?? 0),
    ieeOrSpecialTax: Number(b.ieeOrSpecialTax ?? 0),
    taxAmount: Number(b.taxAmount ?? 0),
    totalEur: Number(b.totalEur ?? 0),
    consumptionSummary: String(b.consumptionSummary || '').slice(0, 120),
    status: b.status || 'verificada',
  };
  store.b2bInvoices.unshift(record);
  writeStore(store);
  emitMetric('b2b.invoice_recorded', 1, {
    supply_type: record.supplyType,
    tax_name: record.taxName,
  });
  res.status(201).json(record);
});

app.delete('/api/b2b-invoices/:id', (req, res) => {
  const store = readStore();
  store.b2bInvoices = store.b2bInvoices.filter((item) => item.id !== req.params.id);
  writeStore(store);
  res.json({ ok: true });
});

app.get('/api/partner-settings', (_req, res) => {
  const store = readStore();
  res.json(store.partnerSettings || DEFAULT_PARTNER_SETTINGS);
});

app.put('/api/partner-settings', (req, res) => {
  const store = readStore();
  const b = req.body || {};
  store.partnerSettings = {
    partnerName: String(b.partnerName || DEFAULT_PARTNER_SETTINGS.partnerName).slice(0, 120),
    partnerSplitPercent: Math.max(10, Math.min(100, Number(b.partnerSplitPercent ?? 70))),
    clawbackReservePercent: Math.max(0, Math.min(40, Number(b.clawbackReservePercent ?? 12))),
    honestyThresholdEurYear: Math.max(0, Math.min(300, Number(b.honestyThresholdEurYear ?? 50))),
    whatsappNumber: String(b.whatsappNumber || DEFAULT_PARTNER_SETTINGS.whatsappNumber).replace(/[^\d]/g, '').slice(0, 18),
    defaultAdvisorName: String(b.defaultAdvisorName || DEFAULT_PARTNER_SETTINGS.defaultAdvisorName).slice(0, 80),
    notes: String(b.notes || '').slice(0, 400),
  };
  writeStore(store);
  res.json(store.partnerSettings);
});

app.get('/api/store/snapshot', (_req, res) => {
  res.json({
    version: '1.1',
    exportedAt: new Date().toISOString(),
    store: readStore(),
  });
});

app.post('/api/store/restore', (req, res) => {
  const current = readStore();
  const incoming = req.body?.store || req.body || {};
  const nextSettings = incoming.partnerSettings && typeof incoming.partnerSettings === 'object'
    ? {
        ...DEFAULT_PARTNER_SETTINGS,
        ...current.partnerSettings,
        partnerName: String(incoming.partnerSettings.partnerName || current.partnerSettings.partnerName || DEFAULT_PARTNER_SETTINGS.partnerName).slice(0, 120),
        partnerSplitPercent: Math.max(10, Math.min(100, Number(incoming.partnerSettings.partnerSplitPercent ?? current.partnerSettings.partnerSplitPercent ?? 70))),
        clawbackReservePercent: Math.max(0, Math.min(40, Number(incoming.partnerSettings.clawbackReservePercent ?? current.partnerSettings.clawbackReservePercent ?? 12))),
        honestyThresholdEurYear: Math.max(0, Math.min(300, Number(incoming.partnerSettings.honestyThresholdEurYear ?? current.partnerSettings.honestyThresholdEurYear ?? 50))),
        whatsappNumber: String(incoming.partnerSettings.whatsappNumber || current.partnerSettings.whatsappNumber || DEFAULT_PARTNER_SETTINGS.whatsappNumber).replace(/[^\d]/g, '').slice(0, 18),
        defaultAdvisorName: String(incoming.partnerSettings.defaultAdvisorName || current.partnerSettings.defaultAdvisorName || DEFAULT_PARTNER_SETTINGS.defaultAdvisorName).slice(0, 80),
        notes: String(incoming.partnerSettings.notes ?? current.partnerSettings.notes ?? '').slice(0, 400),
      }
    : current.partnerSettings;

  const nextStore = {
    tariffs: Array.isArray(incoming.tariffs) && incoming.tariffs.length > 0 ? incoming.tariffs : current.tariffs,
    enterpriseTelecom:
      Array.isArray(incoming.enterpriseTelecom) && incoming.enterpriseTelecom.length > 0
        ? incoming.enterpriseTelecom
        : current.enterpriseTelecom,
    expedientes: Array.isArray(incoming.expedientes) ? incoming.expedientes : current.expedientes,
    b2bInvoices: Array.isArray(incoming.b2bInvoices) ? incoming.b2bInvoices : current.b2bInvoices,
    collaborators: Array.isArray(incoming.collaborators) ? incoming.collaborators : current.collaborators,
    partnerSettings: nextSettings,
  };

  writeStore(nextStore);
  emitMetric('store.snapshot_restored', 1, { outcome: 'success' });
  res.json(nextStore);
});

// Estáticos en producción / vista previa unificada local
if (!IS_VERCEL && fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  // Fallback SPA compatible con Express 5
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/')) {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
      return;
    }
    next();
  });
}

if (!IS_VERCEL) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(port, host, () => {
    ensureStore();
    console.log(`FacturaEscudo activo en http://localhost:${port}`);
  });
}

export default app;
