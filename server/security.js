import crypto from 'node:crypto';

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
        req.path === '/api/pvpc-today' ||
        req.path === '/api/health');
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

/**
 * Rate limiter por IP y bucket de ruta (en memoria por instancia).
 */
export function createRateLimiter({ windowMs, maxRequests, keyPrefix = 'rl' }) {
  const buckets = new Map();

  return (req, res, next) => {
    const ip =
      String(req.headers['x-forwarded-for'] || '')
        .split(',')[0]
        .trim() ||
      req.socket?.remoteAddress ||
      'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const record = buckets.get(key);

    if (!record || now > record.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      if (buckets.size > 5000) {
        for (const [k, v] of buckets.entries()) {
          if (now > v.resetAt) buckets.delete(k);
        }
      }
      next();
      return;
    }

    if (record.count >= maxRequests) {
      const retrySec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({ error: 'Demasiadas solicitudes. Inténtalo de nuevo más tarde.' });
      return;
    }

    record.count += 1;
    next();
  };
}

/**
 * Whitelist estricta para el catálogo público de luz/gas/telefonía.
 * Elimina comisiones internas, clawback y cualquier campo privado.
 */
export function sanitizePublicTariff(t) {
  if (!t || typeof t !== 'object') return null;
  const {
    estimatedChannelCommissionEur: _c,
    clawbackMonths: _cb,
    ...publicFields
  } = t;
  return publicFields;
}

/**
 * Whitelist estricta para el catálogo público de Telecomunicaciones Empresariales.
 * Elimina comisiones internas y ventanas de clawback.
 */
export function sanitizePublicEnterpriseTelecom(item) {
  if (!item || typeof item !== 'object') return null;
  const {
    estimatedChannelCommissionEur: _c,
    clawbackMonths: _cb,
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
