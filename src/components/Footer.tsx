import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { BRAND_CONFIG } from '../config/brand';
import { ActiveRoute } from './Header';

interface FooterProps {
  onNavigate: (route: ActiveRoute) => void;
}

export const Footer: React.FC<FooterProps> = ({ onNavigate }) => {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div className="stack-sm">
            <div className="row-wrap">
              <span className="brand-emblem" style={{ background: '#1A7553' }}>
                {BRAND_CONFIG.shortName}
              </span>
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.1rem' }}>
                {BRAND_CONFIG.name}
              </span>
            </div>
            <p className="footer-muted" style={{ maxWidth: 420 }}>
              {BRAND_CONFIG.tagline}. {BRAND_CONFIG.coverage}.
            </p>
            <div className="row-wrap" style={{ marginTop: 6, fontSize: '0.82rem', color: '#c4dfd3' }}>
              <ShieldCheck size={16} />
              <span>Sin cesión de datos a terceros · Cero llamadas de call-center</span>
            </div>
          </div>

          <div>
            <h4 style={{ color: '#fff', fontSize: '0.92rem' }}>Secciones</h4>
            <ul className="footer-links">
              <li>
                <button type="button" onClick={() => onNavigate('auditor')}>
                  Auditor QR CNMC y PDF
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('comparador')}>
                  Comparador Luz, Gas y Telefonía
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('calculadoras')}>
                  Calculadoras (Potencia, Bono, Permanencia)
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('b2b')}>
                  Pre-contabilización para empresas
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('colaboradores')}>
                  Programa de colaboradores (?ref=)
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('partner')}>
                  Panel de gestión y conciliación
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 style={{ color: '#fff', fontSize: '0.92rem' }}>Transparencia y contacto</h4>
            <ul className="footer-links">
              <li className="footer-muted">{BRAND_CONFIG.email}</li>
              <li className="footer-muted">{BRAND_CONFIG.schedule}</li>
              <li className="footer-muted">
                Catálogo revisado: <span className="mono">{BRAND_CONFIG.defaults.catalogUpdatedDate}</span>
              </li>
              <li className="footer-muted">
                Ordenado por coste anual real (12m), incluyendo tarifas de referencia sin comisión (PVPC, TUR, DIGI, O2).
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <span>
            © 2026 {BRAND_CONFIG.name} · {BRAND_CONFIG.legalEntity} · {BRAND_CONFIG.address}
          </span>
          <span>
            Cálculos orientativos no vinculantes sujetos a condiciones contractuales vigentes de cada compañía.
          </span>
        </div>
      </div>
    </footer>
  );
};
