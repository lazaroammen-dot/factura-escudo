import React, { useMemo, useState } from 'react';
import {
  Building2,
  Download,
  FileUp,
  Flame,
  Info,
  Network,
  Scale,
  Smartphone,
  Sparkles,
  Sun,
  Wallet,
  Wifi,
  Zap,
} from 'lucide-react';
import { BRAND_CONFIG } from '../config/brand';
import { api } from '../lib/api';
import {
  DEFAULT_B2B_TELECOM_PRESET_1SEDE,
  DEFAULT_B2B_TELECOM_PRESET_MULTISEDE,
  evaluateEnterpriseTelecom,
} from '../lib/b2bTelecomEngine';
import {
  computeBundleVsFreeCombo,
  estimateElectricityAnnualEur,
  estimateGasAnnualEur,
  estimateTelecomReal12MonthsEur,
  isTariffActiveAndVerified,
} from '../lib/forensicEngine';
import {
  evaluatePrepaidRollover,
  SYNTHETIC_PREPAID_ROLLOVER_EXAMPLE,
} from '../lib/prepaidTelecomModel';
import {
  generateBlankSupplierQuoteTemplate,
  parseStructuredSupplierQuote,
} from '../lib/quoteTemplate';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import {
  AnyTariff,
  B2BTelecomRequirements,
  ComparatorPreset,
  ElectricityTariff,
  EnterpriseTelecomOption,
  Expediente,
  GasTariff,
  PrepaidRolloverInput,
  ReadinessState,
  TelecomTariff,
} from '../types/domain';

interface ComparatorViewProps {
  tariffs: AnyTariff[];
  enterpriseTelecom: EnterpriseTelecomOption[];
  partnerSplitPercent: number;
  activeRefCode?: string | null;
  readiness?: ReadinessState | null;
  initialPowerKw?: number | null;
  initialPreset?: ComparatorPreset | null;
  onExpedienteCreated: (exp: Expediente) => void;
  onNotify: (msg: string) => void;
}

type CompTab = 'luz_20td' | 'luz_30td' | 'gas' | 'teleco' | 'teleco_b2b' | 'combo';

