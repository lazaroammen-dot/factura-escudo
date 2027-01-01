import React, { Suspense, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Tag, X } from 'lucide-react';
import { Footer } from './components/Footer';
import { ActiveRoute, Header } from './components/Header';
import { HomeView } from './components/HomeView';
import { LegalDocType, LegalModal } from './components/LegalModal';
import { BRAND_CONFIG } from './config/brand';
import { INITIAL_ENTERPRISE_TELECOM_CATALOG } from './data/b2bTelecomSeed';
import {
  ALL_INITIAL_TARIFFS,
  INITIAL_B2B_INVOICES,
  INITIAL_EXPEDIENTES,
} from './data/spanishMarketSeed';
import { api } from './lib/api';
import { decodeStudyParam } from './lib/shareableStudy';
import {
  AnyTariff,
  AuditInput,
  B2BInvoiceRecord,
  Collaborator,
  ComparatorPreset,
  EnterpriseTelecomOption,
  Expediente,
  PartnerSettings,
  PvpcTodayData,
  StoreData,
} from './types/domain';

const STORE_MIRROR_KEY = 'fe_store_mirror_v1';

interface StoreMirror {
  updatedAt: string;
  hasCustomChanges: boolean;
  store: StoreData;
}

function readStoreMirror(): StoreMirror | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORE_MIRROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoreMirror;
    return parsed?.store ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoreMirror(store: StoreData): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: StoreMirror = {
      updatedAt: new Date().toISOString(),
      hasCustomChanges: true,
      store,
    };
    window.localStorage.setItem(STORE_MIRROR_KEY, JSON.stringify(payload));
  } catch {
    // Almacenamiento local no disponible o lleno
  }
}

function looksLikeFreshServerSeed(
  expedientes: Expediente[],
  b2bInvoices: B2BInvoiceRecord[],
  collaborators: Collaborator[]
): boolean {
  const defaultExpIds = new Set(['EXP-2026-014', 'EXP-2026-015', 'EXP-2026-016']);
  const expIsDefault =
    expedientes.length === 3 &&
    expedientes.every((e) => defaultExpIds.has(e.id)) &&
    expedientes.find((e) => e.id === 'EXP-2026-014')?.status === 'activo' &&
    expedientes.find((e) => e.id === 'EXP-2026-015')?.status === 'liquidado' &&
    expedientes.find((e) => e.id === 'EXP-2026-016')?.status === 'tramitacion';
  const b2bIsDefault = b2bInvoices.length === 4 && b2bInvoices.every((b) => /^B2B-10[1-4]$/.test(b.id));
  const colIsDefault = collaborators.length === 3 && collaborators.every((c) => /^COL-00[1-3]$/.test(c.id));
  return expIsDefault && b2bIsDefault && colIsDefault;
}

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
  auditor: `Auditor Forense de Facturas (QR CNMC, PDF y CSV Datadis) | ${BRAND_CONFIG.name}`,
  comparador: `Comparador de Luz, Gas y Fibra Real 12 Meses | ${BRAND_CONFIG.name}`,
  calculadoras: `Calculadoras de Potencia, Solar BV, Bono Social y Permanencia | ${BRAND_CONFIG.name}`,
  guias: `Guías de Compañías, Derechos de Alta BOE y Preguntas Frecuentes | ${BRAND_CONFIG.name}`,
  b2b: `Pre-Contabilización B2B y Libro Diario PGC (628/629) | ${BRAND_CONFIG.name}`,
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

function detectInitialStudy(): AuditInput | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('estudio');
  return raw ? decodeStudyParam(raw) : null;
}

