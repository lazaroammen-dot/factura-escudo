import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  MessageCircle,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { BRAND_CONFIG, buildWhatsAppLink } from '../config/brand';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import { ActiveRoute } from './Header';

interface GuidesAndProvidersViewProps {
  whatsappNumber: string;
  honestyThreshold: number;
  onNavigate: (route: ActiveRoute) => void;
  onGoToComparatorWithPower: (powerKw: number) => void;
}

type GuidesTab = 'duelos' | 'tramites' | 'faq';
type DuelFilter = 'todos' | 'energia' | 'teleco';
type ProcedureType = 'alta_nueva' | 'subir_potencia' | 'bajar_potencia' | 'baja_menos_3_anos';

interface ProviderDuel {
  id: string;
  category: 'energia' | 'teleco';
  title: string;
  subtitle: string;
  leftName: string;
  leftPoints: string[];
  rightName: string;
  rightPoints: string[];
  verdict: string;
  recommendedActionLabel: string;
  targetRoute: ActiveRoute;
}

const PROVIDER_DUELS: ProviderDuel[] = [
  {
    id: 'endesa-vs-iberdrola',
    category: 'energia',
    title: 'Endesa vs Iberdrola (Mercado Libre 2.0TD)',
    subtitle: 'Las dos grandes eléctricas tradicionales cara a cara en precio fijo y letra pequeña.',
    leftName: 'Endesa Conecta Luz',
    leftPoints: [
      'Precio fijo 12 meses competitivo al contratar online sin extras obligatorios.',
      'Término de potencia P2 más contenido en tarifas digitales que en oficina física.',
      'Vigilar renovaciones al mes 12: revisar antes de que venza el descuento.',
    ],
    rightName: 'Iberdrola Plan Online 24h',
    rightPoints: [
      'Energía 100% renovable certificada y facturación digital estable.',
      'Atención multicanal consolidada en todo el territorio nacional.',
      'Cuidado con añadir servicios «OK Luz / Protección eléctrica» (~9,90 €/mes).',
    ],
    verdict:
      'Empate técnico en servicio; en coste puro anual suelen ganar tarifas online sin seguros asociados. Revisa siempre tu potencia real y cualquier línea de mantenimiento adicional.',
    recommendedActionLabel: 'Comparar 2.0TD ahora',
    targetRoute: 'comparador',
  },
  {
    id: 'octopus-vs-imagina',
    category: 'energia',
    title: 'Octopus Energy vs Imagina Energía',
    subtitle: 'Dos de las comercializadoras mejor valoradas en transparencia y atención sin call-center agresivo.',
    leftName: 'Octopus Energy (Relax / Solar)',
    leftPoints: [
      'Término de potencia entre los más bajos de España (ideal si consumes poco o tienes segunda residencia).',
      'Batería Virtual sin cuota mensual para acumular excedentes fotovoltaicos.',
      'Disponible principalmente en Península y Baleares.',
    ],
    rightName: 'Imagina Energía (Sin Horas 24h)',
    rightPoints: [
      'Precio único todo el día para olvidarte de poner la lavadora de madrugada.',
      'Energía solar certificada y disponibilidad en toda España (incluida Canarias, Ceuta y Melilla).',
      'Sin permanencia y gestión rápida 100% digital.',
    ],
    verdict:
      'Si tienes placas solares o bajo consumo eléctrico, Octopus suele destacar por potencia y Batería Virtual. Si buscas un precio 24h estable en cualquier provincia, Imagina lidera.',
    recommendedActionLabel: 'Auditar con mi consumo real',
    targetRoute: 'auditor',
  },
  {
    id: 'tur-vs-libre',
    category: 'energia',
    title: 'TUR Gas Regulada vs Mercado Libre',
    subtitle: 'Cuándo la tarifa oficial del Gobierno (TUR) es imbatible y cuándo compensa Naturgy, Endesa o Repsol.',
    leftName: 'TUR Oficial (RL.1 / RL.2)',
    leftPoints: [
      'Referencia regulada sin comisiones ni servicios de mantenimiento ocultos.',
      'En consumos domésticos RL.1 y RL.2 suele ser la opción base más barata de España.',
      'Revisión trimestral BOE: posible subida o bajada cada tres meses.',
    ],
    rightName: 'Mercado Libre (Endesa / Naturgy / Repsol)',
    rightPoints: [
      'Estabilidad de precio fijo garantizado 12 meses frente a picos invernales.',
      'Más atractivo en negocios RL.3, calderas comunitarias o packs con ventajas (p. ej. Waylet).',
      'Evitar cuotas de «Servigas» si no necesitas revisión anual obligatoria de caldera.',
    ],
    verdict:
      'Por transparencia radical incluimos siempre la TUR aunque no nos genere comisión. Si consumes poco y toleras revisión trimestral, TUR suele ganar; si quieres precio fijo en invierno o RL.3, compara mercado libre.',
    recommendedActionLabel: 'Ver comparador de gas',
    targetRoute: 'comparador',
  },
  {
    id: 'digi-vs-o2-vs-pepephone',
    category: 'teleco',
    title: 'DIGI vs O2 vs Pepephone',
    subtitle: 'Las tres referencias sin engaños promocionales para fibra y móvil en España.',
    leftName: 'DIGI (Smart) y O2 (Movistar)',
    leftPoints: [
      'DIGI: precio definitivo desde el primer día; 3 meses de permanencia en fibra.',
      'O2: red directa Movistar con teléfono fijo incluido y 0 meses de permanencia.',
      'Ninguna aplica subidas sorpresa en el mes 13.',
    ],
    rightName: 'Pepephone + Pepeenergy',
    rightPoints: [
      '0 meses de permanencia y gigas acumulables sin letra pequeña.',
      'Descuento cruzado de 4 €/mes al vincular suministro de luz Pepeenergy.',
      'Atención al cliente directa sin guiones de retención.',
    ],
    verdict:
      'Si solo buscas fibra y móvil estables sin ataduras, DIGI Smart y O2 son el estándar de oro. Si además contratas luz, calcula el efecto del descuento cruzado con Pepephone o Visalia.',
    recommendedActionLabel: 'Simular Coste Real 12 meses',
    targetRoute: 'comparador',
  },
  {
    id: 'convergente-vs-libre',
    category: 'teleco',
    title: 'Pack Convergente Tradicional vs Combo Libre',
    subtitle: 'Por qué agrupar luz y fibra en un mismo operador no siempre es más barato pasado el año.',
    leftName: 'Convergente de operador tradicional',
    leftPoints: [
      'Una sola factura y promociones agresivas de captación (p. ej. primeros 12 meses).',
      'Riesgo elevado de subida automática en el mes 13 si no renegocias.',
      'Si cambias de luz o de móvil puedes perder el descuento conjunto.',
    ],
    rightName: 'Combo Libre (Energía + OMV independiente)',
    rightPoints: [
      'Eliges la mejor eléctrica sin permanencia y la mejor teleco por separado.',
      'Sin penalizaciones cruzadas al optimizar un único suministro.',
      'A menudo ahorra entre 90 € y 260 €/año frente a un pack tradicional.',
    ],
    verdict:
      'Usa siempre el comparador de Coste Real a 12 meses: suma meses promocionales + meses estándar + instalación antes de decidir si te compensa atar ambos suministros.',
    recommendedActionLabel: 'Abrir simulador Convergente vs Libre',
    targetRoute: 'comparador',
  },
  {
    id: 'modular-voip-vs-convergente-b2b',
    category: 'teleco',
    title: 'Arquitectura Modular (O2 + Zadarma/Ringover) vs Convergente B2B Bajo Presupuesto',
    subtitle: 'Cómo comparar con honestidad fibra multisede, centralita VoIP y agentes de voz IA de terceros sin inflar ahorros.',
    leftName: 'Arquitectura Modular con Tarifas Públicas',
    leftPoints: [
      'Fibra y líneas móviles sin permanencia (ej. O2 red Movistar) combinadas con PBX cloud (Zadarma o Ringover).',
      'Coste público verificable, IVA/IGIC/IPSI desglosado y libertad para cambiar de conectividad o centralita por separado.',
      'Límite: tarifas de acceso general no incluyen IP fija garantizada, SLA empresarial crítico ni backup 4G/5G nativo.',
    ],
    rightName: 'Convergente B2B Corporativo (Presupuesto Privado)',
    rightPoints: [
      'Una sola interlocución para fibra dedicada/empresarial, IP fija estática, respaldo móvil 4G/5G y SLA.',
      'Habitualmente requiere permanencia de 12–24 meses y cotización cerrada según huella y número de sedes.',
      'En FacturaEscudo no publicamos precios inventados: se etiqueta como presupuesto pendiente hasta adjuntar oferta real.',
    ],
    verdict:
      'Si tu pyme o despacho prioriza transparencia, cero ataduras y VoIP/IA por uso, la vía modular suele ofrecer mejor control. Si operas sedes críticas con TPV/ERP dependientes de IP fija y SLA, solicita presupuesto privado B2B.',
    recommendedActionLabel: 'Abrir Comparador Teleco Empresas',
    targetRoute: 'comparador',
  },
];