export const ComparatorView: React.FC<ComparatorViewProps> = ({
  tariffs,
  enterpriseTelecom,
  activeRefCode,
  readiness = null,
  initialPowerKw,
  initialPreset,
  onNotify,
}) => {
  const captureEnabled = Boolean(readiness?.captureEnabled);
  const activePolicyVersion = readiness?.activeConsentPolicyVersion || BRAND_CONFIG.consentPolicyVersion;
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

  // Telefonía hogar/básica
  const [minFiber, setMinFiber] = useState(300);
  const [minLines, setMinLines] = useState(1);
  const [noPermanenceOnly, setNoPermanenceOnly] = useState(false);
  const [currentOperator, setCurrentOperator] = useState('Otro');
  const [telSegment, setTelSegment] = useState<'hogar' | 'empresa'>('hogar');

  // Telecomunicaciones Empresariales (Multisede, VoIP, IA de terceros)
  const [b2bReq, setB2bReq] = useState<B2BTelecomRequirements>({
    ...DEFAULT_B2B_TELECOM_PRESET_1SEDE,
    postalCode: initialPreset?.postalCode || '28010',
  });

  // Presupuestos privados importados SOLO en memoria local del navegador
  const [localPrivateQuotes, setLocalPrivateQuotes] = useState<EnterpriseTelecomOption[]>([]);
  const [showLocalQuotePanel, setShowLocalQuotePanel] = useState(false);
  const [localQuoteText, setLocalQuoteText] = useState('');
  const [localQuoteErrors, setLocalQuoteErrors] = useState<string[]>([]);

  // Simulador prepago con arrastre (caja vs coste real de servicio)
  const [showPrepaidPanel, setShowPrepaidPanel] = useState(false);
  const [prepaidInput, setPrepaidInput] = useState<PrepaidRolloverInput>(
    SYNTHETIC_PREPAID_ROLLOVER_EXAMPLE
  );

  // Modal de solicitud con consentimiento RGPD granular desmarcado por defecto
  const [selectedTariffLabel, setSelectedTariffLabel] = useState<{
    provider: string;
    name: string;
    supplyType: 'luz_20td' | 'luz_30td' | 'gas' | 'teleco';
    notes?: string;
    isEnterprise?: boolean;
  } | null>(null);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadConsentAudit, setLeadConsentAudit] = useState(false);
  const [leadConsentGuardian, setLeadConsentGuardian] = useState(false);
  const [leadConsentComms, setLeadConsentComms] = useState(false);
  const [submittingLead, setSubmittingLead] = useState(false);

  const taxInfo = useMemo(() => resolvePostalTaxInfo(postalCode), [postalCode]);

  const combinedB2bCatalog = useMemo(
    () => [...localPrivateQuotes, ...enterpriseTelecom],
    [localPrivateQuotes, enterpriseTelecom]
  );

  const b2bEvaluations = useMemo(
    () =>
      evaluateEnterpriseTelecom(combinedB2bCatalog, {
        ...b2bReq,
        postalCode,
      }),
    [combinedB2bCatalog, b2bReq, postalCode]
  );

  const prepaidResult = useMemo(
    () => evaluatePrepaidRollover(prepaidInput),
    [prepaidInput]
  );

  const handleDownloadQuoteTemplate = () => {
    const tpl = JSON.stringify(generateBlankSupplierQuoteTemplate(), null, 2);
    const blob = new Blob([tpl], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla_presupuesto_teleco_b2b.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Plantilla estructurada vacía descargada (sin datos reales ni privados).');
  };

  const handleImportLocalQuote = () => {
    setLocalQuoteErrors([]);
    const parsed = parseStructuredSupplierQuote(localQuoteText);
    if (!parsed.ok) {
      setLocalQuoteErrors(parsed.errors);
      return;
    }
    setLocalPrivateQuotes((prev) => [parsed.option, ...prev]);
    setLocalQuoteText('');
    onNotify(
      `Presupuesto «${parsed.option.provider}» añadido SOLO en memoria local.${parsed.warnings.length ? ` Aviso: ${parsed.warnings[0]}` : ''}`
    );
  };

  const electricityRows = useMemo(() => {
    const vertical = tab === 'luz_30td' ? 'luz_30td' : 'luz_20td';
    const isBusiness = vertical === 'luz_30td';
    const effectivePower = isBusiness ? Math.max(15, powerKw) : powerKw;
    const effectiveKwhYear = (isBusiness ? Math.max(1500, kwhMonth) : kwhMonth) * 12;

    return tariffs
      .filter(
        (t): t is ElectricityTariff =>
          t.vertical === vertical &&
          isTariffActiveAndVerified(t) &&
          t.regionsAvailable.includes(taxInfo.regime)
      )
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
        return { tariff: t, annual, tco24: annual * 2, monthly: annual / 12 };
      })
      .sort((a, b) => a.annual - b.annual);
  }, [tariffs, tab, taxInfo, powerKw, kwhMonth, hasSolar, surplusKwhMonth]);

  const gasRows = useMemo(() => {
    if (!taxInfo.hasCanalizedGas) return [];
    return tariffs
      .filter(
        (t): t is GasTariff =>
          t.vertical === 'gas' &&
          isTariffActiveAndVerified(t) &&
          (!t.regionsAvailable || t.regionsAvailable.includes(taxInfo.regime))
      )
      .filter((t) => (gasTollFilter === 'TODOS' ? true : t.accessToll === gasTollFilter))
      .map((t) => {
        const annual = estimateGasAnnualEur(t, gasKwhMonth * 12, taxInfo);
        return { tariff: t, annual, tco24: annual * 2, monthly: annual / 12 };
      })
      .sort((a, b) => a.annual - b.annual);
  }, [tariffs, taxInfo, gasKwhMonth, gasTollFilter]);

  const telecomRows = useMemo(() => {
    return tariffs
      .filter(
        (t): t is TelecomTariff =>
          t.vertical === 'teleco' &&
          t.segment === telSegment &&
          isTariffActiveAndVerified(t) &&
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
        mobileLines: minLines,
      }),
    [tariffs, postalCode, kwhMonth, powerKw, minFiber, minLines]
  );

  const handleSubmitQuickLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captureEnabled) {
      onNotify('Captación cerrada en modo demostración. Usa la comparativa anónima sin enviar datos personales.');
      return;
    }
    if (!selectedTariffLabel || !leadName.trim() || !leadPhone.trim()) return;
    if (!leadConsentAudit) {
      onNotify('Debes marcar tu consentimiento RGPD expreso para enviar la solicitud.');
      return;
    }
    setSubmittingLead(true);
    try {
      const idemKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const receipt = await api.createPublicLead(
        {
          clientName: leadName.trim(),
          clientType:
            selectedTariffLabel.isEnterprise ||
            selectedTariffLabel.supplyType === 'luz_30td' ||
            telSegment === 'empresa'
              ? 'empresa'
              : 'hogar',
          contactPhone: leadPhone.trim(),
          postalCode: taxInfo.postalCode,
          supplyType: selectedTariffLabel.supplyType,
          rgpdAuditConsent: leadConsentAudit,
          rgpdGuardianConsent: leadConsentGuardian,
          rgpdCommsConsent: leadConsentComms,
          consentPolicyVersion: activePolicyVersion,
          consentConfirmedAt: new Date().toISOString(),
          sourceChannel: 'comparador',
          collaboratorCode: activeRefCode || undefined,
        },
        idemKey
      );
      onNotify(`Solicitud registrada (${receipt.leadId}). Consentimiento archivado.`);
      setSelectedTariffLabel(null);
      setLeadName('');
      setLeadPhone('');
      setLeadConsentAudit(false);
      setLeadConsentGuardian(false);
      setLeadConsentComms(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error registrando solicitud');
    } finally {
      setSubmittingLead(false);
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
          id="comp-tab-teleco-b2b"
          type="button"
          role="tab"
          aria-selected={tab === 'teleco_b2b'}
          className={`tab-btn ${tab === 'teleco_b2b' ? 'active' : ''}`}
          onClick={() => setTab('teleco_b2b')}
        >
          <Network size={16} />
          Teleco Empresas (Sedes, VoIP e IA)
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

      {/* TELECOMUNICACIONES EMPRESARIALES (Sedes, VoIP e IA de terceros) */}
      {tab === 'teleco_b2b' && (
        <div className="stack-lg" role="tabpanel" aria-label="Comparador de telecomunicaciones empresariales">
          <div className="finding-row ok">
            <div className="text-secondary" style={{ fontSize: '0.88rem' }}>
              <strong>Aviso de transparencia:</strong> La centralita virtual VoIP, la grabación, la recepción de llamadas
              por IA, la transcripción y el CRM se evalúan estrictamente como <strong>prestaciones y complementos
              comparables de proveedores terceros</strong> (no como una centralita o IA propia operativa). Separamos{' '}
              <strong>precios públicos verificados</strong>, <strong>presupuestos privados pendientes</strong> (sin
              ahorro inventado) y <strong>ejemplos sintéticos</strong> editables por el Partner.
            </div>
          </div>

          <div className="card stack-md">
            <div className="row-between">
              <div>
                <h2 style={{ fontSize: '1.15rem' }}>Configura sedes, líneas móviles, centralita VoIP e IA</h2>
                <p className="text-muted" style={{ fontSize: '0.84rem' }}>
                  Régimen fiscal aplicado desde CP {taxInfo.postalCode}: <strong>{taxInfo.province} · {taxInfo.taxName} {Math.round(taxInfo.telecomTaxRate * 100)}%</strong>.
                </p>
              </div>
              <div className="row-wrap">
                <button
                  id="b2b-preset-1sede-5lineas"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setPostalCode(DEFAULT_B2B_TELECOM_PRESET_1SEDE.postalCode);
                    setB2bReq({ ...DEFAULT_B2B_TELECOM_PRESET_1SEDE });
                  }}
                >
                  Ejemplo: 1 sede + 5 líneas (sin IA)
                </button>
                <button
                  id="b2b-preset-multisede-ia"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setPostalCode(DEFAULT_B2B_TELECOM_PRESET_MULTISEDE.postalCode);
                    setB2bReq({ ...DEFAULT_B2B_TELECOM_PRESET_MULTISEDE });
                  }}
                >
                  Ejemplo: Multisede + VoIP + IA (IGIC)
                </button>
              </div>
            </div>

            <fieldset style={{ border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 14 }}>
              <legend style={{ fontWeight: 700, fontSize: '0.88rem', padding: '0 6px' }}>
                1. Conectividad por sede y flota móvil
              </legend>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="b2b-sites">Número de sedes (fibra)</label>
                  <input
                    id="b2b-sites"
                    type="number"
                    min={1}
                    max={50}
                    className="input tabular"
                    value={b2bReq.sitesCount}
                    onChange={(e) => setB2bReq({ ...b2bReq, sitesCount: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="b2b-fiber-mbps">Velocidad mínima fibra</label>
                  <select
                    id="b2b-fiber-mbps"
                    className="select"
                    value={b2bReq.minFiberMbps}
                    onChange={(e) => setB2bReq({ ...b2bReq, minFiberMbps: Number(e.target.value) })}
                  >
                    <option value={300}>Desde 300 Mb</option>
                    <option value={600}>Desde 600 Mb</option>
                    <option value={1000}>1 Gbps simétrico</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="b2b-mobile-lines">Líneas móviles totales</label>
                  <input
                    id="b2b-mobile-lines"
                    type="number"
                    min={0}
                    max={200}
                    className="input tabular"
                    value={b2bReq.mobileLinesCount}
                    onChange={(e) =>
                      setB2bReq({ ...b2bReq, mobileLinesCount: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="b2b-op-type">Tipo de operación</label>
                  <select
                    id="b2b-op-type"
                    className="select"
                    value={b2bReq.operationType}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        operationType: e.target.value as B2BTelecomRequirements['operationType'],
                      })
                    }
                  >
                    <option value="portabilidad">Portabilidad sin corte</option>
                    <option value="alta_nueva">Alta nueva</option>
                    <option value="mixta">Mixta (portar + nuevas)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="b2b-current-spend">Gasto mensual actual (€ con {taxInfo.taxName})</label>
                  <input
                    id="b2b-current-spend"
                    type="number"
                    min={0}
                    step="0.01"
                    className="input tabular"
                    placeholder="Opcional (si vacío no se calcula ahorro)"
                    value={b2bReq.currentMonthlySpendWithTaxEur ?? ''}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        currentMonthlySpendWithTaxEur:
                          e.target.value === '' ? undefined : Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="b2b-billing-mode">Modalidad de compromiso</label>
                  <select
                    id="b2b-billing-mode"
                    className="select"
                    value={b2bReq.billingPeriodMode || 'anual'}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        billingPeriodMode: e.target.value as 'anual' | 'mensual',
                        noPermanenceOnly: e.target.value === 'mensual',
                      })
                    }
                  >
                    <option value="anual">Anual 12m (tarifa reducida si aplica)</option>
                    <option value="mensual">Mensual sin compromiso</option>
                  </select>
                </div>
              </div>
              <div className="row-wrap" style={{ marginTop: 12, gap: 16 }}>
                <label className="checkbox-line" htmlFor="b2b-fixed-ip">
                  <input
                    id="b2b-fixed-ip"
                    type="checkbox"
                    checked={b2bReq.needsFixedIpOrBackup}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsFixedIpOrBackup: e.target.checked })}
                  />
                  <span>Requiero IP fija estática y backup 4G/5G</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-require-sla">
                  <input
                    id="b2b-require-sla"
                    type="checkbox"
                    checked={Boolean(b2bReq.requireBusinessSlaContract)}
                    onChange={(e) => setB2bReq({ ...b2bReq, requireBusinessSlaContract: e.target.checked })}
                  />
                  <span>Exigir contrato empresarial con SLA (descarta tarifas generales sin SLA)</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-no-perm">
                  <input
                    id="b2b-no-perm"
                    type="checkbox"
                    checked={b2bReq.noPermanenceOnly}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        noPermanenceOnly: e.target.checked,
                        billingPeriodMode: e.target.checked ? 'mensual' : 'anual',
                      })
                    }
                  />
                  <span>Solo sin permanencia (tarifa mensual libre)</span>
                </label>
              </div>
            </fieldset>

            <fieldset style={{ border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 14 }}>
              <legend style={{ fontWeight: 700, fontSize: '0.88rem', padding: '0 6px' }}>
                2. Centralita VoIP, numeración fija, grabación y complementos IA/CRM (terceros)
              </legend>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="b2b-extensions">Extensiones VoIP</label>
                  <input
                    id="b2b-extensions"
                    type="number"
                    min={0}
                    max={250}
                    className="input tabular"
                    value={b2bReq.extensionsCount}
                    onChange={(e) =>
                      setB2bReq({ ...b2bReq, extensionsCount: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="b2b-geo-nums">Números fijos / geográficos</label>
                  <input
                    id="b2b-geo-nums"
                    type="number"
                    min={0}
                    max={100}
                    className="input tabular"
                    value={b2bReq.geographicNumbersCount}
                    onChange={(e) =>
                      setB2bReq({ ...b2bReq, geographicNumbersCount: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="b2b-ai-minutes">Minutos/mes recepción IA (proveedores por min)</label>
                  <input
                    id="b2b-ai-minutes"
                    type="number"
                    min={0}
                    max={20000}
                    className="input tabular"
                    value={b2bReq.estimatedAiMinutesMonth}
                    onChange={(e) =>
                      setB2bReq({ ...b2bReq, estimatedAiMinutesMonth: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="b2b-ai-conv-day">Conversaciones/día IA (proveedores por conv.)</label>
                  <input
                    id="b2b-ai-conv-day"
                    type="number"
                    min={0}
                    max={500}
                    className="input tabular"
                    placeholder="Vacío = pendiente"
                    value={b2bReq.estimatedAiConversationsPerDay ?? ''}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        estimatedAiConversationsPerDay:
                          e.target.value === '' ? undefined : Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </div>
              </div>
              <div className="row-wrap" style={{ marginTop: 12, gap: 16 }}>
                <label className="checkbox-line" htmlFor="b2b-need-voip">
                  <input
                    id="b2b-need-voip"
                    type="checkbox"
                    checked={b2bReq.needsCentralitaVoip}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        needsCentralitaVoip: e.target.checked,
                        extensionsCount: e.target.checked && b2bReq.extensionsCount === 0 ? Math.max(3, b2bReq.mobileLinesCount || 3) : b2bReq.extensionsCount,
                      })
                    }
                  />
                  <span>Centralita virtual VoIP</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-ivr">
                  <input
                    id="b2b-need-ivr"
                    type="checkbox"
                    checked={b2bReq.needsIvrQueues}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsIvrQueues: e.target.checked })}
                  />
                  <span>IVR / colas de llamadas</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-schedules">
                  <input
                    id="b2b-need-schedules"
                    type="checkbox"
                    checked={b2bReq.needsSchedulesForwarding}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsSchedulesForwarding: e.target.checked })}
                  />
                  <span>Horarios y desvíos</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-rec">
                  <input
                    id="b2b-need-rec"
                    type="checkbox"
                    checked={b2bReq.needsCallRecording}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsCallRecording: e.target.checked })}
                  />
                  <span>Grabación e informes</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-ai">
                  <input
                    id="b2b-need-ai"
                    type="checkbox"
                    checked={b2bReq.needsAiReception}
                    onChange={(e) =>
                      setB2bReq({
                        ...b2bReq,
                        needsAiReception: e.target.checked,
                        estimatedAiMinutesMonth: e.target.checked && b2bReq.estimatedAiMinutesMonth === 0 ? 150 : b2bReq.estimatedAiMinutesMonth,
                      })
                    }
                  />
                  <span>Recepción IA</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-transcript">
                  <input
                    id="b2b-need-transcript"
                    type="checkbox"
                    checked={b2bReq.needsTranscriptionSummary}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsTranscriptionSummary: e.target.checked })}
                  />
                  <span>Transcripción y resumen</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-crm">
                  <input
                    id="b2b-need-crm"
                    type="checkbox"
                    checked={b2bReq.needsCrmAndTickets}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsCrmAndTickets: e.target.checked })}
                  />
                  <span>Integración CRM y tickets</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-need-export">
                  <input
                    id="b2b-need-export"
                    type="checkbox"
                    checked={b2bReq.needsCallLogExport}
                    onChange={(e) => setB2bReq({ ...b2bReq, needsCallLogExport: e.target.checked })}
                  />
                  <span>Exportación de registros</span>
                </label>
              </div>
            </fieldset>

            <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div className="row-wrap" style={{ gap: 16 }}>
                <label className="checkbox-line" htmlFor="b2b-show-pending">
                  <input
                    id="b2b-show-pending"
                    type="checkbox"
                    checked={b2bReq.includePendingQuotes}
                    onChange={(e) => setB2bReq({ ...b2bReq, includePendingQuotes: e.target.checked })}
                  />
                  <span>Mostrar presupuestos privados pendientes</span>
                </label>
                <label className="checkbox-line" htmlFor="b2b-show-synth">
                  <input
                    id="b2b-show-synth"
                    type="checkbox"
                    checked={b2bReq.includeSyntheticExamples}
                    onChange={(e) => setB2bReq({ ...b2bReq, includeSyntheticExamples: e.target.checked })}
                  />
                  <span>Mostrar ejemplos sintéticos editables</span>
                </label>
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <button
                  id="b2b-toggle-local-quote"
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowLocalQuotePanel((v) => !v)}
                >
                  <FileUp size={15} />
                  {showLocalQuotePanel ? 'Ocultar importador local' : 'Importar presupuesto local (JSON)'}
                </button>
                <button
                  id="b2b-toggle-prepaid"
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowPrepaidPanel((v) => !v)}
                >
                  <Wallet size={15} />
                  {showPrepaidPanel ? 'Ocultar prepago con arrastre' : 'Simulador prepago con arrastre'}
                </button>
                <span className="text-muted">{b2bEvaluations.length} alternativa(s)</span>
              </div>
            </div>

            {showLocalQuotePanel && (
              <div className="card-stone stack-sm" role="region" aria-label="Importador local de presupuesto estructurado">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div className="fw-bold" style={{ fontSize: '0.92rem' }}>
                      Importador local de presupuesto estructurado (solo memoria del navegador)
                    </div>
                    <p className="text-muted" style={{ fontSize: '0.8rem', margin: '2px 0 0' }}>
                      Descarga la plantilla vacía para futuras respuestas de proveedores. Los importes importados se
                      comparan en esta sesión sin guardarse en Git, bundle ni servidor.
                    </p>
                  </div>
                  <button
                    id="b2b-download-quote-template"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleDownloadQuoteTemplate}
                  >
                    <Download size={14} />
                    Descargar plantilla JSON vacía
                  </button>
                </div>
                <textarea
                  id="b2b-local-quote-textarea"
                  className="input mono"
                  rows={6}
                  placeholder='Pega aquí tu JSON basado en la plantilla "fe-quote-v1" (sin datos personales reales)...'
                  value={localQuoteText}
                  onChange={(e) => setLocalQuoteText(e.target.value)}
                />
                {localQuoteErrors.length > 0 && (
                  <div className="finding-row critical" role="alert">
                    <div>{localQuoteErrors.join(' · ')}</div>
                  </div>
                )}
                <div className="row-between">
                  <span className="text-muted" style={{ fontSize: '0.8rem' }}>
                    Presupuestos locales cargados en sesión: <strong>{localPrivateQuotes.length}</strong>
                  </span>
                  <div className="row-wrap" style={{ gap: 8 }}>
                    {localPrivateQuotes.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setLocalPrivateQuotes([])}
                      >
                        Limpiar sesión
                      </button>
                    )}
                    <button
                      id="b2b-import-local-quote-btn"
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleImportLocalQuote}
                    >
                      Añadir a la comparativa local
                    </button>
                  </div>
                </div>
              </div>
            )}

            {showPrepaidPanel && (
              <div className="card-stone stack-md" role="region" aria-label="Simulador prepago con arrastre de saldo">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div className="fw-bold" style={{ fontSize: '0.94rem' }}>
                      Simulador Prepago con Arrastre (Caja vs Coste Real del Servicio)
                    </div>
                    <p className="text-muted" style={{ fontSize: '0.8rem', margin: '2px 0 0' }}>
                      Separa salida de caja (cuota fija + recargas) del coste real consumido (cuota fija + consumo) y el
                      saldo vivo acumulado, evitando doble cómputo.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setPrepaidInput(SYNTHETIC_PREPAID_ROLLOVER_EXAMPLE)}
                  >
                    Restaurar caso ejemplo (40 € fija)
                  </button>
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="prepaid-fixed">Cuota fija neta (€/mes)</label>
                    <input
                      id="prepaid-fixed"
                      type="number"
                      min={0}
                      step="0.5"
                      className="input tabular"
                      value={prepaidInput.fixedMonthlyNetEur}
                      onChange={(e) =>
                        setPrepaidInput({
                          ...prepaidInput,
                          fixedMonthlyNetEur: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="prepaid-m1-topup">Mes 1 · Recarga (€)</label>
                    <input
                      id="prepaid-m1-topup"
                      type="number"
                      min={0}
                      className="input tabular"
                      value={prepaidInput.months[0]?.topUpEur ?? 0}
                      onChange={(e) => {
                        const next = [...prepaidInput.months];
                        next[0] = { ...next[0], topUpEur: Math.max(0, Number(e.target.value) || 0) };
                        setPrepaidInput({ ...prepaidInput, months: next });
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="prepaid-m1-usage">Mes 1 · Consumo (€)</label>
                    <input
                      id="prepaid-m1-usage"
                      type="number"
                      min={0}
                      className="input tabular"
                      value={prepaidInput.months[0]?.usageEur ?? 0}
                      onChange={(e) => {
                        const next = [...prepaidInput.months];
                        next[0] = { ...next[0], usageEur: Math.max(0, Number(e.target.value) || 0) };
                        setPrepaidInput({ ...prepaidInput, months: next });
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="prepaid-m2-topup">Mes 2 · Recarga (€)</label>
                    <input
                      id="prepaid-m2-topup"
                      type="number"
                      min={0}
                      className="input tabular"
                      value={prepaidInput.months[1]?.topUpEur ?? 0}
                      onChange={(e) => {
                        const next = [...prepaidInput.months];
                        next[1] = { ...next[1], topUpEur: Math.max(0, Number(e.target.value) || 0) };
                        setPrepaidInput({ ...prepaidInput, months: next });
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="prepaid-m2-usage">Mes 2 · Consumo (€)</label>
                    <input
                      id="prepaid-m2-usage"
                      type="number"
                      min={0}
                      className="input tabular"
                      value={prepaidInput.months[1]?.usageEur ?? 0}
                      onChange={(e) => {
                        const next = [...prepaidInput.months];
                        next[1] = { ...next[1], usageEur: Math.max(0, Number(e.target.value) || 0) };
                        setPrepaidInput({ ...prepaidInput, months: next });
                      }}
                    />
                  </div>
                </div>
                {prepaidResult.valid && (
                  <div className="grid-4" style={{ gap: 10 }}>
                    <div className="card" style={{ padding: 12 }}>
                      <div className="kpi-label">Caja total</div>
                      <div className="kpi-value" style={{ fontSize: '1.2rem' }}>
                        {prepaidResult.totalCashOutflowEur.toFixed(2)} €
                      </div>
                      <div className="kpi-sub">Cuota fija + recargas</div>
                    </div>
                    <div className="card" style={{ padding: 12 }}>
                      <div className="kpi-label">Coste real servicio</div>
                      <div className="kpi-value text-emerald" style={{ fontSize: '1.2rem' }}>
                        {prepaidResult.totalServiceCostEur.toFixed(2)} €
                      </div>
                      <div className="kpi-sub">Sin doble cómputo</div>
                    </div>
                    <div className="card" style={{ padding: 12 }}>
                      <div className="kpi-label">Saldo vivo cierre</div>
                      <div className="kpi-value" style={{ fontSize: '1.2rem' }}>
                        {prepaidResult.closingBalanceEur.toFixed(2)} €
                      </div>
                      <div className="kpi-sub">Caducado: {prepaidResult.totalExpiredBalanceEur.toFixed(2)} €</div>
                    </div>
                    <div className="card" style={{ padding: 12 }}>
                      <div className="kpi-label">Cuadre contable</div>
                      <div className="kpi-value" style={{ fontSize: '1.1rem' }}>
                        {prepaidResult.invariantBalanced ? 'Cuadrado' : 'Revisar'}
                      </div>
                      <div className="kpi-sub">
                        {prepaidResult.isPartialComparison ? 'Comparación parcial' : 'Reglas confirmadas'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {b2bEvaluations.length === 0 ? (
            <div className="finding-row warning">
              <div>
                <strong>Sin opciones B2B visibles para estos filtros.</strong> Activa los presupuestos privados
                pendientes o importa un presupuesto estructurado local para comparar alternativas.
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Solución y fuente verificada</th>
                    <th>Red / Perm. / Datos pendientes</th>
                    <th>Desglose neto/mes</th>
                    <th>Total/mes ({taxInfo.taxName} {Math.round(taxInfo.telecomTaxRate * 100)}%)</th>
                    <th>TCO 12m / 24m</th>
                    <th>Ahorro anual</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {b2bEvaluations.map((ev) => {
                    const statusBadge =
                      ev.verificationStatus === 'verificado_publico'
                        ? { label: 'Precio público verificado', cls: 'tag-emerald' }
                        : ev.verificationStatus === 'presupuesto_privado_local'
                          ? { label: 'Presupuesto local', cls: 'tag-emerald' }
                          : ev.verificationStatus === 'ejemplo_sintetico'
                            ? { label: 'Ejemplo sintético', cls: 'tag-amber' }
                            : { label: 'Presupuesto pendiente', cls: 'tag-neutral' };
                    const precisionBadge =
                      ev.comparisonPrecision === 'exacto_verificado'
                        ? { label: 'Exacto', cls: 'tag-emerald' }
                        : ev.comparisonPrecision === 'estimacion_orientativa'
                          ? { label: 'Estimación orientativa', cls: 'tag-amber' }
                          : { label: 'Parcial / Pendiente', cls: 'tag-neutral' };
                    return (
                      <tr key={ev.id}>
                        <td style={{ minWidth: 260 }}>
                          <div className="fw-bold">{ev.providersLabel}</div>
                          <div className="text-muted" style={{ fontSize: '0.82rem' }}>{ev.title}</div>
                          <div className="row-wrap" style={{ marginTop: 5, gap: 5 }}>
                            <span className={`tag ${statusBadge.cls}`}>{statusBadge.label}</span>
                            <span className={`tag ${precisionBadge.cls}`}>{precisionBadge.label}</span>
                            {ev.isCompositeStack && <span className="tag tag-neutral">Arquitectura modular</span>}
                            {!ev.meetsAllRequirements && (
                              <span className="tag tag-terracotta">Cobertura parcial</span>
                            )}
                          </div>
                          <div className="text-muted" style={{ fontSize: '0.74rem', marginTop: 5 }}>
                            {ev.sourcesSummary.map((src, i) => (
                              <div key={`${ev.id}-src-${i}`}>
                                {src.url ? (
                                  <a
                                    href={src.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{ textDecoration: 'underline', color: 'var(--emerald-dark)' }}
                                  >
                                    {src.label}
                                  </a>
                                ) : (
                                  <span>{src.label}</span>
                                )}{' '}
                                · <span className="mono">{src.verifiedAt}</span>
                              </div>
                            ))}
                          </div>
                        </td>
                        <td style={{ maxWidth: 280, fontSize: '0.78rem' }}>
                          <div className="row-wrap" style={{ gap: 4, marginBottom: 4 }}>
                            {ev.networks.map((net) => (
                              <span key={net} className="tag tag-neutral">{net}</span>
                            ))}
                            <span className="tag tag-neutral">
                              {ev.permanenceMonths === 0 ? 'Libre (0m)' : `${ev.permanenceMonths}m perm.`}
                            </span>
                          </div>
                          {ev.missingCapabilities.length > 0 && (
                            <div className="text-terracotta" style={{ marginBottom: 3 }}>
                              <strong>No cubre:</strong> {ev.missingCapabilities.join(' · ')}
                            </div>
                          )}
                          {ev.pendingQuoteReasons.length > 0 && (
                            <div className="text-terracotta" style={{ marginBottom: 3 }}>
                              <strong>Datos pendientes:</strong> {ev.pendingQuoteReasons.join(' · ')}
                            </div>
                          )}
                          {ev.eligibilityWarnings.length > 0 && (
                            <div className="text-muted" style={{ marginBottom: 3 }}>
                              <strong>Elegibilidad:</strong> {ev.eligibilityWarnings[0]}
                            </div>
                          )}
                          {ev.exclusions[0] && <div className="text-muted">{ev.exclusions[0]}</div>}
                        </td>
                        <td className="tabular" style={{ fontSize: '0.8rem', minWidth: 150 }}>
                          {ev.canComputeExactCost ? (
                            <div className="stack-sm" style={{ gap: 2 }}>
                              <div>Conect.: {ev.connectivityNetMonthlyEur!.toFixed(2)} €</div>
                              <div>VoIP/Ext.: {ev.pbxAndExtensionsNetMonthlyEur!.toFixed(2)} €</div>
                              <div>IA/CRM/Grab.: {ev.aiAndCrmNetMonthlyEur!.toFixed(2)} €</div>
                              <div>Alta única: {ev.setupNetOneTimeEur!.toFixed(2)} €</div>
                            </div>
                          ) : (
                            <span className="text-muted">Pendiente de cotizar</span>
                          )}
                        </td>
                        <td className="tabular fw-bold">
                          {ev.canComputeExactCost && ev.totalMonthlyWithTaxEur !== null
                            ? `${ev.totalMonthlyWithTaxEur.toFixed(2)} €`
                            : '—'}
                        </td>
                        <td className="tabular fw-bold text-emerald">
                          {ev.canComputeExactCost && ev.year1TotalWithTaxEur !== null ? (
                            <>
                              <div>{ev.year1TotalWithTaxEur.toFixed(0)} € (12m)</div>
                              <div className="text-muted" style={{ fontSize: '0.76rem' }}>
                                {(ev.tco24MonthsWithTaxEur ?? ev.year1TotalWithTaxEur * 2).toFixed(0)} € (24m)
                              </div>
                            </>
                          ) : (
                            'Pendiente'
                          )}
                        </td>
                        <td className="tabular fw-bold">
                          {!ev.canComputeExactCost ? (
                            <span className="text-muted">Sin cotización</span>
                          ) : ev.annualSavingWithTaxEur === null ? (
                            <span className="text-muted">Sin ahorro concluyente</span>
                          ) : ev.annualSavingWithTaxEur > 0 ? (
                            <span className="text-emerald">+{ev.annualSavingWithTaxEur.toFixed(0)} €</span>
                          ) : (
                            <span className="text-terracotta">{ev.annualSavingWithTaxEur.toFixed(0)} €</span>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              setSelectedTariffLabel({
                                provider: ev.providersLabel,
                                name: ev.title,
                                supplyType: 'teleco',
                                isEnterprise: true,
                              })
                            }
                          >
                            {ev.canComputeExactCost ? 'Solicitar estudio' : 'Pedir presupuesto'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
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
                onChange={(e) => setKwhMonth(Math.max(0, Number(e.target.value) || 0))}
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
                <option value={3}>3+ líneas móviles</option>
              </select>
            </div>
          </div>

          {!comboResult.compatible || !comboResult.freeCombo ? (
            <div className="finding-row warning" style={{ padding: 20 }}>
              <div>
                <strong>Sin combinación compatible:</strong>{' '}
                {comboResult.incompatibilityReason ||
                  'No existen tarifas verificadas simultáneas para tus requisitos en este código postal.'}
              </div>
            </div>
          ) : (
            <>
              <div className="finding-row ok" style={{ padding: 20 }}>
                <div className="row-wrap">
                  <Sparkles size={22} className="text-emerald" />
                  <div>
                    <h2 style={{ fontSize: '1.2rem' }}>
                      {comboResult.convergent ? (
                        <>
                          Gana el{' '}
                          <strong>{comboResult.winner === 'libre' ? 'Combo Libre (separado)' : 'Pack Convergente'}</strong>{' '}
                          por {comboResult.annualDifferenceEur.toFixed(0)} €/año
                        </>
                      ) : (
                        'Solo disponible Combo Libre (sin pack convergente compatible)'
                      )}
                    </h2>
                    <p className="text-secondary" style={{ fontSize: '0.88rem' }}>
                      {comboResult.incompatibilityReason
                        ? comboResult.incompatibilityReason
                        : comboResult.winner === 'libre'
                          ? 'Aunque los packs unificados aplican descuento cruzado, contratar la mejor eléctrica y la mejor operadora por separado sale más económico este año.'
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
                      <span>
                        <Zap size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.freeCombo.energyProvider} —{' '}
                        {comboResult.freeCombo.energyTariff}
                      </span>
                      <strong className="tabular">{comboResult.freeCombo.energyAnnualEur.toFixed(0)} €/año</strong>
                    </div>
                    <div className="row-between">
                      <span>
                        <Smartphone size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.freeCombo.telecomProvider} —{' '}
                        {comboResult.freeCombo.telecomTariff}
                      </span>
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

                {comboResult.convergent ? (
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
                        <span>
                          <Zap size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.convergent.energyProvider} —{' '}
                          {comboResult.convergent.energyTariff}
                        </span>
                        <strong className="tabular">{comboResult.convergent.energyAnnualEur.toFixed(0)} €/año</strong>
                      </div>
                      <div className="row-between">
                        <span>
                          <Smartphone size={14} style={{ verticalAlign: 'middle' }} /> {comboResult.convergent.telecomProvider} —{' '}
                          {comboResult.convergent.telecomTariff}
                        </span>
                        <strong className="tabular">{comboResult.convergent.telecomAnnualEur.toFixed(0)} €/año</strong>
                      </div>
                      <div className="row-between text-emerald">
                        <span>Descuento cruzado anual (sin doble cómputo)</span>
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
                ) : (
                  <div className="card-stone stack-sm" style={{ justifyContent: 'center' }}>
                    <h3>Opción B · Pack Convergente</h3>
                    <p className="text-secondary" style={{ fontSize: '0.88rem' }}>
                      No hay oferta convergente luz+fibra verificada que cumpla estos requisitos en {taxInfo.province}.
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal de solicitud con aviso de modo demo cerrado o consentimiento RGPD granular */}
      {selectedTariffLabel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lead-modal-title"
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
          {!captureEnabled ? (
            <div className="card-elevated stack-md" style={{ width: '100%', maxWidth: 500 }}>
              <h3 id="lead-modal-title">Captación cerrada en modo demostración</h3>
              <p className="text-secondary" style={{ fontSize: '0.88rem', margin: 0 }}>
                Has consultado <strong>{selectedTariffLabel.provider}</strong> ({selectedTariffLabel.name}) para CP{' '}
                {taxInfo.postalCode} ({taxInfo.province}). El envío de datos personales está desactivado en este entorno
                hasta completar PostgreSQL durable, identidad OIDC, copias verificadas y textos legales aprobados.
              </p>
              {readiness?.reasons && readiness.reasons.length > 0 && (
                <div className="card-stone" style={{ fontSize: '0.8rem' }}>
                  <ul style={{ margin: '0 0 0 18px', padding: 0 }}>
                    {readiness.reasons.map((r, i) => (
                      <li key={`modal-readiness-${i}`}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="row-between">
                <span className="text-muted" style={{ fontSize: '0.8rem' }}>
                  Comparativa anónima 100% operativa.
                </span>
                <button
                  id="lead-modal-close-demo"
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setSelectedTariffLabel(null)}
                >
                  Entendido
                </button>
              </div>
            </div>
          ) : (
            <form className="card-elevated stack-md" style={{ width: '100%', maxWidth: 480 }} onSubmit={handleSubmitQuickLead}>
              <h3 id="lead-modal-title">Solicitar estudio de {selectedTariffLabel.provider}</h3>
              <p className="text-muted">{selectedTariffLabel.name} · CP {taxInfo.postalCode} ({taxInfo.province})</p>
              <div className="field">
                <label htmlFor="lead-modal-name">Nombre o empresa *</label>
                <input id="lead-modal-name" className="input" required value={leadName} onChange={(e) => setLeadName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="lead-modal-phone">Teléfono / WhatsApp *</label>
                <input id="lead-modal-phone" className="input" required value={leadPhone} onChange={(e) => setLeadPhone(e.target.value)} />
              </div>
              <div className="stack-xs" style={{ fontSize: '0.82rem' }}>
                <label className="checkbox-line">
                  <input
                    id="lead-modal-consent-audit"
                    type="checkbox"
                    checked={leadConsentAudit}
                    onChange={(e) => setLeadConsentAudit(e.target.checked)}
                  />
                  <span>
                    Consiento el tratamiento de mis datos conforme a la política RGPD ({activePolicyVersion})
                    para realizar este estudio sin compromiso. *
                  </span>
                </label>
                <label className="checkbox-line">
                  <input
                    id="lead-modal-consent-guardian"
                    type="checkbox"
                    checked={leadConsentGuardian}
                    onChange={(e) => setLeadConsentGuardian(e.target.checked)}
                  />
                  <span>Deseo recibir aviso opcional antes de fin de permanencia o promoción (revocable).</span>
                </label>
                <label className="checkbox-line">
                  <input
                    id="lead-modal-consent-comms"
                    type="checkbox"
                    checked={leadConsentComms}
                    onChange={(e) => setLeadConsentComms(e.target.checked)}
                  />
                  <span>Acepto comunicaciones informativas opcionales por correo/mensajería.</span>
                </label>
              </div>
              <div className="row-between">
                <button type="button" className="btn btn-ghost" onClick={() => setSelectedTariffLabel(null)}>
                  Cancelar
                </button>
                <button id="lead-modal-submit" type="submit" className="btn btn-primary" disabled={submittingLead || !leadConsentAudit}>
                  {submittingLead ? 'Enviando...' : 'Confirmar solicitud'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
