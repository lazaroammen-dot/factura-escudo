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
  const [oidcToken, setOidcToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const authConfigured = Boolean(session?.authConfigured);
  const oidcConfigured = Boolean(session?.oidcConfigured);
  const localLoginConfigured = Boolean(session?.localLoginConfigured);
  const isAuthenticated = Boolean(session?.authenticated && session.user);
  const hasRequiredRole =
    isAuthenticated && session?.user ? requiredRoles.includes(session.user.role) : false;

  const handleLocalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      setPassword('');
      onAuthenticated({
        ...res,
        authConfigured: true,
        oidcConfigured,
        localLoginConfigured,
        persistence: session?.persistence,
        readiness: session?.readiness,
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

  const handleOidcExchange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.exchangeOidcToken(oidcToken.trim());
      setOidcToken('');
      onAuthenticated({
        ...res,
        authConfigured: true,
        oidcConfigured: true,
        localLoginConfigured,
        persistence: session?.persistence,
        readiness: session?.readiness,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo validar el token OIDC en el servidor.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container section">
      <div className="card-elevated stack-md" style={{ maxWidth: 640, margin: '0 auto' }}>
        <div className="row-wrap" style={{ gap: 10 }}>
          <Lock size={22} className="text-emerald" />
          <div>
            <span className="section-eyebrow" style={{ marginBottom: 2 }}>
              Acceso restringido · Verificación OIDC / Servidor
            </span>
            <h1 style={{ fontSize: '1.45rem' }}>{title}</h1>
          </div>
        </div>

        <p className="text-secondary">{description}</p>

        {!authConfigured ? (
          <div className="finding-row warning" role="alert">
            <ShieldAlert size={20} style={{ flexShrink: 0 }} />
            <div className="stack-xs">
              <strong>Modo seguro cerrado (identidad gestionada no configurada)</strong>
              <p style={{ margin: 0, fontSize: '0.86rem' }}>
                Este entorno permanece cerrado por seguridad (HTTP 401/503 en todas las rutas privadas) hasta que se
                configure el proveedor OIDC (<code>FE_OIDC_ISSUER</code>, <code>FE_OIDC_AUDIENCE</code>,{' '}
                <code>FE_OIDC_JWKS_URI</code>, <code>FE_OIDC_ROLE_MAP_JSON</code> y <code>FE_AUTH_SECRET</code>)
                junto con PostgreSQL persistente y contexto legal aprobado.
              </p>
              {session?.readiness?.reasons && session.readiness.reasons.length > 0 && (
                <ul style={{ margin: '6px 0 0 18px', fontSize: '0.8rem', padding: 0 }}>
                  {session.readiness.reasons.map((r, i) => (
                    <li key={`gate-reason-${i}`}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : isAuthenticated && !hasRequiredRole ? (
          <div className="finding-row warning" role="alert">
            <ShieldAlert size={20} style={{ flexShrink: 0 }} />
            <div>
              <strong>Permisos insuficientes (403):</strong> Has iniciado sesión como{' '}
              <strong>{session?.user?.email}</strong> (rol <span className="mono">{session?.user?.role}</span>), pero
              esta sección requiere uno de estos roles: <span className="mono">{requiredRoles.join(', ')}</span>.
            </div>
          </div>
        ) : (
          <div className="stack-md">
            {oidcConfigured && (
              <form onSubmit={handleOidcExchange} className="stack-sm card-stone">
                <div className="fw-bold" style={{ fontSize: '0.92rem' }}>
                  Acceso federado OIDC (con verificación criptográfica JWKS y MFA para Staff)
                </div>
                <div className="field">
                  <label htmlFor="gate-oidc-token">ID Token OIDC (emitido por tu proveedor de identidad)</label>
                  <input
                    id="gate-oidc-token"
                    type="password"
                    className="input mono"
                    required
                    value={oidcToken}
                    onChange={(e) => setOidcToken(e.target.value)}
                    placeholder="eyJhbGciOiJSUzI1NiIs..."
                  />
                </div>
                <button
                  id="gate-oidc-submit"
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={submitting}
                >
                  <LogIn size={16} />
                  {submitting ? 'Verificando firma JWKS...' : 'Validar sesión OIDC'}
                </button>
              </form>
            )}

            {localLoginConfigured && (
              <form onSubmit={handleLocalSubmit} className="stack-md">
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

            {errorMsg && (
              <div className="finding-row critical" role="alert">
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        )}

        <div className="card-stone row-wrap" style={{ gap: 8, fontSize: '0.82rem' }}>
          <ShieldCheck size={16} className="text-emerald" />
          <span className="text-muted">
            Las sesiones usan cookies <code>HttpOnly; SameSite=Strict</code>, revocación en base de datos, rotación de
            sesión y protección anti-CSRF. Ningún parámetro de URL (como <code>?modo=partner</code>) concede acceso.
          </span>
        </div>
      </div>
    </div>
  );
};
