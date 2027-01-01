import React from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { BRAND_CONFIG } from '../config/brand';

export type LegalDocType = 'aviso' | 'privacidad' | 'cookies' | 'metodologia';

interface LegalModalProps {
  docType: LegalDocType | null;
  honestyThreshold: number;
  onClose: () => void;
}

const TITLES: Record<LegalDocType, string> = {
  aviso: 'Aviso Legal y Condiciones del Servicio',
  privacidad: 'Política de Privacidad (RGPD / LOPDGDD)',
  cookies: 'Política de Cookies y Almacenamiento Local',
  metodologia: 'Metodología de Comparación Independiente',
};

export const LegalModal: React.FC<LegalModalProps> = ({ docType, honestyThreshold, onClose }) => {
  if (!docType) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(21, 40, 34, 0.5)',
        display: 'grid',
        placeItems: 'center',
        zIndex: 100,
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="card-elevated stack-md"
        style={{ width: '100%', maxWidth: 680, maxHeight: '85vh', overflowY: 'auto' }}
      >
        <div className="row-between" style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: 12 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <ShieldCheck size={20} className="text-emerald" />
            <h2 id="legal-modal-title" style={{ fontSize: '1.2rem' }}>{TITLES[docType]}</h2>
          </div>
          <button
            id="legal-modal-close"
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Cerrar documento legal"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        {docType === 'aviso' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            {BRAND_CONFIG.pendingLegalApproval && (
              <div className="alert-banner alert-warning">
                <div>
                  <strong>Entorno en revisión previa al lanzamiento:</strong> Los datos identificativos del titular, NIF,
                  domicilio y canales de contacto reales están pendientes de aprobación expresa antes de admitir clientes reales.
                </div>
              </div>
            )}
            <p>
              <strong>Titular del sitio web:</strong> {BRAND_CONFIG.legalEntity} · NIF {BRAND_CONFIG.nif} ·{' '}
              {BRAND_CONFIG.address} · Contacto RGPD: <strong>{BRAND_CONFIG.email}</strong>.
            </p>
            <p>
              <strong>Objeto y ámbito:</strong> {BRAND_CONFIG.name} presta un servicio informativo de comparación,
              auditoría técnica de facturas y pre-contabilización de suministros de energía (luz y gas) y telecomunicaciones
              para hogares, autónomos y empresas en España ({BRAND_CONFIG.coverage}).
            </p>
            <p>
              <strong>Transparencia de ingresos y afiliación:</strong> El diagnóstico público es gratuito. Cuando el usuario
              solicita voluntariamente contratar una oferta comisionable a través de la red de intermediación, se puede
              percibir una comisión de la comercializadora u operadora sin incrementar el precio oficial del cliente.
              Las ofertas de referencia sin comisión (PVPC, TUR, O2, DIGI) se muestran en igualdad de condiciones y el
              orden de resultados nunca se altera por comisiones.
            </p>
            <p>
              <strong>Carácter orientativo:</strong> Los cálculos estimados no constituyen una oferta contractual vinculante.
              Las condiciones definitivas serán las del contrato oficial suscrito con el proveedor correspondiente.
            </p>
          </div>
        )}

        {docType === 'privacidad' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            <p>
              <strong>Responsable del tratamiento (Política {BRAND_CONFIG.consentPolicyVersion}):</strong>{' '}
              {BRAND_CONFIG.legalEntity} ({BRAND_CONFIG.email}), conforme al Reglamento (UE) 2016/679 (RGPD) y la Ley Orgánica 3/2018 (LOPDGDD).
            </p>
            <p>
              <strong>Minimización y procesamiento de facturas:</strong>
            </p>
            <ul style={{ margin: '0 0 0 18px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>
                <strong>QR CNMC y CSV Datadis:</strong> se procesan íntegramente en tu navegador sin enviarse al servidor.
              </li>
              <li>
                <strong>Facturas en PDF:</strong> al subir un PDF, el archivo se envía temporalmente en memoria al servidor
                exclusivamente para extraer texto técnico (consumos, potencias, periodo e importe) y se descarta de inmediato
                tras la respuesta; no se guarda en disco ni se devuelven textos completos con DNI o IBAN.
              </li>
              <li>
                <strong>Enlaces compartidos (<span className="mono">?estudio=</span>):</strong> son opcionales y utilizan
                codificación Base64URL (<strong>no cifrada</strong>). Aunque excluyen CUPS, nombre y teléfono, la combinación
                de código postal, consumo e importe puede resultar identificable; solo debes compartirlos de forma voluntaria
                y puedes enmascarar tu código postal a nivel provincial.
              </li>
            </ul>
            <p>
              <strong>Consentimientos granulares, voluntarios y revocables:</strong> Ninguna casilla aparece premarcada.
              Registramos fecha, hora y versión de la política aceptada:
            </p>
            <ul style={{ margin: '0 0 0 18px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li><strong>Estudio precontractual (necesario si solicitas contacto):</strong> valorar tu solicitud de ahorro o cotización.</li>
              <li><strong>Guardián de Renovaciones (opcional):</strong> avisarte antes del fin de permanencia o promoción.</li>
              <li><strong>Comunicaciones informativas (opcional):</strong> alertas por correo o mensajería, revocables en cualquier momento.</li>
            </ul>
            <p>
              <strong>Plazos de conservación y derechos:</strong> Los datos de solicitud se conservan durante el estudio o vigencia
              de la relación y los plazos legales aplicables (máximo 12 meses para solicitudes sin contratación salvo obligación legal).
              Puedes ejercer acceso, rectificación, supresión, oposición, limitación y portabilidad en{' '}
              <strong>{BRAND_CONFIG.email}</strong> o reclamar ante la Agencia Española de Protección de Datos (AEPD).
            </p>
          </div>
        )}

        {docType === 'cookies' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            <p>
              En {BRAND_CONFIG.name} <strong>no instalamos cookies publicitarias ni de seguimiento de terceros</strong>, y{' '}
              <strong>no almacenamos carteras de clientes ni datos personales en <span className="mono">localStorage</span></strong>.
            </p>
            <p>Únicamente empleamos mecanismos técnicos estrictamente necesarios:</p>
            <ul style={{ margin: '0 0 0 18px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>
                <strong>Sesión de área privada (solo usuarios autenticados):</strong> cookie de sesión <span className="mono">HttpOnly; SameSite=Strict</span> y
                token anti-CSRF estrictamente necesarios para acceder a paneles privados protegidos.
              </li>
              <li>
                <strong>Preferencia de aviso informativo y código referido (<span className="mono">?ref=</span>):</strong> almacenados
                en el navegador sin perfilado publicitario.
              </li>
            </ul>
          </div>
        )}

        {docType === 'metodologia' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            <p>
              <strong>Ordenación estricta por coste real anual (12 meses) y TCO a 24 meses:</strong> Las ofertas verificadas
              y vigentes se ordenan de menor a mayor coste total estimado para tu perfil real, sin que ninguna comisión interna
              altere el ranking. Las ofertas caducadas o sin verificación pública no entran en el ranking definitivo.
            </p>
            <p>
              <strong>Fiscalidad regional:</strong> Aplicamos IVA (Península y Baleares), IGIC (Canarias: 0% eléctrico doméstico ≤10 kW,
              3% profesional, 7% telecomunicaciones) o IPSI (Ceuta y Melilla), además del IEE y alquiler de contador en energía.
            </p>
            <p>
              <strong>Criterio de precisión y honestidad:</strong> Si faltan datos indispensables de extracción, el documento
              es un abono, falta desglose de 6 periodos en 3.0TD, no existe cobertura en tu zona o el ahorro anual no supera{' '}
              <strong>{honestyThreshold} €/año</strong>, el motor bloquea el ahorro inventado o recomienda expresamente{' '}
              <strong>NO cambiar</strong>.
            </p>
          </div>
        )}

        <div className="row-wrap" style={{ justifyContent: 'flex-end', paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
          <button id="legal-modal-ok" type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
