import React, { useMemo, useState } from 'react';
import {
  Building2,
  Flame,
  Info,
  Scale,
  Smartphone,
  Sparkles,
  Sun,
  Wifi,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  computeBundleVsFreeCombo,
  estimateElectricityAnnualEur,
  estimateGasAnnualEur,
  estimateTelecomReal12MonthsEur,
} from '../lib/forensicEngine';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import {
  AnyTariff,
  ComparatorPreset,
  ElectricityTariff,
  Expediente,
  GasTariff,
  TelecomTariff,
} from '../types/domain';

interface ComparatorViewProps {
  tariffs: AnyTariff[];
  partnerSplitPercent: number;
  activeRefCode?: string | null;
  initialPowerKw?: number | null;
  initialPreset?: ComparatorPreset | null;
  onExpedienteCreated: (exp: Expediente) => void;
  onNotify: (msg: string) => void;
}

type CompTab = 'luz_20td' | 'luz_30td' | 'gas' | 'teleco' | 'combo';

export const ComparatorView: React.FC<ComparatorViewProps> = ({
  tariffs,
  partnerSplitPercent,
  activeRefCode,
  initialPowerKw,
  initialPreset,
  onExpedienteCreated,
  onNotify,
}) => {
  const [tab, setTab] = useState<CompTab>('luz_20td');
  const [postalCode, setPostalCode] = useState(initialPreset?.postalCode || '28010');
  const [showCriteria, setShowCriteria] = useState(false);

  // Luz / Solar
  const [kwhMonth, setKwhMonth] = useState(290);
  const [powerKw, setPowerKw] = useState(initialPreset?.powerKw || initialPowerKw || 4.6);
  const [hasSolar, setHasSolar] = useState(Boolean(initialPreset?.hasSolar));
  const [surplusKwhMonth, setSurplusKwhMonth] = useState(initialPreset?.surplusKwhMonth || 140);

  // Gas
  const [gasKwhMonth, setGasKwhMonth] = useState(650);
  const [gasTollFilter, setGasTollFilter] = useState<'TODOS' | 'RL.1' | 'RL.2' | 'RL.3'>('TODOS');

  // Telefonía
  const [minFiber, setMinFiber] = useState(300);
  const [minLines, setMinLines] = useState(1);
  const [noPermanenceOnly, setNoPermanenceOnly] = useState(false);
  const [currentOperator, setCurrentOperator] = useState('Otro');
  const [telSegment, setTelSegment] = useState<'hogar' | 'empresa'>('hogar');

  // Modal sencillo de encargo rápido
  const [selectedTariffLabel, setSelectedTariffLabel] = useState<{
    provider: string;
    name: string;
    supplyType: 'luz_20td' | 'luz_30td' | 'gas' | 'teleco';
    grossCommission: number;
    clawbackMonths: number;
  } | null>(null);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');

  const taxInfo = useMemo(() => resolvePostalTaxInfo(postalCode), [postalCode]);

  const electricityRows = useMemo(() => {
    const vertical = tab === 'luz_30td' ? 'luz_30td' : 'luz_20td';
    const isBusiness = vertical === 'luz_30td';
    const effectivePower = isBusiness ? Math.max(15, powerKw) : powerKw;
    const effectiveKwhYear = (isBusiness ? Math.max(1500, kwhMonth) : kwhMonth) * 12;

    return tariffs
      .filter((t): t is ElectricityTariff => t.vertical === vertical && t.regionsAvailable.includes(taxInfo.regime))
      .map((t) => {
        const annual = estimateElectricityAnnualEur(t, {
          powerP1Kw: effectivePower,
          powerP2Kw: effectivePower,
          kwhP1Year: effectiveKwhYear * 0.28,
          kwhP2Year: effectiveKwhYear * 0.26,
          kwhP3Year: effectiveKwhYear * 0.46,
          surplusKwhYear: hasSolar && !isBusiness ? surplusKwhMonth * 12 : 0,
          taxInfo,
          isBusiness,
        });
        return { tariff: t, annual, monthly: annual / 12 };
      })
      .sort((a, b) => a.annual - b.annual);
  }, [tariffs, tab, taxInfo, powerKw, kwhMonth, hasSolar, surplusKwhMonth]);

  const gasRows = useMemo(() => {
    return tariffs
      .filter((t): t is GasTariff => t.vertical === 'gas')
      .filter((t) => (gasTollFilter === 'TODOS' ? true : t.accessToll === gasTollFilter))
      .map((t) => {
        const annual = estimateGasAnnualEur(t, gasKwhMonth * 12, taxInfo);
        return { tariff: t, annual, monthly: annual / 12 };
      })
      .sort((a, b) => a.annual - b.annual);
  }, [tariffs, taxInfo, gasKwhMonth, gasTollFilter]);

  const telecomRows = useMemo(() => {
    return tariffs
      .filter(
        (t): t is TelecomTariff =>
          t.vertical === 'teleco' &&
          t.segment === telSegment &&
          t.regionsAvailable.includes(taxInfo.regime) &&
          t.fiberMbps >= minFiber &&
          t.mobileLines >= minLines &&
          (!noPermanenceOnly || t.permanenceMonths === 0)
      )
      .filter((t) => {
        if (!t.antiOperatorOrigin || t.antiOperatorOrigin.length === 0) return true;
        return t.antiOperatorOrigin.some((op) => op.toLowerCase() === currentOperator.toLowerCase());
      })
      .map((t) => {
        const real = estimateTelecomReal12MonthsEur(t, taxInfo);
        return { tariff: t, ...real };
      })
      .sort((a, b) => a.annualTotalWithTax - b.annualTotalWithTax);
  }, [tariffs, taxInfo, telSegment, minFiber, minLines, noPermanenceOnly, currentOperator]);

  const comboResult = useMemo(
    () =>
      computeBundleVsFreeCombo(tariffs, {
        postalCode,
        kwhYear: kwhMonth * 12,
        powerKw: Math.min(10, powerKw),
        fiberMbps: minFiber,
        mobileLines: Math.min(2, minLines),
      }),
    [tariffs, postalCode, kwhMonth, powerKw, minFiber, minLines]
  );

  const handleSubmitQuickLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTariffLabel || !leadName.trim() || !leadPhone.trim()) return;
    try {
      const created = await api.createExpediente({
        clientName: leadName.trim(),
        clientType: selectedTariffLabel.supplyType === 'luz_30td' || telSegment === 'empresa' ? 'empresa' : 'hogar',
        contactPhone: leadPhone.trim(),
        postalCode: taxInfo.postalCode,
        supplyType: selectedTariffLabel.supplyType,
        cupsOrLine: 'Pendiente de factura',
        currentProvider: currentOperator !== 'Otro' ? currentOperator : 'Por confirmar',
        targetProvider: selectedTariffLabel.provider,
        targetTariffName: selectedTariffLabel.name,
        estimatedAnnualSavingEur: 180,
        status: 'lead',
        grossCommissionEur: selectedTariffLabel.grossCommission,
        partnerSplitPercent,
        clawbackMonths: selectedTariffLabel.clawbackMonths,
        rgpdAuditConsent: true,
        rgpdGuardianConsent: true,
        rgpdCommsConsent: false,
        sourceChannel: 'comparador',
        collaboratorCode: activeRefCode || undefined,
        notes: 'Solicitud lanzada desde el Super-Comparador Nacional.',
      });
      onExpedienteCreated(created);
      onNotify(`Solicitud registrada (${created.id}) en tu Panel Partner.`);
      setSelectedTariffLabel(null);
      setLeadName('');
      setLeadPhone('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error registrando solicitud');
    }
  };

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <span className="section-eyebrow">Comparación imparcial · Toda España</span>
          <h1>Super-Comparador de Energía, Gas y Telefonía</h1>
          <p className="section-lead">
            Ordenado siempre por <strong>coste anual real (12 meses)</strong> con impuestos de tu provincia.
            Mostramos también referencias sin comisión (PVPC, TUR, DIGI y O2) para total transparencia.
          </p>
        </div>
        <button
          id="comp-criteria-toggle"
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setShowCriteria((v) => !v)}
        >
          <Info size={15} />
          Cómo ordenamos
        </button>
      </div>

      {showCriteria && (
        <div className="finding-row ok" style={{ marginBottom: 20 }}>
          <div className="text-secondary" style={{ fontSize: '0.88rem' }}>
            <strong>Criterio transparente de ordenación:</strong> Todas las listas se ordenan estrictamente de menor a
            mayor importe anual estimado (sumando término fijo, energía, alquiler contador, IEE e IVA/IGIC/IPSI; o en
            telefonía sumando meses de oferta + meses tras subida promocional + instalación). Nunca priorizamos una
            compañía por su comisión.
          </div>
        </div>
      )}

      {/* Barra global Código Postal */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="row-between">
          <div className="row-wrap">
            <div className="field" style={{ width: 150 }}>
              <label htmlFor="comp-cp">Código postal</label>
              <input
                id="comp-cp"
                className="input mono"
                maxLength={5}
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
              />
            </div>
            <div>
              <div className="fw-bold">{taxInfo.province} · {taxInfo.community}</div>
              <div className="text-muted">
                Impuesto aplicado: <strong>{taxInfo.taxName}</strong> · Gas canalizado:{' '}
                <strong>{taxInfo.hasCanalizedGas ? 'Disponible' : 'Limitado / No disponible'}</strong>
              </div>
            </div>
          </div>
          <span className="tag tag-neutral" style={{ maxWidth: 360 }}>
            {taxInfo.fiberNote}
          </span>
        </div>
      </div>

      {/* Pestañas verticales */}
      <div className="tabs-bar" role="tablist">
        <button
          id="comp-tab-luz20"
          type="button"
          className={`tab-btn ${tab === 'luz_20td' ? 'active' : ''}`}
          onClick={() => {
            setTab('luz_20td');
            if (powerKw > 12) setPowerKw(4.6);
            if (kwhMonth > 1200) setKwhMonth(290);
          }}
        >
          <Zap size={16} />
          Luz Hogar 2.0TD / Solar
        </button>
        <button
          id="comp-tab-luz30"
          type="button"
          className={`tab-btn ${tab === 'luz_30td' ? 'active' : ''}`}
          onClick={() => {
            setTab('luz_30td');
            if (powerKw < 15) setPowerKw(24);
            if (kwhMonth < 1200) setKwhMonth(3200);
          }}
        >
          <Building2 size={16} />
          Empresas 3.0TD
        </button>
        <button
          id="comp-tab-gas"
          type="button"
          className={`tab-btn ${tab === 'gas' ? 'active' : ''}`}
          onClick={() => setTab('gas')}
        >
          <Flame size={16} />
          Gas (RL.1 – RL.3)
        </button>
        <button
          id="comp-tab-teleco"
          type="button"
          className={`tab-btn ${tab === 'teleco' ? 'active' : ''}`}
          onClick={() => setTab('teleco')}
        >
          <Wifi size={16} />
          Fibra y Móvil (Real 12m)
        </button>
        <button
          id="comp-tab-combo"
          type="button"
          className={`tab-btn ${tab === 'combo' ? 'active' : ''}`}
          onClick={() => setTab('combo')}
        >
          <Scale size={16} />
          Pack Convergente vs Libre
        </button>
      </div>

      {/* LUZ 2.0TD / 3.0TD */}
      {(tab === 'luz_20td' || tab === 'luz_30td') && (
        <div className="stack-md">
          <div className="card field-grid">
            <div className="field">
              <label htmlFor="comp-kwh">Consumo mensual (kWh)</label>
              <input
                id="comp-kwh"
                type="number"
                className="input tabular"
                value={kwhMonth}
                min={50}
                max={40000}
                onChange={(e) => setKwhMonth(Math.max(50, Number(e.target.value) || 0))}
              />
            </div>
            <div className="field">
              <label htmlFor="comp-power">Potencia contratada (kW)</label>
              <input
                id="comp-power"
                type="number"
                step={0.1}
                className="input tabular"
                value={powerKw}
                min={tab === 'luz_30td' ? 15 : 2.3}
                max={200}
                onChange={(e) => setPowerKw(Number(e.target.value) || 4.6)}
              />
            </div>
            {tab === 'luz_20td' && (
              <div className="field" style={{ justifyContent: 'center' }}>
                <label className="checkbox-line">
                  <input type="checkbox" checked={hasSolar} onChange={(e) => setHasSolar(e.target.checked)} />
                  <span>
                    <Sun size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    Tengo placas solares (excedentes)
                  </span>
                </label>
                {hasSolar && (
                  <input
                    id="comp-solar-surplus"
                    type="number"
                    className="input tabular"
                    style={{ marginTop: 6 }}
                    value={surplusKwhMonth}
                    onChange={(e) => setSurplusKwhMonth(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="kWh excedente / mes"
                  />
                )}
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Compañía y tarifa</th>
                  <th>Energía (€/kWh P1/P2/P3)</th>
                  <th>Condiciones</th>
                  <th>Nota</th>
                  <th>Mes est.</th>
                  <th>Año est. ({taxInfo.taxName})</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {electricityRows.map(({ tariff, monthly, annual }, i) => (
                  <tr key={tariff.id}>
                    <td className="mono">{i + 1}</td>
                    <td>
                      <div className="fw-bold">{tariff.provider}</div>
                      <div className="text-muted">{tariff.name}</div>
                      <div className="row-wrap" style={{ marginTop: 4, gap: 5 }}>
                        {tariff.isReferenceNoCommission && (
                          <span className="tag tag-emerald">Ref. Sin Comisión</span>
                        )}
                        {tariff.virtualBattery && (
                          <span className="tag tag-amber">Batería Virtual</span>
                        )}
                        {tariff.greenEnergy && <span className="tag tag-neutral">100% Verde</span>}
                      </div>
                    </td>
                    <td className="mono">
                      {tariff.priceP1.toFixed(3)} / {tariff.priceP2.toFixed(3)} / {tariff.priceP3.toFixed(3)}
                      {tariff.surplusPrice ? (
                        <div className="text-emerald" style={{ fontSize: '0.78rem' }}>
                          Exc.: {tariff.surplusPrice.toFixed(2)} €/kWh
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <span className="tag tag-neutral">
                        {tariff.permanenceMonths === 0 ? 'Sin permanencia' : `${tariff.permanenceMonths}m perm.`}
                      </span>
                    </td>
                    <td className="tabular fw-bold">{tariff.score.toFixed(1)}</td>
                    <td className="tabular fw-bold">{monthly.toFixed(2)} €</td>
                    <td className="tabular fw-bold text-emerald">{annual.toFixed(0)} €</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          setSelectedTariffLabel({
                            provider: tariff.provider,
                            name: tariff.name,
                            supplyType: tariff.vertical,
                            grossCommission: tariff.estimatedChannelCommissionEur,
                            clawbackMonths: tariff.clawbackMonths,
                          })
                        }
                      >
                        {tariff.isReferenceNoCommission ? 'Ver guía' : 'Solicitar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* GAS */}
      {tab === 'gas' && (
        <div className="stack-md">
          {!taxInfo.hasCanalizedGas && (
            <div className="finding-row warning">
              <div>
                <strong>Aviso territorial ({taxInfo.province}):</strong> La red de gas natural canalizado es muy
                limitada o inexistente en este código postal. Estos precios aplican únicamente donde exista acometida.
              </div>
            </div>
          )}
          <div className="card field-grid">
            <div className="field">
              <label htmlFor="comp-gas-kwh">Consumo mensual gas (kWh)</label>
              <input
                id="comp-gas-kwh"
                type="number"
                className="input tabular"
                value={gasKwhMonth}
                onChange={(e) => setGasKwhMonth(Math.max(50, Number(e.target.value) || 0))}
              />
            </div>
            <div className="field">
              <label htmlFor="comp-gas-toll">Peaje de acceso</label>
              <select
                id="comp-gas-toll"
                className="select"
                value={gasTollFilter}
                onChange={(e) => setGasTollFilter(e.target.value as 'TODOS' | 'RL.1' | 'RL.2' | 'RL.3')}
              >
                <option value="TODOS">Todos los peajes</option>
                <option value="RL.1">RL.1 (Agua caliente / cocina)</option>
                <option value="RL.2">RL.2 (Calefacción vivienda)</option>
                <option value="RL.3">RL.3 (Consumo alto / negocio)</option>
              </select>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Compañía y tarifa</th>
                  <th>Peaje</th>
                  <th>Término fijo</th>
                  <th>Término energía</th>
                  <th>Mes est.</th>
                  <th>Año est. ({taxInfo.taxName})</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {gasRows.map(({ tariff, monthly, annual }) => (
                  <tr key={tariff.id}>
                    <td>
                      <div className="fw-bold">{tariff.provider}</div>
                      <div className="text-muted">{tariff.name}</div>
                      {tariff.isReferenceNoCommission && (
                        <span className="tag tag-emerald" style={{ marginTop: 4 }}>Ref. Oficial Sin Comisión</span>
                      )}
                    </td>
                    <td className="mono">{tariff.accessToll}</td>
                    <td className="tabular">{tariff.fixedEurMonth.toFixed(2)} €/mes</td>
                    <td className="mono">{tariff.energyEurKwh.toFixed(3)} €/kWh</td>
                    <td className="tabular fw-bold">{monthly.toFixed(2)} €</td>
                    <td className="tabular fw-bold text-emerald">{annual.toFixed(0)} €</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          setSelectedTariffLabel({
                            provider: tariff.provider,
                            name: tariff.name,
                            supplyType: 'gas',
                            grossCommission: tariff.estimatedChannelCommissionEur,
                            clawbackMonths: tariff.clawbackMonths,
                          })
                        }
                      >
                        Solicitar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TELEFONÍA */}
      {tab === 'teleco' && (
        <div className="stack-md">
          <div className="card field-grid">
            <div className="field">
              <label htmlFor="tel-seg">Perfil</label>
              <select
                id="tel-seg"
                className="select"
                value={telSegment}
                onChange={(e) => setTelSegment(e.target.value as 'hogar' | 'empresa')}
              >
                <option value="hogar">Hogar / Particular</option>
                <option value="empresa">Empresa / Centralita</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="tel-fiber">Velocidad mínima fibra</label>
              <select id="tel-fiber" className="select" value={minFiber} onChange={(e) => setMinFiber(Number(e.target.value))}>
                <option value={300}>Desde 300 Mb</option>
                <option value={500}>Desde 500 Mb</option>
                <option value={600}>Desde 600 Mb</option>
                <option value={1000}>1 Gbps</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="tel-lines">Líneas móviles mínimas</label>
              <select id="tel-lines" className="select" value={minLines} onChange={(e) => setMinLines(Number(e.target.value))}>
                <option value={1}>1 línea móvil</option>
                <option value={2}>2 líneas móviles</option>
                <option value={3}>3+ líneas móviles</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="tel-origin">¿De qué operador vienes?</label>
              <select id="tel-origin" className="select" value={currentOperator} onChange={(e) => setCurrentOperator(e.target.value)}>
                <option value="Otro">Otro / Movistar / Vodafone</option>
                <option value="DIGI">DIGI (desbloquea Anti-Operador)</option>
                <option value="Lowi">Lowi (desbloquea Anti-Operador)</option>
                <option value="Finetwork">Finetwork (desbloquea Anti-Operador)</option>
              </select>
            </div>
          </div>

          <div className="row-between">
            <label className="checkbox-line">
              <input
                type="checkbox"
                checked={noPermanenceOnly}
                onChange={(e) => setNoPermanenceOnly(e.target.checked)}
              />
              <span>Mostrar solo ofertas sin permanencia</span>
            </label>
            <span className="text-muted">Ordenado por Coste Real 12 meses ({taxInfo.taxName} incluido)</span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Operador y tarifa</th>
                  <th>Red cobertura</th>
                  <th>Promo vs Cuota final</th>
                  <th>Permanencia</th>
                  <th>Mes real (12m)</th>
                  <th>Año real (12m)</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {telecomRows.map(({ tariff, realMonthlyWithTax, annualTotalWithTax, year2AnnualWithTax }) => {
                  const hasJump = tariff.standardPriceEurMonth > tariff.promoPriceEurMonth;
                  return (
                    <tr key={tariff.id}>
                      <td>
                        <div className="fw-bold">{tariff.provider}</div>
                        <div className="text-muted">{tariff.name}</div>
                        <div className="row-wrap" style={{ marginTop: 4, gap: 5 }}>
                          {tariff.isReferenceNoCommission && (
                            <span className="tag tag-emerald">Ref. Sin Comisión</span>
                          )}
                          {tariff.antiOperatorOrigin?.length ? (
                            <span className="tag tag-amber">Exclusiva Anti-Operador</span>
                          ) : null}
                          {tariff.crossDiscountEnergyEurMonth ? (
                            <span className="tag tag-neutral">−{tariff.crossDiscountEnergyEurMonth} €/m con luz</span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <div className="row-wrap" style={{ gap: 4 }}>
                          {tariff.wholesaleNetworks.map((net) => (
                            <span key={net} className="tag tag-neutral">{net}</span>
                          ))}
                        </div>
                      </td>
                      <td className="tabular">
                        <div>
                          {tariff.promoPriceEurMonth.toFixed(2)} € ({tariff.promoMonths}m)
                        </div>
                        {hasJump ? (
                          <div className="text-terracotta" style={{ fontSize: '0.78rem' }}>
                            Luego {tariff.standardPriceEurMonth.toFixed(2)} €/m (Año 2: {year2AnnualWithTax.toFixed(0)} €)
                          </div>
                        ) : (
                          <div className="text-emerald" style={{ fontSize: '0.78rem' }}>Sin subida posterior</div>
                        )}
                      </td>
                      <td className="tabular">
                        {tariff.permanenceMonths === 0 ? 'Libre (0m)' : `${tariff.permanenceMonths} meses`}
                      </td>
                      <td className="tabular fw-bold">{realMonthlyWithTax.toFixed(2)} €</td>
                      <td className="tabular fw-bold text-emerald">{annualTotalWithTax.toFixed(0)} €</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            setSelectedTariffLabel({
                              provider: tariff.provider,
                              name: tariff.name,
                              supplyType: 'teleco',
                              grossCommission: tariff.estimatedChannelCommissionEur,
                              clawbackMonths: tariff.clawbackMonths,
                            })
                          }
                        >
                          Solicitar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SIMULADOR PACK CONVERGENTE VS COMBO LIBRE */}
      {tab === 'combo' && (
        <div className="stack-lg">
          <div className="card field-grid">
            <div className="field">
              <label htmlFor="combo-kwh">Consumo luz mensual (kWh)</label>
              <input
                id="combo-kwh"
                type="number"
                className="input tabular"
                value={kwhMonth}
                onChange={(e) => setKwhMonth(Math.max(50, Number(e.target.value) || 0))}
              />
            </div>
            <div className="field">
              <label htmlFor="combo-power">Potencia vivienda (kW)</label>
              <select
                id="combo-power"
                className="select"
                value={Math.min(10, powerKw)}
                onChange={(e) => setPowerKw(Number(e.target.value))}
              >
                <option value={3.45}>3,45 kW</option>
                <option value={4.6}>4,6 kW</option>
                <option value={5.75}>5,75 kW</option>
                <option value={6.9}>6,9 kW</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="combo-lines">Líneas móviles necesarias</label>
              <select id="combo-lines" className="select" value={minLines} onChange={(e) => setMinLines(Number(e.target.value))}>
                <option value={1}>1 línea móvil</option>
                <option value={2}>2 líneas móviles</option>
              </select>
            </div>
          </div>

          <div className="finding-row ok" style={{ padding: 20 }}>
            <div className="row-wrap">
              <Sparkles size={22} className="text-emerald" />
              <div>
                <h2 style={{ fontSize: '1.2rem' }}>
                  Gana el <strong>{comboResult.winner === 'libre' ? 'Combo Libre (separado)' : 'Pack Convergente'}</strong> por{' '}
                  {comboResult.annualDifferenceEur.toFixed(0)} €/año
                </h2>
                <p className="text-secondary" style={{ fontSize: '0.88rem' }}>
                  {comboResult.winner === 'libre'
                    ? 'Aunque los packs unificados aplican descuento cruzado, contratar la mejor eléctrica y la mejor operadora por separado te sale más barato este año.'
                    : 'El descuento por unificar energía y telecomunicaciones supera en este perfil al combo de dos compañías independientes.'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div
              className="card stack-md"
              style={{
                borderColor: comboResult.winner === 'libre' ? 'var(--emerald)' : undefined,
                borderWidth: comboResult.winner === 'libre' ? 2 : 1,
              }}
            >
              <div className="row-between">
                <h3>Opción A · Combo Libre Óptimo</h3>
                {comboResult.winner === 'libre' && <span className="tag tag-emerald">Ganadora</span>}
              </div>
              <div className="stack-sm text-secondary">
                <div className="row-between">
                  <span><Zap size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.freeCombo.energyProvider} — {comboResult.freeCombo.energyTariff}</span>
                  <strong className="tabular">{comboResult.freeCombo.energyAnnualEur.toFixed(0)} €/año</strong>
                </div>
                <div className="row-between">
                  <span><Smartphone size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.freeCombo.telecomProvider} — {comboResult.freeCombo.telecomTariff}</span>
                  <strong className="tabular">{comboResult.freeCombo.telecomAnnualEur.toFixed(0)} €/año</strong>
                </div>
              </div>
              <div className="row-between" style={{ paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
                <span>Coste total combinado ({taxInfo.taxName})</span>
                <span className="kpi-value text-emerald" style={{ fontSize: '1.45rem', marginTop: 0 }}>
                  {comboResult.freeCombo.totalMonthlyEur.toFixed(2)} €/mes
                </span>
              </div>
              <div className="text-muted tabular" style={{ textAlign: 'right' }}>
                {comboResult.freeCombo.totalAnnualEur.toFixed(0)} €/año
              </div>
            </div>

            <div
              className="card stack-md"
              style={{
                borderColor: comboResult.winner === 'convergente' ? 'var(--emerald)' : undefined,
                borderWidth: comboResult.winner === 'convergente' ? 2 : 1,
              }}
            >
              <div className="row-between">
                <h3>Opción B · {comboResult.convergent.groupName}</h3>
                {comboResult.winner === 'convergente' && <span className="tag tag-emerald">Ganadora</span>}
              </div>
              <div className="stack-sm text-secondary">
                <div className="row-between">
                  <span><Zap size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.convergent.energyProvider} — {comboResult.convergent.energyTariff}</span>
                  <strong className="tabular">{comboResult.convergent.energyAnnualEur.toFixed(0)} €/año</strong>
                </div>
                <div className="row-between">
                  <span><Smartphone size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.convergent.telecomProvider} — {comboResult.convergent.telecomTariff}</span>
                  <strong className="tabular">{comboResult.convergent.telecomAnnualEur.toFixed(0)} €/año</strong>
                </div>
                <div className="row-between text-emerald">
                  <span>Descuento cruzado anual</span>
                  <strong className="tabular">−{comboResult.convergent.bundleDiscountAnnualEur.toFixed(0)} €/año</strong>
                </div>
              </div>
              <div className="row-between" style={{ paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
                <span>Coste total pack ({taxInfo.taxName})</span>
                <span className="kpi-value" style={{ fontSize: '1.45rem', marginTop: 0 }}>
                  {comboResult.convergent.totalMonthlyEur.toFixed(2)} €/mes
                </span>
              </div>
              <div className="text-muted tabular" style={{ textAlign: 'right' }}>
                {comboResult.convergent.totalAnnualEur.toFixed(0)} €/año
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal / Panel rápido de solicitud */}
      {selectedTariffLabel && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(21,40,34,0.45)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 90,
            padding: 16,
          }}
        >
          <form className="card-elevated stack-md" style={{ width: '100%', maxWidth: 460 }} onSubmit={handleSubmitQuickLead}>
            <h3>Solicitar estudio de {selectedTariffLabel.provider}</h3>
            <p className="text-muted">{selectedTariffLabel.name} · CP {taxInfo.postalCode} ({taxInfo.province})</p>
            <div className="field">
              <label htmlFor="lead-modal-name">Nombre o empresa *</label>
              <input id="lead-modal-name" className="input" required value={leadName} onChange={(e) => setLeadName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="lead-modal-phone">Teléfono / WhatsApp *</label>
              <input id="lead-modal-phone" className="input" required value={leadPhone} onChange={(e) => setLeadPhone(e.target.value)} />
            </div>
            <div className="row-between">
              <button type="button" className="btn btn-ghost" onClick={() => setSelectedTariffLabel(null)}>
                Cancelar
              </button>
              <button id="lead-modal-submit" type="submit" className="btn btn-primary">
                Confirmar solicitud sin compromiso
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