const PROCEDURE_GUIDES = [
  {
    id: 'cambio-titular',
    title: 'Cambiar de titular luz o gas sin corte',
    tag: 'Alquiler · Compraventa · Herencia',
    steps: [
      'Prepara el código CUPS de la última factura, dirección exacta del suministro y fecha de entrada o contrato.',
      'Recopila DNI/NIE/CIF del nuevo titular y un número IBAN español para domiciliación.',
      'Aclara si el contrato mantiene la tarifa actual (subrogación) o pasa a una nueva tarifa optimizada sin permanencia.',
      'Plazo habitual: entre 2 y 7 días laborables sin interrupción física de luz ni gas.',
    ],
  },
  {
    id: 'alta-nueva',
    title: 'Dar de alta la luz desde cero (o baja > 3 años)',
    tag: 'Obra nueva · Local · Segunda mano',
    steps: [
      'Comprueba que tienes Boletín Eléctrico / CIE en vigor (caduca a los 20 años; obligatorio si se modifica potencia máxima).',
      'Solicita a la distribuidora de tu zona el CUPS definitivo y la cédula de habitabilidad o licencia si aplica.',
      'Selecciona la potencia justa en tramos de 0,1 kW: cada kW innecesario encarece tanto el alta oficial como la factura mensual.',
      'Los derechos de extensión, acceso y enganche se pagan en la primera factura (regulables según BOE, no dependen de la comercializadora).',
    ],
  },
  {
    id: 'autoconsumo',
    title: 'Autoconsumo solar: Compensación vs Batería Virtual',
    tag: 'Placas solares · 2.0TD',
    steps: [
      'La compensación simplificada estándar solo descuenta hasta dejar a 0 € el término de energía del mes.',
      'Si tu instalación genera excedentes altos en verano, una Batería Virtual acumula ese saldo en euros para invierno o segundas residencias.',
      'Compara siempre el precio de compra en punta/valle junto con el precio al que pagan el kWh vertido y si hay cuota de gestión.',
      'Verifica que la distribuidora haya activado el autoconsumo en el contador inteligente antes de cambiar de compañía.',
    ],
  },
  {
    id: 'empresas-30td',
    title: 'Empresas 3.0TD: Energía Reactiva y Maxímetro',
    tag: 'Hostelería · Naves · Comercio',
    steps: [
      'Una batería de condensadores adecuada elimina penalizaciones de reactiva que suelen costar entre 40 € y 250 €/mes en negocios con motores o frío industrial.',
      'Revisa la demanda máxima registrada en los 6 periodos (P1–P6) de los últimos 12 meses antes de tocar potencia.',
      'Ajustar la curva a la apertura real del local evita pagar excesos puntuales de maxímetro cada mes.',
      'Activa nuestra Pre-Contabilización B2B para separar Base, IEE e IVA/IGIC/IPSI en cuentas PGC 628.0 / 628.1 / 629.4.',
    ],
  },
  {
    id: 'teleco-multisede-voip-rgpd',
    title: 'Portabilidad multisede, VoIP y RGPD en grabación e IA',
    tag: 'Teleco Empresas · VoIP · IA Terceros',
    steps: [
      'Audita el inventario real antes de portar: sedes activas, numeración geográfica/cabecera, extensiones, líneas huérfanas y posibles permanencias.',
      'Coordina la portabilidad numérica en dos fases: activa primero la fibra y las extensiones en la centralita cloud del proveedor y fija después la ventana de cambio sin corte.',
      'Si contratas grabación, transcripción o recepción por IA con un tercero, exige contrato de encargado del tratamiento (DPA RGPD), ubicación UE de datos y plazo de borrado.',
      'Informa siempre con locución inicial cuando una llamada sea atendida por IA o grabada, y separa en contabilidad la cuenta PGC 629.4 aplicando IVA 21%, IGIC 7% o IPSI 4%.',
    ],
  },
];

