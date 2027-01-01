export interface BrandConfig {
  name: string;
  shortName: string;
  domain: string;
  tagline: string;
  pendingLegalApproval: boolean;
  consentPolicyVersion: string;
  legalEntity: string;
  nif: string;
  address: string;
  coverage: string;
  email: string;
  phoneDisplay: string;
  whatsappNumber: string; // Solo configurar cuando el titular apruebe número real
  schedule: string;
  defaults: {
    partnerSplitPercent: number;
    clawbackReservePercent: number;
    honestyThresholdEurYear: number;
    catalogUpdatedDate: string;
  };
}

/**
 * ARCHIVO ÚNICO DE MARCA Y DATOS LEGALES
 * Los datos identificativos del titular permanecen marcados como pendientes de aprobación
 * hasta la validación legal previa al lanzamiento comercial.
 */
export const BRAND_CONFIG: BrandConfig = {
  name: 'FacturaEscudo',
  shortName: 'FE',
  domain: 'facturaescudo.es',
  tagline: 'Auditoría independiente, comparador real y pre-contabilización de energía y telefonía',
  pendingLegalApproval: true,
  consentPolicyVersion: '2027-01-v2',
  legalEntity: '[Titular pendiente de aprobación legal]',
  nif: '[NIF pendiente de aprobación]',
  address: '[Domicilio social pendiente de aprobación]',
  coverage: 'Servicio en toda España (Península, Baleares, Canarias, Ceuta y Melilla)',
  email: '[Correo RGPD pendiente de aprobación]',
  phoneDisplay: 'Canal directo pendiente de activación',
  whatsappNumber: '',
  schedule: 'Lunes a viernes de 9:00 a 20:00 (sin call-centers externos)',
  defaults: {
    partnerSplitPercent: 70,
    clawbackReservePercent: 12,
    honestyThresholdEurYear: 50,
    catalogUpdatedDate: '2026-12-28',
  },
};

export function buildWhatsAppLink(message: string, phoneOverride?: string): string {
  const digits = (phoneOverride || BRAND_CONFIG.whatsappNumber).replace(/[^\d]/g, '');
  if (!digits) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
