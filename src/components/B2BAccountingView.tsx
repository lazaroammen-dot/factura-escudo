import React, { useMemo, useState } from 'react';
import {
  Building2,
  Download,
  FileSpreadsheet,
  Plus,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { resolvePostalTaxInfo } from '../lib/spanishTaxAndGeo';
import { B2BInvoiceRecord } from '../types/domain';

interface B2BAccountingViewProps {
  invoices: B2BInvoiceRecord[];
  onAdded: (inv: B2BInvoiceRecord) => void;
  onDeleted: (id: string) => void;
  onNotify: (msg: string) => void;
}

export const B2BAccountingView: React.FC<B2BAccountingViewProps> = ({
  invoices,
  onAdded,
  onDeleted,
  onNotify,
}) => {
  const [siteFilter, setSiteFilter] = useState('TODAS');
  const [showForm, setShowForm] = useState(false);

  const [siteName, setSiteName] = useState('');
  const [period, setPeriod] = useState('2026-12');
  const [supplyType, setSupplyType] = useState<'luz' | 'gas' | 'teleco'>('luz');
  const [provider, setProvider] = useState('');
  const [cupsOrRef, setCupsOrRef] = useState('');
  const [postalCode, setPostalCode] = useState('28004');
  const [totalEur, setTotalEur] = useState('450.00');
  const [consumptionSummary, setConsumptionSummary] = useState('');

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
            asignamos su cuenta contable PGC (<span className="mono">628.0 / 628.1 / 629.4</span>).{' '}
            <strong>Gratis para empresas que intermedien sus contratos con nosotros.</strong>
          </p>
        </div>
        <div className="row-wrap">
          <button
            id="b2b-add-toggle"
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowForm((v) => !v)}
          >
            <Plus size={16} />
            Añadir factura manual
          </button>
          <button
            id="b2b-export-csv"
            type="button"
            className="btn btn-emerald"
            onClick={handleExportCsv}
          >
            <Download size={16} />
            Exportar CSV / Excel PGC
          </button>
        </div>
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

      {/* Filtro y tabla */}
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
      </div>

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
    </div>
  );
};
