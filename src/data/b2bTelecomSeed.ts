import catalogJson from './publicCatalog.v1.json';
import { EnterpriseTelecomOption, SampleInvoice } from '../types/domain';

/**
 * Catálogo público inicial de Telecomunicaciones Empresariales (publicCatalog.v1.json, sin comisiones).
 * - 'verificado_publico': precios consultados en web oficial con enlace y fecha.
 * - 'presupuesto_pendiente': soluciones bajo proyecto sin tarifa pública cerrada (valores en null).
 * - 'ejemplo_sintetico': plantilla genérica editable por el Partner (sin marca real atribuida).
 */
export const INITIAL_ENTERPRISE_TELECOM_CATALOG: EnterpriseTelecomOption[] =
  catalogJson.enterpriseTelecom as EnterpriseTelecomOption[];

export const B2B_TELECOM_SAMPLE_INVOICES: SampleInvoice[] = [
  {
    id: 'sample-b2b-1sede-5lineas',
    label: 'Despacho B2B: 1 Sede Fibra + 5 Líneas Móviles (Sin IA)',
    shortTag: 'Teleco B2B',
    description:
      'Caso sintético (CP 28010, IVA 21%): factura actual de 148 €/mes sin necesidad de centralita compleja.',
    input: {
      source: 'sample',
      fileName: 'Factura_Ejemplo_Despacho_1Sede_5Lineas.pdf',
      segment: 'empresa',
      supplyType: 'teleco',
      provider: 'Operador Convergente Tradicional (Demo)',
      cups: 'DEMO-910000111-5L',
      postalCode: '28010',
      billingDays: 30,
      currentFiberMbps: 600,
      currentMobileLines: 5,
      currentTotalEurPeriod: 148.0,
      b2bTelecomProfile: {
        postalCode: '28010',
        sitesCount: 1,
        minFiberMbps: 600,
        operationType: 'portabilidad',
        mobileLinesCount: 5,
        minMobileGb: 50,
        needsFixedIpOrBackup: false,
        needsCentralitaVoip: false,
        extensionsCount: 0,
        geographicNumbersCount: 1,
        needsIvrQueues: false,
        needsSchedulesForwarding: false,
        needsCallRecording: false,
        needsAiReception: false,
        estimatedAiMinutesMonth: 0,
        needsTranscriptionSummary: false,
        needsCrmAndTickets: false,
        needsCallLogExport: false,
        noPermanenceOnly: false,
        includePendingQuotes: true,
        includeSyntheticExamples: true,
        currentMonthlySpendWithTaxEur: 148.0,
      },
    },
  },
  {
    id: 'sample-b2b-multisede-pbx-ia',
    label: 'Empresa Multisede (Canarias IGIC 7%): 3 Sedes + 12 Líneas + VoIP + IA',
    shortTag: 'Multisede IA',
    description:
      'Caso sintético B2B en Las Palmas (35001, IGIC 7%): 3 sedes de fibra, 12 líneas móviles, centralita 12 ext., grabación, recepción IA (250 min) y CRM.',
    input: {
      source: 'sample',
      fileName: 'Factura_Ejemplo_Multisede_Canarias_IGIC.pdf',
      segment: 'empresa',
      supplyType: 'teleco',
      provider: 'Operador Multisede Actual (Demo)',
      cups: 'DEMO-928000222-3SEDES',
      postalCode: '35001',
      billingDays: 30,
      currentFiberMbps: 1000,
      currentMobileLines: 12,
      currentTotalEurPeriod: 690.0,
      b2bTelecomProfile: {
        postalCode: '35001',
        sitesCount: 3,
        minFiberMbps: 1000,
        operationType: 'portabilidad',
        mobileLinesCount: 12,
        minMobileGb: 60,
        needsFixedIpOrBackup: false,
        needsCentralitaVoip: true,
        extensionsCount: 12,
        geographicNumbersCount: 3,
        needsIvrQueues: true,
        needsSchedulesForwarding: true,
        needsCallRecording: true,
        needsAiReception: true,
        estimatedAiMinutesMonth: 250,
        needsTranscriptionSummary: true,
        needsCrmAndTickets: true,
        needsCallLogExport: true,
        noPermanenceOnly: false,
        includePendingQuotes: true,
        includeSyntheticExamples: true,
        currentMonthlySpendWithTaxEur: 690.0,
      },
    },
  },
];
