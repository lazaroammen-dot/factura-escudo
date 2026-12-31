import React, { Suspense, useEffect, useState } from 'react';
import { CheckCircle2, Tag, X } from 'lucide-react';
import { Footer } from './components/Footer';
import { ActiveRoute, Header } from './components/Header';
import { HomeView } from './components/HomeView';
import { LegalDocType, LegalModal } from './components/LegalModal';
import { BRAND_CONFIG } from './config/brand';
import {
  ALL_INITIAL_TARIFFS,
  INITIAL_B2B_INVOICES,
  INITIAL_EXPEDIENTES,
} from './data/spanishMarketSeed';
import { api } from './lib/api';
import {
  AnyTariff,
  B2BInvoiceRecord,
  Collaborator,
  Expediente,
  PartnerSettings,
  PvpcTodayData,
  StoreData,
} from './types/domain';

const AuditorView = React.lazy(() =>
  import('./components/AuditorView').then((m) => ({ default: m.AuditorView }))
);
const ComparatorView = React.lazy(() =>
  import('./components/ComparatorView').then((m) => ({ default: m.ComparatorView }))
);
const ToolsHubView = React.lazy(() =>
  import('./components/ToolsHubView').then((m) => ({ default: m.ToolsHubView }))
);
const GuidesAndProvidersView = React.lazy(() =>
  import('./components/GuidesAndProvidersView').then((m) => ({ default: m.GuidesAndProvidersView }))
);
const B2BAccountingView = React.lazy(() =>
  import('./components/B2BAccountingView').then((m) => ({ default: m.B2BAccountingView }))
);
const CollaboratorsView = React.lazy(() =>
  import('./components/CollaboratorsView').then((m) => ({ default: m.CollaboratorsView }))
);
const PartnerBackofficeView = React.lazy(() =>
  import('./components/PartnerBackofficeView').then((m) => ({ default: m.PartnerBackofficeView }))
);

const ROUTE_TITLES: Record<ActiveRoute, string> = {
  inicio: `${BRAND_CONFIG.name} — Comparador, Auditoría y Contabilización de Energía y Telefonía en España`,
  auditor: `Auditor Forense de Facturas (QR CNMC y PDF) | ${BRAND_CONFIG.name}`,
  comparador: `Comparador de Luz, Gas y Fibra Real 12 Meses | ${BRAND_CONFIG.name}`,
  calculadoras: `Calculadoras de Potencia, Bono Social y Permanencia | ${BRAND_CONFIG.name}`,
  guias: `Guías de Compañías, Derechos de Alta BOE y Preguntas Frecuentes | ${BRAND_CONFIG.name}`,
  b2b: `Pre-Contabilización B2B de Suministros (PGC 628/629) | ${BRAND_CONFIG.name}`,
  colaboradores: `Programa de Colaboradores y Prescriptores (?ref=) | ${BRAND_CONFIG.name}`,
  partner: `Panel Backoffice Partner y Conciliación | ${BRAND_CONFIG.name}`,
};

const DEFAULT_SETTINGS: PartnerSettings = {
  partnerName: 'Cliente Partner Backoffice (Energía + Telefonía)',
  partnerSplitPercent: BRAND_CONFIG.defaults.partnerSplitPercent,
  clawbackReservePercent: BRAND_CONFIG.defaults.clawbackReservePercent,
  honestyThresholdEurYear: BRAND_CONFIG.defaults.honestyThresholdEurYear,
  whatsappNumber: BRAND_CONFIG.whatsappNumber,
  defaultAdvisorName: 'Equipo FacturaEscudo',
  notes: '',
};

function detectInitialPartnerMode(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('modo') === 'partner' || params.get('view') === 'partner';
}

