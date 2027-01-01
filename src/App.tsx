import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Tag, X } from 'lucide-react';
import { Footer } from './components/Footer';
import { ActiveRoute, Header } from './components/Header';
import { HomeView } from './components/HomeView';
import { LegalDocType, LegalModal } from './components/LegalModal';
import { PrivateAccessGate } from './components/PrivateAccessGate';
import { BRAND_CONFIG } from './config/brand';
import { INITIAL_ENTERPRISE_TELECOM_CATALOG } from './data/b2bTelecomSeed';
import { ALL_INITIAL_TARIFFS } from './data/spanishMarketSeed';
import { api } from './lib/api';
import { decodeStudyParam } from './lib/shareableStudy';
import {
  AnyTariff,
  AuditInput,
  AuthSessionResponse,
  B2BInvoiceRecord,
  Collaborator,
  ComparatorPreset,
  EnterpriseTelecomOption,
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
  auditor: `Auditor de Facturas (QR CNMC, PDF y CSV Datadis) | ${BRAND_CONFIG.name}`,
  comparador: `Comparador de Luz, Gas y Fibra Real 12 Meses | ${BRAND_CONFIG.name}`,
  calculadoras: `Calculadoras de Potencia, Solar BV, Bono Social y Permanencia | ${BRAND_CONFIG.name}`,
  guias: `Guías de Compañías, Derechos de Alta BOE y Preguntas Frecuentes | ${BRAND_CONFIG.name}`,
  b2b: `Pre-Contabilización B2B y Libro Diario PGC (628/629) | ${BRAND_CONFIG.name}`,
  colaboradores: `Programa de Colaboradores y Prescriptores (?ref=) | ${BRAND_CONFIG.name}`,
  partner: `Panel Backoffice Partner y Conciliación | ${BRAND_CONFIG.name}`,
};

const PRIVATE_ROUTES: Set<ActiveRoute> = new Set(['partner', 'b2b']);

const DEFAULT_SETTINGS: PartnerSettings = {
  partnerName: 'Panel Backoffice (Energía + Telefonía)',
  partnerSplitPercent: BRAND_CONFIG.defaults.partnerSplitPercent,
  clawbackReservePercent: BRAND_CONFIG.defaults.clawbackReservePercent,
  honestyThresholdEurYear: BRAND_CONFIG.defaults.honestyThresholdEurYear,
  whatsappNumber: BRAND_CONFIG.whatsappNumber,
  defaultAdvisorName: 'Equipo FacturaEscudo',
  notes: '',
};

function detectInitialStudy(): AuditInput | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('estudio');
  return raw ? decodeStudyParam(raw) : null;
}

