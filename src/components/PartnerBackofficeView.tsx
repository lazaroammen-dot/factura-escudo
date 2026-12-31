import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { BRAND_CONFIG, buildWhatsAppLink } from '../config/brand';
import { api } from '../lib/api';
import {
  AnyTariff,
  ElectricityTariff,
  Expediente,
  ExpedienteStatus,
  GasTariff,
  PartnerSettings,
  ReconciliationReport,
  StoreData,
  TelecomTariff,
  Vertical,
} from '../types/domain';

interface PartnerBackofficeViewProps {
  expedientes: Expediente[];
  tariffs: AnyTariff[];
  settings: PartnerSettings;
  onSettingsUpdated: (next: PartnerSettings) => void;
  onExpedienteCreated: (exp: Expediente) => void;
  onExpedienteUpdated: (exp: Expediente) => void;
  onExpedientesReplaced: (list: Expediente[]) => void;
  onExpedienteDeleted: (id: string) => void;
  onTariffUpdated: (tariff: AnyTariff) => void;
  onTariffCreated: (tariff: AnyTariff) => void;
  onTariffsReset: (list: AnyTariff[]) => void;
  onStoreRestored: (data: StoreData) => void;
  onNotify: (msg: string) => void;
}

const STATUS_META: Record<ExpedienteStatus, { label: string; tagClass: string }> = {
  lead: { label: 'Lead / Auditoría', tagClass: 'tag-neutral' },
  propuesta: { label: 'Propuesta enviada', tagClass: 'tag-neutral' },
  firmado: { label: 'Firmado', tagClass: 'tag-amber' },
  tramitacion: { label: 'En tramitación', tagClass: 'tag-amber' },
  activo: { label: 'Activo', tagClass: 'tag-emerald' },
  liquidado: { label: 'Liquidado', tagClass: 'tag-emerald' },
  decomision: { label: 'Alerta decomisión', tagClass: 'tag-terracotta' },
  renovacion: { label: 'Renovación Mes 11', tagClass: 'tag-amber' },
};

const SAMPLE_SETTLEMENT_CSV = `CUPS_O_LINEA;PROVEEDOR;IMPORTE_BRUTO;ESTADO
ES0021000045678901ZZ;Imagina Energía;75,00;ACTIVO
ES0022000098765432XY;Factor Energía;740,00;ACTIVO
930001122 · 3 líneas;MásMóvil Negocios;0,00;BAJA_ANTICIPADA
ES0031999988887777ZZ;Endesa;82,50;ACTIVO`;

type PartnerTab = 'cartera' | 'conciliador' | 'catalogo';

