import React, { useState } from 'react';
import { Menu, MessageCircle, X } from 'lucide-react';
import { BRAND_CONFIG, buildWhatsAppLink } from '../config/brand';

export type ActiveRoute =
  | 'inicio'
  | 'auditor'
  | 'comparador'
  | 'calculadoras'
  | 'guias'
  | 'b2b'
  | 'colaboradores'
  | 'partner';

interface HeaderProps {
  activeRoute: ActiveRoute;
  onNavigate: (route: ActiveRoute) => void;
  whatsappNumber: string;
  showPartnerTab: boolean;
}

const NAV_ITEMS: { id: ActiveRoute; label: string }[] = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'auditor', label: 'Auditor' },
  { id: 'comparador', label: 'Comparador' },
  { id: 'calculadoras', label: 'Calculadoras' },
  { id: 'guias', label: 'Guías' },
  { id: 'b2b', label: 'Empresas' },
  { id: 'colaboradores', label: 'Colaboradores' },
  { id: 'partner', label: 'Partner' },
];

export const Header: React.FC<HeaderProps> = ({ activeRoute, onNavigate, whatsappNumber, showPartnerTab }) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const visibleItems = showPartnerTab ? NAV_ITEMS : NAV_ITEMS.filter((item) => item.id !== 'partner');

  const handleSelect = (route: ActiveRoute) => {
    onNavigate(route);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const waHref = buildWhatsAppLink(
    `Hola ${BRAND_CONFIG.name}, quiero revisar mi factura de luz, gas o telefonía sin compromiso.`,
    whatsappNumber
  );

  return (
    <header className="site-header">
      <div className="container header-inner">
        <button
          id="nav-brand-home"
          type="button"
          className="brand-mark"
          onClick={() => handleSelect('inicio')}
          aria-label={`Ir al inicio de ${BRAND_CONFIG.name}`}
        >
          <span className="brand-emblem">{BRAND_CONFIG.shortName}</span>
          <span>
            <span className="brand-name">{BRAND_CONFIG.name}</span>
            <span className="brand-sub">Energía · Telefonía · España</span>
          </span>
        </button>

        <nav className="nav-links" aria-label="Navegación principal">
          {visibleItems.map((item) => (
            <button
              key={item.id}
              id={`nav-btn-${item.id}`}
              type="button"
              className={`nav-btn ${activeRoute === item.id ? 'active' : ''}`}
              onClick={() => handleSelect(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="header-actions">
          <a
            id="header-whatsapp-cta"
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-emerald btn-sm btn-whatsapp-top"
          >
            <MessageCircle size={15} />
            WhatsApp
          </a>
          <button
            id="mobile-menu-toggle"
            type="button"
            className="mobile-menu-btn"
            aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      <div className={`mobile-drawer ${mobileOpen ? 'open' : ''}`}>
        {visibleItems.map((item) => (
          <button
            key={item.id}
            id={`mobile-nav-${item.id}`}
            type="button"
            className={`nav-btn ${activeRoute === item.id ? 'active' : ''}`}
            style={{ textAlign: 'left', width: '100%' }}
            onClick={() => handleSelect(item.id)}
          >
            {item.label}
          </button>
        ))}
        <a
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-emerald btn-sm"
          style={{ marginTop: 8 }}
        >
          <MessageCircle size={15} />
          Enviar factura por WhatsApp
        </a>
      </div>
    </header>
  );
};