export const App: React.FC = () => {
  const [initialStudy] = useState<AuditInput | null>(() => detectInitialStudy());
  const [route, setRoute] = useState<ActiveRoute>(() => (initialStudy ? 'auditor' : 'inicio'));
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [tariffs, setTariffs] = useState<AnyTariff[]>(ALL_INITIAL_TARIFFS);
  const [enterpriseTelecom, setEnterpriseTelecom] = useState<EnterpriseTelecomOption[]>(
    INITIAL_ENTERPRISE_TELECOM_CATALOG
  );
  // Datos privados SIEMPRE vacíos hasta autenticación verificada en servidor (sin mirror en localStorage)
  const [expedientes, setExpedientes] = useState<Expediente[]>([]);
  const [b2bInvoices, setB2BInvoices] = useState<B2BInvoiceRecord[]>([]);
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
      // Eliminar cualquier resto legado del espejo PII inseguro de versiones previas
      window.localStorage.removeItem('fe_store_mirror_v1');
      return window.sessionStorage.getItem('fe_cookies_ok') === '1';
    } catch {
      return true;
    }
  });
  const [activeRefCode, setActiveRefCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    return ref ? ref.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 28) : null;
  });
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3800);
  };

  // Título y meta robots dinámicos (noindex en paneles privados)
  useEffect(() => {
    document.title = ROUTE_TITLES[route] || ROUTE_TITLES.inicio;
    let meta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = PRIVATE_ROUTES.has(route) ? 'noindex, nofollow, noarchive' : 'index, follow';
  }, [route]);

  const loadPrivateResources = useCallback(async (sess: AuthSessionResponse) => {
    if (!sess.authenticated || !sess.user) {
      setExpedientes([]);
      setB2BInvoices([]);
      setCollaborators([]);
      setSettings(DEFAULT_SETTINGS);
      return;
    }
    const role = sess.user.role;
    const isStaff = role === 'partner' || role === 'admin';

    const calls = [
      api.getExpedientes(),
      api.getB2BInvoices(),
      ...(isStaff
        ? [
            api.getPartnerSettings(),
            api.getCollaborators(),
            api.getPartnerTariffs(),
            api.getPartnerEnterpriseTelecom(),
          ]
        : []),
    ] as const;

    const results = await Promise.allSettled(calls);
    const [eRes, bRes, sRes, cRes, ptRes, petRes] = results;
    if (eRes?.status === 'fulfilled') setExpedientes(eRes.value as Expediente[]);
    if (bRes?.status === 'fulfilled') setB2BInvoices(bRes.value as B2BInvoiceRecord[]);
    if (isStaff) {
      if (sRes?.status === 'fulfilled') setSettings(sRes.value as PartnerSettings);
      if (cRes?.status === 'fulfilled') setCollaborators(cRes.value as Collaborator[]);
      if (ptRes?.status === 'fulfilled' && Array.isArray(ptRes.value) && ptRes.value.length > 0) {
        setTariffs(ptRes.value as AnyTariff[]);
      }
      if (petRes?.status === 'fulfilled' && Array.isArray(petRes.value) && petRes.value.length > 0) {
        setEnterpriseTelecom(petRes.value as EnterpriseTelecomOption[]);
      }
    }
  }, []);

  // Carga inicial ESTRICTAMENTE PÚBLICA (catálogos whitelist sin comisiones + PVPC + estado de sesión)
  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      api.getTariffs(),
      api.getEnterpriseTelecom(),
      api.getPvpcToday(),
      api.getSession(),
    ]).then(([tRes, etRes, pRes, sRes]) => {
      if (!active) return;
      if (tRes.status === 'fulfilled' && tRes.value.length > 0) setTariffs(tRes.value);
      if (etRes.status === 'fulfilled' && etRes.value.length > 0) setEnterpriseTelecom(etRes.value);
      if (pRes.status === 'fulfilled') setPvpc(pRes.value);
      if (sRes.status === 'fulfilled') {
        setSession(sRes.value);
        if (sRes.value.authenticated) {
          void loadPrivateResources(sRes.value);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [loadPrivateResources]);

  const handleAuthenticated = (nextSession: AuthSessionResponse) => {
    setSession(nextSession);
    void loadPrivateResources(nextSession);
    notify(`Sesión verificada (${nextSession.user?.email} · ${nextSession.user?.role}).`);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Limpiar estado local igualmente
    }
    setSession((prev) => ({
      authenticated: false,
      authConfigured: prev?.authConfigured ?? false,
      persistence: prev?.persistence,
    }));
    setExpedientes([]);
    setB2BInvoices([]);
    setCollaborators([]);
    setSettings(DEFAULT_SETTINGS);
    void api.getTariffs().then((t) => t.length > 0 && setTariffs(t)).catch(() => {});
    void api.getEnterpriseTelecom().then((et) => et.length > 0 && setEnterpriseTelecom(et)).catch(() => {});
    if (route === 'partner') setRoute('inicio');
    notify('Sesión cerrada.');
  };

  const handleLoadSampleAudit = (sampleId: string) => {
    setPendingSampleId(sampleId);
    setRoute('auditor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSimulateRef = (code: string) => {
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 28);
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
  };

  const handleAcceptCookies = () => {
    setCookiesAccepted(true);
    try {
      window.sessionStorage.setItem('fe_cookies_ok', '1');
    } catch {
      // Sin almacenamiento disponible
    }
  };

  const isStaff = Boolean(
    session?.authenticated &&
      session.user &&
      (session.user.role === 'partner' || session.user.role === 'admin')
  );
  const isAuthenticated = Boolean(session?.authenticated && session.user);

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
              Visita atribuida al colaborador <strong className="mono">{activeRefCode}</strong>.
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
        showPartnerTab={isStaff}
        authUser={session?.user || null}
        onLogout={handleLogout}
      />

      {session && session.readiness && !session.readiness.captureEnabled && (
        <div
          role="status"
          aria-live="polite"
          className="no-print"
          style={{
            background: '#fefce8',
            borderBottom: '1px solid #fde047',
            padding: '7px 16px',
            fontSize: '0.82rem',
            color: '#713f12',
          }}
        >
          <div className="container row-between" style={{ gap: 10 }}>
            <span>
              <strong>Modo demostración seguro (captación cerrada):</strong> comparador anónimo, QR CNMC local, CSV Datadis local y simuladores activos sin envío de datos personales ni PDFs reales al servidor.
            </span>
          </div>
        </div>
      )}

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
              isAuthenticated={isAuthenticated}
              readiness={session?.readiness || null}
              initialSampleId={pendingSampleId}
              initialStudyInput={pendingStudyInput}
              onConsumeInitialSample={() => setPendingSampleId(null)}
              onConsumeInitialStudy={() => setPendingStudyInput(null)}
              onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
              onB2BInvoiceAdded={(inv) => setB2BInvoices((prev) => [inv, ...prev])}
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
              readiness={session?.readiness || null}
              initialPowerKw={comparatorPreset?.powerKw ?? null}
              initialPreset={comparatorPreset}
              onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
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
              session={session}
              onAuthenticated={handleAuthenticated}
              onAdded={(inv) => setB2BInvoices((prev) => [inv, ...prev])}
              onUpdated={(inv) => setB2BInvoices((prev) => prev.map((i) => (i.id === inv.id ? inv : i)))}
              onDeleted={(id) => setB2BInvoices((prev) => prev.filter((i) => i.id !== id))}
              onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
              onNotify={notify}
            />
          )}

          {route === 'colaboradores' && (
            <CollaboratorsView
              collaborators={collaborators}
              expedientes={expedientes}
              partnerSplitPercent={settings.partnerSplitPercent}
              canManageCollaborators={isStaff}
              onAdded={(col) => setCollaborators((prev) => [col, ...prev])}
              onDeleted={(id) => setCollaborators((prev) => prev.filter((c) => c.id !== id))}
              onSimulateRef={handleSimulateRef}
              onNotify={notify}
            />
          )}

          {route === 'partner' &&
            (isStaff ? (
              <PartnerBackofficeView
                expedientes={expedientes}
                tariffs={tariffs}
                enterpriseTelecom={enterpriseTelecom}
                settings={settings}
                userRole={session!.user!.role}
                persistenceMeta={session?.persistence}
                onSettingsUpdated={(nextSettings) => setSettings(nextSettings)}
                onExpedienteCreated={(exp) => setExpedientes((prev) => [exp, ...prev])}
                onExpedienteUpdated={(exp) =>
                  setExpedientes((prev) => prev.map((e) => (e.id === exp.id ? exp : e)))
                }
                onExpedientesReplaced={(list) => setExpedientes(list)}
                onExpedienteDeleted={(id) => setExpedientes((prev) => prev.filter((e) => e.id !== id))}
                onTariffUpdated={(tariff) =>
                  setTariffs((prev) => prev.map((t) => (t.id === tariff.id ? tariff : t)))
                }
                onTariffCreated={(tariff) => setTariffs((prev) => [tariff, ...prev])}
                onTariffsReset={(list) => setTariffs(list)}
                onEnterpriseTelecomUpdated={(item) =>
                  setEnterpriseTelecom((prev) => prev.map((it) => (it.id === item.id ? item : it)))
                }
                onEnterpriseTelecomCreated={(item) => setEnterpriseTelecom((prev) => [item, ...prev])}
                onEnterpriseTelecomReset={(list) => setEnterpriseTelecom(list)}
                onStoreRestored={handleStoreRestored}
                onNotify={notify}
              />
            ) : (
              <PrivateAccessGate
                title="Panel Backoffice Partner y Administración"
                description="El acceso a expedientes de clientes, comisiones internas, conciliación de liquidaciones, catálogo privado y restauración de copias requiere autenticación verificada en servidor."
                requiredRoles={['partner', 'admin']}
                session={session}
                onAuthenticated={handleAuthenticated}
              />
            ))}
        </Suspense>
      </main>

      <Footer
        onNavigate={(next) => {
          setRoute(next);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenLegal={(doc) => setLegalDoc(doc)}
        onOpenPartnerAccess={() => {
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
            Usamos únicamente almacenamiento técnico esencial (sin cookies publicitarias ni copia local de datos personales).{' '}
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
