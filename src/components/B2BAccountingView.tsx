import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Plus,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import { B2BInvoiceRecord, Expediente } from '../types/domain';

interface B2BAccountingViewProps {
  invoices: B2BInvoiceRecord[];
  partnerSplitPercent?: number;
  activeRefCode?: string | null;
  onAdded: (inv: B2BInvoiceRecord) => void;
  onDeleted: (id: string) => void;
  onExpedienteCreated?: (exp: Expediente) => void;
  onNotify: (msg: string) => void;
}

interface JournalRow {
  entryNo: number;
  period: string;
  pgcAccount: string;
  concept: string;
  provider: string;
  siteName: string;
  cupsOrRef: string;
  debe: number;
  haber: number;
}

export const B2BAccountingView: React.FC<B2BAccountingViewProps> = ({
  invoices,
  partnerSplitPercent = 70,
  activeRefCode,
  onAdded,
  onDeleted,
  onExpedienteCreated,
  onNotify,
}) => {
  const batchFileRef = useRef<HTMLInputElement>(null);
  const [siteFilter, setSiteFilter] = useState('TODAS');
  const [ledgerMode, setLedgerMode] = useState<'resumen' | 'diario'>('resumen');
  const [showForm, setShowForm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchSiteName, setBatchSiteName] = useState('Sede Lote PDF');

  const [siteName, setSiteName] = useState('');
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [supplyType, setSupplyType] = useState<'luz' | 'gas' | 'teleco'>('luz');
  const [provider, setProvider] = useState('');
  const [cupsOrRef, setCupsOrRef] = useState('');
  const [postalCode, setPostalCode] = useState('28004');
  const [totalEur, setTotalEur] = useState('450.00');
  const [consumptionSummary, setConsumptionSummary] = useState('');

  // Optimización rápida de cartera B2B
  const [companyContactName, setCompanyContactName] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [sendingLead, setSendingLead] = useState(false);

  const sites = useMemo(
    () => ['TODAS', ...Array.from(new Set(invoices.map((i) => i.siteName)))],
    [invoices]
  );

  const filtered = useMemo(
    () => (siteFilter === 'TODAS' ? invoices : invoices.filter((i) => i.siteName === siteFilter)),
    [invoices, siteFilter]
  );

  const totals = useMemo(() => {
    const base = filtered.reduce((s, r) => s + r.baseImponible, 0);
    const iee = filtered.reduce((s, r) => s + r.ieeOrSpecialTax, 0);
    const tax = filtered.reduce((s, r) => s + r.taxAmount, 0);
    const total = filtered.reduce((s, r) => s + r.totalEur, 0);
    return { base, iee, tax, total };
  }, [filtered]);

  const alertInvoices = useMemo(
    () => filtered.filter((r) => r.status === 'alerta_sobrecoste'),
    [filtered]
  );

  const journalEntries = useMemo(() => {
    const rows: JournalRow[] = [];
    filtered.forEach((r, idx) => {
      const entryNo = idx + 1;
      const baseAndIee = Number((r.baseImponible + r.ieeOrSpecialTax).toFixed(2));
      const taxAmt = Number(r.taxAmount.toFixed(2));
      const balancedTotal = Number((baseAndIee + taxAmt).toFixed(2));

      rows.push({
        entryNo,
        period: r.period,
        pgcAccount: r.pgcAccount,
        concept: `${r.pgcLabel}${r.ieeOrSpecialTax > 0 ? ' (incl. IEE)' : ''}`,
        provider: r.provider,
        siteName: r.siteName,
        cupsOrRef: r.cupsOrRef,
        debe: baseAndIee,
        haber: 0,
      });

      if (taxAmt > 0) {
        rows.push({
          entryNo,
          period: r.period,
          pgcAccount: '472.0',
          concept: `H.P. ${r.taxName} soportado (${r.taxRatePercent}%)`,
          provider: r.provider,
          siteName: r.siteName,
          cupsOrRef: r.cupsOrRef,
          debe: taxAmt,
          haber: 0,
        });
      }

      rows.push({
        entryNo,
        period: r.period,
        pgcAccount: '410.0',
        concept: `Acreedores por suministros · ${r.provider}`,
        provider: r.provider,
        siteName: r.siteName,
        cupsOrRef: r.cupsOrRef,
        debe: 0,
        haber: balancedTotal,
      });
    });

    const sumDebe = Number(rows.reduce((s, r) => s + r.debe, 0).toFixed(2));
    const sumHaber = Number(rows.reduce((s, r) => s + r.haber, 0).toFixed(2));
    return { rows, sumDebe, sumHaber, balanced: Math.abs(sumDebe - sumHaber) < 0.01 };
  }, [filtered]);

  const bySite = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of invoices) {
      map.set(inv.siteName, (map.get(inv.siteName) || 0) + inv.totalEur);
    }
    const maxVal = Math.max(1, ...Array.from(map.values()));
    return Array.from(map.entries())
      .map(([name, sum]) => ({ name, sum, pct: Math.round((sum / maxVal) * 100) }))
      .sort((a, b) => b.sum - a.sum);
  }, [invoices]);

  const handleBatchUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setBatchBusy(true);
    let processed = 0;
    let alertsFound = 0;
    try {
      for (const file of files) {
        const parsed = await api.parsePdfInvoice(file);
        const inp = parsed.input;
        const taxInfo = resolvePostalTaxInfo(inp.postalCode);
        const isGas = inp.supplyType === 'gas';
        const isTel = inp.supplyType === 'teleco';
        const rate = isTel
          ? taxInfo.telecomTaxRate
          : isGas
            ? taxInfo.gasTaxRate
            : taxInfo.businessElectricityTaxRate;

        const total = Math.max(1, Number(inp.currentTotalEurPeriod || 0));
        const baseAndIee = total / (1 + rate);
        const iee = !isGas && !isTel ? baseAndIee * (taxInfo.ieeRate / (1 + taxInfo.ieeRate)) : 0;
        const base = baseAndIee - iee;
        const taxAmount = total - baseAndIee;
        const hasAlert = (inp.vampireMonthlyEur || 0) > 0 || (inp.reactivePenaltyEur || 0) > 0;
        if (hasAlert) alertsFound += 1;

        const created = await api.createB2BInvoice({
          period: new Date().toISOString().slice(0, 7),
          siteName: batchSiteName.trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Sede Lote PDF',
          supplyType: isGas ? 'gas' : isTel ? 'teleco' : 'luz',
          pgcAccount: isGas ? '628.1' : isTel ? '629.4' : '628.0',
          pgcLabel: isGas
            ? 'Gas natural / calefacción'
            : isTel
              ? 'Telecomunicaciones e Internet'
              : 'Suministro eléctrico',
          provider: inp.provider || 'Detectado en PDF',
          cupsOrRef: inp.cups || file.name.slice(0, 32),
          postalCode: taxInfo.postalCode,
          taxName: taxInfo.taxName,
          taxRatePercent: Math.round(rate * 100),
          baseImponible: Number(base.toFixed(2)),
          ieeOrSpecialTax: Number(iee.toFixed(2)),
          taxAmount: Number(taxAmount.toFixed(2)),
          totalEur: Number(total.toFixed(2)),
          consumptionSummary: isTel
            ? `${inp.currentFiberMbps || 600} Mb · ${inp.currentMobileLines || 1} línea(s)`
            : isGas
              ? `${inp.gasKwhPeriod || 600} kWh · ${inp.gasToll || 'RL.2'}`
              : `${(inp.kwhP1 || 0) + (inp.kwhP2 || 0) + (inp.kwhP3 || 0)} kWh · ${inp.powerP1Kw || 15} kW`,
          status: hasAlert ? 'alerta_sobrecoste' : 'verificada',
        });
        onAdded(created);
        processed += 1;
      }
      onNotify(
        `Lote completado: ${processed} factura(s) pre-contabilizadas${alertsFound > 0 ? ` (${alertsFound} con alerta de sobrecoste)` : ''}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error procesando el lote de facturas');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const taxInfo = resolvePostalTaxInfo(postalCode);
    const rate =
      supplyType === 'teleco'
        ? taxInfo.telecomTaxRate
        : supplyType === 'gas'
          ? taxInfo.gasTaxRate
          : taxInfo.businessElectricityTaxRate;

    const totalNum = Math.max(1, Number.parseFloat(totalEur.replace(',', '.')) || 0);
    const baseAndIee = totalNum / (1 + rate);
    const iee = supplyType === 'luz' ? baseAndIee * (taxInfo.ieeRate / (1 + taxInfo.ieeRate)) : 0;
    const base = baseAndIee - iee;
    const taxAmount = totalNum - baseAndIee;

    try {
      const created = await api.createB2BInvoice({
        period,
        siteName: siteName.trim() || 'Sede Principal',
        supplyType,
        pgcAccount: supplyType === 'gas' ? '628.1' : supplyType === 'teleco' ? '629.4' : '628.0',
        pgcLabel:
          supplyType === 'gas'
            ? 'Gas natural / calefacción'
            : supplyType === 'teleco'
              ? 'Telecomunicaciones e Internet'
              : 'Suministro eléctrico',
        provider: provider.trim() || 'Proveedor',
        cupsOrRef: cupsOrRef.trim() || 'ES00...',
        postalCode: taxInfo.postalCode,
        taxName: taxInfo.taxName,
        taxRatePercent: Math.round(rate * 100),
        baseImponible: Number(base.toFixed(2)),
        ieeOrSpecialTax: Number(iee.toFixed(2)),
        taxAmount: Number(taxAmount.toFixed(2)),
        totalEur: Number(totalNum.toFixed(2)),
        consumptionSummary: consumptionSummary.trim() || 'Resumen pendiente',
        status: 'verificada',
      });
      onAdded(created);
      onNotify('Factura clasificada y contabilizada.');
      setShowForm(false);
      setSiteName('');
      setProvider('');
      setCupsOrRef('');
      setConsumptionSummary('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error creando asiento B2B');
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Periodo',
      'Sede / Centro de Coste',
      'Cuenta PGC',
      'Concepto',
      'Proveedor',
      'CUPS / Referencia',
      'CP',
      'Impuesto',
      'Tipo %',
      'Base Imponible EUR',
      'IEE / Especial EUR',
      'Cuota Impuesto EUR',
      'Total EUR',
      'Estado',
    ];
    const rows = filtered.map((r) => [
      r.period,
      `"${r.siteName.replace(/"/g, '""')}"`,
      r.pgcAccount,
      `"${r.pgcLabel}"`,
      `"${r.provider.replace(/"/g, '""')}"`,
      r.cupsOrRef,
      r.postalCode,
      r.taxName,
      r.taxRatePercent,
      r.baseImponible.toFixed(2).replace('.', ','),
      r.ieeOrSpecialTax.toFixed(2).replace('.', ','),
      r.taxAmount.toFixed(2).replace('.', ','),
      r.totalEur.toFixed(2).replace('.', ','),
      r.status,
    ]);
    // BOM UTF-8 y punto y coma para apertura directa perfecta en Excel España / ERPs
    const csv = '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `precontabilizacion_suministros_${siteFilter === 'TODAS' ? 'todas_sedes' : siteFilter.replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Archivo CSV contable (formato Excel España / PGC) descargado.');
  };

  const handleExportJournalCsv = () => {
    const headers = [
      'Asiento',
      'Periodo',
      'Cuenta_PGC',
      'Concepto_Contable',
      'Proveedor',
      'Sede',
      'CUPS_Ref',
      'Debe_EUR',
      'Haber_EUR',
    ];
    const rows = journalEntries.rows.map((r) => [
      r.entryNo,
      r.period,
      r.pgcAccount,
      `"${r.concept.replace(/"/g, '""')}"`,
      `"${r.provider.replace(/"/g, '""')}"`,
      `"${r.siteName.replace(/"/g, '""')}"`,
      r.cupsOrRef,
      r.debe.toFixed(2).replace('.', ','),
      r.haber.toFixed(2).replace('.', ','),
    ]);
    const csv = '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `libro_diario_pgc_suministros_${siteFilter === 'TODAS' ? 'todas_sedes' : siteFilter.replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Libro Diario ERP (A3/Contasol/Sage · Partida Doble PGC) descargado.');
  };

  const handleCreatePortfolioLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyContactName.trim() || !companyPhone.trim()) {
      onNotify('Introduce nombre de empresa/contacto y teléfono.');
      return;
    }
    const targetList = alertInvoices.length > 0 ? alertInvoices : filtered;
    if (targetList.length === 0) return;
    const primary = targetList[0];
    setSendingLead(true);
    try {
      const created = await api.createExpediente({
        clientName: companyContactName.trim(),
        clientType: 'empresa',
        contactPhone: companyPhone.trim(),
        postalCode: primary.postalCode || '28004',
        supplyType: primary.supplyType === 'gas' ? 'gas' : primary.supplyType === 'teleco' ? 'teleco' : 'luz_30td',
        cupsOrLine: `${targetList.length} suministro(s) · ${primary.cupsOrRef}`,
        currentProvider: primary.provider,
        targetProvider: 'Estudio multi-sede 3.0TD',
        targetTariffName: `Optimización cartera (${alertInvoices.length} alerta/s)`,
        estimatedAnnualSavingEur: Math.round(targetList.reduce((s, r) => s + r.totalEur, 0) * 12 * 0.16),
        status: 'lead',
        grossCommissionEur: Math.min(2400, 450 * Math.max(1, targetList.length)),
        partnerSplitPercent,
        clawbackMonths: 12,
        rgpdAuditConsent: true,
        rgpdGuardianConsent: true,
        rgpdCommsConsent: false,
        sourceChannel: 'b2b_portal',
        collaboratorCode: activeRefCode || undefined,
        notes: `Derivado desde Pre-Contabilización B2B (${targetList.map((r) => r.siteName).slice(0, 3).join(', ')}).`,
      });
      onExpedienteCreated?.(created);
      onNotify(`Solicitud multi-sede ${created.id} registrada en el Panel Partner.`);
      setCompanyContactName('');
      setCompanyPhone('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error registrando solicitud B2B');
    } finally {
      setSendingLead(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteB2BInvoice(id);
      onDeleted(id);
      onNotify('Registro contable eliminado.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error eliminando factura');
    }
  };

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <span className="section-eyebrow">Ventaja exclusiva B2B · Pymes, HORECA y Fincas</span>
          <h1>Suministros Pre-Contabilizados</h1>
          <p className="section-lead">
            Agrupamos tus facturas de luz, gas y telefonía por sede, desglosamos base imponible, IEE e IVA/IGIC/IPSI y
            generamos asientos de partida doble PGC (<span className="mono">628 / 629 · 472 · 410</span>).{' '}
            <strong>Gratis para empresas que intermedien sus contratos con nosotros.</strong>
          </p>
        </div>
        <div className="row-wrap">
          <input
            ref={batchFileRef}
            id="b2b-batch-file-input"
            type="file"
            accept=".pdf,image/*"
            multiple
            hidden
            onChange={(e) => void handleBatchUpload(e)}
          />
          <button
            id="b2b-batch-upload-btn"
            type="button"
            className="btn btn-primary"
            disabled={batchBusy}
            onClick={() => batchFileRef.current?.click()}
            title="Sube varias facturas PDF a la vez para clasificarlas automáticamente"
          >
            <FileUp size={16} />
            {batchBusy ? 'Procesando lote...' : 'Subir lote PDFs'}
          </button>
          <button
            id="b2b-add-toggle"
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowForm((v) => !v)}
          >
            <Plus size={16} />
            Añadir manual
          </button>
          <button
            id="b2b-export-csv"
            type="button"
            className="btn btn-emerald"
            onClick={handleExportCsv}
          >
            <Download size={16} />
            CSV Excel PGC
          </button>
          <button
            id="b2b-export-journal-csv"
            type="button"
            className="btn btn-ghost"
            onClick={handleExportJournalCsv}
          >
            <FileSpreadsheet size={16} />
            Exportar Diario ERP
          </button>
        </div>
      </div>

      {/* Nombre de sede por defecto para subida en lote */}
      <div className="card-stone row-between" style={{ padding: '12px 16px', marginBottom: 18 }}>
        <span className="text-secondary" style={{ fontSize: '0.84rem' }}>
          Etiqueta de sede para las facturas que subas en lote PDF (opcional):
        </span>
        <input
          id="b2b-batch-site-name"
          className="input"
          style={{ maxWidth: 260, padding: '7px 10px' }}
          value={batchSiteName}
          onChange={(e) => setBatchSiteName(e.target.value)}
          placeholder="Ej. Local Centro Madrid"
        />
      </div>

      {/* KPIs */}
      <div className="grid-4" style={{ marginBottom: 22 }}>
        <div className="card">
          <div className="kpi-label">Base imponible acumulada</div>
          <div className="kpi-value">{totals.base.toFixed(2)} €</div>
          <div className="kpi-sub">{filtered.length} factura(s) clasificadas</div>
        </div>
        <div className="card">
          <div className="kpi-label">IEE / Impuestos especiales</div>
          <div className="kpi-value">{totals.iee.toFixed(2)} €</div>
          <div className="kpi-sub">Desglose automático luz/gas</div>
        </div>
        <div className="card">
          <div className="kpi-label">Cuota IVA / IGIC / IPSI</div>
          <div className="kpi-value">{totals.tax.toFixed(2)} €</div>
          <div className="kpi-sub">Detectado por código postal</div>
        </div>
        <div className="card">
          <div className="kpi-label">Total facturado</div>
          <div className="kpi-value text-emerald">{totals.total.toFixed(2)} €</div>
          <div className="kpi-sub">Listo para ERP o gestoría</div>
        </div>
      </div>

      {showForm && (
        <form className="card stack-md" style={{ marginBottom: 22 }} onSubmit={handleAdd}>
          <h3>Registrar y clasificar nueva factura de sede</h3>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="b2b-site">Sede / local / comunidad *</label>
              <input id="b2b-site" className="input" required value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="Ej. Cafetería Sol" />
            </div>
            <div className="field">
              <label htmlFor="b2b-period">Periodo contable</label>
              <input id="b2b-period" type="month" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-type">Tipo de suministro</label>
              <select id="b2b-type" className="select" value={supplyType} onChange={(e) => setSupplyType(e.target.value as 'luz' | 'gas' | 'teleco')}>
                <option value="luz">Electricidad (PGC 628.0)</option>
                <option value="gas">Gas natural (PGC 628.1)</option>
                <option value="teleco">Telecomunicaciones (PGC 629.4)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="b2b-cp">Código postal sede</label>
              <input id="b2b-cp" className="input mono" maxLength={5} value={postalCode} onChange={(e) => setPostalCode(e.target.value.replace(/\D/g, '').slice(0, 5))} />
            </div>
            <div className="field">
              <label htmlFor="b2b-provider">Proveedor *</label>
              <input id="b2b-provider" className="input" required value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Ej. Factor Energía" />
            </div>
            <div className="field">
              <label htmlFor="b2b-cups">CUPS / Línea</label>
              <input id="b2b-cups" className="input mono" value={cupsOrRef} onChange={(e) => setCupsOrRef(e.target.value)} placeholder="ES0022..." />
            </div>
            <div className="field">
              <label htmlFor="b2b-total">Importe total (€) *</label>
              <input id="b2b-total" className="input tabular" required value={totalEur} onChange={(e) => setTotalEur(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-summary">Detalle consumo</label>
              <input id="b2b-summary" className="input" value={consumptionSummary} onChange={(e) => setConsumptionSummary(e.target.value)} placeholder="Ej. 2.100 kWh · 20 kW" />
            </div>
          </div>
          <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancelar</button>
            <button id="b2b-submit-btn" type="submit" className="btn btn-primary">Guardar asiento</button>
          </div>
        </form>
      )}

      {/* Desglose por sede */}
      <div className="grid-2" style={{ marginBottom: 22 }}>
        <div className="card stack-md">
          <div className="row-wrap">
            <Building2 size={18} className="text-emerald" />
            <h3>Gasto consolidado por sede / activo</h3>
          </div>
          <div className="stack-sm">
            {bySite.map((s) => (
              <div key={s.name}>
                <div className="row-between" style={{ fontSize: '0.88rem' }}>
                  <span className="fw-bold">{s.name}</span>
                  <span className="tabular">{s.sum.toFixed(2)} €</span>
                </div>
                <div className="meter-track">
                  <div className="meter-fill" style={{ width: `${s.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card-stone stack-sm" style={{ justifyContent: 'center' }}>
          <div className="row-wrap">
            <FileSpreadsheet size={20} className="text-emerald" />
            <h3>Modelo comercial frente a SaaS tradicionales</h3>
          </div>
          <p className="text-secondary">
            Las plataformas externas de gestión de suministros cobran cuotas mensuales fijas por no intermediar
            contratos. Gracias a nuestra alianza con el backoffice contable, bonificamos el <strong>100% de la
            pre-contabilización</strong> a las empresas que optimicen sus suministros con nosotros.
          </p>
        </div>
      </div>

      {/* Derivación rápida de cartera B2B con alertas o multi-sede */}
      {filtered.length > 0 && (
        <form
          className={`finding-row ${alertInvoices.length > 0 ? 'warning' : 'ok'}`}
          style={{ marginBottom: 20, alignItems: 'center', flexWrap: 'wrap' }}
          onSubmit={(e) => void handleCreatePortfolioLead(e)}
        >
          <div style={{ flex: 1, minWidth: 240 }}>
            <div className="row-wrap" style={{ gap: 7 }}>
              {alertInvoices.length > 0 ? (
                <AlertTriangle size={17} className="text-terracotta" />
              ) : (
                <CheckCircle2 size={17} className="text-emerald" />
              )}
              <strong>
                {alertInvoices.length > 0
                  ? `${alertInvoices.length} factura(s) con alerta de sobrecoste detectadas`
                  : `Optimizar cartera pre-contabilizada (${filtered.length} suministro/s)`}
              </strong>
            </div>
            <p className="text-secondary" style={{ fontSize: '0.84rem', marginTop: 3 }}>
              Deriva estos suministros en 1 clic a estudio multi-sede 3.0TD sin coste de gestión.
            </p>
          </div>
          <div className="row-wrap" style={{ gap: 8 }}>
            <input
              id="b2b-lead-name"
              className="input"
              style={{ width: 175, padding: '8px 10px' }}
              placeholder="Empresa / contacto"
              value={companyContactName}
              onChange={(e) => setCompanyContactName(e.target.value)}
            />
            <input
              id="b2b-lead-phone"
              className="input"
              style={{ width: 145, padding: '8px 10px' }}
              placeholder="Teléfono"
              value={companyPhone}
              onChange={(e) => setCompanyPhone(e.target.value)}
            />
            <button
              id="b2b-create-portfolio-lead"
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={sendingLead}
            >
              {sendingLead ? 'Enviando...' : 'Solicitar optimización'}
            </button>
          </div>
        </form>
      )}

      {/* Filtros de sede + Selector de vista (Resumen vs Libro Diario PGC) */}
      <div className="row-between" style={{ marginBottom: 14 }}>
        <div className="chip-row">
          {sites.map((s) => (
            <button
              key={s}
              type="button"
              className={`chip ${siteFilter === s ? 'active' : ''}`}
              onClick={() => setSiteFilter(s)}
            >
              {s === 'TODAS' ? 'Todas las sedes' : s}
            </button>
          ))}
        </div>
        <div className="chip-row">
          <button
            id="b2b-mode-resumen"
            type="button"
            className={`chip ${ledgerMode === 'resumen' ? 'active' : ''}`}
            onClick={() => setLedgerMode('resumen')}
          >
            Resumen por sedes
          </button>
          <button
            id="b2b-mode-diario"
            type="button"
            className={`chip ${ledgerMode === 'diario' ? 'active' : ''}`}
            onClick={() => setLedgerMode('diario')}
          >
            Libro Diario PGC (Partida Doble)
          </button>
        </div>
      </div>

      {ledgerMode === 'resumen' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Periodo</th>
                <th>Sede / Proveedor</th>
                <th>PGC</th>
                <th>Base</th>
                <th>IEE</th>
                <th>Impuesto</th>
                <th>Total</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.period}</td>
                  <td>
                    <div className="fw-bold">{r.siteName}</div>
                    <div className="text-muted">
                      {r.provider} · <span className="mono">{r.cupsOrRef}</span>
                    </div>
                  </td>
                  <td>
                    <span className="mono fw-bold">{r.pgcAccount}</span>
                    <div className="text-muted" style={{ fontSize: '0.75rem' }}>{r.pgcLabel}</div>
                  </td>
                  <td className="tabular">{r.baseImponible.toFixed(2)} €</td>
                  <td className="tabular">{r.ieeOrSpecialTax.toFixed(2)} €</td>
                  <td className="tabular">
                    {r.taxAmount.toFixed(2)} €
                    <div className="text-muted" style={{ fontSize: '0.72rem' }}>{r.taxName} {r.taxRatePercent}%</div>
                  </td>
                  <td className="tabular fw-bold">{r.totalEur.toFixed(2)} €</td>
                  <td>
                    <span
                      className={`tag ${
                        r.status === 'alerta_sobrecoste'
                          ? 'tag-terracotta'
                          : r.status === 'optimizada'
                            ? 'tag-emerald'
                            : 'tag-neutral'
                      }`}
                    >
                      {r.status === 'alerta_sobrecoste'
                        ? 'Alerta sobrecoste'
                        : r.status === 'optimizada'
                          ? 'Optimizada'
                          : 'Verificada'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Eliminar ${r.id}`}
                      onClick={() => void handleDelete(r.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="stack-sm">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Asiento</th>
                  <th>Periodo</th>
                  <th>Cuenta PGC</th>
                  <th>Concepto contable</th>
                  <th>Sede / Proveedor</th>
                  <th style={{ textAlign: 'right' }}>Debe (€)</th>
                  <th style={{ textAlign: 'right' }}>Haber (€)</th>
                </tr>
              </thead>
              <tbody>
                {journalEntries.rows.map((row, i) => (
                  <tr key={`${row.entryNo}-${row.pgcAccount}-${i}`}>
                    <td className="mono fw-bold">#{String(row.entryNo).padStart(3, '0')}</td>
                    <td className="mono">{row.period}</td>
                    <td><span className="tag tag-neutral mono">{row.pgcAccount}</span></td>
                    <td>{row.concept}</td>
                    <td>
                      <div className="fw-bold" style={{ fontSize: '0.84rem' }}>{row.siteName}</div>
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>{row.provider}</div>
                    </td>
                    <td className="tabular" style={{ textAlign: 'right' }}>
                      {row.debe > 0 ? `${row.debe.toFixed(2)} €` : '—'}
                    </td>
                    <td className="tabular" style={{ textAlign: 'right' }}>
                      {row.haber > 0 ? `${row.haber.toFixed(2)} €` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: 'var(--bg-stone)', fontWeight: 700 }}>
                  <td colSpan={5}>
                    Cuadre Diario:{' '}
                    <span className={journalEntries.balanced ? 'text-emerald' : 'text-terracotta'}>
                      {journalEntries.balanced ? 'Debe = Haber (Asiento cuadrado al céntimo)' : 'Revisar diferencia'}
                    </span>
                  </td>
                  <td className="tabular" style={{ textAlign: 'right' }}>{journalEntries.sumDebe.toFixed(2)} €</td>
                  <td className="tabular" style={{ textAlign: 'right' }}>{journalEntries.sumHaber.toFixed(2)} €</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
