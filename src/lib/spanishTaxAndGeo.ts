import { FiscalRegime, PostalTaxInfo } from '../types/domain';

const PROVINCE_MAP: Record<string, { province: string; community: string }> = {
  '01': { province: 'Álava', community: 'País Vasco' },
  '02': { province: 'Albacete', community: 'Castilla-La Mancha' },
  '03': { province: 'Alicante', community: 'Comunitat Valenciana' },
  '04': { province: 'Almería', community: 'Andalucía' },
  '05': { province: 'Ávila', community: 'Castilla y León' },
  '06': { province: 'Badajoz', community: 'Extremadura' },
  '07': { province: 'Illes Balears', community: 'Illes Balears' },
  '08': { province: 'Barcelona', community: 'Cataluña' },
  '09': { province: 'Burgos', community: 'Castilla y León' },
  '10': { province: 'Cáceres', community: 'Extremadura' },
  '11': { province: 'Cádiz', community: 'Andalucía' },
  '12': { province: 'Castellón', community: 'Comunitat Valenciana' },
  '13': { province: 'Ciudad Real', community: 'Castilla-La Mancha' },
  '14': { province: 'Córdoba', community: 'Andalucía' },
  '15': { province: 'A Coruña', community: 'Galicia' },
  '16': { province: 'Cuenca', community: 'Castilla-La Mancha' },
  '17': { province: 'Girona', community: 'Cataluña' },
  '18': { province: 'Granada', community: 'Andalucía' },
  '19': { province: 'Guadalajara', community: 'Castilla-La Mancha' },
  '20': { province: 'Gipuzkoa', community: 'País Vasco' },
  '21': { province: 'Huelva', community: 'Andalucía' },
  '22': { province: 'Huesca', community: 'Aragón' },
  '23': { province: 'Jaén', community: 'Andalucía' },
  '24': { province: 'León', community: 'Castilla y León' },
  '25': { province: 'Lleida', community: 'Cataluña' },
  '26': { province: 'La Rioja', community: 'La Rioja' },
  '27': { province: 'Lugo', community: 'Galicia' },
  '28': { province: 'Madrid', community: 'Comunidad de Madrid' },
  '29': { province: 'Málaga', community: 'Andalucía' },
  '30': { province: 'Murcia', community: 'Región de Murcia' },
  '31': { province: 'Navarra', community: 'Comunidad Foral de Navarra' },
  '32': { province: 'Ourense', community: 'Galicia' },
  '33': { province: 'Asturias', community: 'Principado de Asturias' },
  '34': { province: 'Palencia', community: 'Castilla y León' },
  '35': { province: 'Las Palmas', community: 'Canarias' },
  '36': { province: 'Pontevedra', community: 'Galicia' },
  '37': { province: 'Salamanca', community: 'Castilla y León' },
  '38': { province: 'Santa Cruz de Tenerife', community: 'Canarias' },
  '39': { province: 'Cantabria', community: 'Cantabria' },
  '40': { province: 'Segovia', community: 'Castilla y León' },
  '41': { province: 'Sevilla', community: 'Andalucía' },
  '42': { province: 'Soria', community: 'Castilla y León' },
  '43': { province: 'Tarragona', community: 'Cataluña' },
  '44': { province: 'Teruel', community: 'Aragón' },
  '45': { province: 'Toledo', community: 'Castilla-La Mancha' },
  '46': { province: 'Valencia', community: 'Comunitat Valenciana' },
  '47': { province: 'Valladolid', community: 'Castilla y León' },
  '48': { province: 'Bizkaia', community: 'País Vasco' },
  '49': { province: 'Zamora', community: 'Castilla y León' },
  '50': { province: 'Zaragoza', community: 'Aragón' },
  '51': { province: 'Ceuta', community: 'Ceuta' },
  '52': { province: 'Melilla', community: 'Melilla' },
};

export function resolvePostalTaxInfo(rawCp: string): PostalTaxInfo {
  const cleaned = (rawCp || '').replace(/\D/g, '').slice(0, 5);
  const cp = cleaned.length >= 2 ? cleaned.padEnd(5, '0') : '28010';
  const prefix = cp.slice(0, 2);
  const loc = PROVINCE_MAP[prefix] || { province: 'Madrid', community: 'Comunidad de Madrid' };

  let regime: FiscalRegime = 'PENINSULA';
  if (prefix === '07') regime = 'BALEARES';
  else if (prefix === '35' || prefix === '38') regime = 'CANARIAS';
  else if (prefix === '51') regime = 'CEUTA';
  else if (prefix === '52') regime = 'MELILLA';

  if (regime === 'CANARIAS') {
    return {
      postalCode: cp,
      province: loc.province,
      community: loc.community,
      regime,
      taxName: 'IGIC',
      electricityTaxRate: 0.0, // Tipo 0% suministros domésticos <= 10kW en Canarias
      businessElectricityTaxRate: 0.03,
      gasTaxRate: 0.03,
      telecomTaxRate: 0.07,
      ieeRate: 0.0511269632,
      hasCanalizedGas: false,
      fiberNote: 'Huella FTTH extendida en núcleos urbanos; comprobamos operadores activos en islas y 5G rural.',
    };
  }

  if (regime === 'CEUTA' || regime === 'MELILLA') {
    return {
      postalCode: cp,
      province: loc.province,
      community: loc.community,
      regime,
      taxName: 'IPSI',
      electricityTaxRate: 0.01,
      businessElectricityTaxRate: 0.01,
      gasTaxRate: 0.01,
      telecomTaxRate: 0.04,
      ieeRate: 0.0511269632,
      hasCanalizedGas: false,
      fiberNote: 'Aplicamos IPSI y filtramos únicamente operadoras con servicio activo en la ciudad autónoma.',
    };
  }

  if (regime === 'BALEARES') {
    return {
      postalCode: cp,
      province: loc.province,
      community: loc.community,
      regime,
      taxName: 'IVA',
      electricityTaxRate: 0.21,
      businessElectricityTaxRate: 0.21,
      gasTaxRate: 0.21,
      telecomTaxRate: 0.21,
      ieeRate: 0.0511269632,
      hasCanalizedGas: true,
      fiberNote: 'Cobertura fibra alta en capitales y núcleos costeros; disponibilidad gas natural sujeta a municipio.',
    };
  }

  return {
    postalCode: cp,
    province: loc.province,
    community: loc.community,
    regime: 'PENINSULA',
    taxName: 'IVA',
    electricityTaxRate: 0.21,
    businessElectricityTaxRate: 0.21,
    gasTaxRate: 0.21,
    telecomTaxRate: 0.21,
    ieeRate: 0.0511269632,
    hasCanalizedGas: true,
    fiberNote: 'Verificamos huella real de Movistar, Orange, Digi y Yoigo; si no hay FTTH mostramos alternativa 5G.',
  };
}
