import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { Collaborator, CollaboratorCategory, Expediente } from '../types/domain';

interface CollaboratorsViewProps {
  collaborators: Collaborator[];
  expedientes: Expediente[];
  partnerSplitPercent: number;
  canManageCollaborators?: boolean;
  onAdded: (col: Collaborator) => void;
  onDeleted: (id: string) => void;
  onSimulateRef: (code: string) => void;
  onNotify: (msg: string) => void;
}

const CAT_LABELS: Record<CollaboratorCategory, string> = {
  fincas: 'Administrador de Fincas',
  gestoria: 'Gestoría / Asesoría',
  inmobiliaria: 'Inmobiliaria',
  instalador: 'Instalador Solar / Eléctrico',
  particular: 'Referido Particular',
};

export const CollaboratorsView: React.FC<CollaboratorsViewProps> = ({
  collaborators,
  expedientes,
  partnerSplitPercent,
  canManageCollaborators = false,
  onAdded,
  onDeleted,
  onSimulateRef,
  onNotify,
}) => {
  const [homesPerMonth, setHomesPerMonth] = useState(8);
  const [businessesPerMonth, setBusinessesPerMonth] = useState(2);
  const [sharePct, setSharePct] = useState(25);

  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newCategory, setNewCategory] = useState<CollaboratorCategory>('fincas');
  const [newShare, setNewShare] = useState(25);
  const [newPhone, setNewPhone] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const simulator = useMemo(() => {
    // Promedios orientativos netos para el captador digital (bruto canal * % partnerSplit)
    const avgHomeNet = (75 * partnerSplitPercent) / 100;
    const avgBizNet = (750 * partnerSplitPercent) / 100;
    const monthlyGrossForMe = homesPerMonth * avgHomeNet + businessesPerMonth * avgBizNet;
    const monthlyCollabCut = (monthlyGrossForMe * sharePct) / 100;
    return {
      monthlyCollabCut,
      annualCollabCut: monthlyCollabCut * 12,
      myRetainedAnnual: (monthlyGrossForMe - monthlyCollabCut) * 12,
    };
  }, [homesPerMonth, businessesPerMonth, sharePct, partnerSplitPercent]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newCode.trim()) return;
    try {
      const created = await api.createCollaborator({
        name: newName.trim(),
        code: newCode.trim().toUpperCase(),
        category: newCategory,
        commissionSharePercent: newShare,
        contactPhone: newPhone.trim() || 'Pendiente',
      });
      onAdded(created);
      onNotify(`Colaborador «${created.name}» creado con código ${created.code}.`);
      setNewName('');
      setNewCode('');
      setNewPhone('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Error creando colaborador');
    }
  };

  const handleCopyLink = (col: Collaborator) => {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://facturaescudo.es';
    const url = `${base}/?ref=${encodeURIComponent(col.code)}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedId(col.id);
    onNotify(`Enlace copiado: ${url}`);
    window.setTimeout(() => setCopiedId((prev) => (prev === col.id ? null : prev)), 2000);
  };

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <span className="section-eyebrow">Canal Prescriptores B2B y Referidos</span>
          <h1>Multiplica tu captación con enlaces rastreables</h1>
          <p className="section-lead">
            Asigna un código único a cada administrador de fincas, gestoría, inmobiliaria o cliente promotor.
            Cualquier factura o solicitud enviada desde su enlace <span className="mono">?ref=CODIGO</span> queda
            atribuida automáticamente en el Panel Partner.
          </p>
        </div>
      </div>

      {/* Simulador de ingresos para prescriptores */}
      <div className="grid-2" style={{ marginBottom: 26 }}>
        <div className="card stack-md">
          <div className="row-wrap">
            <Users size={19} className="text-emerald" />
            <h3>Simulador para prescriptores</h3>
          </div>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="col-sim-homes">Hogares / pisos al mes (2.0TD + fibra)</label>
              <input
                id="col-sim-homes"
                type="number"
                min={0}
                max={200}
                className="input tabular"
                value={homesPerMonth}
                onChange={(e) => setHomesPerMonth(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
            <div className="field">
              <label htmlFor="col-sim-biz">Pymes / comunidades al mes (3.0TD)</label>
              <input
                id="col-sim-biz"
                type="number"
                min={0}
                max={50}
                className="input tabular"
                value={businessesPerMonth}
                onChange={(e) => setBusinessesPerMonth(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="col-sim-share">
              % de tu comisión neta cedido al colaborador: <strong>{sharePct}%</strong>
            </label>
            <input
              id="col-sim-share"
              type="range"
              min={10}
              max={50}
              step={5}
              value={sharePct}
              onChange={(e) => setSharePct(Number(e.target.value))}
            />
          </div>
          <div className="grid-2">
            <div className="card-stone">
              <div className="kpi-label">Gana el colaborador / año</div>
              <div className="kpi-value text-emerald">{simulator.annualCollabCut.toFixed(0)} €</div>
              <div className="kpi-sub">{simulator.monthlyCollabCut.toFixed(0)} €/mes recurrentes</div>
            </div>
            <div className="card-stone">
              <div className="kpi-label">Retienes tú neto / año</div>
              <div className="kpi-value">{simulator.myRetainedAnnual.toFixed(0)} €</div>
              <div className="kpi-sub">Sobre reparto partner {partnerSplitPercent}%</div>
            </div>
          </div>
        </div>

        {/* Alta rápida de colaborador (solo partner/admin autenticados) */}
        {canManageCollaborators ? (
          <form className="card stack-md" onSubmit={handleAdd}>
            <h3>Dar de alta nuevo colaborador</h3>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="col-new-name">Nombre o empresa *</label>
                <input
                  id="col-new-name"
                  className="input"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ej. Fincas Sol SL"
                />
              </div>
              <div className="field">
                <label htmlFor="col-new-code">Código enlace (?ref=) *</label>
                <input
                  id="col-new-code"
                  className="input mono"
                  required
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '-'))}
                  placeholder="FINCAS-SOL"
                />
              </div>
              <div className="field">
                <label htmlFor="col-new-cat">Tipo de prescriptor</label>
                <select
                  id="col-new-cat"
                  className="select"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as CollaboratorCategory)}
                >
                  {(Object.keys(CAT_LABELS) as CollaboratorCategory[]).map((k) => (
                    <option key={k} value={k}>{CAT_LABELS[k]}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="col-new-share">% sobre tu comisión neta</label>
                <input
                  id="col-new-share"
                  type="number"
                  min={5}
                  max={70}
                  className="input tabular"
                  value={newShare}
                  onChange={(e) => setNewShare(Number(e.target.value) || 20)}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="col-new-phone">Teléfono de contacto</label>
              <input
                id="col-new-phone"
                className="input"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Ej. 611 222 333"
              />
            </div>
            <button id="col-add-submit" type="submit" className="btn btn-primary">
              <Plus size={16} />
              Generar enlace de colaborador
            </button>
          </form>
        ) : (
          <div className="card-stone stack-sm" style={{ justifyContent: 'center' }}>
            <h3>Gestión privada de red de colaboradores</h3>
            <p className="text-secondary" style={{ fontSize: '0.88rem' }}>
              El simulador económico es público, pero la consulta, alta, teléfonos y liquidaciones de prescriptores
              están protegidos en servidor. Inicia sesión con rol <strong>partner</strong> o <strong>admin</strong> desde
              el Panel Partner para gestionar colaboradores.
            </p>
          </div>
        )}
      </div>

      {/* Tabla de colaboradores activos (solo personal autenticado) */}
      {canManageCollaborators && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Colaborador</th>
                <th>Categoría</th>
                <th>Código</th>
                <th>% Reparto</th>
                <th>Expedientes</th>
                <th>Comisión atribuida</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {collaborators.map((col) => {
                const linked = expedientes.filter(
                  (e) => e.collaboratorCode?.toUpperCase() === col.code.toUpperCase()
                );
                const earnedEur = linked.reduce((s, e) => s + (e.collaboratorCommissionEur || 0), 0);
                return (
                  <tr key={col.id}>
                    <td>
                      <div className="fw-bold">{col.name}</div>
                      <div className="text-muted">{col.contactPhone}</div>
                    </td>
                    <td><span className="tag tag-neutral">{CAT_LABELS[col.category]}</span></td>
                    <td><span className="mono fw-bold">{col.code}</span></td>
                    <td className="tabular">{col.commissionSharePercent}%</td>
                    <td className="tabular fw-bold">{linked.length}</td>
                    <td className="tabular text-emerald fw-bold">{earnedEur.toFixed(2)} €</td>
                    <td>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleCopyLink(col)}
                        >
                          {copiedId === col.id ? <Check size={14} /> : <Copy size={14} />}
                          {copiedId === col.id ? 'Copiado' : 'Copiar URL'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => onSimulateRef(col.code)}
                          title="Activar este código en la sesión para probar atribución"
                        >
                          <ExternalLink size={14} />
                          Probar ref
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Eliminar ${col.code}`}
                          onClick={() => {
                            void api.deleteCollaborator(col.id).then(() => {
                              onDeleted(col.id);
                              onNotify(`Colaborador ${col.code} eliminado.`);
                            });
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