export const PartnerBackofficeView: React.FC<PartnerBackofficeViewProps> = ({
  expedientes,
  tariffs,
  settings,
  onSettingsUpdated,
  onExpedienteCreated,
  onExpedienteUpdated,
  onExpedientesReplaced,
  onExpedienteDeleted,
  onTariffUpdated,
  onTariffCreated,
  onTariffsReset,
  onStoreRestored,
  onNotify,
}) => {
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [subTab, setSubTab] = useState<PartnerTab>('cartera');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | ExpedienteStatus>('TODOS');
  const [draftSettings, setDraftSettings] = useState<PartnerSettings>(settings);
  const [showSettings, setShowSettings] = useState(false);
  const [showNewExp, setShowNewExp] = useState(false);

  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newType, setNewType] = useState<'hogar' | 'empresa'>('hogar');
  const [newSupply, setNewSupply] = useState<Vertical>('luz_20td');
  const [newTarget, setNewTarget] = useState('Imagina Energía');
  const [newGross, setNewGross] = useState('75');

  // Conciliador CSV
  const [csvText, setCsvText] = useState('');
  const [reconcileReport, setReconcileReport] = useState<ReconciliationReport | null>(null);
  const [reconciling, setReconciling] = useState(false);

  // Gestor de tarifas
  const [tariffFilter, setTariffFilter] = useState<'TODAS' | Vertical>('TODAS');
  const [editingCommission, setEditingCommission] = useState<Record<string, string>>({});
  const [editingMainPrice, setEditingMainPrice] = useState<Record<string, string>>({});
  const [showNewTariff, setShowNewTariff] = useState(false);
  const [ntVertical, setNtVertical] = useState<Vertical>('luz_20td');
  const [ntProvider, setNtProvider] = useState('');
  const [ntName, setNtName] = useState('');
  const [ntPrice, setNtPrice] = useState('0.119');
  const [ntComm, setNtComm] = useState('80');

  const filtered = useMemo(
    () => (statusFilter === 'TODOS' ? expedientes : expedientes.filter((e) => e.status === statusFilter)),
    [expedientes, statusFilter]
  );

  const radarExpedientes = useMemo(
    () =>
      expedientes.filter(
        (e) => e.status === 'activo' || e.status === 'liquidado' || e.status === 'renovacion'
      ),
    [expedientes]
  );

  const filteredTariffs = useMemo(
    () => (tariffFilter === 'TODAS' ? tariffs : tariffs.filter((t) => t.vertical === tariffFilter)),
    [tariffs, tariffFilter]
  );

  const metrics = useMemo(() => {
    const activeSet = expedientes.filter((e) => e.status !== 'decomision');
    const grossTotal = activeSet.reduce((s, e) => s + e.grossCommissionEur, 0);
    const myNetTotal = activeSet.reduce((s, e) => s + e.myNetCommissionEur, 0);
    const liquidatedNet = expedientes
      .filter((e) => e.status === 'liquidado')
      .reduce((s, e) => s + e.myNetCommissionEur, 0);
    const inClawbackRisk = expedientes
      .filter((e) => e.status === 'activo' || e.status === 'liquidado')
      .reduce((s, e) => s + e.myNetCommissionEur, 0);
    const reserveEur = (inClawbackRisk * settings.clawbackReservePercent) / 100;
    const annualSavingsDelivered = expedientes.reduce((s, e) => s + e.estimatedAnnualSavingEur, 0);
    return { grossTotal, myNetTotal, liquidatedNet, reserveEur, annualSavingsDelivered };
  }, [expedientes, settings.clawbackReservePercent]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = await api.updatePartnerSettings(draftSettings);
      onSettingsUpdated(updated);
      onNotify('Acuerdo comercial y parámetros de reparto actualizados.');
      setShowSettings(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando configuración');
    }
  };

  const handleStatusChange = async (id: string, status: ExpedienteStatus) => {
    try {
      const updated = await api.updateExpediente(id, { status });
      onExpedienteUpdated(updated);
      onNotify(`Expediente ${id} actualizado a «${STATUS_META[status].label}».`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error actualizando estado');
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await api.createExpediente({
        clientName: newName.trim(),
        clientType: newType,
        contactPhone: newPhone.trim() || 'Pendiente',
        postalCode: '28010',
        supplyType: newSupply,
        cupsOrLine: 'Alta manual',
        currentProvider: 'Por revisar',
        targetProvider: newTarget.trim() || 'Por definir',
        targetTariffName: 'Propuesta partner',
        estimatedAnnualSavingEur: newType === 'empresa' ? 1400 : 210,
        status: 'lead',
        grossCommissionEur: Number(newGross) || 0,
        partnerSplitPercent: settings.partnerSplitPercent,
        clawbackMonths: newSupply === 'luz_30td' ? 12 : 6,
        rgpdAuditConsent: true,
        rgpdGuardianConsent: true,
        rgpdCommsConsent: false,
        sourceChannel: 'manual',
      });
      onExpedienteCreated(created);
      onNotify(`Expediente ${created.id} añadido.`);
      setShowNewExp(false);
      setNewName('');
      setNewPhone('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error creando expediente');
    }
  };

  const handleExportSettlement = () => {
    const headers = [
      'ID',
      'Fecha',
      'Cliente',
      'Tipo',
      'Suministro',
      'CUPS/Línea',
      'Destino',
      'Estado',
      'Comisión Bruta Canal EUR',
      '% Reparto',
      'Mi Comisión Neta EUR',
      'Colaborador',
      'Subcomisión Colab EUR',
      'Fin Ventana Decomisión',
      'Aviso Renovación Mes 11',
    ];
    const rows = filtered.map((e) => [
      e.id,
      e.createdAt.slice(0, 10),
      `"${e.clientName.replace(/"/g, '""')}"`,
      e.clientType,
      e.supplyType,
      e.cupsOrLine,
      `"${e.targetProvider}"`,
      STATUS_META[e.status].label,
      e.grossCommissionEur.toFixed(2).replace('.', ','),
      `${e.partnerSplitPercent}%`,
      e.myNetCommissionEur.toFixed(2).replace('.', ','),
      e.collaboratorCode || '',
      (e.collaboratorCommissionEur || 0).toFixed(2).replace('.', ','),
      e.clawbackEndDate || '',
      e.renewalAlertDate || '',
    ]);
    const csv = '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `liquidacion_partner_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('CSV de liquidación y conciliación con tu partner descargado.');
  };

  const handleRunReconcile = async () => {
    if (!csvText.trim()) {
      onNotify('Pega o sube un CSV de liquidación (o carga el ejemplo).');
      return;
    }
    setReconciling(true);
    try {
      const report = await api.reconcileSettlement(csvText);
      setReconcileReport(report);
      onNotify(`Cruce completado: ${report.items.length} fila(s) analizadas.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error conciliando CSV');
    } finally {
      setReconciling(false);
    }
  };

  const handleApplyReconciliation = async () => {
    if (!reconcileReport) return;
    const updates = reconcileReport.items
      .filter((i) => i.matchedExpedienteId && i.suggestedStatus)
      .map((i) => ({
        expedienteId: i.matchedExpedienteId!,
        status: i.suggestedStatus!,
        grossCommissionEur: i.outcome === 'discrepancia' ? i.reportedGrossEur : undefined,
      }));
    if (updates.length === 0) {
      onNotify('No hay filas emparejadas para actualizar.');
      return;
    }
    try {
      const nextList = await api.applyReconciliation(updates);
      onExpedientesReplaced(nextList);
      onNotify(`${updates.length} expediente(s) actualizados según la liquidación.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error aplicando conciliación');
    }
  };

  const handleSaveTariffInline = async (t: AnyTariff) => {
    const newCommStr = editingCommission[t.id];
    const newPriceStr = editingMainPrice[t.id];
    const patch: Partial<AnyTariff> = {};
    if (newCommStr !== undefined && newCommStr !== '') {
      patch.estimatedChannelCommissionEur = Math.max(0, Number(newCommStr) || 0);
    }
    if (newPriceStr !== undefined && newPriceStr !== '') {
      const pVal = Math.max(0.01, Number.parseFloat(newPriceStr.replace(',', '.')) || 0);
      if (t.vertical === 'luz_20td' || t.vertical === 'luz_30td') {
        (patch as Partial<ElectricityTariff>).priceP1 = pVal;
        (patch as Partial<ElectricityTariff>).priceP2 = pVal;
        (patch as Partial<ElectricityTariff>).priceP3 = pVal;
      } else if (t.vertical === 'gas') {
        (patch as Partial<GasTariff>).energyEurKwh = pVal;
      } else {
        (patch as Partial<TelecomTariff>).promoPriceEurMonth = pVal;
      }
    }
    try {
      const updated = await api.updateTariff(t.id, patch);
      onTariffUpdated(updated);
      onNotify(`Tarifa «${updated.provider} · ${updated.name}» actualizada en vivo.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error guardando tarifa');
    }
  };

  const handleCreateTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ntProvider.trim() || !ntName.trim()) return;
    const pVal = Math.max(0.01, Number.parseFloat(ntPrice.replace(',', '.')) || 0.12);
    const commVal = Math.max(0, Number(ntComm) || 0);
    const today = new Date().toISOString().slice(0, 10);
    let payload: AnyTariff;

    if (ntVertical === 'gas') {
      payload = {
        id: `gas-custom-${Date.now().toString(36)}`,
        vertical: 'gas',
        provider: ntProvider.trim(),
        name: ntName.trim(),
        accessToll: 'RL.2',
        fixedEurMonth: 10.5,
        energyEurKwh: pVal,
        permanenceMonths: 0,
        isReferenceNoCommission: commVal === 0,
        estimatedChannelCommissionEur: commVal,
        clawbackMonths: 6,
        notes: 'Tarifa añadida desde el Panel Partner.',
        score: 8.8,
        updatedAt: today,
      };
    } else if (ntVertical === 'teleco') {
      payload = {
        id: `tel-custom-${Date.now().toString(36)}`,
        vertical: 'teleco',
        segment: 'hogar',
        provider: ntProvider.trim(),
        name: ntName.trim(),
        fiberMbps: 600,
        mobileLines: 1,
        mobileGb: '60 GB',
        includesFixedPhone: false,
        promoPriceEurMonth: pVal,
        promoMonths: 12,
        standardPriceEurMonth: pVal,
        routerOrInstallFee: 0,
        permanenceMonths: 0,
        wholesaleNetworks: ['Orange'],
        isReferenceNoCommission: commVal === 0,
        estimatedChannelCommissionEur: commVal,
        clawbackMonths: 6,
        notes: 'Tarifa añadida desde el Panel Partner.',
        score: 8.8,
        updatedAt: today,
        regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS'],
      };
    } else {
      payload = {
        id: `luz-custom-${Date.now().toString(36)}`,
        vertical: ntVertical,
        provider: ntProvider.trim(),
        name: ntName.trim(),
        tariffType: 'Fija 24h',
        priceP1: pVal,
        priceP2: pVal,
        priceP3: pVal,
        powerP1Year: ntVertical === 'luz_30td' ? 26.5 : 36.0,
        powerP2Year: ntVertical === 'luz_30td' ? 14.2 : 16.0,
        permanenceMonths: ntVertical === 'luz_30td' ? 12 : 0,
        greenEnergy: true,
        isReferenceNoCommission: commVal === 0,
        estimatedChannelCommissionEur: commVal,
        clawbackMonths: ntVertical === 'luz_30td' ? 12 : 6,
        notes: 'Tarifa añadida desde el Panel Partner.',
        score: 8.9,
        updatedAt: today,
        regionsAvailable: ['PENINSULA', 'BALEARES', 'CANARIAS', 'CEUTA', 'MELILLA'],
      };
    }

    try {
      const created = await api.createTariff(payload);
      onTariffCreated(created);
      onNotify(`Tarifa «${created.provider}» añadida al comparador en vivo.`);
      setShowNewTariff(false);
      setNtProvider('');
      setNtName('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error creando tarifa');
    }
  };

  const handleBackupJson = async () => {
    try {
      const snapshot = await api.exportStoreSnapshot();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `factura-escudo-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify('Copia de seguridad completa (.json) descargada.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error descargando copia de seguridad');
    }
  };

  const handleRestoreJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { store?: Partial<StoreData> } & Partial<StoreData>;
      const payload = parsed && typeof parsed === 'object' && parsed.store ? parsed.store : parsed;
      const restored = await api.restoreStoreSnapshot(payload);
      onStoreRestored(restored);
      setDraftSettings(restored.partnerSettings);
      onNotify(
        `Copia restaurada: ${restored.tariffs.length} tarifas, ${restored.expedientes.length} expedientes y ${restored.b2bInvoices.length} facturas B2B.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No se pudo restaurar el archivo JSON');
    }
  };

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <span className="section-eyebrow">Backoffice Paralelo · Conciliación con Cliente Partner</span>
          <h1>Control de Expedientes, Conciliación y Catálogo</h1>
          <p className="section-lead">
            Acuerdo vigente: <strong>{settings.partnerName}</strong> — reparto{' '}
            <strong>{settings.partnerSplitPercent}% tú / {100 - settings.partnerSplitPercent}% partner</strong> ·
            reserva anti-decomisión <strong>{settings.clawbackReservePercent}%</strong>.
          </p>
        </div>
        <div className="row-wrap">
          <input
            ref={backupFileRef}
            id="partner-restore-file-input"
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => void handleRestoreJsonFile(e)}
          />
          <button
            id="partner-backup-json"
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleBackupJson()}
            title="Descarga un archivo JSON con tarifas, expedientes, facturas B2B, colaboradores y ajustes"
          >
            <Download size={15} />
            Backup JSON
          </button>
          <button
            id="partner-restore-json"
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => backupFileRef.current?.click()}
            title="Restaura una copia de seguridad completa desde JSON"
          >
            <Upload size={15} />
            Restaurar JSON
          </button>
          <button
            id="partner-settings-toggle"
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setDraftSettings(settings);
              setShowSettings((v) => !v);
            }}
          >
            <Settings2 size={16} />
            Configurar acuerdo
          </button>
          <button
            id="partner-export-csv"
            type="button"
            className="btn btn-emerald"
            onClick={handleExportSettlement}
          >
            <Download size={16} />
            Exportar liquidación
          </button>
        </div>
      </div>

      {/* KPIs financieros */}
      <div className="grid-4" style={{ marginBottom: 22 }}>
        <div className="card">
          <div className="kpi-label">Comisión bruta cartera</div>
          <div className="kpi-value">{metrics.grossTotal.toFixed(0)} €</div>
          <div className="kpi-sub">{expedientes.length} expedientes totales</div>
        </div>
        <div className="card">
          <div className="kpi-label">Tu comisión neta ({settings.partnerSplitPercent}%)</div>
          <div className="kpi-value text-emerald">{metrics.myNetTotal.toFixed(2)} €</div>
          <div className="kpi-sub">Liquidado cobrado: {metrics.liquidatedNet.toFixed(2)} €</div>
        </div>
        <div className="card">
          <div className="kpi-label">Reserva anti-decomisión</div>
          <div className="kpi-value text-terracotta">{metrics.reserveEur.toFixed(2)} €</div>
          <div className="kpi-sub">Colchón {settings.clawbackReservePercent}% ventana clawback</div>
        </div>
        <div className="card">
          <div className="kpi-label">Ahorro clientes / Tarifas</div>
          <div className="kpi-value">{metrics.annualSavingsDelivered.toFixed(0)} €</div>
          <div className="kpi-sub">{tariffs.length} tarifas activas en comparador</div>
        </div>
      </div>

      {/* Configurador del acuerdo partner */}
      {showSettings && (
        <form className="card stack-md" style={{ marginBottom: 22 }} onSubmit={handleSaveSettings}>
          <h3>Parámetros del acuerdo comercial y web</h3>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="set-partner-name">Nombre del partner / asesoría</label>
              <input
                id="set-partner-name"
                className="input"
                value={draftSettings.partnerName}
                onChange={(e) => setDraftSettings({ ...draftSettings, partnerName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-split">Tu % de comisión</label>
              <input
                id="set-split"
                type="number"
                min={10}
                max={100}
                className="input tabular"
                value={draftSettings.partnerSplitPercent}
                onChange={(e) => setDraftSettings({ ...draftSettings, partnerSplitPercent: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-clawback">Reserva anti-decomisión (%)</label>
              <input
                id="set-clawback"
                type="number"
                min={0}
                max={40}
                className="input tabular"
                value={draftSettings.clawbackReservePercent}
                onChange={(e) => setDraftSettings({ ...draftSettings, clawbackReservePercent: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-honesty">Umbral honestidad (€/año)</label>
              <input
                id="set-honesty"
                type="number"
                min={0}
                max={300}
                className="input tabular"
                value={draftSettings.honestyThresholdEurYear}
                onChange={(e) => setDraftSettings({ ...draftSettings, honestyThresholdEurYear: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="set-wa">WhatsApp recepción facturas</label>
              <input
                id="set-wa"
                className="input mono"
                value={draftSettings.whatsappNumber}
                onChange={(e) => setDraftSettings({ ...draftSettings, whatsappNumber: e.target.value })}
              />
            </div>
          </div>
          <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowSettings(false)}>Cancelar</button>
            <button id="set-save-btn" type="submit" className="btn btn-primary">
              <Save size={16} />
              Guardar parámetros
            </button>
          </div>
        </form>
      )}

      {/* Sub-pestañas operativas */}
      <div className="tabs-bar" role="tablist">
        <button
          id="partner-tab-cartera"
          type="button"
          className={`tab-btn ${subTab === 'cartera' ? 'active' : ''}`}
          onClick={() => setSubTab('cartera')}
        >
          <CalendarClock size={16} />
          Cartera y Radar Mes 11 ({expedientes.length})
        </button>
        <button
          id="partner-tab-conciliador"
          type="button"
          className={`tab-btn ${subTab === 'conciliador' ? 'active' : ''}`}
          onClick={() => setSubTab('conciliador')}
        >
          <FileSpreadsheet size={16} />
          Conciliador CSV Partner
        </button>
        <button
          id="partner-tab-catalogo"
          type="button"
          className={`tab-btn ${subTab === 'catalogo' ? 'active' : ''}`}
          onClick={() => setSubTab('catalogo')}
        >
          <Database size={16} />
          Editor de Tarifas ({tariffs.length})
        </button>
      </div>

      {/* SUB-TAB 1: CARTERA Y RADAR MES 11 */}
      {subTab === 'cartera' && (
        <div className="stack-lg">
          {/* Radar Guardián de Renovaciones */}
          {radarExpedientes.length > 0 && (
            <div className="card-stone stack-sm">
              <div className="row-between">
                <div>
                  <h3>Radar Guardián de Renovaciones (Mes 11 / Fin Promo)</h3>
                  <p className="text-muted">Convierte cada alta en renta anual avisando antes de que suba la tarifa.</p>
                </div>
                <span className="tag tag-emerald">{radarExpedientes.length} contrato(s) vigilados</span>
              </div>
              <div className="grid-3">
                {radarExpedientes.slice(0, 3).map((e) => (
                  <div key={e.id} className="card stack-sm" style={{ padding: 14 }}>
                    <div className="row-between">
                      <span className="fw-bold" style={{ fontSize: '0.88rem' }}>{e.clientName}</span>
                      <span className="mono text-muted" style={{ fontSize: '0.75rem' }}>{e.renewalAlertDate || 'Mes 11'}</span>
                    </div>
                    <div className="text-muted" style={{ fontSize: '0.8rem' }}>{e.targetProvider} · {e.supplyType.toUpperCase()}</div>
                    <a
                      href={buildWhatsAppLink(
                        `Hola ${e.clientName}, te escribimos desde ${BRAND_CONFIG.name}. Se acerca la revisión anual de tu contrato con ${e.targetProvider} (${e.cupsOrLine}). ¿Revisamos gratis si hay una tarifa mejor para mantener tu ahorro?`,
                        e.contactPhone || settings.whatsappNumber
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-emerald btn-sm"
                    >
                      <MessageCircle size={14} />
                      Avisar renovación
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="row-between">
            <div className="chip-row">
              <button
                type="button"
                className={`chip ${statusFilter === 'TODOS' ? 'active' : ''}`}
                onClick={() => setStatusFilter('TODOS')}
              >
                Todos ({expedientes.length})
              </button>
              {(Object.keys(STATUS_META) as ExpedienteStatus[]).map((st) => {
                const count = expedientes.filter((e) => e.status === st).length;
                if (count === 0 && statusFilter !== st) return null;
                return (
                  <button
                    key={st}
                    type="button"
                    className={`chip ${statusFilter === st ? 'active' : ''}`}
                    onClick={() => setStatusFilter(st)}
                  >
                    {STATUS_META[st].label} ({count})
                  </button>
                );
              })}
            </div>
            <button
              id="partner-new-exp-toggle"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowNewExp((v) => !v)}
            >
              <Plus size={15} />
              Nuevo expediente
            </button>
          </div>

          {showNewExp && (
            <form className="card stack-md" onSubmit={handleCreateManual}>
              <h3>Alta manual de expediente</h3>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="new-exp-name">Cliente / Empresa *</label>
                  <input id="new-exp-name" className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="new-exp-phone">Teléfono</label>
                  <input id="new-exp-phone" className="input" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="new-exp-type">Segmento</label>
                  <select id="new-exp-type" className="select" value={newType} onChange={(e) => setNewType(e.target.value as 'hogar' | 'empresa')}>
                    <option value="hogar">Hogar</option>
                    <option value="empresa">Empresa</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="new-exp-supply">Suministro</label>
                  <select id="new-exp-supply" className="select" value={newSupply} onChange={(e) => setNewSupply(e.target.value as Vertical)}>
                    <option value="luz_20td">Luz 2.0TD</option>
                    <option value="luz_30td">Luz 3.0TD Empresa</option>
                    <option value="gas">Gas</option>
                    <option value="teleco">Telefonía / Fibra</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="new-exp-target">Compañía destino</label>
                  <input id="new-exp-target" className="input" value={newTarget} onChange={(e) => setNewTarget(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="new-exp-gross">Comisión bruta canal (€)</label>
                  <input id="new-exp-gross" type="number" className="input tabular" value={newGross} onChange={(e) => setNewGross(e.target.value)} />
                </div>
              </div>
              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost" onClick={() => setShowNewExp(false)}>Cancelar</button>
                <button id="new-exp-submit" type="submit" className="btn btn-primary">Añadir expediente</button>
              </div>
            </form>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Expediente</th>
                  <th>Cliente / Referido</th>
                  <th>Operación</th>
                  <th>Estado</th>
                  <th>Bruta canal</th>
                  <th>Tu neta</th>
                  <th>Clawback / Guardián</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((exp) => (
                  <tr key={exp.id}>
                    <td>
                      <div className="mono fw-bold">{exp.id}</div>
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>{exp.createdAt.slice(0, 10)}</div>
                    </td>
                    <td>
                      <div className="fw-bold">{exp.clientName}</div>
                      <div className="text-muted">
                        {exp.contactPhone} · CP {exp.postalCode}
                      </div>
                      {exp.collaboratorCode && (
                        <div className="row-wrap" style={{ marginTop: 4, gap: 4 }}>
                          <span className="tag tag-emerald">Ref: {exp.collaboratorCode}</span>
                          <span className="text-muted" style={{ fontSize: '0.74rem' }}>
                            (−{(exp.collaboratorCommissionEur || 0).toFixed(2)} €)
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="fw-bold">{exp.targetProvider}</div>
                      <div className="text-muted" style={{ fontSize: '0.78rem' }}>
                        {exp.supplyType.toUpperCase()} · {exp.cupsOrLine}
                      </div>
                    </td>
                    <td>
                      <select
                        aria-label={`Estado de ${exp.id}`}
                        className="select"
                        style={{ minWidth: 155, padding: '6px 8px', fontSize: '0.82rem' }}
                        value={exp.status}
                        onChange={(e) => void handleStatusChange(exp.id, e.target.value as ExpedienteStatus)}
                      >
                        {(Object.keys(STATUS_META) as ExpedienteStatus[]).map((st) => (
                          <option key={st} value={st}>{STATUS_META[st].label}</option>
                        ))}
                      </select>
                    </td>
                    <td className="tabular">{exp.grossCommissionEur.toFixed(0)} €</td>
                    <td className="tabular fw-bold text-emerald">
                      {exp.myNetCommissionEur.toFixed(2)} €
                      <div className="text-muted" style={{ fontSize: '0.72rem' }}>{exp.partnerSplitPercent}%</div>
                    </td>
                    <td>
                      <div style={{ fontSize: '0.78rem' }} className="stack-sm">
                        <span>Clawback: {exp.clawbackEndDate || `${exp.clawbackMonths}m`}</span>
                        <span className="text-muted">Guardián: {exp.renewalAlertDate || 'Mes 11'}</span>
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Eliminar ${exp.id}`}
                        onClick={() => {
                          void api.deleteExpediente(exp.id).then(() => {
                            onExpedienteDeleted(exp.id);
                            onNotify(`Expediente ${exp.id} eliminado.`);
                          });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: CONCILIADOR CSV */}
      {subTab === 'conciliador' && (
        <div className="stack-lg">
          <div className="card stack-md">
            <div className="row-between">
              <div>
                <h3>Cruzar CSV mensual de liquidación del partner</h3>
                <p className="text-muted" style={{ marginTop: 4 }}>
                  Formato esperado: <span className="mono">CUPS_O_LINEA;PROVEEDOR;IMPORTE_BRUTO;ESTADO</span>.
                  Detectamos pagos exactos, discrepancias de comisión, bajas anticipadas (clawback) y contratos huérfanos.
                </p>
              </div>
              <div className="row-wrap">
                <button
                  id="reconcile-load-sample"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setCsvText(SAMPLE_SETTLEMENT_CSV)}
                >
                  Cargar CSV de ejemplo
                </button>
                <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={14} />
                  Subir archivo .csv
                  <input
                    type="file"
                    accept=".csv,.txt"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        void f.text().then((txt) => setCsvText(txt));
                      }
                    }}
                  />
                </label>
              </div>
            </div>

            <textarea
              id="reconcile-textarea"
              className="textarea mono"
              rows={6}
              placeholder="Pega aquí las filas de liquidación enviadas por tu partner..."
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
            />

            <div className="row-wrap">
              <button
                id="reconcile-run-btn"
                type="button"
                className="btn btn-primary"
                disabled={reconciling}
                onClick={() => void handleRunReconcile()}
              >
                <FileSpreadsheet size={16} />
                {reconciling ? 'Conciliando...' : 'Cruzar liquidación contra cartera'}
              </button>
            </div>
          </div>

          {reconcileReport && (
            <div className="stack-md">
              <div className="grid-4">
                <div className="card">
                  <div className="kpi-label">Exactos</div>
                  <div className="kpi-value text-emerald">{reconcileReport.summary.exactCount}</div>
                </div>
                <div className="card">
                  <div className="kpi-label">Discrepancias</div>
                  <div className="kpi-value" style={{ color: 'var(--amber)' }}>{reconcileReport.summary.discrepancyCount}</div>
                </div>
                <div className="card">
                  <div className="kpi-label">Decomisiones</div>
                  <div className="kpi-value text-terracotta">{reconcileReport.summary.clawbackCount}</div>
                </div>
                <div className="card">
                  <div className="kpi-label">Huérfanos (sin registrar)</div>
                  <div className="kpi-value">{reconcileReport.summary.orphanCount}</div>
                </div>
              </div>

              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>CUPS / Línea</th>
                      <th>Expediente / Cliente</th>
                      <th>Esperado bruto</th>
                      <th>Liquidado partner</th>
                      <th>Diferencia</th>
                      <th>Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconcileReport.items.map((item, idx) => (
                      <tr key={`${item.cupsOrLine}-${idx}`}>
                        <td className="mono">{item.cupsOrLine}</td>
                        <td>
                          {item.matchedExpedienteId ? (
                            <>
                              <span className="fw-bold">{item.clientName}</span>
                              <div className="mono text-muted" style={{ fontSize: '0.75rem' }}>{item.matchedExpedienteId}</div>
                            </>
                          ) : (
                            <span className="text-muted">No encontrado en cartera</span>
                          )}
                        </td>
                        <td className="tabular">{item.expectedGrossEur.toFixed(2)} €</td>
                        <td className="tabular fw-bold">{item.reportedGrossEur.toFixed(2)} €</td>
                        <td className={`tabular fw-bold ${item.diffEur < -1 ? 'text-terracotta' : item.diffEur > 1 ? 'text-emerald' : ''}`}>
                          {item.diffEur > 0 ? '+' : ''}{item.diffEur.toFixed(2)} €
                        </td>
                        <td>
                          <span
                            className={`tag ${
                              item.outcome === 'exacto'
                                ? 'tag-emerald'
                                : item.outcome === 'decomision'
                                  ? 'tag-terracotta'
                                  : item.outcome === 'discrepancia'
                                    ? 'tag-amber'
                                    : 'tag-neutral'
                            }`}
                          >
                            {item.outcome === 'exacto'
                              ? 'Coincide exacto'
                              : item.outcome === 'discrepancia'
                                ? 'Revisar importe'
                                : item.outcome === 'decomision'
                                  ? 'Baja / Clawback'
                                  : 'Huérfano'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <button
                  id="reconcile-apply-btn"
                  type="button"
                  className="btn btn-emerald"
                  onClick={() => void handleApplyReconciliation()}
                >
                  <CheckCircle2 size={16} />
                  Aplicar estados conciliados a la cartera
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: EDITOR DE TARIFAS EN VIVO */}
      {subTab === 'catalogo' && (
        <div className="stack-md">
          <div className="row-between">
            <div className="chip-row">
              {(['TODAS', 'luz_20td', 'luz_30td', 'gas', 'teleco'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`chip ${tariffFilter === v ? 'active' : ''}`}
                  onClick={() => setTariffFilter(v)}
                >
                  {v === 'TODAS' ? 'Todas' : v.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="row-wrap">
              <button
                id="catalog-new-toggle"
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowNewTariff((x) => !x)}
              >
                <Plus size={14} />
                Nueva tarifa
              </button>
              <button
                id="catalog-reset-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  void api.resetTariffs().then((list) => {
                    onTariffsReset(list);
                    onNotify('Catálogo restaurado a las 29 tarifas base.');
                  });
                }}
              >
                <RotateCcw size={14} />
                Restaurar base
              </button>
            </div>
          </div>

          {showNewTariff && (
            <form className="card stack-md" onSubmit={handleCreateTariff}>
              <h3>Añadir oferta personalizada al comparador</h3>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="nt-vertical">Vertical</label>
                  <select id="nt-vertical" className="select" value={ntVertical} onChange={(e) => setNtVertical(e.target.value as Vertical)}>
                    <option value="luz_20td">Luz 2.0TD Hogar</option>
                    <option value="luz_30td">Luz 3.0TD Empresa</option>
                    <option value="gas">Gas RL.2</option>
                    <option value="teleco">Fibra y Móvil</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="nt-provider">Compañía *</label>
                  <input id="nt-provider" className="input" required value={ntProvider} onChange={(e) => setNtProvider(e.target.value)} placeholder="Ej. Niba Energía" />
                </div>
                <div className="field">
                  <label htmlFor="nt-name">Nombre tarifa *</label>
                  <input id="nt-name" className="input" required value={ntName} onChange={(e) => setNtName(e.target.value)} placeholder="Ej. Fija Exclusiva 24h" />
                </div>
                <div className="field">
                  <label htmlFor="nt-price">{ntVertical === 'teleco' ? 'Cuota promo (€/mes)' : 'Precio energía (€/kWh)'}</label>
                  <input id="nt-price" className="input mono" value={ntPrice} onChange={(e) => setNtPrice(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="nt-comm">Comisión bruta canal (€)</label>
                  <input id="nt-comm" type="number" className="input tabular" value={ntComm} onChange={(e) => setNtComm(e.target.value)} />
                </div>
              </div>
              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost" onClick={() => setShowNewTariff(false)}>Cancelar</button>
                <button id="nt-submit-btn" type="submit" className="btn btn-primary">Publicar en comparador</button>
              </div>
            </form>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Vertical</th>
                  <th>Compañía y tarifa</th>
                  <th>Precio ref. editable</th>
                  <th>Comisión bruta (€)</th>
                  <th>Actualizada</th>
                  <th>Guardar</th>
                </tr>
              </thead>
              <tbody>
                {filteredTariffs.map((t) => {
                  const defaultPrice =
                    t.vertical === 'teleco'
                      ? String(t.promoPriceEurMonth)
                      : t.vertical === 'gas'
                        ? String(t.energyEurKwh)
                        : String(t.priceP1);
                  return (
                    <tr key={t.id}>
                      <td><span className="tag tag-neutral">{t.vertical}</span></td>
                      <td>
                        <div className="fw-bold">{t.provider}</div>
                        <div className="text-muted">{t.name}</div>
                      </td>
                      <td>
                        <input
                          aria-label={`Precio de ${t.id}`}
                          className="input mono"
                          style={{ width: 105, padding: '6px 8px' }}
                          value={editingMainPrice[t.id] ?? defaultPrice}
                          onChange={(e) =>
                            setEditingMainPrice((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                        />
                        <span className="text-muted" style={{ marginLeft: 5, fontSize: '0.75rem' }}>
                          {t.vertical === 'teleco' ? '€/m' : '€/kWh'}
                        </span>
                      </td>
                      <td>
                        <input
                          aria-label={`Comisión de ${t.id}`}
                          type="number"
                          className="input tabular"
                          style={{ width: 92, padding: '6px 8px' }}
                          value={editingCommission[t.id] ?? String(t.estimatedChannelCommissionEur)}
                          onChange={(e) =>
                            setEditingCommission((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                        />
                      </td>
                      <td className="mono text-muted" style={{ fontSize: '0.78rem' }}>{t.updatedAt}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleSaveTariffInline(t)}
                        >
                          <Save size={14} />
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
    </div>
  );
};