// Costes regulados oficiales BOE de derechos en baja tensión (sin impuestos indirectos)
const BOE_EXTENSION_EUR_KW = 17.374714;
const BOE_ACCESO_EUR_KW = 19.703137;
const BOE_ENGANCHE_EUR_FIXED = 9.04476;

export const GuidesAndProvidersView: React.FC<GuidesAndProvidersViewProps> = ({
  whatsappNumber,
  honestyThreshold,
  onNavigate,
  onGoToComparatorWithPower,
}) => {
  const [tab, setTab] = useState<GuidesTab>('duelos');
  const [duelFilter, setDuelFilter] = useState<DuelFilter>('todos');
  const [openFaq, setOpenFaq] = useState<string>('corte');

  // Calculadora de derechos oficiales de distribuidora
  const [feeCp, setFeeCp] = useState('28010');
  const [procedure, setProcedure] = useState<ProcedureType>('alta_nueva');
  const [currentKw, setCurrentKw] = useState(3.45);
  const [targetKw, setTargetKw] = useState(4.6);

  const taxInfo = useMemo(() => resolvePostalTaxInfo(feeCp), [feeCp]);

  const feeBreakdown = useMemo(() => {
    const safeCurrent = Math.max(0.1, Number(currentKw) || 0.1);
    const safeTarget = Math.max(0.1, Number(targetKw) || 0.1);
    const deltaKw = Math.max(0, Number((safeTarget - safeCurrent).toFixed(2)));

    let extensionBase = 0;
    let accesoBase = 0;
    const engancheBase = BOE_ENGANCHE_EUR_FIXED;

    if (procedure === 'alta_nueva') {
      extensionBase = safeTarget * BOE_EXTENSION_EUR_KW;
      accesoBase = safeTarget * BOE_ACCESO_EUR_KW;
    } else if (procedure === 'baja_menos_3_anos') {
      extensionBase = 0;
      accesoBase = safeTarget * BOE_ACCESO_EUR_KW;
    } else if (procedure === 'subir_potencia') {
      extensionBase = deltaKw * BOE_EXTENSION_EUR_KW;
      accesoBase = deltaKw * BOE_ACCESO_EUR_KW;
    }

    const subtotal = extensionBase + accesoBase + engancheBase;
    const taxRate = taxInfo.electricityTaxRate;
    const taxAmount = subtotal * taxRate;
    const total = subtotal + taxAmount;

    return {
      deltaKw,
      extensionBase,
      accesoBase,
      engancheBase,
      subtotal,
      taxRatePercent: Math.round(taxRate * 100),
      taxAmount,
      total,
    };
  }, [procedure, currentKw, targetKw, taxInfo]);

  const visibleDuels = useMemo(
    () => (duelFilter === 'todos' ? PROVIDER_DUELS : PROVIDER_DUELS.filter((d) => d.category === duelFilter)),
    [duelFilter]
  );

  const faqItems = useMemo(
    () => [
      {
        id: 'corte',
        q: '¿Me quedo sin luz, gas o internet al cambiar de compañía?',
        a: 'No en luz y gas: el suministro físico llega siempre por la misma red de la distribuidora de tu zona. El cambio es administrativo y suele tardar entre 2 y 7 días laborables con corte cero. En fibra y móvil la portabilidad se programa en horario acordado y mantiene tu número.',
      },
      {
        id: 'impuestos',
        q: '¿El comparador calcula bien los impuestos en Canarias, Ceuta y Melilla?',
        a: 'Sí. Al escribir tu código postal identificamos automáticamente la provincia y aplicamos IVA (21% en Península y Baleares), IGIC en Canarias (0% en luz doméstica hasta 10 kW, 3% en empresas y 7% en telecomunicaciones) o IPSI en Ceuta y Melilla, además del Impuesto Especial sobre Electricidad (IEE).',
      },
      {
        id: 'sin-comision',
        q: '¿Por qué mostráis tarifas como PVPC, TUR Gas, DIGI u O2 si no pagan comisión?',
        a: 'Porque nuestra prioridad es la credibilidad a largo plazo. Mostrar solo ofertas comisionables distorsiona el mercado. Etiquetamos con transparencia las referencias sin comisión para que puedas comparar en igualdad de condiciones y elegir la que mejor encaje contigo.',
      },
      {
        id: 'umbral',
        q: `¿Qué es la regla de honestidad de los ${honestyThreshold} €/año?`,
        a: `Si tras auditar tu factura real detectamos que el ahorro anual estimado no supera los ${honestyThreshold} € (o si tienes el Bono Social eléctrico activo), el diagnóstico te recomienda explícitamente quedarte donde estás para evitar trámites innecesarios o pérdida de ayudas.`,
      },
      {
        id: 'b2b-pgc',
        q: '¿Qué incluye la pre-contabilización para empresas, autónomos y fincas?',
        a: 'Clasificamos cada factura por sede o centro de coste, desglosando Base Imponible, IEE e IVA/IGIC/IPSI y asignando su cuenta del Plan General Contable (628.0 Electricidad, 628.1 Gas, 629.4 Telecomunicaciones). Puedes exportarlo en CSV compatible con Excel y ERPs españoles.',
      },
      {
        id: 'guardian',
        q: '¿Cómo funciona el Guardián de Renovaciones Mes 11?',
        a: 'Solo si marcas la casilla opcional RGPD al registrar un expediente, guardamos la fecha de vencimiento de tu tarifa fija o promoción para avisarte con margen (antes del mes 12) si el mercado ofrece una opción mejor y evitar subidas silenciosas de renovación.',
      },
    ],
    [honestyThreshold]
  );

  const waHref = buildWhatsAppLink(
    `Hola ${BRAND_CONFIG.name}, necesito ayuda con un trámite de luz/gas/fibra (${procedure}, CP ${taxInfo.postalCode}).`,
    whatsappNumber
  );

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <span className="section-eyebrow">Autoridad Nacional · España</span>
          <h1>Guías prácticas, trámites oficiales y cara a cara de compañías</h1>
          <p className="section-lead">
            Resuelve dudas reales antes de firmar: comparativas honestas entre comercializadoras y operadoras,
            calculadora de derechos regulados BOE para altas nuevas y guías paso a paso sin letra pequeña.
          </p>
        </div>
      </div>

      <div className="tabs-bar" role="tablist" aria-label="Secciones de guías">
        <button
          id="guides-tab-duelos"
          type="button"
          role="tab"
          aria-selected={tab === 'duelos'}
          className={`tab-btn ${tab === 'duelos' ? 'active' : ''}`}
          onClick={() => setTab('duelos')}
        >
          <Scale size={16} />
          Cara a cara de compañías
        </button>
        <button
          id="guides-tab-tramites"
          type="button"
          role="tab"
          aria-selected={tab === 'tramites'}
          className={`tab-btn ${tab === 'tramites' ? 'active' : ''}`}
          onClick={() => setTab('tramites')}
        >
          <Calculator size={16} />
          Trámites y coste oficial de alta
        </button>
        <button
          id="guides-tab-faq"
          type="button"
          role="tab"
          aria-selected={tab === 'faq'}
          className={`tab-btn ${tab === 'faq' ? 'active' : ''}`}
          onClick={() => setTab('faq')}
        >
          <HelpCircle size={16} />
          Preguntas frecuentes
        </button>
      </div>

      {tab === 'duelos' && (
        <div className="stack-lg">
          <div className="chip-row">
            {([
              { id: 'todos', label: 'Todos los duelos (6)' },
              { id: 'energia', label: 'Luz y Gas' },
              { id: 'teleco', label: 'Fibra, Móvil y Packs' },
            ] as const).map((f) => (
              <button
                key={f.id}
                id={`guides-filter-${f.id}`}
                type="button"
                className={`chip ${duelFilter === f.id ? 'active' : ''}`}
                onClick={() => setDuelFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="stack-md">
            {visibleDuels.map((duel) => (
              <article key={duel.id} className="card stack-md">
                <div className="row-between">
                  <div>
                    <span className={`tag ${duel.category === 'energia' ? 'tag-emerald' : 'tag-amber'}`}>
                      {duel.category === 'energia' ? 'Energía' : 'Telecomunicaciones'}
                    </span>
                    <h2 style={{ fontSize: '1.22rem', marginTop: 8 }}>{duel.title}</h2>
                    <p className="text-muted" style={{ marginTop: 3 }}>{duel.subtitle}</p>
                  </div>
                </div>

                <div className="duel-grid">
                  <div className="card-stone stack-sm" style={{ padding: 15 }}>
                    <div className="fw-bold">{duel.leftName}</div>
                    <ul className="step-badge-list">
                      {duel.leftPoints.map((pt) => (
                        <li key={pt}>
                          <CheckCircle2 size={15} className="text-emerald" style={{ flexShrink: 0, marginTop: 3 }} />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="card-stone stack-sm" style={{ padding: 15 }}>
                    <div className="fw-bold">{duel.rightName}</div>
                    <ul className="step-badge-list">
                      {duel.rightPoints.map((pt) => (
                        <li key={pt}>
                          <CheckCircle2 size={15} className="text-emerald" style={{ flexShrink: 0, marginTop: 3 }} />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="finding-row ok" style={{ alignItems: 'center' }}>
                  <div>
                    <div className="fw-bold" style={{ fontSize: '0.86rem' }}>Veredicto independiente</div>
                    <p className="text-secondary" style={{ fontSize: '0.86rem', marginTop: 3 }}>{duel.verdict}</p>
                  </div>
                  <button
                    id={`duel-cta-${duel.id}`}
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flexShrink: 0 }}
                    onClick={() => onNavigate(duel.targetRoute)}
                  >
                    {duel.recommendedActionLabel}
                    <ArrowRight size={14} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === 'tramites' && (
        <div className="stack-lg">
          {/* Calculadora BOE de derechos de alta / potencia */}
          <section className="card stack-md">
            <div className="row-between">
              <div>
                <span className="section-eyebrow" style={{ marginBottom: 4 }}>
                  <Calculator size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  Costes regulados BOE · Baja tensión
                </span>
                <h2>Calculadora oficial de derechos de alta y cambio de potencia</h2>
                <p className="text-muted" style={{ marginTop: 4 }}>
                  Estos derechos los cobra tu distribuidora en la primera factura; son idénticos elijas la
                  comercializadora que elijas.
                </p>
              </div>
              <span className="tag tag-neutral">
                {taxInfo.province} · {taxInfo.taxName} {feeBreakdown.taxRatePercent}%
              </span>
            </div>

            <div className="field-grid">
              <div className="field">
                <label htmlFor="fee-cp">Código postal</label>
                <input
                  id="fee-cp"
                  className="input mono"
                  value={feeCp}
                  maxLength={5}
                  onChange={(e) => setFeeCp(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="28010 o 35001"
                />
              </div>
              <div className="field">
                <label htmlFor="fee-procedure">Tipo de trámite</label>
                <select
                  id="fee-procedure"
                  className="select"
                  value={procedure}
                  onChange={(e) => setProcedure(e.target.value as ProcedureType)}
                >
                  <option value="alta_nueva">Alta nueva / Baja &gt; 3 años</option>
                  <option value="baja_menos_3_anos">Reactivar suministro (baja &lt; 3 años)</option>
                  <option value="subir_potencia">Subir potencia contratada</option>
                  <option value="bajar_potencia">Bajar potencia contratada</option>
                </select>
              </div>
              {(procedure === 'subir_potencia' || procedure === 'bajar_potencia') && (
                <div className="field">
                  <label htmlFor="fee-current-kw">Potencia actual (kW)</label>
                  <input
                    id="fee-current-kw"
                    type="number"
                    step="0.1"
                    min="1.1"
                    max="15"
                    className="input tabular"
                    value={currentKw}
                    onChange={(e) => setCurrentKw(Number(e.target.value) || 0)}
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="fee-target-kw">Potencia deseada (kW)</label>
                <input
                  id="fee-target-kw"
                  type="number"
                  step="0.1"
                  min="1.1"
                  max="15"
                  className="input tabular"
                  value={targetKw}
                  onChange={(e) => setTargetKw(Number(e.target.value) || 0)}
                />
              </div>
            </div>

            <div className="grid-4">
              <div className="card-stone">
                <div className="kpi-label">Extensión ({BOE_EXTENSION_EUR_KW.toFixed(2)} €/kW)</div>
                <div className="kpi-value" style={{ fontSize: '1.35rem' }}>
                  {feeBreakdown.extensionBase.toFixed(2)} €
                </div>
                <div className="kpi-sub">
                  {procedure === 'subir_potencia' ? `Sobre +${feeBreakdown.deltaKw} kW` : procedure === 'alta_nueva' ? `Sobre ${targetKw} kW` : 'Exento'}
                </div>
              </div>
              <div className="card-stone">
                <div className="kpi-label">Acceso ({BOE_ACCESO_EUR_KW.toFixed(2)} €/kW)</div>
                <div className="kpi-value" style={{ fontSize: '1.35rem' }}>
                  {feeBreakdown.accesoBase.toFixed(2)} €
                </div>
                <div className="kpi-sub">
                  {procedure === 'bajar_potencia' ? 'Exento' : 'Tarifa regulada'}
                </div>
              </div>
              <div className="card-stone">
                <div className="kpi-label">Enganche fijo</div>
                <div className="kpi-value" style={{ fontSize: '1.35rem' }}>
                  {feeBreakdown.engancheBase.toFixed(2)} €
                </div>
                <div className="kpi-sub">Base antes de {taxInfo.taxName}</div>
              </div>
              <div className="proposal-metric highlight">
                <div className="kpi-label">Total primera factura</div>
                <div className="kpi-value text-emerald" style={{ fontSize: '1.45rem' }}>
                  {feeBreakdown.total.toFixed(2)} €
                </div>
                <div className="kpi-sub">
                  Incluye {taxInfo.taxName} ({feeBreakdown.taxAmount.toFixed(2)} €)
                </div>
              </div>
            </div>

            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <span className="text-muted">
                Cálculo orientativo de baja tensión doméstica (sin depósito de garantía ni costes de boletín eléctrico/CIE si fuera necesario).
              </span>
              <div className="row-wrap">
                <button
                  id="fee-compare-power-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onGoToComparatorWithPower(Number(targetKw) || 4.6)}
                >
                  Comparar tarifas con {targetKw} kW
                  <ArrowRight size={14} />
                </button>
                <a
                  id="fee-whatsapp-help"
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-emerald btn-sm"
                >
                  <MessageCircle size={14} />
                  Consultar trámite
                </a>
              </div>
            </div>
          </section>

          {/* 4 Guías paso a paso */}
          <div className="grid-2">
            {PROCEDURE_GUIDES.map((guide) => (
              <article key={guide.id} className="card stack-md">
                <div>
                  <span className="tag tag-neutral">{guide.tag}</span>
                  <h3 style={{ marginTop: 8 }}>{guide.title}</h3>
                </div>
                <ul className="step-badge-list">
                  {guide.steps.map((step, i) => (
                    <li key={step}>
                      <span className="mono fw-bold text-emerald" style={{ flexShrink: 0 }}>
                        0{i + 1}.
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === 'faq' && (
        <div className="stack-md">
          {faqItems.map((item) => {
            const isOpen = openFaq === item.id;
            return (
              <div key={item.id} className="faq-item">
                <button
                  id={`faq-toggle-${item.id}`}
                  type="button"
                  className="faq-trigger"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? '' : item.id)}
                >
                  <span>{item.q}</span>
                  {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                </button>
                {isOpen && <div className="faq-body">{item.a}</div>}
              </div>
            );
          })}

          <div className="card-stone row-between" style={{ marginTop: 10 }}>
            <div className="row-wrap">
              <ShieldCheck size={20} className="text-emerald" />
              <span className="text-secondary">
                ¿Tienes un caso complejo (comunidad de propietarios, varios locales o cambio desde mercado regulado)?
              </span>
            </div>
            <button
              id="faq-go-auditor"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigate('auditor')}
            >
              <BookOpen size={15} />
              Ir al Auditor gratuito
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
