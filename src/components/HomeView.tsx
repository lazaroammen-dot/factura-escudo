import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Home,
  MessageCircle,
  QrCode,
  Scale,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { BRAND_CONFIG, buildWhatsAppLink } from '../config/brand';
import { estimateElectricityAnnualEur } from '../lib/forensicEngine';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import { AnyTariff, AudienceMode, ElectricityTariff, PvpcTodayData } from '../types/domain';
import { ActiveRoute } from './Header';

interface HomeViewProps {
  tariffs: AnyTariff[];
  pvpc: PvpcTodayData | null;
  whatsappNumber: string;
  honestyThreshold: number;
  onNavigate: (route: ActiveRoute, subTab?: string) => void;
  onLoadSampleAudit: (sampleId: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  tariffs,
  pvpc,
  whatsappNumber,
  honestyThreshold,
  onNavigate,
  onLoadSampleAudit,
}) => {
  const [segment, setSegment] = useState<AudienceMode>('hogar');
  const [quickCp, setQuickCp] = useState('28010');
  const [quickKwhMonth, setQuickKwhMonth] = useState(290);
  const [quickPowerKw, setQuickPowerKw] = useState(4.6);
  const [quickCurrentPay, setQuickCurrentPay] = useState(98);

  const taxInfo = useMemo(() => resolvePostalTaxInfo(quickCp), [quickCp]);

  const quickTopOffers = useMemo(() => {
    const vertical = segment === 'empresa' ? 'luz_30td' : 'luz_20td';
    const eligible = tariffs.filter(
      (t): t is ElectricityTariff =>
        t.vertical === vertical && t.regionsAvailable.includes(taxInfo.regime)
    );
    const kwhYear = (segment === 'empresa' ? Math.max(1200, quickKwhMonth) : quickKwhMonth) * 12;
    const pKw = segment === 'empresa' ? Math.max(15, quickPowerKw) : quickPowerKw;

    return eligible
      .map((t) => {
        const annual = estimateElectricityAnnualEur(t, {
          powerP1Kw: pKw,
          powerP2Kw: pKw,
          kwhP1Year: kwhYear * 0.28,
          kwhP2Year: kwhYear * 0.26,
          kwhP3Year: kwhYear * 0.46,
          taxInfo,
          isBusiness: segment === 'empresa',
        });
        return {
          tariff: t,
          monthly: annual / 12,
          savingYear: Math.max(0, quickCurrentPay * 12 - annual),
        };
      })
      .sort((a, b) => a.monthly - b.monthly)
      .slice(0, 3);
  }, [tariffs, segment, taxInfo, quickKwhMonth, quickPowerKw, quickCurrentPay]);

  const handleSegmentChange = (next: AudienceMode) => {
    setSegment(next);
    if (next === 'empresa') {
      setQuickKwhMonth(3200);
      setQuickPowerKw(24);
      setQuickCurrentPay(980);
    } else {
      setQuickKwhMonth(290);
      setQuickPowerKw(4.6);
      setQuickCurrentPay(98);
    }
  };

  const waHref = buildWhatsAppLink(
    segment === 'empresa'
      ? `Hola ${BRAND_CONFIG.name}, quiero un estudio de luz 3.0TD/telefonía y pre-contabilización para mi negocio (CP ${taxInfo.postalCode}).`
      : `Hola ${BRAND_CONFIG.name}, te envío una foto de mi factura para comprobar si puedo ahorrar sin llamadas.`,
    whatsappNumber
  );

  return (
    <div>
      {/* HERO 50/50 DUAL */}
      <section className="hero">
        <div className="container hero-grid">
          <div>
            <div className="segment-switcher" role="tablist" aria-label="Selecciona perfil">
              <button
                id="hero-segment-hogar"
                type="button"
                role="tab"
                aria-selected={segment === 'hogar'}
                className={`segment-btn ${segment === 'hogar' ? 'active' : ''}`}
                onClick={() => handleSegmentChange('hogar')}
              >
                <Home size={16} />
                Hogares (Luz, Gas, Fibra)
              </button>
              <button
                id="hero-segment-empresa"
                type="button"
                role="tab"
                aria-selected={segment === 'empresa'}
                className={`segment-btn ${segment === 'empresa' ? 'active' : ''}`}
                onClick={() => handleSegmentChange('empresa')}
              >
                <Building2 size={16} />
                Empresas + Contabilización
              </button>
            </div>

            {segment === 'hogar' ? (
              <>
                <h1>Paga lo justo en luz, gas y fibra sin hablar con un call-center.</h1>
                <p className="hero-copy">
                  Escanea el QR oficial de tu factura o sube un PDF y descubre en segundos si tienes sobrepotencia,
                  seguros ocultos o subidas tras promoción. Te decimos la verdad incluso si ya estás bien.
                </p>
              </>
            ) : (
              <>
                <h1>Reduce tus facturas y recíbelas ya contabilizadas cada mes.</h1>
                <p className="hero-copy">
                  Para pymes, hostelería, autónomos y administradores de fincas en toda España. Optimizamos tarifas
                  3.0TD, reactiva y centralitas de telefonía — y te entregamos tus recibos clasificados por sede y
                  cuenta PGC sin coste adicional.
                </p>
              </>
            )}

            <div className="hero-ctas">
              <button
                id="hero-primary-auditor"
                type="button"
                className="btn btn-primary"
                onClick={() => onNavigate('auditor')}
              >
                <QrCode size={18} />
                Auditar mi factura gratis
              </button>
              {waHref && (
                <a
                  id="hero-secondary-whatsapp"
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-emerald"
                >
                  <MessageCircle size={18} />
                  Enviar foto por WhatsApp
                </a>
              )}
              <button
                id="hero-tertiary-route"
                type="button"
                className="btn btn-secondary"
                onClick={() => onNavigate(segment === 'empresa' ? 'b2b' : 'comparador')}
              >
                {segment === 'empresa' ? 'Ver portal contable' : 'Ir al comparador'}
                <ArrowRight size={16} />
              </button>
            </div>

            <div className="hero-trust-row">
              <span className="trust-item">
                <ShieldCheck size={16} className="text-emerald" />
                Sin registro previo ni spam
              </span>
              <span className="trust-item">
                <CheckCircle2 size={16} className="text-emerald" />
                Incluye PVPC, TUR, DIGI y O2
              </span>
              <span className="trust-item">
                <Scale size={16} className="text-emerald" />
                Si ahorras menos de {honestyThreshold} €/año no cambiamos
              </span>
            </div>
          </div>

          {/* TARJETA ANTES VS DESPUÉS */}
          <div className="card-elevated comparison-sheet">
            <div className="row-between">
              <div>
                <span className="section-eyebrow" style={{ marginBottom: 2 }}>
                  {segment === 'hogar' ? 'Ejemplo real · Hogar 2.0TD' : 'Ejemplo real · Hostelería 3.0TD'}
                </span>
                <h3>{segment === 'hogar' ? 'Antes vs después de auditar' : 'Optimización + Pre-contabilización'}</h3>
              </div>
              <span className="tag tag-emerald">
                {segment === 'hogar' ? '−29%' : '−24%'}
              </span>
            </div>

            {segment === 'hogar' ? (
              <>
                <div className="sheet-row before">
                  <div>
                    <div className="fw-bold">Factura actual sin revisar</div>
                    <div className="text-muted">5,75 kW · Seguro oculto 9,90 €/mes</div>
                  </div>
                  <div className="sheet-amount">124,80 €</div>
                </div>
                <div className="sheet-row after">
                  <div>
                    <div className="fw-bold">Tarifa optimizada sin permanencia</div>
                    <div className="text-muted">Potencia ajustada + sin servicios extra</div>
                  </div>
                  <div className="sheet-amount">88,40 €</div>
                </div>
                <div className="sheet-saving-bar">
                  <span>Ahorro anual estimado</span>
                  <strong className="tabular" style={{ fontSize: '1.15rem' }}>
                    436 €/año
                  </strong>
                </div>
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <span className="text-muted">Prueba un caso real ahora mismo:</span>
                  <button
                    id="hero-demo-hogar"
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onLoadSampleAudit('sample-hogar-vampiro')}
                  >
                    Cargar factura ejemplo
                    <ArrowRight size={14} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="sheet-row before">
                  <div>
                    <div className="fw-bold">Restaurante 3.0TD (sin auditar)</div>
                    <div className="text-muted">Reactiva + excesos maxímetro + 10 PDFs sueltos</div>
                  </div>
                  <div className="sheet-amount">1.142 €</div>
                </div>
                <div className="sheet-row after">
                  <div>
                    <div className="fw-bold">3.0TD ajustada + Excel PGC 628/629</div>
                    <div className="text-muted">Asientos listos para gestoría · Cuota 0 €</div>
                  </div>
                  <div className="sheet-amount">868 €</div>
                </div>
                <div className="sheet-saving-bar">
                  <span>Ahorro anual + tiempo administrativo</span>
                  <strong className="tabular" style={{ fontSize: '1.15rem' }}>
                    3.288 €/año + 20h/mes
                  </strong>
                </div>
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <span className="text-muted">Prueba el caso de restaurante:</span>
                  <button
                    id="hero-demo-empresa"
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onLoadSampleAudit('sample-horeca-30td')}
                  >
                    Auditar restaurante ejemplo
                    <ArrowRight size={14} />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* MINI COMPARADOR 3 CLICS CON DETECCIÓN FISCAL POR CP */}
      <section className="section">
        <div className="container">
          <div className="section-header">
            <div>
              <span className="section-eyebrow">Cálculo en 3 clics</span>
              <h2>Mini-comparador rápido por código postal</h2>
              <p className="section-lead">
                Detectamos automáticamente si te aplica IVA (Península/Baleares), IGIC (Canarias) o IPSI (Ceuta y
                Melilla). Para el cálculo exacto sobre tus consumos por tramo, sube la factura.
              </p>
            </div>
            <span className="tag tag-neutral">
              {taxInfo.province} · {taxInfo.taxName}{' '}
              {((segment === 'empresa' ? taxInfo.businessElectricityTaxRate : taxInfo.electricityTaxRate) * 100).toFixed(0)}%
            </span>
          </div>

          <div className="card stack-lg">
            <div className="field-grid">
              <div className="field">
                <label htmlFor="quick-cp">Código postal</label>
                <input
                  id="quick-cp"
                  className="input mono"
                  value={quickCp}
                  maxLength={5}
                  placeholder="Ej. 28010 o 35001"
                  onChange={(e) => setQuickCp(e.target.value.replace(/\D/g, '').slice(0, 5))}
                />
              </div>
              <div className="field">
                <label htmlFor="quick-kwh">Consumo mensual estimado (kWh)</label>
                <input
                  id="quick-kwh"
                  type="number"
                  className="input tabular"
                  value={quickKwhMonth}
                  min={50}
                  max={30000}
                  onChange={(e) => setQuickKwhMonth(Math.max(50, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="quick-power">Potencia contratada (kW)</label>
                <select
                  id="quick-power"
                  className="select tabular"
                  value={quickPowerKw}
                  onChange={(e) => setQuickPowerKw(Number(e.target.value))}
                >
                  {segment === 'hogar' ? (
                    <>
                      <option value={3.45}>3,45 kW (Piso pequeño)</option>
                      <option value={4.6}>4,6 kW (Vivienda estándar)</option>
                      <option value={5.75}>5,75 kW (Piso grande / A/C)</option>
                      <option value={6.9}>6,9 kW (Chalet / Aerotermia)</option>
                      <option value={9.2}>9,2 kW (Todo eléctrico)</option>
                    </>
                  ) : (
                    <>
                      <option value={16}>16 kW (Local pequeño 3.0TD)</option>
                      <option value={24}>24 kW (Restaurante / Comercio)</option>
                      <option value={35}>35 kW (Oficina / Clínica)</option>
                      <option value={50}>50 kW (Nave / Supermercado)</option>
                    </>
                  )}
                </select>
              </div>
              <div className="field">
                <label htmlFor="quick-pay">¿Cuánto pagas hoy al mes? (€)</label>
                <input
                  id="quick-pay"
                  type="number"
                  className="input tabular"
                  value={quickCurrentPay}
                  min={15}
                  max={10000}
                  onChange={(e) => setQuickCurrentPay(Math.max(15, Number(e.target.value) || 0))}
                />
              </div>
            </div>

            <div className="grid-3">
              {quickTopOffers.map((item, idx) => (
                <div
                  key={item.tariff.id}
                  className="card-stone stack-sm"
                  style={{ display: 'flex', justifyContent: 'space-between' }}
                >
                  <div className="row-between">
                    <span className="tag tag-neutral">#{idx + 1}</span>
                    {item.tariff.isReferenceNoCommission ? (
                      <span className="tag tag-emerald">Sin comisión</span>
                    ) : (
                      <span className="tag tag-neutral">{item.tariff.tariffType}</span>
                    )}
                  </div>
                  <div>
                    <div className="fw-bold">{item.tariff.provider}</div>
                    <div className="text-muted">{item.tariff.name}</div>
                  </div>
                  <div className="row-between" style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                    <div>
                      <div className="kpi-value" style={{ fontSize: '1.35rem', marginTop: 0 }}>
                        {item.monthly.toFixed(0)} €/mes
                      </div>
                      <div className="text-muted">Impuestos incluidos</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className={item.savingYear >= honestyThreshold ? 'text-emerald fw-bold tabular' : 'text-muted tabular'}>
                        {item.savingYear >= honestyThreshold ? `−${item.savingYear.toFixed(0)} €/año` : 'Similar actual'}
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ marginTop: 4 }}
                        onClick={() => onNavigate('comparador')}
                      >
                        Detalle
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* DIFERENCIADORES CLAVE */}
      <section className="section">
        <div className="container">
          <div className="section-header">
            <div>
              <span className="section-eyebrow">Lo mejor del mercado en una sola web</span>
              <h2>Por qué somos distintos a un comparador tradicional</h2>
            </div>
          </div>

          <div className="grid-3">
            <div className="card stack-sm">
              <QrCode size={24} className="text-emerald" />
              <h3>Lector QR CNMC + PDF sin registro</h3>
              <p className="text-secondary">
                Lee tus consumos reales al instante sin obligarte a dejar el teléfono antes de ver el ahorro.
                Privacidad total en el diagnóstico.
              </p>
            </div>
            <div className="card stack-sm">
              <Sparkles size={24} className="text-emerald" />
              <h3>Pack Convergente vs Combo Libre</h3>
              <p className="text-secondary">
                Te demostramos al céntimo si te conviene juntar luz y fibra en un mismo grupo o combinar dos
                proveedores independientes por separado.
              </p>
            </div>
            <div className="card stack-sm">
              <FileSpreadsheet size={24} className="text-emerald" />
              <h3>Pre-contabilización B2B incluida</h3>
              <p className="text-secondary">
                Para empresas y fincas: clasificamos cada recibo por sede, IVA/IGIC/IPSI y cuenta PGC (628/629)
                listo para exportar a gestoría.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* SEMÁFORO PVPC 24H (CON SOPORTE DST 23H/25H Y ETIQUETA DEMO) */}
      {pvpc && (
        <section className="section">
          <div className="container">
            <div className="card stack-md">
              <div className="row-between">
                <div>
                  <span className="section-eyebrow" style={{ marginBottom: 4 }}>
                    <Zap size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    Semáforo horario · {pvpc.dateLabel}
                    {pvpc.updatedAtLabel ? ` · ${pvpc.updatedAtLabel}` : ''}
                    {pvpc.timezone ? ` (${pvpc.timezone})` : ''}
                    {pvpc.hoursCount ? ` · ${pvpc.hoursCount}h` : ''}
                  </span>
                  <h3>
                    Precio de la luz hora a hora ({pvpc.isLiveRee ? 'PVPC oficial REE' : 'Perfil de demostración orientativo'})
                  </h3>
                </div>
                <div className="row-wrap">
                  {pvpc.isLiveRee && !pvpc.isDemoData ? (
                    <span id="pvpc-live-badge" className="tag tag-emerald">Datos oficiales REE en directo</span>
                  ) : (
                    <span id="pvpc-live-badge" className="tag tag-amber">DATO DE DEMOSTRACIÓN (sin conexión REE)</span>
                  )}
                  <span className="tag tag-emerald">Valle: {pvpc.minPrice.toFixed(3)} {pvpc.unit || '€/kWh'}</span>
                  <span className="tag tag-amber">Media: {pvpc.avgPrice.toFixed(3)} {pvpc.unit || '€/kWh'}</span>
                  <span className="tag tag-terracotta">Punta: {pvpc.maxPrice.toFixed(3)} {pvpc.unit || '€/kWh'}</span>
                </div>
              </div>

              {pvpc.isDemoData && (
                <div className="alert-banner alert-warning" role="status">
                  <div>
                    <strong>Aviso:</strong> No se ha podido obtener la serie oficial de Red Eléctrica en este instante.
                    Los valores mostrados son un <strong>perfil de demostración</strong> sin valor tarifario real.
                  </div>
                </div>
              )}

              <div className="pvpc-bars" role="img" aria-label="Gráfico de barras de precios eléctricos por hora">
                {pvpc.hours.map((h, idx) => {
                  const pct = Math.max(16, Math.round((h.priceEurKwh / Math.max(0.01, pvpc.maxPrice)) * 100));
                  return (
                    <div
                      key={h.datetime || `${h.hour}-${idx}`}
                      className="pvpc-bar-wrap"
                      title={`${String(h.hour).padStart(2, '0')}h: ${h.priceEurKwh.toFixed(3)} ${pvpc.unit || '€/kWh'} (${h.period})`}
                    >
                      <div className={`pvpc-bar ${h.period}`} style={{ height: `${pct}%` }} />
                      <span className="pvpc-hour-lbl">{idx % 3 === 0 ? `${h.hour}h` : ''}</span>
                    </div>
                  );
                })}
              </div>

              <div className="row-between text-muted">
                <span>Franja más económica hoy: <strong>{pvpc.bestHoursRange}</strong></span>
                <span>{pvpc.sourceNote}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* PROTOCOLO CERO ACOSO COMERCIAL */}
      <section className="section">
        <div className="container">
          <div className="card-stone stack-md">
            <div>
              <span className="section-eyebrow">Protocolo Cero Acoso Comercial</span>
              <h2>¿Qué ocurre exactamente si nos pides gestionar el cambio?</h2>
            </div>
            <div className="grid-3">
              <div className="stack-sm">
                <span className="mono fw-bold text-emerald">01 · NO CEDEMOS TU TELÉFONO</span>
                <p className="text-secondary">
                  Te atiende nuestro equipo en España. Nunca vendemos tu contacto a terceros ni recibirás llamadas de
                  quince comerciales distintos.
                </p>
              </div>
              <div className="stack-sm">
                <span className="mono fw-bold text-emerald">02 · REGLA DE LOS {honestyThreshold} € / BONO SOCIAL</span>
                <p className="text-secondary">
                  Si tu ahorro anual estimado no supera los {honestyThreshold} € o tienes Bono Social activo, te
                  avisamos para que te quedes donde estás.
                </p>
              </div>
              <div className="stack-sm">
                <span className="mono fw-bold text-emerald">03 · GUARDIÁN DE RENOVACIONES</span>
                <p className="text-secondary">
                  Solo si marcas la casilla opcional, te avisaremos 45 días antes de que venza tu descuento o tarifa
                  fija para que nunca vuelvas a pagar de más.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ACCESO A CALCULADORAS, GUÍAS Y COLABORADORES */}
      <section className="section">
        <div className="container grid-3">
          <div className="card stack-sm" style={{ justifyContent: 'space-between' }}>
            <div className="stack-sm">
              <span className="section-eyebrow">Herramientas gratuitas</span>
              <h3>Calculadoras de potencia, solar, Bono Social y permanencia</h3>
              <p className="text-secondary">
                Ajusta tramos de 0,1 kW, simula excedentes solares con Batería Virtual, verifica el Bono Social o
                calcula si compensa romper una permanencia.
              </p>
            </div>
            <div>
              <button
                id="home-goto-calculadoras"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('calculadoras')}
              >
                Abrir calculadoras
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
          <div className="card stack-sm" style={{ justifyContent: 'space-between' }}>
            <div className="stack-sm">
              <span className="section-eyebrow">Guías y trámites BOE</span>
              <h3>Cara a cara de compañías y coste oficial de alta</h3>
              <p className="text-secondary">
                Compara Endesa vs Iberdrola, Octopus vs Imagina, TUR vs libre o DIGI vs O2, y calcula los derechos de
                extensión, acceso y enganche por provincia.
              </p>
            </div>
            <div>
              <button
                id="home-goto-guias"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('guias')}
              >
                Explorar guías y trámites
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
          <div className="card stack-sm" style={{ justifyContent: 'space-between' }}>
            <div className="stack-sm">
              <span className="section-eyebrow">Red de prescriptores</span>
              <h3>¿Llevas fincas, gestorías o inmobiliarias?</h3>
              <p className="text-secondary">
                Genera tu enlace rastreable <span className="mono">?ref=CODIGO</span>, ofrece auditoría gratuita a tus
                clientes y cobra una comisión transparente por cada suministro activo.
              </p>
            </div>
            <div>
              <button
                id="home-goto-colaboradores"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('colaboradores')}
              >
                Simular comisiones de colaborador
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
