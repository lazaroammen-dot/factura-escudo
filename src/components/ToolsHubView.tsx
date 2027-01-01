import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Clock,
  MessageCircle,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import { BRAND_CONFIG, buildWhatsAppLink } from '../config/brand';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import { ComparatorPreset } from '../types/domain';

interface ToolsHubViewProps {
  whatsappNumber: string;
  onGoToComparator: (preset?: ComparatorPreset) => void;
  onNotify: (msg: string) => void;
}

type ToolTab = 'potencia' | 'bono' | 'permanencia' | 'solar';

interface ApplianceItem {
  id: string;
  label: string;
  kw: number;
  nightPreferred?: boolean;
  defaultChecked?: boolean;
}

const APPLIANCES: ApplianceItem[] = [
  { id: 'induccion', label: 'Placa inducción / vitro', kw: 2.2, defaultChecked: true },
  { id: 'horno', label: 'Horno eléctrico', kw: 2.0, defaultChecked: true },
  { id: 'lavadora', label: 'Lavadora', kw: 1.8, nightPreferred: true, defaultChecked: true },
  { id: 'lavavajillas', label: 'Lavavajillas', kw: 1.7, nightPreferred: true, defaultChecked: false },
  { id: 'termo', label: 'Termo eléctrico ACS', kw: 1.5, nightPreferred: true, defaultChecked: true },
  { id: 'ac', label: 'Aire acondicionado (split/conducto)', kw: 1.6, defaultChecked: false },
  { id: 'aerotermia', label: 'Aerotermia / calefacción eléctrica', kw: 3.2, defaultChecked: false },
  { id: 'ev_37', label: 'Cargador vehículo eléctrico (3,7 kW)', kw: 3.7, nightPreferred: true, defaultChecked: false },
  { id: 'ev_74', label: 'Cargador vehículo eléctrico (7,4 kW)', kw: 7.4, nightPreferred: true, defaultChecked: false },
];

