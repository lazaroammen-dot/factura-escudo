import {
  AnyTariff,
  AuditInput,
  B2BInvoiceRecord,
  Collaborator,
  EnterpriseTelecomOption,
  Expediente,
  ExpedienteStatus,
  PartnerSettings,
  PvpcTodayData,
  ReconciliationReport,
  StoreData,
  StoreSnapshot,
} from '../types/domain';

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      ...(options?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options?.headers || {}),
    },
    ...options,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => 'Error de red');
    throw new Error(errText || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => fetchJson<{ status: string; mode: string; tariffsCount: number; collaboratorsCount?: number }>('/api/health'),
  getTariffs: () => fetchJson<AnyTariff[]>('/api/tariffs'),
  updateTariff: (id: string, patch: Partial<AnyTariff>) =>
    fetchJson<AnyTariff>(`/api/tariffs/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(patch) }),
  createTariff: (payload: AnyTariff) =>
    fetchJson<AnyTariff>('/api/tariffs', { method: 'POST', body: JSON.stringify(payload) }),
  resetTariffs: () =>
    fetchJson<AnyTariff[]>('/api/tariffs/reset', { method: 'POST' }),
  getPvpcToday: () => fetchJson<PvpcTodayData>('/api/pvpc-today'),
  parsePdfInvoice: async (file: File): Promise<{ input: AuditInput; rawSnippet: string; extractor: string }> => {
    const form = new FormData();
    form.append('file', file);
    return fetchJson('/api/audit/pdf', { method: 'POST', body: form });
  },
  getExpedientes: () => fetchJson<Expediente[]>('/api/expedientes'),
  createExpediente: (payload: Omit<Expediente, 'id' | 'createdAt' | 'myNetCommissionEur' | 'clawbackEndDate' | 'renewalAlertDate'>) =>
    fetchJson<Expediente>('/api/expedientes', { method: 'POST', body: JSON.stringify(payload) }),
  updateExpediente: (id: string, patch: Partial<{ status: ExpedienteStatus; notes: string; grossCommissionEur: number; partnerSplitPercent: number; collaboratorCode: string }>) =>
    fetchJson<Expediente>(`/api/expedientes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteExpediente: (id: string) =>
    fetchJson<{ ok: boolean }>(`/api/expedientes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getB2BInvoices: () => fetchJson<B2BInvoiceRecord[]>('/api/b2b-invoices'),
  createB2BInvoice: (payload: Omit<B2BInvoiceRecord, 'id' | 'createdAt'>) =>
    fetchJson<B2BInvoiceRecord>('/api/b2b-invoices', { method: 'POST', body: JSON.stringify(payload) }),
  deleteB2BInvoice: (id: string) =>
    fetchJson<{ ok: boolean }>(`/api/b2b-invoices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getPartnerSettings: () => fetchJson<PartnerSettings>('/api/partner-settings'),
  updatePartnerSettings: (settings: PartnerSettings) =>
    fetchJson<PartnerSettings>('/api/partner-settings', { method: 'PUT', body: JSON.stringify(settings) }),
  getCollaborators: () => fetchJson<Collaborator[]>('/api/collaborators'),
  createCollaborator: (payload: Omit<Collaborator, 'id' | 'createdAt' | 'leadsCount'>) =>
    fetchJson<Collaborator>('/api/collaborators', { method: 'POST', body: JSON.stringify(payload) }),
  deleteCollaborator: (id: string) =>
    fetchJson<{ ok: boolean }>(`/api/collaborators/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  reconcileSettlement: (csvText: string) =>
    fetchJson<ReconciliationReport>('/api/reconcile-settlement', { method: 'POST', body: JSON.stringify({ csvText }) }),
  applyReconciliation: (updates: { expedienteId: string; status: ExpedienteStatus; grossCommissionEur?: number }[]) =>
    fetchJson<Expediente[]>('/api/reconcile-settlement/apply', { method: 'POST', body: JSON.stringify({ updates }) }),
  getEnterpriseTelecom: () => fetchJson<EnterpriseTelecomOption[]>('/api/b2b-telecom-catalog'),
  createEnterpriseTelecom: (payload: EnterpriseTelecomOption) =>
    fetchJson<EnterpriseTelecomOption>('/api/b2b-telecom-catalog', { method: 'POST', body: JSON.stringify(payload) }),
  updateEnterpriseTelecom: (id: string, patch: Partial<EnterpriseTelecomOption>) =>
    fetchJson<EnterpriseTelecomOption>(`/api/b2b-telecom-catalog/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(patch) }),
  resetEnterpriseTelecom: () =>
    fetchJson<EnterpriseTelecomOption[]>('/api/b2b-telecom-catalog/reset', { method: 'POST' }),
  exportStoreSnapshot: () => fetchJson<StoreSnapshot>('/api/store/snapshot'),
  restoreStoreSnapshot: (store: Partial<StoreData>) =>
    fetchJson<StoreData>('/api/store/restore', { method: 'POST', body: JSON.stringify({ store }) }),
};