export const App: React.FC = () => {
  const [partnerMode, setPartnerMode] = useState<boolean>(() => detectInitialPartnerMode());
  const [route, setRoute] = useState<ActiveRoute>(() =>
    detectInitialPartnerMode() ? 'partner' : 'inicio'
  );
  const [tariffs, setTariffs] = useState<AnyTariff[]>(ALL_INITIAL_TARIFFS);
  const [expedientes, setExpedientes] = useState<Expediente[]>(INITIAL_EXPEDIENTES);
  const [b2bInvoices, setB2BInvoices] = useState<B2BInvoiceRecord[]>(INITIAL_B2B_INVOICES);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [settings, setSettings] = useState<PartnerSettings>(DEFAULT_SETTINGS);
  const [pvpc, setPvpc] = useState<PvpcTodayData | null>(null);
  const [pendingSampleId, setPendingSampleId] = useState<string | null>(null);
  const [comparatorPowerPreset, setComparatorPowerPreset] = useState<number | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);
  const [cookiesAccepted, setCookiesAccepted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.sessionStorage.getItem('fe_cookies_ok') === '1';
    } catch {
      return true;
    }
  });
  const [activeRefCode, setActiveRefCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    return ref ? ref.trim().toUpperCase().slice(0, 28) : null;
  });
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3800);
  };

  useEffect(() => {
    document.title = ROUTE_TITLES[route] || ROUTE_TITLES.inicio;
  }, [route]);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      api.getTariffs(),
      api.getExpedientes(),
      api.getB2BInvoices(),
      api.getPartnerSettings(),
      api.getPvpcToday(),
      api.getCollaborators(),
    ]).then(([tRes, eRes, bRes, sRes, pRes, cRes]) => {
      if (!active) return;
      if (tRes.status === 'fulfilled' && tRes.value.length > 0) setTariffs(tRes.value);
      if (eRes.status === 'fulfilled') setExpedientes(eRes.value);
      if (bRes.status === 'fulfilled') setB2BInvoices(bRes.value);
      if (sRes.status === 'fulfilled') setSettings(sRes.value);
      if (pRes.status === 'fulfilled') setPvpc(pRes.value);
      if (cRes.status === 'fulfilled') setCollaborators(cRes.value);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleLoadSampleAudit = (sampleId: string) => {
    setPendingSampleId(sampleId);
    setRoute('auditor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSimulateRef = (code: string) => {
    const clean = code.trim().toUpperCase();
    setActiveRefCode(clean);
    setRoute('auditor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    notify(`Atribución activa para el colaborador ${clean}.`);
  };

  const handleStoreRestored = (data: StoreData) => {
    if (Array.isArray(data.tariffs) && data.tariffs.length > 0) setTariffs(data.tariffs);
    if (Array.isArray(data.expedientes)) setExpedientes(data.expedientes);
    if (Array.isArray(data.b2bInvoices)) setB2BInvoices(data.b2bInvoices);
    if (Array.isArray(data.collaborators)) setCollaborators(data.collaborators);
    if (data.partnerSettings) setSettings(data.partnerSettings);
  };

  const handleAcceptCookies = () => {
    setCookiesAccepted(true);
    try {
      window.sessionStorage.setItem('fe_cookies_ok', '1');
    } catch {
      // Sin almacenamiento disponible
    }
  };

  return (
    <div className="app-shell">
      {activeRefCode && (
        <div
          role="status"
          style={{
            background: 'var(--emerald-soft)',
            borderBottom: '1px solid rgba(26,117,83,0.2)',
            padding: '7px 16px',
            fontSize: '0.82rem',
            color: 'var(--emerald-dark)',
          }}
        >
          <div className="container row-between">
            <span className="row-wrap" style={{ gap: 6 }}>
              <Tag size={14} />
              Visita atribuida al colaborador <strong className="mono">{activeRefCode}</strong> (las nuevas
              solicitudes quedarán registradas bajo este código).
            </span>
            <button
              type="button"
              onClick={() => setActiveRefCode(null)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--emerald-dark)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontWeight: 600,
              }}
            >
              <X size={14} />
              Quitar
            </button>
          </div>
        </div>
      )}

      <Header
        activeRoute={route}
        onNavigate={(next) => setRoute(next)}
        whatsappNumber={settings.whatsappNumber}
        showPartnerTab={partnerMode}
      />

      <main className="main-content">
        <Suspense
          fallback={
            <div className="container section">
              <div className="card text-secondary">Cargando sección...</div>
            </div>
          }
        >
          {route === 'inicio' && (
            <HomeView
              tariffs={tariffs}
              pvpc={pvpc}
              whatsappNumber={settings.whatsappNumber}
              honestyThreshold={settings.honestyThresholdEurYear}
              onNavigate={(next) => {
                setRoute(next);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onLoadSampleAudit={handleLoadSampleAudit}
            />
          )}

          {route === 'auditor' && (
            <AuditorView
              tariffs={tariffs}
              honestyThreshold={settings.honestyThresholdEurYear}
              partnerSplitPercent={settings.partnerSplitPercent}
              whatsappNumber={settings.whatsappNumber}
              activeRefCode={activeRefCode}
              initialSampleId={pendingSampleId}
              onConsumeInitialSample={() => setPendingSampleId(null)}
              onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
              onB2BInvoiceAdded={(inv) => setB2BInvoices((prev) => [inv, ...prev])}
              onNotify={notify}
            />
          )}

          {route === 'comparador' && (
            <ComparatorView
              key={comparatorPowerPreset ? `preset-${comparatorPowerPreset}` : 'default'}
              tariffs={tariffs}
              partnerSplitPercent={settings.partnerSplitPercent}
              activeRefCode={activeRefCode}
              initialPowerKw={comparatorPowerPreset}
              onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
              onNotify={notify}
            />
          )}

          {route === 'calculadoras' && (
            <ToolsHubView
              whatsappNumber={settings.whatsappNumber}
              onGoToComparator={(preset) => {
                if (preset?.powerKw) setComparatorPowerPreset(preset.powerKw);
                setRoute('comparador');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onNotify={notify}
            />
          )}

          {route === 'guias' && (
            <GuidesAndProvidersView
              whatsappNumber={settings.whatsappNumber}
              honestyThreshold={settings.honestyThresholdEurYear}
              onNavigate={(next) => {
                setRoute(next);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onGoToComparatorWithPower={(kw) => {
                setComparatorPowerPreset(kw);
                setRoute('comparador');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {route === 'b2b' && (
            <B2BAccountingView
              invoices={b2bInvoices}
              onAdded={(inv) => setB2BInvoices((prev) => [inv, ...prev])}
              onDeleted={(id) => setB2BInvoices((prev) => prev.filter((i) => i.id !== id))}
              onNotify={notify}
            />
          )}

          {route === 'colaboradores' && (
            <CollaboratorsView
              collaborators={collaborators}
              expedientes={expedientes}
              partnerSplitPercent={settings.partnerSplitPercent}
              onAdded={(col) => setCollaborators((prev) => [col, ...prev])}
              onDeleted={(id) => setCollaborators((prev) => prev.filter((c) => c.id !== id))}
              onSimulateRef={handleSimulateRef}
              onNotify={notify}
            />
          )}

          {route === 'partner' && (
            <PartnerBackofficeView
              expedientes={expedientes}
              tariffs={tariffs}
              settings={settings}
              onSettingsUpdated={setSettings}
              onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
              onExpedienteUpdated={(exp) =>
                setExpedientes((prev) => prev.map((e) => (e.id === exp.id ? exp : e)))
              }
              onExpedientesReplaced={(list) => setExpedientes(list)}
              onExpedienteDeleted={(id) =>
                setExpedientes((prev) => prev.filter((e) => e.id !== id))
              }
              onTariffUpdated={(tariff) =>
                setTariffs((prev) => prev.map((t) => (t.id === tariff.id ? tariff : t)))
              }
              onTariffCreated={(tariff) => setTariffs((prev) => [tariff, ...prev])}
              onTariffsReset={(list) => setTariffs(list)}
              onStoreRestored={handleStoreRestored}
              onNotify={notify}
            />
          )}
        </Suspense>
      </main>

      <Footer
        onNavigate={(next) => {
          setRoute(next);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenLegal={(doc) => setLegalDoc(doc)}
        onOpenPartnerAccess={() => {
          setPartnerMode(true);
          setRoute('partner');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <LegalModal
        docType={legalDoc}
        honestyThreshold={settings.honestyThresholdEurYear}
        onClose={() => setLegalDoc(null)}
      />

      {!cookiesAccepted && !toast && (
        <div
          role="region"
          aria-label="Aviso de cookies técnicas"
          style={{
            position: 'fixed',
            bottom: 18,
            left: 18,
            right: 18,
            maxWidth: 680,
            margin: '0 auto',
            zIndex: 75,
            background: 'var(--bg-white)',
            border: '1px solid var(--border-strong)',
            borderRadius: 12,
            padding: '12px 16px',
            boxShadow: 'var(--shadow-elevated)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
            fontSize: '0.84rem',
          }}
        >
          <span className="text-secondary" style={{ flex: 1, minWidth: 220 }}>
            Usamos únicamente almacenamiento técnico esencial (sin cookies publicitarias invasivas).{' '}
            <button
              type="button"
              onClick={() => setLegalDoc('cookies')}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: 'var(--emerald-dark)',
                textDecoration: 'underline',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Ver política
            </button>
          </span>
          <button id="cookies-accept-btn" type="button" className="btn btn-primary btn-sm" onClick={handleAcceptCookies}>
            Aceptar
          </button>
        </div>
      )}

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          <CheckCircle2 size={17} color="#58d3a2" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
};
export default App;
