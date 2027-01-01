import crypto from 'node:crypto';
import { createOidcVerifier, loadOidcConfig } from './oidc.js';

export const SESSION_COOKIE_NAME = 'fe_session';
export const CSRF_COOKIE_NAME = 'fe_csrf';
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 horas

export function hashPasswordScrypt(plainPassword, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(plainPassword), saltHex, 32).toString('hex');
  return `scrypt:${saltHex}:${derived}`;
}

export function verifyPasswordScrypt(plainPassword, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(String(plainPassword), saltHex, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function base64UrlEncode(str) {
  return Buffer.from(str, 'utf8').toString('base64url');
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

function signHmac(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

/**
 * Carga configuración de identidad (OIDC gestionado y/o usuarios locales de prueba scrypt).
 * MODO SEGURO CERRADO (FAIL-CLOSED): sin secreto de sesión >= 24 chars + proveedor OIDC
 * o lista explícita de usuarios, `configured = false` y toda ruta privada devuelve 401.
 */
export function loadAuthConfig(override = null) {
  const secret = String(override?.secret ?? process.env.FE_AUTH_SECRET ?? '');
  const oidc = loadOidcConfig(override?.oidc || null);

  let users = override?.users ?? null;
  if (!users && process.env.FE_AUTH_USERS_JSON) {
    try {
      const parsed = JSON.parse(process.env.FE_AUTH_USERS_JSON);
      if (Array.isArray(parsed)) users = parsed;
    } catch {
      users = null;
    }
  }

  const validUsers = Array.isArray(users)
    ? users.filter(
        (u) =>
          u &&
          typeof u.id === 'string' &&
          typeof u.email === 'string' &&
          typeof u.passwordHash === 'string' &&
          ['client', 'partner', 'admin'].includes(u.role) &&
          typeof u.tenantId === 'string'
      )
    : [];

  const hasValidSecret = secret.length >= 24;
  const oidcConfigured = hasValidSecret && oidc.configured;
  const localUsersConfigured = hasValidSecret && validUsers.length > 0;
  const configured = oidcConfigured || localUsersConfigured;

  return {
    configured,
    oidcConfigured,
    localUsersConfigured,
    secret: configured ? secret : '',
    users: localUsersConfigured ? validUsers : [],
    oidc: oidcConfigured ? oidc : { ...oidc, configured: false },
  };
}

export function createSessionToken(
  user,
  secret,
  options = {}
) {
  const ttlSeconds = Number(options.ttlSeconds || SESSION_TTL_SECONDS);
  const nowSec = Math.floor(Date.now() / 1000);
  const csrf = crypto.randomBytes(16).toString('hex');
  const payload = {
    v: 2,
    sid: crypto.randomUUID(),
    uid: user.id,
    email: user.email,
    name: user.name || user.email,
    role: user.role,
    tenantId: user.tenantId,
    authMethod: options.authMethod || 'local_scrypt',
    mfaVerified: Boolean(options.mfaVerified),
    csrf,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = signHmac(payloadB64, secret);
  return { token: `${payloadB64}.${sig}`, csrfToken: csrf, payload };
}

export function verifySessionToken(token, secret) {
  if (!token || !secret || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!sig) return null;

  const expectedSig = signHmac(payloadB64, secret);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !payload ||
      (payload.v !== 1 && payload.v !== 2) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }
    if (
      !['client', 'partner', 'admin'].includes(payload.role) ||
      !payload.uid ||
      !payload.tenantId ||
      !payload.sid
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function createAuthMiddleware(authConfig, repo, fetchImpl = globalThis.fetch) {
  const oidcVerifier = authConfig.oidcConfigured
    ? createOidcVerifier(authConfig.oidc, fetchImpl)
    : null;

  async function extractAuthContext(req) {
    if (!authConfig.configured) return null;

    let session = null;
    let viaCookie = false;

    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      session = verifySessionToken(token, authConfig.secret);
      viaCookie = false;
    } else {
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME];
      if (cookieToken) {
        session = verifySessionToken(cookieToken, authConfig.secret);
        viaCookie = true;
      }
    }

    if (!session) return null;

    // Verificación obligatoria en servidor de sesiones revocadas (fail-closed)
    try {
      const revoked = await repo.isSessionRevoked(session.sid);
      if (revoked) return null;
    } catch {
      return null;
    }

    return { session, viaCookie };
  }

  async function attachSession(req, _res, next) {
    const ctx = await extractAuthContext(req);
    req.auth = ctx
      ? {
          authenticated: true,
          viaCookie: ctx.viaCookie,
          sid: ctx.session.sid,
          exp: ctx.session.exp,
          csrfToken: ctx.session.csrf,
          authMethod: ctx.session.authMethod || 'local_scrypt',
          mfaVerified: Boolean(ctx.session.mfaVerified),
          user: {
            id: ctx.session.uid,
            email: ctx.session.email,
            name: ctx.session.name,
            role: ctx.session.role,
            tenantId: ctx.session.tenantId,
          },
        }
      : {
          authenticated: false,
          viaCookie: false,
          sid: null,
          exp: null,
          csrfToken: null,
          authMethod: null,
          mfaVerified: false,
          user: null,
        };
    next();
  }

  async function requireAuth(req, res, next) {
    if (!authConfig.configured || !req.auth?.authenticated || !req.auth.user) {
      await repo
        .appendAuditLog({
          tenantId: 'security',
          actorId: 'anonymous',
          actorRole: 'anonymous',
          action: `${req.method} ${req.path}`,
          resourceType: 'auth_gate',
          outcome: 'denied',
          requestId: req.requestId,
          meta: { reason: authConfig.configured ? 'unauthenticated' : 'auth_not_configured' },
        })
        .catch(() => {});
      res.status(401).json({ error: 'Autenticación requerida' });
      return;
    }

    // Protección CSRF obligatoria en mutaciones autenticadas por cookie
    if (req.auth.viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const headerCsrf = String(req.headers['x-csrf-token'] || '');
      const expectedCsrf = String(req.auth.csrfToken || '');
      const okLen = headerCsrf.length > 0 && headerCsrf.length === expectedCsrf.length;
      const csrfValid =
        okLen && crypto.timingSafeEqual(Buffer.from(headerCsrf, 'utf8'), Buffer.from(expectedCsrf, 'utf8'));
      if (!csrfValid) {
        await repo
          .appendAuditLog({
            tenantId: req.auth.user.tenantId,
            actorId: req.auth.user.id,
            actorRole: req.auth.user.role,
            action: `${req.method} ${req.path}`,
            resourceType: 'csrf_gate',
            outcome: 'denied',
            requestId: req.requestId,
            meta: { reason: 'invalid_csrf_token' },
          })
          .catch(() => {});
        res.status(403).json({ error: 'Token CSRF inválido o ausente' });
        return;
      }
    }

    next();
  }

  function requireRoles(allowedRoles) {
    return async (req, res, next) => {
      if (!req.auth?.authenticated || !req.auth.user) {
        res.status(401).json({ error: 'Autenticación requerida' });
        return;
      }
      if (!allowedRoles.includes(req.auth.user.role)) {
        await repo
          .appendAuditLog({
            tenantId: req.auth.user.tenantId,
            actorId: req.auth.user.id,
            actorRole: req.auth.user.role,
            action: `${req.method} ${req.path}`,
            resourceType: 'rbac_gate',
            outcome: 'denied',
            requestId: req.requestId,
            meta: { requiredRoles: allowedRoles },
          })
          .catch(() => {});
        res.status(403).json({ error: 'Permisos insuficientes para esta operación' });
        return;
      }
      next();
    };
  }

  function setSessionCookies(req, res, token, csrfToken) {
    const isSecure =
      Boolean(req.secure) ||
      String(req.headers['x-forwarded-proto'] || '').includes('https') ||
      process.env.NODE_ENV === 'production' ||
      Boolean(process.env.VERCEL);
    const secureFlag = isSecure ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secureFlag}`,
      `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secureFlag}`,
    ]);
  }

  function clearSessionCookies(req, res) {
    const isSecure =
      Boolean(req.secure) ||
      String(req.headers['x-forwarded-proto'] || '').includes('https') ||
      process.env.NODE_ENV === 'production' ||
      Boolean(process.env.VERCEL);
    const secureFlag = isSecure ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureFlag}`,
      `${CSRF_COOKIE_NAME}=; SameSite=Strict; Path=/; Max-Age=0${secureFlag}`,
    ]);
  }

  return {
    oidcVerifier,
    attachSession,
    requireAuth,
    requireRoles,
    setSessionCookies,
    clearSessionCookies,
  };
}