export const ToolsHubView: React.FC<ToolsHubViewProps> = ({
  whatsappNumber,
  onGoToComparator,
  onNotify,
}) => {
  const [tab, setTab] = useState<ToolTab>('potencia');

  // 1) Calculadora Potencia Óptima kW
  const [selectedApps, setSelectedApps] = useState<string[]>(
    APPLIANCES.filter((a) => a.defaultChecked).map((a) => a.id)
  );
  const [simultaneity, setSimultaneity] = useState<0.55 | 0.72>(0.55);
  const [currentPowerKw, setCurrentPowerKw] = useState(5.75);

  const toggleApp = (id: string) => {
    setSelectedApps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const powerCalc = useMemo(() => {
    const chosen = APPLIANCES.filter((a) => selectedApps.includes(a.id));
    const baseLoadKw = 0.5; // frigorífico + iluminación + router/TV
    const dayKwSum = chosen.filter((a) => !a.id.startsWith('ev_')).reduce((s, a) => s + a.kw, 0);
    const nightExtraKw = chosen.filter((a) => a.nightPreferred).reduce((s, a) => s + a.kw, 0);

    const rawP1 = baseLoadKw + dayKwSum * simultaneity;
    const rawP2 = Math.max(rawP1, baseLoadKw + nightExtraKw * 0.75);

    const roundStep01 = (val: number) => Math.min(10.0, Math.max(2.3, Math.ceil(val * 10) / 10));
    const recommendedP1 = roundStep01(rawP1);
    const recommendedP2 = roundStep01(rawP2);

    const annualCurrentFixed = currentPowerKw * (38.0 + 16.5) * 1.27;
    const annualNewFixed = (recommendedP1 * 38.0 + recommendedP2 * 16.5) * 1.27;
    const annualSavingEur = Math.max(0, Number((annualCurrentFixed - annualNewFixed).toFixed(2)));
    const downgradeFeeEur = 10.94; // 9,04 € + IVA 21% pago único regulado
    const paybackMonths = annualSavingEur > 0 ? Math.max(1, Math.ceil((downgradeFeeEur / annualSavingEur) * 12)) : 0;

    return {
      recommendedP1,
      recommendedP2,
      annualSavingEur,
      downgradeFeeEur,
      paybackMonths,
      canLower: recommendedP1 < currentPowerKw - 0.15,
    };
  }, [selectedApps, simultaneity, currentPowerKw]);

  // 2) Comprobador Bono Social Eléctrico
  const [unitType, setUnitType] = useState<'individual' | 'pareja' | 'familia'>('pareja');
  const [minorsCount, setMinorsCount] = useState(0);
  const [annualIncomeEur, setAnnualIncomeEur] = useState(14500);
  const [hasSpecialCircumstance, setHasSpecialCircumstance] = useState(false);
  const [directCategory, setDirectCategory] = useState<'ninguna' | 'numerosa' | 'imv' | 'pension_min'>('ninguna');

  const bonoResult = useMemo(() => {
    // Umbrales orientativos basados en múltiplos de IPREM anual (14 pagas ~ 8.400 € referencia orientativa)
    const iprem = 8400;
    let multiplier = 1.5;
    if (unitType === 'pareja') multiplier = 2.0;
    if (unitType === 'familia') multiplier = 2.0 + minorsCount * 0.5;
    else if (minorsCount > 0) multiplier = 1.5 + minorsCount * 0.5;

    if (hasSpecialCircumstance) multiplier += 0.5;

    const vulnerableCap = iprem * multiplier;
    const severeCap = vulnerableCap * 0.5;

    if (directCategory === 'numerosa' || directCategory === 'imv') {
      return {
        status: 'vulnerable' as const,
        title: 'Alta probabilidad de derecho directo al Bono Social',
        detail:
          directCategory === 'numerosa'
            ? 'Las familias numerosas acceden al Bono Social acreditando su título vigente en vigor y estando acogidas al PVPC (<= 10 kW).'
            : 'Las unidades perceptoras del Ingreso Mínimo Vital (IMV) tienen acceso directo a la condición de consumidor vulnerable o vulnerable severo.',
        capEur: vulnerableCap,
      };
    }

    if (directCategory === 'pension_min' && annualIncomeEur <= iprem * 1.5 + 500) {
      return {
        status: 'vulnerable' as const,
        title: 'Posible acceso por pensión mínima',
        detail: 'Si todos los miembros con ingresos perciben pensión mínima (jubilación o incapacidad permanente) sin otros ingresos elevados, cumples el requisito.',
        capEur: vulnerableCap,
      };
    }

    if (annualIncomeEur <= severeCap) {
      return {
        status: 'severo' as const,
        title: 'Potencial Consumidor Vulnerable Severo',
        detail: `Tu renta orientativa (${annualIncomeEur.toLocaleString('es-ES')} €) está por debajo del 50% del umbral (${severeCap.toLocaleString('es-ES')} €). Además conlleva derecho al Bono Social Térmico anual.`,
        capEur: vulnerableCap,
      };
    }

    if (annualIncomeEur <= vulnerableCap) {
      return {
        status: 'vulnerable' as const,
        title: 'Potencial Consumidor Vulnerable',
        detail: `Tu renta orientativa (${annualIncomeEur.toLocaleString('es-ES')} €) queda dentro del límite estimado (${vulnerableCap.toLocaleString('es-ES')} €). Para solicitarlo debes estar en tarifa regulada PVPC (2.0TD <= 10 kW).`,
        capEur: vulnerableCap,
      };
    }

    return {
      status: 'no' as const,
      title: 'Fuera de los umbrales generales orientativos',
      detail: `Tu renta supera el límite estimado para tu unidad (${vulnerableCap.toLocaleString('es-ES')} €). En este caso sí te conviene comparar mercado libre frente a PVPC.`,
      capEur: vulnerableCap,
    };
  }, [unitType, minorsCount, annualIncomeEur, hasSpecialCircumstance, directCategory]);

  // 3) Calculadora Penalización por Permanencia
  const [maxPenaltyEur, setMaxPenaltyEur] = useState(180);
  const [totalMonths, setTotalMonths] = useState(12);
  const [remainingMonths, setRemainingMonths] = useState(4);
  const [monthlySavingEur, setMonthlySavingEur] = useState(28);

  const permCalc = useMemo(() => {
    const safeTotal = Math.max(1, totalMonths);
    const safeRem = Math.max(0, Math.min(safeTotal, remainingMonths));
    const proratedPenalty = Number(((maxPenaltyEur * safeRem) / safeTotal).toFixed(2));
    const breakEvenMonths = monthlySavingEur > 0 ? Number((proratedPenalty / monthlySavingEur).toFixed(1)) : 99;
    const year1NetGain = Number((monthlySavingEur * 12 - proratedPenalty).toFixed(2));
    const waitingLoss = Number((monthlySavingEur * safeRem).toFixed(2));
    const recommendChangeNow = year1NetGain > 0 && breakEvenMonths <= 8;

    return {
      proratedPenalty,
      breakEvenMonths,
      year1NetGain,
      waitingLoss,
      recommendChangeNow,
    };
  }, [maxPenaltyEur, totalMonths, remainingMonths, monthlySavingEur]);

  // 4) Simulador Autoconsumo Solar y Batería Virtual (12 meses)
  const [solarCp, setSolarCp] = useState('28010');
  const [solarPowerKw, setSolarPowerKw] = useState(4.6);
  const [solarGridKwhMonth, setSolarGridKwhMonth] = useState(210);
  const [solarSurplusKwhMonth, setSolarSurplusKwhMonth] = useState(260);
  const [buyPriceKwh, setBuyPriceKwh] = useState(0.132);
  const [surplusPriceKwh, setSurplusPriceKwh] = useState(0.08);
  const [bvMonthlyFeeEur, setBvMonthlyFeeEur] = useState(2.5);
  const [bvExpiryMonths, setBvExpiryMonths] = useState(12);

  const solarCalc = useMemo(() => {
    const taxInfo = resolvePostalTaxInfo(solarCp);
    const gridWeights = [1.3, 1.2, 1.05, 0.9, 0.8, 0.75, 0.8, 0.8, 0.85, 0.95, 1.2, 1.4];
    const solarWeights = [0.45, 0.6, 0.9, 1.1, 1.35, 1.55, 1.65, 1.5, 1.15, 0.85, 0.5, 0.4];
    const monthlyFixedBase = (solarPowerKw * (34.5 + 12.8)) / 12;
    const meterMonth = 0.81;

    let annualNoComp = 0;
    let annualSimplified = 0;
    let annualVirtualBattery = 0;
    let lostSurplusEur = 0;
    let expiredWalletEur = 0;
    const walletBuckets: { amount: number; monthAdded: number }[] = [];

    for (let m = 0; m < 12; m += 1) {
      const gridKwh = solarGridKwhMonth * gridWeights[m];
      const surplusKwh = solarSurplusKwhMonth * solarWeights[m];
      const energyCost = gridKwh * buyPriceKwh;
      const surplusValue = surplusKwh * surplusPriceKwh;

      // 1) Sin compensar excedentes
      const billNoComp = ((energyCost + monthlyFixedBase) * (1 + taxInfo.ieeRate) + meterMonth) * (1 + taxInfo.electricityTaxRate);
      annualNoComp += billNoComp;

      // 2) Compensación simplificada clásica (RD 244/2019: tope estricto = energía consumida ese mes)
      const appliedComp = Math.min(energyCost, surplusValue);
      lostSurplusEur += Math.max(0, surplusValue - energyCost);
      const billSimp =
        ((Math.max(0, energyCost - appliedComp) + monthlyFixedBase) * (1 + taxInfo.ieeRate) + meterMonth) *
        (1 + taxInfo.electricityTaxRate);
      annualSimplified += billSimp;

      // 3) Batería Virtual con cuota mensual y caducidad de saldo configurable
      for (const bucket of walletBuckets) {
        if (bucket.amount > 0 && m - bucket.monthAdded >= bvExpiryMonths) {
          expiredWalletEur += bucket.amount;
          bucket.amount = 0;
        }
      }
      const excessForWallet = Math.max(0, surplusValue - energyCost);
      if (excessForWallet > 0) {
        walletBuckets.push({ amount: excessForWallet, monthAdded: m });
      }
      const bvFeeWithTax = bvMonthlyFeeEur * (1 + taxInfo.electricityTaxRate);
      const grossAfterEnergyComp = billSimp + bvFeeWithTax;
      let toCover = grossAfterEnergyComp;
      for (const bucket of walletBuckets) {
        if (toCover <= 0) break;
        if (bucket.amount <= 0) continue;
        const take = Math.min(bucket.amount, toCover);
        bucket.amount -= take;
        toCover -= take;
      }
      annualVirtualBattery += Math.max(0, toCover);
    }

    const remainingWalletEur = walletBuckets.reduce((s, b) => s + b.amount, 0);

    return {
      taxInfo,
      annualNoComp: Number(annualNoComp.toFixed(0)),
      annualSimplified: Number(annualSimplified.toFixed(0)),
      annualVirtualBattery: Number(annualVirtualBattery.toFixed(0)),
      annualBvFeeEur: Number((bvMonthlyFeeEur * 12 * (1 + taxInfo.electricityTaxRate)).toFixed(0)),
      savedByBvEur: Number((annualSimplified - annualVirtualBattery).toFixed(0)),
      lostSurplusEur: Number(lostSurplusEur.toFixed(0)),
      expiredWalletEur: Number(expiredWalletEur.toFixed(0)),
      remainingWalletEur: Number(remainingWalletEur.toFixed(0)),
    };
  }, [solarCp, solarPowerKw, solarGridKwhMonth, solarSurplusKwhMonth, buyPriceKwh, surplusPriceKwh, bvMonthlyFeeEur, bvExpiryMonths]);

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <span className="section-eyebrow">Herramientas gratuitas · Toda España</span>
          <h1>Calculadoras de Ahorro y Normativa</h1>
          <p className="section-lead">
            Cuatro herramientas directas sin registro ni captación agresiva para tomar la decisión correcta antes de
            cambiar de compañía.
          </p>
        </div>
      </div>

      <div className="tabs-bar" role="tablist">
        <button
          id="tool-tab-potencia"
          type="button"
          className={`tab-btn ${tab === 'potencia' ? 'active' : ''}`}
          onClick={() => setTab('potencia')}
        >
          <Zap size={16} />
          Potencia Óptima (kW)
        </button>
        <button
          id="tool-tab-solar"
          type="button"
          className={`tab-btn ${tab === 'solar' ? 'active' : ''}`}
          onClick={() => setTab('solar')}
        >
          <Sun size={16} />
          Solar y Batería Virtual
        </button>
        <button
          id="tool-tab-bono"
          type="button"
          className={`tab-btn ${tab === 'bono' ? 'active' : ''}`}
          onClick={() => setTab('bono')}
        >
          <ShieldCheck size={16} />
          Comprobador Bono Social
        </button>
        <button
          id="tool-tab-permanencia"
          type="button"
          className={`tab-btn ${tab === 'permanencia' ? 'active' : ''}`}
          onClick={() => setTab('permanencia')}
        >
          <Clock size={16} />
          ¿Me compensa romper permanencia?
        </button>
      </div>

      {/* 1. POTENCIA ÓPTIMA */}
      {tab === 'potencia' && (
        <div className="grid-2">
          <div className="card stack-md">
            <div>
              <h3>Marca los equipos eléctricos de tu vivienda</h3>
              <p className="text-muted" style={{ marginTop: 4 }}>
                En España (tarifa 2.0TD) puedes ajustar la potencia en tramos finos de <strong>0,1 kW</strong> y elegir
                un valor distinto para día (P1) y noche (P2).
              </p>
            </div>
            <div className="stack-sm">
              {APPLIANCES.map((app) => (
                <label key={app.id} className="checkbox-line" style={{ justifyContent: 'space-between', padding: '7px 10px', background: 'var(--bg-paper)', borderRadius: 8 }}>
                  <span className="row-wrap" style={{ gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={selectedApps.includes(app.id)}
                      onChange={() => toggleApp(app.id)}
                    />
                    <span>{app.label}</span>
                  </span>
                  <span className="mono text-muted">{app.kw.toFixed(1)} kW</span>
                </label>
              ))}
            </div>

            <div className="field-grid">
              <div className="field">
                <label htmlFor="calc-power-current">Potencia actual contratada (kW)</label>
                <input
                  id="calc-power-current"
                  type="number"
                  step={0.05}
                  min={2.3}
                  max={15}
                  className="input tabular"
                  value={currentPowerKw}
                  onChange={(e) => setCurrentPowerKw(Math.max(2.3, Number(e.target.value) || 4.6))}
                />
              </div>
              <div className="field">
                <label htmlFor="calc-simultaneity">Hábito de uso</label>
                <select
                  id="calc-simultaneity"
                  className="select"
                  value={simultaneity}
                  onChange={(e) => setSimultaneity(Number(e.target.value) as 0.55 | 0.72)}
                >
                  <option value={0.55}>Uso escalonado normal (0,55)</option>
                  <option value={0.72}>Varios aparatos a la vez (0,72)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="card-elevated stack-lg" style={{ justifyContent: 'space-between' }}>
            <div className="stack-md">
              <span className="section-eyebrow">Recomendación escalonada 2.0TD</span>
              <div className="grid-2">
                <div className="card-stone">
                  <div className="kpi-label">P1 Punta / Llano (Día)</div>
                  <div className="kpi-value text-emerald">{powerCalc.recommendedP1.toFixed(1)} kW</div>
                  <div className="kpi-sub">Tramo de mayor coste fijo</div>
                </div>
                <div className="card-stone">
                  <div className="kpi-label">P2 Valle (Noche / Findes)</div>
                  <div className="kpi-value">{powerCalc.recommendedP2.toFixed(1)} kW</div>
                  <div className="kpi-sub">Ideal termo o coche eléctrico</div>
                </div>
              </div>

              <div className={`finding-row ${powerCalc.canLower ? 'ok' : 'warning'}`}>
                <div className="stack-sm">
                  <div className="fw-bold">
                    {powerCalc.canLower
                      ? `Podrías ahorrar ~${powerCalc.annualSavingEur.toFixed(0)} €/año solo en potencia fija`
                      : 'Tu potencia actual está ajustada a tu equipamiento'}
                  </div>
                  <p className="text-secondary" style={{ fontSize: '0.86rem' }}>
                    Coste único regulado por distribuidora al bajar potencia: <strong>{powerCalc.downgradeFeeEur.toFixed(2)} €</strong>{' '}
                    (9,04 € + IVA). {powerCalc.canLower ? `Se amortiza en ~${powerCalc.paybackMonths} mes(es).` : ''}
                  </p>
                </div>
              </div>
            </div>

            <div className="stack-sm">
              <button
                id="calc-go-comparator-btn"
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onGoToComparator({ powerKw: powerCalc.recommendedP1 });
                  onNotify(`Comparador abierto con potencia recomendada ${powerCalc.recommendedP1.toFixed(1)} kW.`);
                }}
              >
                <Calculator size={17} />
                Comparar tarifas con {powerCalc.recommendedP1.toFixed(1)} kW
                <ArrowRight size={16} />
              </button>
              <a
                href={buildWhatsAppLink(
                  `Hola ${BRAND_CONFIG.name}, mi calculadora de potencia indica P1=${powerCalc.recommendedP1.toFixed(1)} kW y P2=${powerCalc.recommendedP2.toFixed(1)} kW (actual ${currentPowerKw} kW). ¿Me confirmáis si puedo bajarla con mi curva horaria?`,
                  whatsappNumber
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-emerald"
              >
                <MessageCircle size={17} />
                Verificar con mi curva real por WhatsApp
              </a>
            </div>
          </div>
        </div>
      )}

      {/* 2. BONO SOCIAL */}
      {tab === 'bono' && (
        <div className="grid-2">
          <div className="card stack-md">
            <h3>Datos orientativos de la unidad de convivencia</h3>
            <p className="text-muted">No guardamos esta consulta ni pedimos datos identificativos.</p>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="bono-unit">Tipo de hogar</label>
                <select
                  id="bono-unit"
                  className="select"
                  value={unitType}
                  onChange={(e) => setUnitType(e.target.value as 'individual' | 'pareja' | 'familia')}
                >
                  <option value="individual">1 adulto</option>
                  <option value="pareja">2 adultos</option>
                  <option value="familia">Unidad familiar con menores</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="bono-minors">Nº de menores en la vivienda</label>
                <input
                  id="bono-minors"
                  type="number"
                  min={0}
                  max={8}
                  className="input tabular"
                  value={minorsCount}
                  onChange={(e) => setMinorsCount(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="bono-income">Renta anual conjunta aprox. (€)</label>
                <input
                  id="bono-income"
                  type="number"
                  min={0}
                  step={500}
                  className="input tabular"
                  value={annualIncomeEur}
                  onChange={(e) => setAnnualIncomeEur(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="bono-direct">Categoría especial / directa</label>
                <select
                  id="bono-direct"
                  className="select"
                  value={directCategory}
                  onChange={(e) => setDirectCategory(e.target.value as 'ninguna' | 'numerosa' | 'imv' | 'pension_min')}
                >
                  <option value="ninguna">Ninguna</option>
                  <option value="numerosa">Familia numerosa en vigor</option>
                  <option value="imv">Perceptor de IMV</option>
                  <option value="pension_min">Pensión mínima</option>
                </select>
              </div>
            </div>
            <label className="checkbox-line">
              <input
                type="checkbox"
                checked={hasSpecialCircumstance}
                onChange={(e) => setHasSpecialCircumstance(e.target.checked)}
              />
              <span>Circunstancia especial acreditable (discapacidad ≥ 33%, dependencia grado II/III, víctima de violencia o terrorismo).</span>
            </label>
          </div>

          <div className="card-elevated stack-md">
            <span className="section-eyebrow">Resultado orientativo · Normativa PVPC</span>
            <div className={`finding-row ${bonoResult.status === 'no' ? 'warning' : 'ok'}`} style={{ padding: 20 }}>
              <div className="stack-sm">
                <h2 style={{ fontSize: '1.25rem' }}>{bonoResult.title}</h2>
                <p className="text-secondary">{bonoResult.detail}</p>
              </div>
            </div>
            <div className="card-stone stack-sm">
              <div className="row-between">
                <span className="text-muted">Umbral orientativo calculado</span>
                <strong className="tabular">{bonoResult.capEur.toLocaleString('es-ES')} € / año</strong>
              </div>
              <p className="text-muted">
                Recuerda: el Bono Social se tramita directamente ante las Comercializadoras de Referencia (COR). Si
                cumples requisitos, en {BRAND_CONFIG.name} te recomendamos permanecer en PVPC aunque no genere comisión.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 3. PERMANENCIA */}
      {tab === 'permanencia' && (
        <div className="grid-2">
          <div className="card stack-md">
            <h3>Calcula si compensa cambiar antes de que venza tu contrato</h3>
            <p className="text-muted">
              Útil tanto para fibra/móvil (descuentos de 12 meses o router) como para contratos energéticos con permanencia.
            </p>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="perm-max">Penalización máxima total (€)</label>
                <input
                  id="perm-max"
                  type="number"
                  min={0}
                  className="input tabular"
                  value={maxPenaltyEur}
                  onChange={(e) => setMaxPenaltyEur(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="perm-total">Meses totales del compromiso</label>
                <input
                  id="perm-total"
                  type="number"
                  min={1}
                  max={36}
                  className="input tabular"
                  value={totalMonths}
                  onChange={(e) => setTotalMonths(Math.max(1, Number(e.target.value) || 12))}
                />
              </div>
              <div className="field">
                <label htmlFor="perm-rem">Meses que te faltan</label>
                <input
                  id="perm-rem"
                  type="number"
                  min={0}
                  max={36}
                  className="input tabular"
                  value={remainingMonths}
                  onChange={(e) => setRemainingMonths(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="perm-save">Ahorro mensual nueva oferta (€)</label>
                <input
                  id="perm-save"
                  type="number"
                  min={1}
                  className="input tabular"
                  value={monthlySavingEur}
                  onChange={(e) => setMonthlySavingEur(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
            </div>
          </div>

          <div className="card-elevated stack-md">
            <span className="section-eyebrow">Amortización y ahorro neto</span>
            <div className="grid-2">
              <div className="card-stone">
                <div className="kpi-label">Penalización prorrateada hoy</div>
                <div className="kpi-value text-terracotta">{permCalc.proratedPenalty.toFixed(2)} €</div>
                <div className="kpi-sub">Según {remainingMonths} mes(es) restantes</div>
              </div>
              <div className="card-stone">
                <div className="kpi-label">Mes de amortización</div>
                <div className="kpi-value">{permCalc.breakEvenMonths} meses</div>
                <div className="kpi-sub">Punto muerto (break-even)</div>
              </div>
            </div>

            <div className={`finding-row ${permCalc.recommendChangeNow ? 'ok' : 'warning'}`} style={{ padding: 18 }}>
              <div className="stack-sm">
                <div className="fw-bold">
                  {permCalc.recommendChangeNow
                    ? `Compensa cambiar ya: saldo neto Año 1 de +${permCalc.year1NetGain.toFixed(0)} €`
                    : `Mejor esperar al vencimiento (te ahorras ${permCalc.proratedPenalty.toFixed(0)} €)`}
                </div>
                <p className="text-secondary" style={{ fontSize: '0.86rem' }}>
                  Esperar sin cambiar te costaría ~{permCalc.waitingLoss.toFixed(0)} € de sobrecoste acumulado en los{' '}
                  {remainingMonths} meses que restan. Activa una alerta para que te avisemos 30 días antes del fin.
                </p>
              </div>
            </div>

            <a
              href={buildWhatsAppLink(
                `Hola ${BRAND_CONFIG.name}, me quedan ${remainingMonths} meses de permanencia (penalización est. ${permCalc.proratedPenalty.toFixed(0)} €) y ahorraría ${monthlySavingEur} €/mes. ¿Me recordáis cambiar cuando venza o revisamos si compensa ya?`,
                whatsappNumber
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-emerald"
            >
              <MessageCircle size={17} />
              Activar aviso por WhatsApp antes del fin
            </a>
          </div>
        </div>
      )}

      {/* 4. SOLAR Y BATERÍA VIRTUAL */}
      {tab === 'solar' && (
        <div className="grid-2">
          <div className="card stack-md">
            <div>
              <h3>Simulador anual de placas solares y Batería Virtual</h3>
              <p className="text-muted" style={{ marginTop: 4 }}>
                Modela la estacionalidad real de España (invierno vs verano) para comprobar cuánto pierdes si tus
                excedentes caducan cada mes frente a una hucha en euros (Batería Virtual).
              </p>
            </div>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="solar-cp">Código postal</label>
                <input
                  id="solar-cp"
                  className="input mono"
                  maxLength={5}
                  value={solarCp}
                  onChange={(e) => setSolarCp(e.target.value.replace(/\D/g, '').slice(0, 5))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-power">Potencia contratada (kW)</label>
                <input
                  id="solar-power"
                  type="number"
                  step="0.1"
                  min="2.3"
                  max="15"
                  className="input tabular"
                  value={solarPowerKw}
                  onChange={(e) => setSolarPowerKw(Math.max(2.3, Number(e.target.value) || 4.6))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-grid-kwh">Consumo medio de red (kWh/mes)</label>
                <input
                  id="solar-grid-kwh"
                  type="number"
                  min="20"
                  max="3000"
                  className="input tabular"
                  value={solarGridKwhMonth}
                  onChange={(e) => setSolarGridKwhMonth(Math.max(20, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-surplus-kwh">Excedentes vertidos (kWh/mes)</label>
                <input
                  id="solar-surplus-kwh"
                  type="number"
                  min="0"
                  max="3000"
                  className="input tabular"
                  value={solarSurplusKwhMonth}
                  onChange={(e) => setSolarSurplusKwhMonth(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-buy-price">Precio compra (€/kWh)</label>
                <input
                  id="solar-buy-price"
                  type="number"
                  step="0.005"
                  min="0.05"
                  className="input mono"
                  value={buyPriceKwh}
                  onChange={(e) => setBuyPriceKwh(Math.max(0.05, Number(e.target.value) || 0.132))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-surplus-price">Pago excedentes (€/kWh)</label>
                <input
                  id="solar-surplus-price"
                  type="number"
                  step="0.005"
                  min="0.01"
                  className="input mono"
                  value={surplusPriceKwh}
                  onChange={(e) => setSurplusPriceKwh(Math.max(0.01, Number(e.target.value) || 0.08))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-bv-fee">Cuota mensual Batería Virtual (€/mes sin IVA)</label>
                <input
                  id="solar-bv-fee"
                  type="number"
                  step="0.5"
                  min="0"
                  max="20"
                  className="input tabular"
                  value={bvMonthlyFeeEur}
                  onChange={(e) => setBvMonthlyFeeEur(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div className="field">
                <label htmlFor="solar-bv-expiry">Caducidad saldo BV (meses)</label>
                <select
                  id="solar-bv-expiry"
                  className="select"
                  value={bvExpiryMonths}
                  onChange={(e) => setBvExpiryMonths(Number(e.target.value))}
                >
                  <option value={6}>6 meses</option>
                  <option value={12}>12 meses</option>
                  <option value={24}>Sin caducidad anual (24m)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="card-elevated stack-md" style={{ justifyContent: 'space-between' }}>
            <div className="stack-md">
              <div className="row-between">
                <span className="section-eyebrow" style={{ marginBottom: 0 }}>Simulación orientativa · 12 meses</span>
                <span className="tag tag-neutral">
                  {solarCalc.taxInfo.province} · {solarCalc.taxInfo.taxName} {(solarCalc.taxInfo.electricityTaxRate * 100).toFixed(0)}%
                </span>
              </div>

              <div className="grid-2">
                <div className="card-stone">
                  <div className="kpi-label">Sin compensación</div>
                  <div className="kpi-value" style={{ fontSize: '1.35rem' }}>{solarCalc.annualNoComp} €</div>
                  <div className="kpi-sub">Pagas toda la red importada</div>
                </div>
                <div className="card-stone">
                  <div className="kpi-label">Compensación simplificada (RD 244/2019)</div>
                  <div className="kpi-value" style={{ fontSize: '1.35rem' }}>{solarCalc.annualSimplified} €</div>
                  <div className="kpi-sub">Tope estricto: coste energía mensual</div>
                </div>
                <div className="proposal-metric highlight">
                  <div className="kpi-label">Con Batería Virtual (incl. cuota {solarCalc.annualBvFeeEur} €/año)</div>
                  <div className="kpi-value text-emerald" style={{ fontSize: '1.45rem' }}>
                    {solarCalc.annualVirtualBattery} €
                  </div>
                  <div className="kpi-sub">Caducidad saldo: {bvExpiryMonths} meses</div>
                </div>
                <div className="card-stone">
                  <div className="kpi-label">Diferencia neta BV vs simplificada</div>
                  <div className={`kpi-value ${solarCalc.savedByBvEur > 0 ? 'text-emerald' : ''}`} style={{ fontSize: '1.35rem' }}>
                    {solarCalc.savedByBvEur >= 0 ? `+${solarCalc.savedByBvEur}` : solarCalc.savedByBvEur} €
                  </div>
                  <div className="kpi-sub">
                    Hucha fin año: {solarCalc.remainingWalletEur} € · Caducado: {solarCalc.expiredWalletEur} €
                  </div>
                </div>
              </div>

              <div className={`finding-row ${solarCalc.savedByBvEur > 0 ? 'ok' : 'warning'}`}>
                <div className="stack-sm">
                  <div className="fw-bold">
                    {solarCalc.savedByBvEur > 0
                      ? `Simulación orientativa: la Batería Virtual mejora en ~${solarCalc.savedByBvEur} €/año tras descontar su cuota`
                      : 'Con esta cuota mensual de Batería Virtual y tu volumen de excedentes, la compensación simplificada resulta igual o mejor'}
                  </div>
                  <p className="text-secondary" style={{ fontSize: '0.85rem' }}>
                    Esta simulación es orientativa y separada de tu auditoría de factura real. En la compensación
                    simplificada el límite legal es el término de energía mensual (nunca descuenta potencia ni peajes
                    fijos). Comprueba las condiciones de caducidad y cuota fija de cada comercializadora.
                  </p>
                </div>
              </div>
            </div>

            <button
              id="solar-go-comparator-btn"
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onGoToComparator({
                  powerKw: solarPowerKw,
                  hasSolar: true,
                  surplusKwhMonth: solarSurplusKwhMonth,
                  postalCode: solarCp,
                });
                onNotify('Comparador abierto con filtros de autoconsumo y excedentes aplicados.');
              }}
            >
              <Sun size={17} />
              Ver tarifas solares con {solarSurplusKwhMonth} kWh/mes
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
