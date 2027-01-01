import crypto from 'node:crypto';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Middleware de cabeceras de seguridad HTTP (CSP, anti-clickjacking, Referrer-Policy,
 * no-cache en APIs privadas y X-Robots-Tag noindex en APIs).
 */
export function securityHeadersMiddleware(req, res, next) {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );

  if (req.path.startsWith('/api/')) {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const isPublicRead =
      req.method === 'GET' &&
      (req.path === '/api/public/tariffs' ||
        req.path === '/api/tariffs' ||
        req.path === '/api/public/b2b-telecom-catalog' ||
        req.path === '/api/b2b-telecom-catalog' ||
        req.path === '/api/pvpc-today');
    if (isPublicRead) {
      res.setHeader('Cache-Control', 'public, max-age=60');
    } else {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
  } else {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  }

  next();
}

export function extractClientIp(req) {
  return (
    String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim() ||
    req.socket?.remoteAddress ||
    'unknown'
  );
}

/**
 * Rate limiter distribuido respaldado por el repositorio (PostgreSQL en producción,
 * SQLite en fixture/tests). Nunca depende solo de memoria local por instancia.
 */
export function createDistributedRateLimiter({ repo, windowMs, maxRequests, keyPrefix = 'rl' }) {
  return async (req, res, next) => {
    const ip = extractClientIp(req);
    const key = `${keyPrefix}:${ip}`;
    try {
      const verdict = await repo.consumeRateLimit(key, windowMs, maxRequests);
      if (!verdict.allowed) {
        res.setHeader('Retry-After', String(verdict.retryAfterSec));
        res.status(429).json({ error: 'Demasiadas solicitudes. Inténtalo de nuevo más tarde.' });
        return;
      }
      next();
    } catch {
      // Si el almacenamiento de rate-limit falla, no abrir paso silenciosamente en rutas sensibles
      res.status(503).json({
        code: 'RATE_LIMIT_STORAGE_UNAVAILABLE',
        error: 'Servicio temporalmente no disponible. Inténtalo más tarde.',
      });
    }
  };
}

/**
 * Whitelist estricta para el catálogo público de luz/gas/telefonía.
 * Elimina comisiones internas, clawback y cualquier campo privado.
 */
export function sanitizePublicTariff(t) {
  if (!t || typeof t !== 'object') return null;
  if (t.isPrivateOffer === true) return null;
  const {
    estimatedChannelCommissionEur: _c,
    clawbackMonths: _cb,
    partnerMarginEur: _pm,
    internalNotes: _in,
    isPrivateOffer: _po,
    ...publicFields
  } = t;
  return publicFields;
}

/**
 * Whitelist estricta para el catálogo público de Telecomunicaciones Empresariales.
 * Elimina comisiones internas, ventanas de clawback y ofertas privadas.
 */
export function sanitizePublicEnterpriseTelecom(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.isPrivateOffer === true || item.verificationStatus === 'presupuesto_privado_partner') {
    return null;
  }
  const {
    estimatedChannelCommissionEur: _c,
    clawbackMonths: _cb,
    partnerMarginEur: _pm,
    internalNotes: _in,
    isPrivateOffer: _po,
    ...publicFields
  } = item;
  return publicFields;
}

export function isValidPostalCode(cp) {
  return typeof cp === 'string' && /^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/.test(cp.trim());
}

export function isValidPhone(phone) {
  if (typeof phone !== 'string') return false;
  const digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 9 && digits.length <= 15;
}

export function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 160 && EMAIL_REGEX.test(email.trim());
}

export function isRecentIsoTimestamp(isoStr, maxAgeMinutes = 120) {
  if (typeof isoStr !== 'string') return false;
  const parsed = Date.parse(isoStr);
  if (!Number.isFinite(parsed)) return false;
  const now = Date.now();
  const maxAgeMs = maxAgeMinutes * 60 * 1000;
  return parsed <= now + 5 * 60 * 1000 && parsed >= now - maxAgeMs;
}
