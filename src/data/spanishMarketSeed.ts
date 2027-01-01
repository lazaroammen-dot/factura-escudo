import catalogJson from './publicCatalog.v1.json';
import {
  AnyTariff,
  ElectricityTariff,
  GasTariff,
  SampleInvoice,
  TelecomTariff,
} from '../types/domain';

export const CATALOG_VERSION = catalogJson.catalogVersion;
export const CATALOG_UPDATED_AT = catalogJson.updatedAt;

export const ALL_INITIAL_TARIFFS: AnyTariff[] = catalogJson.tariffs as AnyTariff[];

export const ELECTRICITY_TARIFFS: ElectricityTariff[] = ALL_INITIAL_TARIFFS.filter(
  (t): t is ElectricityTariff => t.vertical === 'luz_20td' || t.vertical === 'luz_30td'
);

export const GAS_TARIFFS: GasTariff[] = ALL_INITIAL_TARIFFS.filter(
  (t): t is GasTariff => t.vertical === 'gas'
);

export const TELECOM_TARIFFS: TelecomTariff[] = ALL_INITIAL_TARIFFS.filter(
  (t): t is TelecomTariff => t.vertical === 'teleco'
);

/**
 * Facturas sintéticas de demostración (datos ficticios para probar el motor forense).
 * No contienen datos reales de clientes ni expedientes.
 */
export const SAMPLE_INVOICES: SampleInvoice[] = [
  {
    id: 'sample-hogar-vampiro',
    label: 'Hogar 2.0TD con Servicios «Vampiro» y Sobrepotencia (Ejemplo)',
    shortTag: 'Luz Hogar',
    description:
      'Ejemplo sintético: 5,75 kW con maxímetro real de 3,1 kW, tarifa cara y servicio accesorio de 9,90 €/mes.',
    input: {
      source: 'sample',
      fileName: 'Factura_Ejemplo_Hogar_20TD.pdf',
      segment: 'hogar',
      supplyType: 'luz_20td',
      provider: 'Comercializadora Tradicional (Ejemplo)',
      cups: 'ES0021000012345678AB',
      postalCode: '28010',
      billingDays: 30,
      powerP1Kw: 5.75,
      powerP2Kw: 5.75,
      powerPeakMeasuredKw: 3.1,
      hasMeasuredMaximeter: true,
      kwhP1: 95,
      kwhP2: 88,
      kwhP3: 132,
      hasBonoSocial: false,
      vampireServiceName: 'Servicio Protección Eléctrica 24h (Ejemplo)',
      vampireMonthlyEur: 9.9,
      currentTotalEurPeriod: 124.8,
    },
  },
  {
    id: 'sample-bono-social',
    label: 'Hogar con Bono Social Activo (Prueba de Honestidad)',
    shortTag: 'Escudo Bono',
    description:
      'Comprueba cómo FacturaEscudo detecta el descuento oficial y bloquea cualquier cambio perjudicial.',
    input: {
      source: 'sample',
      fileName: 'Factura_Ejemplo_BonoSocial.pdf',
      segment: 'hogar',
      supplyType: 'luz_20td',
      provider: 'Comercializadora Referencia (Ejemplo)',
      cups: 'ES0031405678901234CD',
      postalCode: '41001',
      billingDays: 30,
      powerP1Kw: 3.45,
      powerP2Kw: 3.45,
      powerPeakMeasuredKw: 2.6,
      hasMeasuredMaximeter: true,
      kwhP1: 72,
      kwhP2: 64,
      kwhP3: 109,
      hasBonoSocial: true,
      currentTotalEurPeriod: 34.2,
    },
  },
  {
    id: 'sample-horeca-30td',
    label: 'Restaurante HORECA 3.0TD — 6 Periodos (Reactiva + Maxímetro)',
    shortTag: 'Pyme 3.0TD',
    description:
      'Ejemplo B2B 6 periodos: 28 kW contratados, penalizaciones de energía reactiva y excesos de potencia.',
    input: {
      source: 'sample',
      fileName: 'Factura_Ejemplo_Restaurante_30TD.pdf',
      segment: 'empresa',
      supplyType: 'luz_30td',
      provider: 'Comercializadora Empresas (Ejemplo)',
      cups: 'ES0022000098765432XY',
      postalCode: '28004',
      billingDays: 30,
      powerP1Kw: 28,
      powerP2Kw: 28,
      powerP3Kw: 28,
      powerP4Kw: 28,
      powerP5Kw: 28,
      powerP6Kw: 28,
      powerPeakMeasuredKw: 31.4,
      hasMeasuredMaximeter: true,
      kwhP1: 680,
      kwhP2: 540,
      kwhP3: 490,
      kwhP4: 460,
      kwhP5: 510,
      kwhP6: 870,
      reactivePenaltyEur: 68.4,
      excessPowerPenaltyEur: 42.2,
      vampireServiceName: 'Mantenimiento Integral Pyme (Ejemplo)',
      vampireMonthlyEur: 19.5,
      currentTotalEurPeriod: 1142.6,
    },
  },
  {
    id: 'sample-teleco-subida',
    label: 'Pack Fibra + Móvil tras Fin de Promoción (Ejemplo)',
    shortTag: 'Telefonía',
    description:
      'Ejemplo sintético: cuota promo inicial 29 € y factura posterior de 64 €/mes + línea adicional sin uso.',
    input: {
      source: 'sample',
      fileName: 'Factura_Ejemplo_Teleco.pdf',
      segment: 'hogar',
      supplyType: 'teleco',
      provider: 'Operador Tradicional (Ejemplo)',
      cups: 'DEMO-LINEA-001',
      postalCode: '46002',
      billingDays: 30,
      currentFiberMbps: 600,
      currentMobileLines: 2,
      currentPromoPrice: 29,
      currentPostPromoPrice: 64,
      currentPromoMonthsLeft: 0,
      currentPermanencePenaltyEur: 0,
      currentOperator: 'Otro',
      orphanLinesCount: 1,
      orphanLineMonthlyEur: 9.0,
      currentTotalEurPeriod: 73.0,
    },
  },
];
