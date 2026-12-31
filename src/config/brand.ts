export interface BrandConfig {
  name: string;
  shortName: string;
  domain: string;
  tagline: string;
  legalEntity: string;
  nif: string;
  address: string;
  coverage: string;
  email: string;
  phoneDisplay: string;
  whatsappNumber: string; // Formato internacional sin + ni espacios
  schedule: string;
  defaults: {
    partnerSplitPercent: number; // % para ti (captador digital)
    clawbackReservePercent: number; // % reserva anti-decomisión
    honestyThresholdEurYear: number; // Si ahorras menos de esto, recomendamos NO cambiar
    catalogUpdatedDate: string;
  };
}

/**
 * ARCHIVO ÚNICO DE MARCA Y REPARTO COMERCIAL
 * Cambia estos valores cuando registres tu dominio definitivo y firmes el acuerdo con tu partner.
 */
export const BRAND_CONFIG: BrandConfig = {
  name: 'FacturaEscudo',
  shortName: 'FE',
  domain: 'facturaescudo.es',
  tagline: 'Auditoría independiente, comparador real y pre-contabilización de energía y telefonía',
  legalEntity: 'FacturaEscudo S.L. (marca provisional editable)',
  nif: 'B00000000',
  address: 'Calle Ejemplo 12, 28010 Madrid',
  coverage: 'Servicio en toda España (Península, Baleares, Canarias, Ceuta y Melilla)',
  email: 'hola@facturaescudo.es',
  phoneDisplay: '900 000 000',
  whatsappNumber: '34600000000',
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
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
