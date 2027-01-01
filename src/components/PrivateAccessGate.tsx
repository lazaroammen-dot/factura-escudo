import React, { useState } from 'react';
import { Lock, LogIn, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { AuthRole, AuthSessionResponse } from '../types/domain';

interface PrivateAccessGateProps {
  title: string;
  description: string;
  requiredRoles?: AuthRole[];
  session: AuthSessionResponse | null;
  onAuthenticated: (nextSession: AuthSessionResponse) => void;
}

export const PrivateAccessGate: React.FC<PrivateAccessGateProps> = ({
  title,
  description,
  requiredRoles = ['partner', 'admin'],
  session,
  onAuthenticated,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const authConfigured = Boolean(session?.authConfigured);
  const isAuthenticated = Boolean(session?.authenticated && session.user);
  const hasRequiredRole =
    isAuthenticated && session?.user ? requiredRoles.includes(session.user.role) : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      setPassword('');
      onAuthenticated({
        ...res,
        authConfigured: true,
        persistence: session?.persistence,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo verificar la identidad en el servidor.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container section">
      <div className="card-elevated stack-md" style={{ maxWidth: 620, margin: '0 auto' }}>
        <div className="row-wrap" style={{ gap: 10 }}>
          <Lock size={22} className="text-emerald" />
          <div>
            <span className="section-eyebrow" style={{ marginBottom: 2 }}>
              Acceso restringido · Verificación en servidor
            </span>
            <h1 style={{ fontSize: '1.45rem' }}>{title}</h1>
          </div>
        </div>

        <p className="text-secondary">{description}</p>

        {!authConfigured ? (
          <div className="alert-banner alert-warning" role="alert">
            <ShieldAlert size={20} style={{ flexShrink: 0 }} />
            <div className="stack-xs">
              <strong>Modo seguro cerrado (sin identidad configurada)</strong>
              <p style={{ margin: 0, fontSize: '0.88rem' }}>
                Este entorno de revisión no tiene configurado un proveedor de identidad (<code>FE_AUTH_SECRET</code> y{' '}
                <code>FE_AUTH_USERS_JSON</code>). Todas las rutas privadas (expedientes, contabilidad B2B, colaboradores,
                comisiones y restauración) permanecen bloqueadas con HTTP 401/503 hasta que el administrador configure
                credenciales reales y base de datos persistente.
              </p>
            </div>
          </div>
        ) : isAuthenticated && !hasRequiredRole ? (
          <div className="alert-banner alert-warning" role="alert">
            <ShieldAlert size={20} style={{ flexShrink: 0 }} />
            <div>
              <strong>Permisos insuficientes (403):</strong> Has iniciado sesión como{' '}
              <strong>{session?.user?.email}</strong> (rol <span className="mono">{session?.user?.role}</span>), pero
              esta sección requiere uno de estos roles: <span className="mono">{requiredRoles.join(', ')}</span>.
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="stack-md">
            <div className="field">
              <label htmlFor="gate-email">Correo corporativo</label>
              <input
                id="gate-email"
                type="email"
                autoComplete="username"
                required
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@empresa.es"
              />
            </div>
            <div className="field">
              <label htmlFor="gate-password">Contraseña</label>
              <input
                id="gate-password"
                type="password"
                autoComplete="current-password"
                required
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {errorMsg && (
              <div className="alert-banner alert-warning" role="alert">
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              id="gate-login-submit"
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
            >
              <LogIn size={16} />
              {submitting ? 'Verificando en servidor...' : 'Iniciar sesión'}
            </button>
          </form>
        )}

        <div className="card-stone row-wrap" style={{ gap: 8, fontSize: '0.82rem' }}>
          <ShieldCheck size={16} className="text-emerald" />
          <span className="text-muted">
            Las sesiones usan cookies <code>HttpOnly; SameSite=Strict</code> y protección anti-CSRF validada en backend.
            Ningún parámetro de URL (como <code>?modo=partner</code>) concede acceso.
          </span>
        </div>
      </div>
    </div>
  );
};
