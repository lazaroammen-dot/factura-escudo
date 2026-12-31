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
  cookies: 'Política de Cookies',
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
            <p>
              <strong>Titular del sitio web:</strong> {BRAND_CONFIG.legalEntity} · NIF {BRAND_CONFIG.nif} ·{' '}
              {BRAND_CONFIG.address} · Correo de contacto: <strong>{BRAND_CONFIG.email}</strong>.
            </p>
            <p>
              <strong>Objeto y ámbito:</strong> {BRAND_CONFIG.name} presta un servicio informativo de comparación,
              auditoría de facturas y pre-contabilización de suministros de energía (luz y gas) y telecomunicaciones
              para hogares, autónomos y empresas en toda España ({BRAND_CONFIG.coverage}).
            </p>
            <p>
              <strong>Gratuidad y modelo de ingresos:</strong> El análisis y la gestión administrativa del cambio son
              gratuitos para el consumidor final. Cuando el usuario solicita voluntariamente contratar una oferta
              comisionable a través de nuestra red de intermediación, recibimos una comisión de la compañía
              correspondiente sin encarecer la tarifa oficial del cliente.
            </p>
            <p>
              <strong>Carácter orientativo:</strong> Los cálculos e importes mostrados tienen carácter estimativo y no
              constituyen una oferta contractual vinculante. Las condiciones definitivas serán siempre las que figuren
              en el contrato de la comercializadora u operadora en el momento de la firma.
            </p>
            <p className="text-muted">
              Nota: Los datos identificativos del titular pueden actualizarse antes del lanzamiento definitivo desde la
              configuración de marca.
            </p>
          </div>
        )}

        {docType === 'privacidad' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            <p>
              <strong>Responsable del tratamiento:</strong> {BRAND_CONFIG.legalEntity} ({BRAND_CONFIG.email}), en
              cumplimiento del Reglamento (UE) 2016/679 (RGPD) y la Ley Orgánica 3/2018 (LOPDGDD).
            </p>
            <p>
              <strong>Diagnóstico sin almacenamiento invasivo:</strong> La lectura de códigos QR oficiales de la CNMC
              se ejecuta directamente en tu navegador. En el análisis de facturas en PDF no utilizamos ni conservamos
              DNI ni IBAN para mostrar el resultado inicial de ahorro.
            </p>
            <p>
              <strong>Finalidades separadas con consentimiento granular:</strong>
            </p>
            <ul style={{ margin: '0 0 0 18px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li><strong>Estudio precontractual (base: medidas precontractuales):</strong> atender tu solicitud de auditoría o cambio de tarifa.</li>
              <li><strong>Guardián de Renovaciones (consentimiento opcional):</strong> avisarte antes del vencimiento de tu contrato o subida promocional.</li>
              <li><strong>Alertas informativas (consentimiento opcional):</strong> comunicaciones por email o WhatsApp, revocables en cualquier momento.</li>
            </ul>
            <p>
              <strong>No cesión a terceros ni call-centers:</strong> Nunca vendemos ni cedemos tu teléfono a redes de
              telemarketing externo. Solo se comunican datos al proveedor elegido cuando tú autorizas expresamente la
              tramitación del contrato.
            </p>
            <p>
              <strong>Plazos y derechos:</strong> Conservamos los datos durante el estudio solicitado o la vigencia del
              contrato (y plazos legales de prescripción). Puedes ejercer tus derechos de acceso, rectificación,
              supresión, oposición, limitación y portabilidad escribiendo a <strong>{BRAND_CONFIG.email}</strong>, o
              reclamar ante la Agencia Española de Protección de Datos (AEPD).
            </p>
          </div>
        )}

        {docType === 'cookies' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            <p>
              En {BRAND_CONFIG.name} priorizamos la privacidad y la velocidad de carga. Actualmente esta web utiliza{' '}
              <strong>únicamente almacenamiento técnico estrictamente necesario</strong> en la sesión del navegador para:
            </p>
            <ul style={{ margin: '0 0 0 18px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>Recordar que has cerrado el aviso informativo de cookies técnicas.</li>
              <li>Mantener la atribución del código de colaborador (<span className="mono">?ref=</span>) si accediste mediante un enlace de referido.</li>
            </ul>
            <p>
              <strong>No instalamos cookies publicitarias invasivas de terceros</strong> ni rastreamos tu navegación fuera
              de este portal. Puedes borrar o bloquear el almacenamiento local en cualquier momento desde la
              configuración de tu navegador.
            </p>
          </div>
        )}

        {docType === 'metodologia' && (
          <div className="stack-sm text-secondary" style={{ fontSize: '0.92rem' }}>
            <p>
              <strong>Ordenación estricta por coste real anual (12 meses):</strong> Todas las tablas del comparador y
              del auditor se ordenan de menor a mayor coste total estimado para tu perfil de consumo, nunca según la
              comisión recibida.
            </p>
            <p>
              <strong>Fiscalidad real por territorio:</strong> Al introducir tu código postal aplicamos automáticamente
              IVA (Península y Baleares), IGIC (Canarias: 0% doméstico ≤10 kW, 3% negocios y 7% telefonía) o IPSI (Ceuta
              y Melilla), más el Impuesto Especial sobre la Electricidad (IEE) y alquiler de contador en luz.
            </p>
            <p>
              <strong>Referencias sin comisión incluidas:</strong> Mostramos de forma visible tarifas oficiales o
              low-cost aunque no generen comisión (<strong>PVPC regulada, TUR Gas, DIGI y O2</strong>) para que puedas
              contrastar objetivamente cada alternativa.
            </p>
            <p>
              <strong>Regla de Honestidad Radical:</strong> Si tienes Bono Social activo o el ahorro anual estimado no
              supera nuestro umbral de <strong>{honestyThreshold} €/año</strong>, nuestro motor te recomienda
              expresamente <strong>NO cambiar de compañía</strong>.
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
