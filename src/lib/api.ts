import {
  AnyTariff,
  AuditInput,
  AuditLogEntry,
  AuthSessionResponse,
  B2BInvoiceRecord,
  Collaborator,
  EnterpriseTelecomOption,
  Expediente,
  ExpedienteStatus,
  PartnerSettings,
  PublicLeadPayload,
  PublicLeadResponse,
  PvpcTodayData,
  ReadinessState,
  ReconciliationReport,
  StoreData,
  StoreSnapshot,
} from '../types/domain';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token?: string | null): void {
  inMemoryCsrfToken = token || null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const method = (options?.method || 'GET').toUpperCase();
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const csrf = inMemoryCsrfToken || readCookie('fe_csrf');

  const headers: Record<string, string> = {
    ...(options?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(isMutating && csrf ? { 'X-CSRF-Token': csrf } : {}),
    ...((options?.headers as Record<string, string> | undefined) || {}),
  };

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Error HTTP ${res.status}`;
    let code: string | undefined;
    try {
      const data = await res.json();
      if (data?.error) message = String(data.error);
      if (data?.code) code = String(data.code);
    } catch {
      const errText = await res.text().catch(() => '');
      if (errText) message = errText;
    }
    throw new ApiError(message, res.status, code);
  }

  return res.json() as Promise<T>;
}

export const api = {
  // --- Salud y Sesión ---
  getHealth: () =>
    fetchJson<{
      status: string;
      catalogVersion: string;
      authConfigured: boolean;
      oidcConfigured?: boolean;
      persistence: {
        adapter: string;
        durable?: boolean;
        ephemeral: boolean;
        connected?: boolean;
        migrated?: boolean;
        productionReady: boolean;
        migrationsVersion: string | null;
      };
      readiness?: ReadinessState;
    }>('/api/health'),

  getSession: async (): Promise<AuthSessionResponse> => {
    const data = await fetchJson<AuthSessionResponse>('/api/auth/session');
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    return data;
  },

  exchangeOidcToken: async (idToken: string): Promise<AuthSessionResponse> => {
    const data = await fetchJson<AuthSessionResponse>('/api/auth/oidc/exchange', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    return data;
  },

  login: async (email: string, password: string): Promise<AuthSessionResponse> => {
    const data = await fetchJson<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    return data;
  },

  rotateSession: async (): Promise<AuthSessionResponse> => {
    const data = await fetchJson<AuthSessionResponse>('/api/auth/rotate', {
      method: 'POST',
    });
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    return data;
  },

  logout: async (): Promise<{ ok: boolean }> => {
    const res = await fetchJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    setCsrfToken(null);
    return res;
  },

  // --- Rutas Públicas (Whitelist sin comisiones) ---
  getTariffs: () => fetchJson<AnyTariff[]>('/api/public/tariffs'),
  getEnterpriseTelecom: () => fetchJson<EnterpriseTelecomOption[]>('/api/public/b2b-telecom-catalog'),
  getPvpcToday: () => fetchJson<PvpcTodayData>('/api/pvpc-today'),

  createPublicLead: (payload: PublicLeadPayload, idempotencyKey?: string) =>
    fetchJson<PublicLeadResponse>('/api/public/leads', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    }),

  parsePdfInvoice: async (
    file: File
  ): Promise<{
    input: AuditInput;
    warnings: string[];
    isScannedPdf: boolean;
    numPages: number;
    extractor: string;
  }> => {
    const form = new FormData();
    form.append('file', file);
    return fetchJson('/api/audit/pdf', { method: 'POST', body: form });
  },

  // --- Catálogos Privados (Partner / Admin) ---
  getPartnerTariffs: () => fetchJson<AnyTariff[]>('/api/partner/tariffs'),
  updateTariff: (id: string, patch: Partial<AnyTariff>) =>
    fetchJson<AnyTariff>(`/api/tariffs/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(patch) }),
  createTariff: (payload: AnyTariff) =>
    fetchJson<AnyTariff>('/api/tariffs', { method: 'POST', body: JSON.stringify(payload) }),
  resetTariffs: () => fetchJson<AnyTariff[]>('/api/tariffs/reset', { method: 'POST' }),

  getPartnerEnterpriseTelecom: () => fetchJson<EnterpriseTelecomOption[]>('/api/partner/b2b-telecom-catalog'),
  createEnterpriseTelecom: (payload: EnterpriseTelecomOption) =>
    fetchJson<EnterpriseTelecomOption>('/api/b2b-telecom-catalog', { method: 'POST', body: JSON.stringify(payload) }),
  updateEnterpriseTelecom: (id: string, patch: Partial<EnterpriseTelecomOption>) =>
    fetchJson<EnterpriseTelecomOption>(`/api/b2b-telecom-catalog/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  resetEnterpriseTelecom: () =>
    fetchJson<EnterpriseTelecomOption[]>('/api/b2b-telecom-catalog/reset', { method: 'POST' }),

  // --- Expedientes Privados (Client / Partner / Admin) ---
  getExpedientes: () => fetchJson<Expediente[]>('/api/expedientes'),
  createExpediente: (
    payload: Omit<Expediente, 'id' | 'createdAt' | 'myNetCommissionEur' | 'clawbackEndDate' | 'renewalAlertDate'>,
    idempotencyKey?: string
  ) =>
    fetchJson<Expediente>('/api/expedientes', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
    }),
  updateExpediente: (
    id: string,
    patch: Partial<{
      status: ExpedienteStatus;
      notes: string;
      grossCommissionEur: number;
      partnerSplitPercent: number;
      collaboratorCode: string;
      rgpdGuardianConsent: boolean;
      rgpdCommsConsent: boolean;
    }>
  ) =>
    fetchJson<Expediente>(`/api/expedientes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteExpediente: (id: string) =>
    fetchJson<{ ok: boolean }>(`/api/expedientes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // --- Contabilidad B2B Privada ---
  getB2BInvoices: () => fetchJson<B2BInvoiceRecord[]>('/api/b2b-invoices'),
  createB2BInvoice: (payload: Omit<B2BInvoiceRecord, 'id' | 'createdAt'>) =>
    fetchJson<B2BInvoiceRecord>('/api/b2b-invoices', { method: 'POST', body: JSON.stringify(payload) }),
  updateB2BInvoice: (id: string, patch: Partial<Pick<B2BInvoiceRecord, 'status'>>) =>
    fetchJson<B2BInvoiceRecord>(`/api/b2b-invoices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteB2BInvoice: (id: string) =>
    fetchJson<{ ok: boolean }>(`/api/b2b-invoices/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // --- Ajustes, Colaboradores y Conciliación (Partner / Admin) ---
  getPartnerSettings: () => fetchJson<PartnerSettings>('/api/partner-settings'),
  updatePartnerSettings: (settings: PartnerSettings) =>
    fetchJson<PartnerSettings>('/api/partner-settings', { method: 'PUT', body: JSON.stringify(settings) }),
  getCollaborators: () => fetchJson<Collaborator[]>('/api/collaborators'),
  createCollaborator: (payload: Omit<Collaborator, 'id' | 'createdAt' | 'leadsCount'>) =>
    fetchJson<Collaborator>('/api/collaborators', { method: 'POST', body: JSON.stringify(payload) }),
  deleteCollaborator: (id: string) =>
    fetchJson<{ ok: boolean }>(`/api/collaborators/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  reconcileSettlement: (csvText: string) =>
    fetchJson<ReconciliationReport>('/api/reconcile-settlement', {
      method: 'POST',
      body: JSON.stringify({ csvText }),
    }),
  applyReconciliation: (
    updates: { expedienteId: string; status: ExpedienteStatus; grossCommissionEur?: number }[],
    idempotencyKey?: string
  ) =>
    fetchJson<Expediente[]>('/api/reconcile-settlement/apply', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify({ updates }),
    }),

  // --- Snapshots, Backups y Audit Logs (Exclusivo Admin) ---
  exportStoreSnapshot: () => fetchJson<StoreSnapshot>('/api/store/snapshot'),
  getStoreBackups: () =>
    fetchJson<{ id: string; reason: string; createdBy: string; createdAt: string }[]>('/api/store/backups'),
  restoreStoreSnapshot: (snapshot: Omit<Partial<StoreSnapshot>, 'store'> & { store: Partial<StoreData> }) =>
    fetchJson<{ preBackupId: string; store: StoreData }>('/api/store/restore', {
      method: 'POST',
      body: JSON.stringify(snapshot),
    }),
  getAuditLogs: (limit = 100) => fetchJson<AuditLogEntry[]>(`/api/audit-logs?limit=${limit}`),
};
