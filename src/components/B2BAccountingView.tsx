import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { BRAND_CONFIG } from '../config/brand';
import { api } from '../lib/api';
import { buildSafeCsv } from '../lib/csvSafe';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import { AuthSessionResponse, B2BInvoiceRecord, Expediente } from '../types/domain';
import { PrivateAccessGate } from './PrivateAccessGate';

interface B2BAccountingViewProps {
  invoices: B2BInvoiceRecord[];
  partnerSplitPercent?: number;
  activeRefCode?: string | null;
  session: AuthSessionResponse | null;
  onAuthenticated: (nextSession: AuthSessionResponse) => void;
  onAdded: (inv: B2BInvoiceRecord) => void;
  onUpdated: (inv: B2BInvoiceRecord) => void;
  onDeleted: (id: string) => void;
  onExpedienteCreated?: (exp: Expediente) => void;
  onNotify: (msg: string) => void;
}

interface JournalRow {
  entryNo: number;
  period: string;
  invoiceNumber: string;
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
  session,
  onAuthenticated,
  onAdded,
  onUpdated,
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

  // Formulario contable exacto (borrador con verificación humana posterior)
  const [siteName, setSiteName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [issuerNif, setIssuerNif] = useState('');
  const [supplyType, setSupplyType] = useState<'luz' | 'gas' | 'teleco'>('luz');
  const [provider, setProvider] = useState('');
  const [cupsOrRef, setCupsOrRef] = useState('');
  const [postalCode, setPostalCode] = useState('28004');
  const [baseImponibleStr, setBaseImponibleStr] = useState('353.83');
  const [ieeStr, setIeeStr] = useState('18.09');
  const [taxAmountStr, setTaxAmountStr] = useState('78.08');
  const [totalEurStr, setTotalEurStr] = useState('450.00');
  const [deductibleVatPercent, setDeductibleVatPercent] = useState(100);
  const [isCreditNote, setIsCreditNote] = useState(false);
  const [consumptionSummary, setConsumptionSummary] = useState('');

  // Solicitud de estudio multi-sede con consentimiento granular desmarcado
  const [companyContactName, setCompanyContactName] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [leadConsentAudit, setLeadConsentAudit] = useState(false);
  const [leadConsentGuardian, setLeadConsentGuardian] = useState(false);
  const [leadConsentComms, setLeadConsentComms] = useState(false);
  const [sendingLead, setSendingLead] = useState(false);

  const isAuthenticated = Boolean(session?.authenticated && session.user);
  const isStaff = Boolean(
    session?.authenticated &&
      session.user &&
      (session.user.role === 'partner' || session.user.role === 'admin')
  );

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

  const draftCount = useMemo(() => filtered.filter((r) => r.status === 'borrador').length, [filtered]);
  const alertInvoices = useMemo(
    () => filtered.filter((r) => r.status === 'alerta_sobrecoste'),
    [filtered]
  );

  const journalEntries = useMemo(() => {
    const rows: JournalRow[] = [];
    filtered.forEach((r, idx) => {
      const entryNo = idx + 1;
      const dedPct = Math.max(0, Math.min(100, r.deductibleVatPercent ?? 100)) / 100;
      const deductibleTax = Number((r.taxAmount * dedPct).toFixed(2));
      const nonDeductibleTax = Number((r.taxAmount - deductibleTax).toFixed(2));
      const expenseAmount = Number((r.baseImponible + r.ieeOrSpecialTax + nonDeductibleTax).toFixed(2));
      const totalAmt = Number((expenseAmount + deductibleTax).toFixed(2));
      const invNum = r.invoiceNumber || r.id;

      // Abonos / rectificativas invierten Debe y Haber para mantener partida doble estricta
      const isCredit = r.isCreditNote || totalAmt < 0;
      const absExpense = Math.abs(expenseAmount);
      const absDedTax = Math.abs(deductibleTax);
      const absTotal = Math.abs(totalAmt);

      rows.push({
        entryNo,
        period: r.period,
        invoiceNumber: invNum,
        pgcAccount: r.pgcAccount,
        concept: `${isCredit ? '[ABONO] ' : ''}${r.pgcLabel}${r.ieeOrSpecialTax !== 0 ? ' (incl. IEE)' : ''}${nonDeductibleTax !== 0 ? ' + cuota no deducible' : ''}`,
        provider: r.provider,
        siteName: r.siteName,
        cupsOrRef: r.cupsOrRef,
        debe: isCredit ? 0 : absExpense,
        haber: isCredit ? absExpense : 0,
      });

      if (absDedTax > 0) {
        rows.push({
          entryNo,
          period: r.period,
          invoiceNumber: invNum,
          pgcAccount: '472.0',
          concept: `H.P. ${r.taxName} soportado deducible (${r.taxRatePercent}% · prorrata ${Math.round(dedPct * 100)}%)`,
          provider: r.provider,
          siteName: r.siteName,
          cupsOrRef: r.cupsOrRef,
          debe: isCredit ? 0 : absDedTax,
          haber: isCredit ? absDedTax : 0,
        });
      }

      rows.push({
        entryNo,
        period: r.period,
        invoiceNumber: invNum,
        pgcAccount: '410.0',
        concept: `Acreedores suministros · ${r.provider}${r.issuerNif ? ` (${r.issuerNif})` : ''}`,
        provider: r.provider,
        siteName: r.siteName,
        cupsOrRef: r.cupsOrRef,
        debe: isCredit ? absTotal : 0,
        haber: isCredit ? 0 : absTotal,
      });
    });

    const sumDebe = Number(rows.reduce((s, r) => s + r.debe, 0).toFixed(2));
    const sumHaber = Number(rows.reduce((s, r) => s + r.haber, 0).toFixed(2));
    return { rows, sumDebe, sumHaber, balanced: Math.abs(sumDebe - sumHaber) < 0.02 };
  }, [filtered]);

  const bySite = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of invoices) {
      map.set(inv.siteName, (map.get(inv.siteName) || 0) + inv.totalEur);
    }
    const maxVal = Math.max(1, ...Array.from(map.values()).map((v) => Math.abs(v)));
    return Array.from(map.entries())
      .map(([name, sum]) => ({ name, sum, pct: Math.round((Math.abs(sum) / maxVal) * 100) }))
      .sort((a, b) => b.sum - a.sum);
  }, [invoices]);

  // Puerta de acceso fail-closed: datos contables B2B solo con sesión verificada
  if (!isAuthenticated) {
    return (
      <PrivateAccessGate
        title="Portal Privado de Pre-Contabilización B2B (PGC)"
        description="El libro contable de facturas por sede, NIF emisor, bases imponibles, deducibilidad y exportación ERP contiene información empresarial privada. Inicia sesión verificada para acceder."
        requiredRoles={['client', 'partner', 'admin']}
        session={session}
        onAuthenticated={onAuthenticated}
      />
    );
  }

  const handleRecalculateFromTotal = () => {
    const taxInfo = resolvePostalTaxInfo(postalCode);
    const rate =
      supplyType === 'teleco'
        ? taxInfo.telecomTaxRate
        : supplyType === 'gas'
          ? taxInfo.gasTaxRate
          : taxInfo.businessElectricityTaxRate;
    const totalNum = Number.parseFloat(totalEurStr.replace(',', '.'));
    if (!Number.isFinite(totalNum)) return;
    const signedTotal = isCreditNote ? -Math.abs(totalNum) : Math.abs(totalNum);
    const baseAndIee = signedTotal / (1 + rate);
    const iee = supplyType === 'luz' ? baseAndIee * (taxInfo.ieeRate / (1 + taxInfo.ieeRate)) : 0;
    const base = Number((baseAndIee - iee).toFixed(2));
    const ieeFixed = Number(iee.toFixed(2));
    const taxFixed = Number((signedTotal - base - ieeFixed).toFixed(2));
    setBaseImponibleStr(base.toFixed(2));
    setIeeStr(ieeFixed.toFixed(2));
    setTaxAmountStr(taxFixed.toFixed(2));
    setTotalEurStr(signedTotal.toFixed(2));
  };

  const handleBatchUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setBatchBusy(true);
    let processed = 0;
    let skipped = 0;
    try {
      for (const file of files) {
        const parsed = await api.parsePdfInvoice(file);
        const inp = parsed.input;
        if (parsed.isScannedPdf || !Number.isFinite(inp.currentTotalEurPeriod) || inp.currentTotalEurPeriod === 0) {
          skipped += 1;
          continue;
        }
        const taxInfo = resolvePostalTaxInfo(inp.postalCode);
        const isGas = inp.supplyType === 'gas';
        const isTel = inp.supplyType === 'teleco';
        const rate = isTel
          ? taxInfo.telecomTaxRate
          : isGas
            ? taxInfo.gasTaxRate
            : taxInfo.businessElectricityTaxRate;

        const total = Number(inp.currentTotalEurPeriod);
        const baseAndIee = total / (1 + rate);
        const iee = !isGas && !isTel ? Number((baseAndIee * (taxInfo.ieeRate / (1 + taxInfo.ieeRate))).toFixed(2)) : 0;
        const base = Number((baseAndIee - iee).toFixed(2));
        const taxAmount = Number((total - base - iee).toFixed(2));
        const invDate = inp.invoiceDate;

        // Importar SIEMPRE como BORRADOR hasta cotejo humano con el PDF original
        const created = await api.createB2BInvoice({
          period: invDate ? invDate.slice(0, 7) : new Date().toISOString().slice(0, 7),
          invoiceNumber: inp.invoiceNumber,
          invoiceDate: invDate,
          siteName: batchSiteName.trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Sede Lote PDF',
          supplyType: isGas ? 'gas' : isTel ? 'teleco' : 'luz',
          pgcAccount: isGas ? '628.1' : isTel ? '629.4' : '628.0',
          pgcLabel: isGas
            ? 'Gas natural / calefacción'
            : isTel
              ? 'Telecomunicaciones e Internet'
              : 'Suministro eléctrico',
          provider: inp.provider || 'Pendiente de confirmar',
          cupsOrRef: inp.cups || file.name.slice(0, 32),
          postalCode: taxInfo.postalCode,
          taxName: taxInfo.taxName,
          taxRatePercent: Math.round(rate * 100),
          deductibleVatPercent: 100,
          isCreditNote: Boolean(inp.isCreditNote) || total < 0,
          baseImponible: base,
          ieeOrSpecialTax: iee,
          taxAmount,
          totalEur: Number(total.toFixed(2)),
          consumptionSummary: 'Borrador importado desde PDF — verificar base e impuestos exactos',
          status: 'borrador',
        });
        onAdded(created);
        processed += 1;
      }
      onNotify(
        `Importación finalizada: ${processed} borrador(es) creados para revisión humana${skipped > 0 ? ` · ${skipped} PDF(s) omitidos por falta de importe/texto legible` : ''}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error procesando lote PDF');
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

    const base = Number.parseFloat(baseImponibleStr.replace(',', '.'));
    const iee = Number.parseFloat(ieeStr.replace(',', '.')) || 0;
    const taxAmount = Number.parseFloat(taxAmountStr.replace(',', '.'));
    const totalNum = Number.parseFloat(totalEurStr.replace(',', '.'));

    if (![base, iee, taxAmount, totalNum].every(Number.isFinite)) {
      onNotify('Revisa los importes contables (base, IEE, cuota e importe total).');
      return;
    }

    try {
      const created = await api.createB2BInvoice({
        period: invoiceDate.slice(0, 7),
        invoiceNumber: invoiceNumber.trim() || undefined,
        invoiceDate,
        issuerNif: issuerNif.trim().toUpperCase() || undefined,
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
        cupsOrRef: cupsOrRef.trim() || 'Pendiente',
        postalCode: taxInfo.postalCode,
        taxName: taxInfo.taxName,
        taxRatePercent: Math.round(rate * 100),
        deductibleVatPercent,
        isCreditNote: isCreditNote || totalNum < 0,
        baseImponible: Number(base.toFixed(2)),
        ieeOrSpecialTax: Number(iee.toFixed(2)),
        taxAmount: Number(taxAmount.toFixed(2)),
        totalEur: Number(totalNum.toFixed(2)),
        consumptionSummary: consumptionSummary.trim() || 'Pendiente de revisión',
        status: 'borrador',
      });
      onAdded(created);
      onNotify('Factura guardada como BORRADOR pendiente de verificación contable.');
      setShowForm(false);
      setSiteName('');
      setInvoiceNumber('');
      setIssuerNif('');
      setProvider('');
      setCupsOrRef('');
      setConsumptionSummary('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error creando asiento B2B');
    }
  };

  const handleVerifyInvoice = async (id: string) => {
    try {
      const updated = await api.updateB2BInvoice(id, { status: 'verificada' });
      onUpdated(updated);
      onNotify(`Asiento ${id} marcado como VERIFICADO tras revisión humana.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error verificando asiento');
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Periodo',
      'Fecha_Factura',
      'Num_Factura',
      'NIF_Emisor',
      'Sede',
      'Cuenta_PGC',
      'Concepto',
      'Proveedor',
      'CUPS_Ref',
      'CP',
      'Impuesto',
      'Tipo_Pct',
      'Deducible_Pct',
      'Abono',
      'Base_Imponible_EUR',
      'IEE_Especial_EUR',
      'Cuota_Impuesto_EUR',
      'Total_EUR',
      'Estado',
    ];
    const rows = filtered.map((r) => [
      r.period,
      r.invoiceDate || '',
      r.invoiceNumber || '',
      r.issuerNif || '',
      r.siteName,
      r.pgcAccount,
      r.pgcLabel,
      r.provider,
      r.cupsOrRef,
      r.postalCode,
      r.taxName,
      r.taxRatePercent,
      r.deductibleVatPercent ?? 100,
      r.isCreditNote ? 'SI' : 'NO',
      r.baseImponible.toFixed(2).replace('.', ','),
      r.ieeOrSpecialTax.toFixed(2).replace('.', ','),
      r.taxAmount.toFixed(2).replace('.', ','),
      r.totalEur.toFixed(2).replace('.', ','),
      r.status,
    ]);
    const csv = buildSafeCsv(headers, rows, ';');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `precontabilizacion_suministros_${siteFilter === 'TODAS' ? 'todas_sedes' : siteFilter.replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Archivo CSV contable (escapado contra inyección de fórmulas) descargado.');
  };

  const handleExportJournalCsv = () => {
    const headers = [
      'Asiento',
      'Periodo',
      'Num_Factura',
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
      r.invoiceNumber,
      r.pgcAccount,
      r.concept,
      r.provider,
      r.siteName,
      r.cupsOrRef,
      r.debe.toFixed(2).replace('.', ','),
      r.haber.toFixed(2).replace('.', ','),
    ]);
    const csv = buildSafeCsv(headers, rows, ';');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `libro_diario_pgc_${siteFilter === 'TODAS' ? 'todas_sedes' : siteFilter.replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Libro Diario PGC (CSV seguro anti-fórmulas) descargado.');
  };

  const handleCreatePortfolioLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyContactName.trim() || !companyPhone.trim()) {
      onNotify('Introduce nombre de empresa/contacto y teléfono.');
      return;
    }
    if (!leadConsentAudit) {
      onNotify('Marca tu consentimiento RGPD expreso antes de enviar la solicitud.');
      return;
    }
    const targetList = alertInvoices.length > 0 ? alertInvoices : filtered;
    if (targetList.length === 0) return;
    const primary = targetList[0];
    setSendingLead(true);
    try {
      const idemKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const created = await api.createExpediente(
        {
          clientName: companyContactName.trim(),
          clientType: 'empresa',
          contactPhone: companyPhone.trim(),
          postalCode: primary.postalCode || '28004',
          supplyType: primary.supplyType === 'gas' ? 'gas' : primary.supplyType === 'teleco' ? 'teleco' : 'luz_30td',
          cupsOrLine: `${targetList.length} suministro(s) · ${primary.cupsOrRef}`,
          currentProvider: primary.provider,
          targetProvider: 'Estudio multi-sede',
          targetTariffName: `Revisión cartera (${targetList.length} registro/s)`,
          estimatedAnnualSavingEur: 0,
          status: 'lead',
          grossCommissionEur: 0,
          partnerSplitPercent,
          clawbackMonths: 0,
          rgpdAuditConsent: leadConsentAudit,
          rgpdGuardianConsent: leadConsentGuardian,
          rgpdCommsConsent: leadConsentComms,
          consentPolicyVersion: session?.readiness?.activeConsentPolicyVersion || BRAND_CONFIG.consentPolicyVersion,
          sourceChannel: 'b2b_portal',
          collaboratorCode: activeRefCode || undefined,
          notes: `Solicitud desde Pre-Contabilización B2B (${targetList.map((r) => r.siteName).slice(0, 3).join(', ')}).`,
        },
        idemKey
      );
      onExpedienteCreated?.(created);
      onNotify(`Expediente multi-sede registrado (${created.id}).`);
      setCompanyContactName('');
      setCompanyPhone('');
      setLeadConsentAudit(false);
      setLeadConsentGuardian(false);
      setLeadConsentComms(false);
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
          <span className="section-eyebrow">Área Privada B2B · Pre-Contabilización PGC con Revisión Humana</span>
          <h1>Suministros Pre-Contabilizados</h1>
          <p className="section-lead">
            Todas las facturas importadas entran como <strong>borrador</strong> con control de duplicados por hash,
            cuadre aritmético exacto, abonos rectificativos y prorrata de deducibilidad antes de pasar a verificadas.
          </p>
        </div>
        <div className="row-wrap">
          <input
            ref={batchFileRef}
            id="b2b-batch-file-input"
            type="file"
            accept=".pdf"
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
            title="Solo PDFs digitales; el servidor extrae texto en memoria sin guardar el archivo y crea borradores para revisión"
          >
            <FileUp size={16} />
            {batchBusy ? 'Procesando PDFs...' : 'Importar borradores PDF'}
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
          <button id="b2b-export-csv" type="button" className="btn btn-emerald" onClick={handleExportCsv}>
            <Download size={16} />
            CSV PGC seguro
          </button>
          <button id="b2b-export-journal-csv" type="button" className="btn btn-ghost" onClick={handleExportJournalCsv}>
            <FileSpreadsheet size={16} />
            Exportar Diario ERP
          </button>
        </div>
      </div>

      <div className="card-stone row-between" style={{ padding: '12px 16px', marginBottom: 18, gap: 12, flexWrap: 'wrap' }}>
        <span className="text-secondary" style={{ fontSize: '0.84rem' }}>
          Aviso previo: los PDFs subidos se analizan en memoria en el servidor sin guardarse en disco y se registran como{' '}
          <strong>borrador</strong> pendiente de cotejo con la factura original.
        </span>
        <input
          id="b2b-batch-site-name"
          className="input"
          style={{ maxWidth: 260, padding: '7px 10px' }}
          value={batchSiteName}
          onChange={(e) => setBatchSiteName(e.target.value)}
          placeholder="Etiqueta de sede para lote PDF"
        />
      </div>

      {/* KPIs */}
      <div className="grid-4" style={{ marginBottom: 22 }}>
        <div className="card">
          <div className="kpi-label">Base imponible acumulada</div>
          <div className="kpi-value">{totals.base.toFixed(2)} €</div>
          <div className="kpi-sub">{filtered.length} factura(s) · {draftCount} borrador(es)</div>
        </div>
        <div className="card">
          <div className="kpi-label">IEE / Impuestos especiales</div>
          <div className="kpi-value">{totals.iee.toFixed(2)} €</div>
          <div className="kpi-sub">Desglose validado en servidor</div>
        </div>
        <div className="card">
          <div className="kpi-label">Cuota IVA / IGIC / IPSI</div>
          <div className="kpi-value">{totals.tax.toFixed(2)} €</div>
          <div className="kpi-sub">Con soporte de prorrata y abonos</div>
        </div>
        <div className="card">
          <div className="kpi-label">Total facturado</div>
          <div className="kpi-value text-emerald">{totals.total.toFixed(2)} €</div>
          <div className="kpi-sub">Exportación CSV neutralizada</div>
        </div>
      </div>

      {showForm && (
        <form className="card stack-md" style={{ marginBottom: 22 }} onSubmit={handleAdd}>
          <div className="row-between">
            <h3>Registrar factura / abono (entra como borrador)</h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleRecalculateFromTotal}>
              Calcular desglose desde Total
            </button>
          </div>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="b2b-site">Sede / centro de coste *</label>
              <input id="b2b-site" className="input" required value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="Ej. Local Centro" />
            </div>
            <div className="field">
              <label htmlFor="b2b-inv-num">Nº de factura *</label>
              <input id="b2b-inv-num" className="input mono" required value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Ej. F2027-00142" />
            </div>
            <div className="field">
              <label htmlFor="b2b-inv-date">Fecha de factura *</label>
              <input id="b2b-inv-date" type="date" className="input" required value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-issuer-nif">NIF emisor</label>
              <input id="b2b-issuer-nif" className="input mono" value={issuerNif} onChange={(e) => setIssuerNif(e.target.value.toUpperCase())} placeholder="Ej. A81948077" />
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
              <input id="b2b-provider" className="input" required value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Ej. Comercializadora" />
            </div>
            <div className="field">
              <label htmlFor="b2b-cups">CUPS / Línea</label>
              <input id="b2b-cups" className="input mono" value={cupsOrRef} onChange={(e) => setCupsOrRef(e.target.value)} placeholder="ES0022..." />
            </div>
            <div className="field">
              <label htmlFor="b2b-base">Base imponible (€) *</label>
              <input id="b2b-base" className="input tabular" required value={baseImponibleStr} onChange={(e) => setBaseImponibleStr(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-iee">IEE / Imp. especial (€)</label>
              <input id="b2b-iee" className="input tabular" value={ieeStr} onChange={(e) => setIeeStr(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-tax">Cuota IVA/IGIC/IPSI (€) *</label>
              <input id="b2b-tax" className="input tabular" required value={taxAmountStr} onChange={(e) => setTaxAmountStr(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-total">Importe total factura (€) *</label>
              <input id="b2b-total" className="input tabular" required value={totalEurStr} onChange={(e) => setTotalEurStr(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="b2b-deductible">Deducibilidad IVA/IGIC (%)</label>
              <input
                id="b2b-deductible"
                type="number"
                min={0}
                max={100}
                className="input tabular"
                value={deductibleVatPercent}
                onChange={(e) => setDeductibleVatPercent(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
              />
            </div>
            <div className="field">
              <label htmlFor="b2b-summary">Detalle consumo</label>
              <input id="b2b-summary" className="input" value={consumptionSummary} onChange={(e) => setConsumptionSummary(e.target.value)} placeholder="Ej. 2.100 kWh · 20 kW" />
            </div>
          </div>
          <label className="checkbox-line">
            <input type="checkbox" checked={isCreditNote} onChange={(e) => setIsCreditNote(e.target.checked)} />
            <span>Factura rectificativa / abono (importes negativos)</span>
          </label>
          <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancelar</button>
            <button id="b2b-submit-btn" type="submit" className="btn btn-primary">Guardar borrador</button>
          </div>
        </form>
      )}

      {/* Desglose por sede */}
      {bySite.length > 0 && (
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
              <ShieldCheck size={20} className="text-emerald" />
              <h3>Control contable y deduplicación</h3>
            </div>
            <p className="text-secondary" style={{ fontSize: '0.88rem' }}>
              El servidor valida el cuadre exacto <code>Base + IEE + Cuota = Total</code> (tolerancia ±0,03 €) e impide
              duplicados mediante huella SHA-256 por tenant. Las facturas permanecen en <strong>borrador</strong> hasta
              verificación manual.
            </p>
          </div>
        </div>
      )}

      {/* Solicitud de estudio multi-sede con consentimiento granular */}
      {filtered.length > 0 && (
        <form
          className={`finding-row ${alertInvoices.length > 0 ? 'warning' : 'ok'} stack-sm`}
          style={{ marginBottom: 20, flexDirection: 'column', alignItems: 'stretch' }}
          onSubmit={(e) => void handleCreatePortfolioLead(e)}
        >
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="row-wrap" style={{ gap: 7 }}>
                {alertInvoices.length > 0 ? (
                  <AlertTriangle size={17} className="text-terracotta" />
                ) : (
                  <CheckCircle2 size={17} className="text-emerald" />
                )}
                <strong>Solicitar estudio técnico multi-sede ({filtered.length} registro/s)</strong>
              </div>
              <p className="text-secondary" style={{ fontSize: '0.84rem', marginTop: 3 }}>
                Sin prometer ahorros automáticos previos: revisamos tus facturas y enviamos comparativa documentada.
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
                {sendingLead ? 'Enviando...' : 'Solicitar estudio'}
              </button>
            </div>
          </div>
          <div className="row-wrap" style={{ gap: 14, fontSize: '0.8rem' }}>
            <label className="checkbox-line">
              <input type="checkbox" checked={leadConsentAudit} onChange={(e) => setLeadConsentAudit(e.target.checked)} />
              <span>Consiento el tratamiento RGPD ({BRAND_CONFIG.consentPolicyVersion}) para este estudio *</span>
            </label>
            <label className="checkbox-line">
              <input type="checkbox" checked={leadConsentGuardian} onChange={(e) => setLeadConsentGuardian(e.target.checked)} />
              <span>Aviso opcional de renovaciones</span>
            </label>
            <label className="checkbox-line">
              <input type="checkbox" checked={leadConsentComms} onChange={(e) => setLeadConsentComms(e.target.checked)} />
              <span>Comunicaciones informativas (opcional)</span>
            </label>
          </div>
        </form>
      )}

      {/* Filtros de sede + Selector de vista */}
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

      {filtered.length === 0 ? (
        <div className="card text-secondary">
          No hay facturas contables registradas todavía en este tenant. Usa <strong>Añadir manual</strong> o{' '}
          <strong>Importar borradores PDF</strong>.
        </div>
      ) : ledgerMode === 'resumen' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha / Nº</th>
                <th>Sede / Proveedor</th>
                <th>PGC</th>
                <th>Base</th>
                <th>IEE</th>
                <th>Impuesto</th>
                <th>Total</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td className="mono">
                    <div>{r.invoiceDate || r.period}</div>
                    {r.invoiceNumber && <div className="text-muted" style={{ fontSize: '0.74rem' }}>{r.invoiceNumber}</div>}
                  </td>
                  <td>
                    <div className="fw-bold">{r.siteName}</div>
                    <div className="text-muted">
                      {r.provider} {r.issuerNif ? `(${r.issuerNif})` : ''} · <span className="mono">{r.cupsOrRef}</span>
                    </div>
                  </td>
                  <td>
                    <span className="mono fw-bold">{r.pgcAccount}</span>
                    <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                      Ded. {r.deductibleVatPercent ?? 100}%{r.isCreditNote ? ' · Abono' : ''}
                    </div>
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
                          : r.status === 'verificada' || r.status === 'optimizada'
                            ? 'tag-emerald'
                            : 'tag-amber'
                      }`}
                    >
                      {r.status === 'borrador'
                        ? 'Borrador'
                        : r.status === 'alerta_sobrecoste'
                          ? 'Alerta'
                          : r.status === 'optimizada'
                            ? 'Optimizada'
                            : 'Verificada'}
                    </span>
                  </td>
                  <td>
                    <div className="row-wrap" style={{ gap: 4 }}>
                      {isStaff && r.status === 'borrador' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleVerifyInvoice(r.id)}
                        >
                          Verificar
                        </button>
                      )}
                      {isStaff && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Eliminar ${r.id}`}
                          onClick={() => void handleDelete(r.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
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