export const App: React.FC = () => {
  const [initialStudy] = useState<AuditInput | null>(() => detectInitialStudy());
  const [partnerMode, setPartnerMode] = useState<boolean>(() => detectInitialPartnerMode());
  const [route, setRoute] = useState<ActiveRoute>(() => {
    if (detectInitialPartnerMode()) return 'partner';
    if (initialStudy) return 'auditor';
    return 'inicio';
  });
  const [tariffs, setTariffs] = useState<AnyTariff[]>(ALL_INITIAL_TARIFFS);
  const [enterpriseTelecom, setEnterpriseTelecom] = useState<EnterpriseTelecomOption[]>(
    INITIAL_ENTERPRISE_TELECOM_CATALOG
  );
  const [expedientes, setExpedientes] = useState<Expediente[]>(INITIAL_EXPEDIENTES);
  const [b2bInvoices, setB2BInvoices] = useState<B2BInvoiceRecord[]>(INITIAL_B2B_INVOICES);
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  const [settings, setSettings] = useState<PartnerSettings>(DEFAULT_SETTINGS);
  const [pvpc, setPvpc] = useState<PvpcTodayData | null>(null);
  const [pendingSampleId, setPendingSampleId] = useState<string | null>(null);
  const [pendingStudyInput, setPendingStudyInput] = useState<AuditInput | null>(initialStudy);
  const [comparatorPreset, setComparatorPreset] = useState<ComparatorPreset | null>(null);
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

  const storeRef = useRef<StoreData>({
    tariffs,
    enterpriseTelecom,
    expedientes,
    b2bInvoices,
    collaborators,
    partnerSettings: settings,
  });

  useEffect(() => {
    storeRef.current = {
      tariffs,
      enterpriseTelecom,
      expedientes,
      b2bInvoices,
      collaborators,
      partnerSettings: settings,
    };
  }, [tariffs, enterpriseTelecom, expedientes, b2bInvoices, collaborators, settings]);

  const persistMirror = (override?: Partial<StoreData>) => {
    const next: StoreData = { ...storeRef.current, ...(override || {}) };
    storeRef.current = next;
    writeStoreMirror(next);
  };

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
      api.getEnterpriseTelecom(),
    ]).then(([tRes, eRes, bRes, sRes, pRes, cRes, etRes]) => {
      if (!active) return;
      if (pRes.status === 'fulfilled') setPvpc(pRes.value);

      const srvTariffs = tRes.status === 'fulfilled' && tRes.value.length > 0 ? tRes.value : null;
      const srvExp = eRes.status === 'fulfilled' ? eRes.value : null;
      const srvB2b = bRes.status === 'fulfilled' ? bRes.value : null;
      const srvSettings = sRes.status === 'fulfilled' ? sRes.value : null;
      const srvCols = cRes.status === 'fulfilled' ? cRes.value : null;
      const srvEntTel = etRes.status === 'fulfilled' && etRes.value.length > 0 ? etRes.value : null;

      const mirror = readStoreMirror();
      const serverIsSeed =
        srvExp && srvB2b && srvCols && looksLikeFreshServerSeed(srvExp, srvB2b, srvCols);

      if (mirror?.hasCustomChanges && serverIsSeed) {
        const m = mirror.store;
        if (Array.isArray(m.tariffs) && m.tariffs.length > 0) setTariffs(m.tariffs);
        if (Array.isArray(m.enterpriseTelecom) && m.enterpriseTelecom.length > 0) {
          setEnterpriseTelecom(m.enterpriseTelecom);
        }
        if (Array.isArray(m.expedientes)) setExpedientes(m.expedientes);
        if (Array.isArray(m.b2bInvoices)) setB2BInvoices(m.b2bInvoices);
        if (Array.isArray(m.collaborators)) setCollaborators(m.collaborators);
        if (m.partnerSettings) setSettings(m.partnerSettings);
        void api.restoreStoreSnapshot(m).catch(() => {
          // Mantener copia local aunque la re-hidratación remota falle
        });
        return;
      }

      if (srvTariffs) setTariffs(srvTariffs);
      if (srvEntTel) setEnterpriseTelecom(srvEntTel);
      if (srvExp) setExpedientes(srvExp);
      if (srvB2b) setB2BInvoices(srvB2b);
      if (srvSettings) setSettings(srvSettings);
      if (srvCols) setCollaborators(srvCols);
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
    if (Array.isArray(data.enterpriseTelecom) && data.enterpriseTelecom.length > 0) {
      setEnterpriseTelecom(data.enterpriseTelecom);
    }
    if (Array.isArray(data.expedientes)) setExpedientes(data.expedientes);
    if (Array.isArray(data.b2bInvoices)) setB2BInvoices(data.b2bInvoices);
    if (Array.isArray(data.collaborators)) setCollaborators(data.collaborators);
    if (data.partnerSettings) setSettings(data.partnerSettings);
    persistMirror(data);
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
              enterpriseTelecom={enterpriseTelecom}
              honestyThreshold={settings.honestyThresholdEurYear}
              partnerSplitPercent={settings.partnerSplitPercent}
              whatsappNumber={settings.whatsappNumber}
              activeRefCode={activeRefCode}
              initialSampleId={pendingSampleId}
              initialStudyInput={pendingStudyInput}
              onConsumeInitialSample={() => setPendingSampleId(null)}
              onConsumeInitialStudy={() => setPendingStudyInput(null)}
              onExpedienteCreated={(exp) => {
                setExpedientes((prev) => {
                  const next = [exp, ...prev];
                  persistMirror({ expedientes: next });
                  return next;
                });
              }}
              onB2BInvoiceAdded={(inv) => {
                setB2BInvoices((prev) => {
                  const next = [inv, ...prev];
                  persistMirror({ b2bInvoices: next });
                  return next;
                });
              }}
              onNotify={notify}
            />
          )}

          {route === 'comparador' && (
            <ComparatorView
              key={comparatorPreset ? JSON.stringify(comparatorPreset) : 'default'}
              tariffs={tariffs}
              enterpriseTelecom={enterpriseTelecom}
              partnerSplitPercent={settings.partnerSplitPercent}
              activeRefCode={activeRefCode}
              initialPowerKw={comparatorPreset?.powerKw ?? null}
              initialPreset={comparatorPreset}
              onExpedienteCreated={(exp) => {
                setExpedientes((prev) => {
                  const next = [exp, ...prev];
                  persistMirror({ expedientes: next });
                  return next;
                });
              }}
              onNotify={notify}
            />
          )}

          {route === 'calculadoras' && (
            <ToolsHubView
              whatsappNumber={settings.whatsappNumber}
              onGoToComparator={(preset) => {
                if (preset) setComparatorPreset(preset);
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
                setComparatorPreset({ powerKw: kw });
                setRoute('comparador');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {route === 'b2b' && (
            <B2BAccountingView
              invoices={b2bInvoices}
              partnerSplitPercent={settings.partnerSplitPercent}
              activeRefCode={activeRefCode}
              onAdded={(inv) => {
                setB2BInvoices((prev) => {
                  const next = [inv, ...prev];
                  persistMirror({ b2bInvoices: next });
                  return next;
                });
              }}
              onDeleted={(id) => {
                setB2BInvoices((prev) => {
                  const next = prev.filter((i) => i.id !== id);
                  persistMirror({ b2bInvoices: next });
                  return next;
                });
              }}
              onExpedienteCreated={(exp) => {
                setExpedientes((prev) => {
                  const next = [exp, ...prev];
                  persistMirror({ expedientes: next });
                  return next;
                });
              }}
              onNotify={notify}
            />
          )}

          {route === 'colaboradores' && (
            <CollaboratorsView
              collaborators={collaborators}
              expedientes={expedientes}
              partnerSplitPercent={settings.partnerSplitPercent}
              onAdded={(col) => {
                setCollaborators((prev) => {
                  const next = [col, ...prev];
                  persistMirror({ collaborators: next });
                  return next;
                });
              }}
              onDeleted={(id) => {
                setCollaborators((prev) => {
                  const next = prev.filter((c) => c.id !== id);
                  persistMirror({ collaborators: next });
                  return next;
                });
              }}
              onSimulateRef={handleSimulateRef}
              onNotify={notify}
            />
          )}

          {route === 'partner' && (
            <PartnerBackofficeView
              expedientes={expedientes}
              tariffs={tariffs}
              enterpriseTelecom={enterpriseTelecom}
              settings={settings}
              onSettingsUpdated={(nextSettings) => {
                setSettings(nextSettings);
                persistMirror({ partnerSettings: nextSettings });
              }}
              onExpedienteCreated={(exp) => {
                setExpedientes((prev) => {
                  const next = [exp, ...prev];
                  persistMirror({ expedientes: next });
                  return next;
                });
              }}
              onExpedienteUpdated={(exp) => {
                setExpedientes((prev) => {
                  const next = prev.map((e) => (e.id === exp.id ? exp : e));
                  persistMirror({ expedientes: next });
                  return next;
                });
              }}
              onExpedientesReplaced={(list) => {
                setExpedientes(list);
                persistMirror({ expedientes: list });
              }}
              onExpedienteDeleted={(id) => {
                setExpedientes((prev) => {
                  const next = prev.filter((e) => e.id !== id);
                  persistMirror({ expedientes: next });
                  return next;
                });
              }}
              onTariffUpdated={(tariff) => {
                setTariffs((prev) => {
                  const next = prev.map((t) => (t.id === tariff.id ? tariff : t));
                  persistMirror({ tariffs: next });
                  return next;
                });
              }}
              onTariffCreated={(tariff) => {
                setTariffs((prev) => {
                  const next = [tariff, ...prev];
                  persistMirror({ tariffs: next });
                  return next;
                });
              }}
              onTariffsReset={(list) => {
                setTariffs(list);
                persistMirror({ tariffs: list });
              }}
              onEnterpriseTelecomUpdated={(item) => {
                setEnterpriseTelecom((prev) => {
                  const next = prev.map((it) => (it.id === item.id ? item : it));
                  persistMirror({ enterpriseTelecom: next });
                  return next;
                });
              }}
              onEnterpriseTelecomCreated={(item) => {
                setEnterpriseTelecom((prev) => {
                  const next = [item, ...prev];
                  persistMirror({ enterpriseTelecom: next });
                  return next;
                });
              }}
              onEnterpriseTelecomReset={(list) => {
                setEnterpriseTelecom(list);
                persistMirror({ enterpriseTelecom: list });
              }}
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
