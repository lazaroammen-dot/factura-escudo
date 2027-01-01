import crypto from 'node:crypto';

const ALLOWED_ALGS = {
  RS256: { digest: 'sha256', type: 'rsa' },
  RS384: { digest: 'sha384', type: 'rsa' },
  RS512: { digest: 'sha512', type: 'rsa' },
  ES256: { digest: 'sha256', type: 'ec' },
  ES384: { digest: 'sha384', type: 'ec' },
  ES512: { digest: 'sha512', type: 'ec' },
  EdDSA: { digest: null, type: 'ed' },
};

const MFA_AMR_VALUES = new Set([
  'mfa',
  'hwk',
  'otp',
  'totp',
  'webauthn',
  'fido',
  'swk',
  'sms',
  'user_presence',
]);

const CLOCK_SKEW_SEC = 60;
const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;

function base64UrlToBuffer(str) {
  return Buffer.from(str, 'base64url');
}

function parseJsonSegment(b64) {
  try {
    return JSON.parse(base64UrlToBuffer(b64).toString('utf8'));
  } catch {
    return null;
  }
}

function normalizeIssuer(iss) {
  return String(iss || '').trim().replace(/\/+$/, '');
}

function isAllowedJwksUri(uri) {
  try {
    const u = new URL(uri);
    if (u.protocol === 'https:') return true;
    if (
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Carga la configuración OIDC gestionada desde variables de entorno u override de tests.
 * Nunca crea usuarios inventados ni secretos por defecto.
 */
export function loadOidcConfig(override = null) {
  const issuer = normalizeIssuer(override?.issuer ?? process.env.FE_OIDC_ISSUER ?? '');
  const audience = String(override?.audience ?? process.env.FE_OIDC_AUDIENCE ?? '').trim();
  const jwksUri = String(override?.jwksUri ?? process.env.FE_OIDC_JWKS_URI ?? '').trim();
  const requireMfaForStaff =
    override?.requireMfaForStaff !== undefined
      ? Boolean(override.requireMfaForStaff)
      : String(process.env.FE_OIDC_REQUIRE_MFA_STAFF ?? 'true').toLowerCase() !== 'false';

  let rawRoleMap = override?.roleMap ?? null;
  if (!rawRoleMap && process.env.FE_OIDC_ROLE_MAP_JSON) {
    try {
      rawRoleMap = JSON.parse(process.env.FE_OIDC_ROLE_MAP_JSON);
    } catch {
      rawRoleMap = null;
    }
  }

  const roleMap = {};
  if (rawRoleMap && typeof rawRoleMap === 'object' && !Array.isArray(rawRoleMap)) {
    for (const [key, val] of Object.entries(rawRoleMap)) {
      if (
        val &&
        typeof val === 'object' &&
        ['client', 'partner', 'admin'].includes(val.role) &&
        typeof val.tenantId === 'string' &&
        val.tenantId.trim().length > 0
      ) {
        roleMap[String(key).trim().toLowerCase()] = {
          role: val.role,
          tenantId: val.tenantId.trim(),
          name: typeof val.name === 'string' ? val.name.trim() : undefined,
        };
      }
    }
  }

  const hasValidUrls =
    issuer.length > 0 &&
    audience.length > 0 &&
    jwksUri.length > 0 &&
    isAllowedJwksUri(jwksUri);

  const configured = hasValidUrls && Object.keys(roleMap).length > 0;

  return {
    configured,
    issuer: configured ? issuer : '',
    audience: configured ? audience : '',
    jwksUri: configured ? jwksUri : '',
    requireMfaForStaff,
    roleMap: configured ? roleMap : {},
  };
}

export function hasVerifiedMfaClaim(claims) {
  if (!claims || typeof claims !== 'object') return false;
  if (Array.isArray(claims.amr)) {
    for (const entry of claims.amr) {
      if (MFA_AMR_VALUES.has(String(entry).toLowerCase())) {
        return true;
      }
    }
  }
  if (typeof claims.acr === 'string') {
    const acr = claims.acr.toLowerCase();
    if (
      acr.includes('mfa') ||
      acr.includes('aal2') ||
      acr.includes('aal3') ||
      acr.includes('silver') ||
      acr.includes('gold')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Resuelve rol y tenant EXCLUSIVAMENTE desde el mapa configurado en servidor.
 * Nunca acepta claims `role` o `tenantId` del token como fuente de autoridad.
 */
export function resolveServerRoleAndTenant(claims, oidcConfig) {
  if (!claims || !oidcConfig?.configured) return null;
  const subKey = claims.sub ? `sub:${String(claims.sub).trim().toLowerCase()}` : null;
  const rawSubKey = claims.sub ? String(claims.sub).trim().toLowerCase() : null;
  const emailVerified = claims.email_verified === true;
  const emailKey =
    emailVerified && typeof claims.email === 'string'
      ? String(claims.email).trim().toLowerCase()
      : null;

  const entry =
    (subKey && oidcConfig.roleMap[subKey]) ||
    (rawSubKey && oidcConfig.roleMap[rawSubKey]) ||
    (emailKey && oidcConfig.roleMap[emailKey]) ||
    null;

  if (!entry) return null;

  return {
    id: `oidc:${String(claims.sub).trim()}`,
    email: typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : `${claims.sub}@oidc.local`,
    name: entry.name || (typeof claims.name === 'string' ? claims.name.trim() : String(claims.sub)),
    role: entry.role,
    tenantId: entry.tenantId,
  };
}

/**
 * Crea un verificador OIDC con caché JWKS y refresco automático ante rotación de `kid`.
 */
export function createOidcVerifier(oidcConfig, fetchImpl = globalThis.fetch) {
  let cachedKeys = [];
  let cachedAtMs = 0;

  async function fetchJwks(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedKeys.length > 0 && now - cachedAtMs < JWKS_CACHE_TTL_MS) {
      return cachedKeys;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetchImpl(oidcConfig.jwksUri, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`JWKS_HTTP_${resp.status}`);
      }
      const data = await resp.json();
      if (!data || !Array.isArray(data.keys)) {
        throw new Error('JWKS_INVALID_FORMAT');
      }
      cachedKeys = data.keys;
      cachedAtMs = now;
      return cachedKeys;
    } finally {
      clearTimeout(timer);
    }
  }

  async function findKeyForHeader(header) {
    let keys = await fetchJwks(false);
    let match = keys.find(
      (k) =>
        (!header.kid || k.kid === header.kid) &&
        (!k.use || k.use === 'sig') &&
        (!k.alg || k.alg === header.alg)
    );
    if (!match && header.kid) {
      // Soportar rotación de clave JWKS refrescando una sola vez
      keys = await fetchJwks(true);
      match = keys.find(
        (k) =>
          k.kid === header.kid &&
          (!k.use || k.use === 'sig') &&
          (!k.alg || k.alg === header.alg)
      );
    }
    return match || null;
  }

  async function verifyIdToken(jwtString) {
    if (!oidcConfig?.configured) {
      return { ok: false, code: 'OIDC_NOT_CONFIGURED', error: 'Proveedor OIDC no configurado.' };
    }
    if (typeof jwtString !== 'string' || jwtString.length < 20 || jwtString.length > 16_384) {
      return { ok: false, code: 'INVALID_JWT_FORMAT', error: 'Token OIDC malformado.' };
    }

    const parts = jwtString.split('.');
    if (parts.length !== 3) {
      return { ok: false, code: 'INVALID_JWT_FORMAT', error: 'Token OIDC incompleto.' };
    }
    const [headerB64, payloadB64, sigB64] = parts;
    const header = parseJsonSegment(headerB64);
    const claims = parseJsonSegment(payloadB64);
    if (!header || !claims || typeof header.alg !== 'string') {
      return { ok: false, code: 'INVALID_JWT_SEGMENTS', error: 'Cabecera o payload JWT inválidos.' };
    }

    // Rechazo explícito de alg: none y algoritmos simétricos HS* (anti algorithm confusion)
    const algSpec = ALLOWED_ALGS[header.alg];
    if (!algSpec) {
      return {
        ok: false,
        code: 'DISALLOWED_JWT_ALG',
        error: `Algoritmo JWT no permitido (${header.alg}).`,
      };
    }

    // Validación estricta de issuer, audience, expiración y subject antes/después de firma
    if (normalizeIssuer(claims.iss) !== oidcConfig.issuer) {
      return { ok: false, code: 'INVALID_ISSUER', error: 'Emisor (iss) OIDC no autorizado.' };
    }
    const audList = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audList.includes(oidcConfig.audience)) {
      return { ok: false, code: 'INVALID_AUDIENCE', error: 'Audiencia (aud) OIDC no coincide.' };
    }
    if (typeof claims.sub !== 'string' || claims.sub.trim().length === 0) {
      return { ok: false, code: 'MISSING_SUBJECT', error: 'Token OIDC sin identificador sub.' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp <= nowSec - CLOCK_SKEW_SEC) {
      return { ok: false, code: 'TOKEN_EXPIRED', error: 'El token OIDC ha expirado.' };
    }
    if (typeof claims.nbf === 'number' && claims.nbf > nowSec + CLOCK_SKEW_SEC) {
      return { ok: false, code: 'TOKEN_NOT_YET_VALID', error: 'El token OIDC aún no es válido (nbf).' };
    }
    if (typeof claims.iat === 'number' && claims.iat > nowSec + CLOCK_SKEW_SEC) {
      return { ok: false, code: 'INVALID_IAT', error: 'Fecha de emisión (iat) futura no permitida.' };
    }

    // Verificación criptográfica contra clave pública JWKS
    let jwk;
    try {
      jwk = await findKeyForHeader(header);
    } catch {
      return { ok: false, code: 'JWKS_UNREACHABLE', error: 'No se pudo obtener el JWKS del proveedor OIDC.' };
    }
    if (!jwk) {
      return { ok: false, code: 'UNKNOWN_KID', error: 'Clave pública JWKS no encontrada para este token.' };
    }

    try {
      const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
      const signature = base64UrlToBuffer(sigB64);

      const verifyOpts =
        algSpec.type === 'ec' ? { key: publicKey, dsaEncoding: 'ieee-p1363' } : publicKey;
      const validSig = crypto.verify(algSpec.digest, signingInput, verifyOpts, signature);
      if (!validSig) {
        return { ok: false, code: 'INVALID_SIGNATURE', error: 'Firma criptográfica OIDC inválida.' };
      }
    } catch {
      return { ok: false, code: 'SIGNATURE_VERIFY_ERROR', error: 'Fallo al verificar la firma del token OIDC.' };
    }

    // Mapa exclusivo de roles/tenant en servidor
    const mappedUser = resolveServerRoleAndTenant(claims, oidcConfig);
    if (!mappedUser) {
      return {
        ok: false,
        code: 'USER_NOT_MAPPED',
        error: 'Identidad OIDC válida pero sin rol ni tenant asignados en el servidor.',
      };
    }

    const mfaVerified = hasVerifiedMfaClaim(claims);
    if (
      oidcConfig.requireMfaForStaff &&
      (mappedUser.role === 'admin' || mappedUser.role === 'partner') &&
      !mfaVerified
    ) {
      return {
        ok: false,
        code: 'MFA_REQUIRED',
        error: 'Se requiere autenticación multifactor (MFA) verificada para perfiles partner y admin.',
      };
    }

    return {
      ok: true,
      user: mappedUser,
      mfaVerified,
      claims: {
        sub: claims.sub,
        iss: claims.iss,
        exp: claims.exp,
      },
    };
  }

  return {
    verifyIdToken,
    clearCache() {
      cachedKeys = [];
      cachedAtMs = 0;
    },
  };
}
