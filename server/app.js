import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { createRequire } from 'node:module';
import { metric } from '@vercel/functions';

import {
  createAuthMiddleware,
  createSessionToken,
  loadAuthConfig,
  verifyPasswordScrypt,
} from './auth.js';
import {
  computeInvoiceContentHash,
  createRepository,
  DEFAULT_PARTNER_SETTINGS,
  DEFAULT_TENANT_ID,
  SCHEMA_VERSION,
} from './db.js';
import {
  extractInvoiceFromPdfText,
  isValidPdfSignature,
  MAX_PDF_BYTES,
  PDF_PARSE_TIMEOUT_MS,
} from './invoiceExtractor.js';
import { fetchLiveReePvpc } from './pvpc.js';
import { reconcileSettlementCsv } from './reconcile.js';
import {
  createRateLimiter,
  isValidPhone,
  isValidPostalCode,
  sanitizePublicEnterpriseTelecom,
  sanitizePublicTariff,
  securityHeadersMiddleware,
} from './security.js';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse/lib/pdf-parse.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const IS_VERCEL = Boolean(process.env.VERCEL);

const VALID_VERTICALS = new Set(['luz_20td', 'luz_30td', 'gas', 'teleco']);
const VALID_EXP_STATUS = new Set([
  'lead',
  'validacion',
  'consentimiento',
  'propuesta',
  'firmado',
  'tramitacion',
  'activo',
  'liquidado',
  'decomision',
  'renovacion',
]);

function emitMetric(name, value, tags) {
  try {
    metric(name, value, tags);
  } catch {
    // No-op fuera de Vercel Functions
  }
}

function addMonthsIso(dateIso, months) {
  const d = new Date(dateIso);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

async function parsePdfWithTimeout(buffer, timeoutMs = PDF_PARSE_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      pdfParse(buffer),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('PDF_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function computeCollaboratorCut(repo, tenantId, collaboratorCode, myNetCommissionEur) {
  if (!collaboratorCode) {
    return { collaboratorCode: undefined, collaboratorCommissionEur: undefined };
  }
  const norm = String(collaboratorCode).trim().toUpperCase();
  const col = repo.findCollaboratorByCode(tenantId, norm);
  if (!col) return { collaboratorCode: norm, collaboratorCommissionEur: 0 };
  return {
    collaboratorCode: col.code,
    collaboratorCommissionEur: Number(((myNetCommissionEur * col.commissionSharePercent) / 100).toFixed(2)),
  };
}

export async function createApp(options = {}) {
  const repo = options.repo || (await createRepository({ dbPath: options.dbPath }));
  const authConfig = loadAuthConfig(options.authConfig || null);
  const auth = createAuthMiddleware(authConfig, repo);

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '1mb' }));

  app.use((req, _res, next) => {
    if (IS_VERCEL && !req.url.startsWith('/api')) {
      req.url = `/api${req.url.startsWith('/') ? '' : '/'}${req.url}`;
    }
    next();
  });

  app.use(auth.attachSession);

  const disableRateLimit = Boolean(options.disableRateLimit);
  const passThrough = (_req, _res, next) => next();
  const generalLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 300, keyPrefix: 'api' });
  const leadLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: options.leadMaxRequests || 10, keyPrefix: 'lead' });
  const pdfLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 20, keyPrefix: 'pdf' });
  const loginLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: options.loginMaxRequests || 10, keyPrefix: 'login' });

  app.use('/api/', generalLimiter);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PDF_BYTES, files: 1 },
  });

  // ============================================================================
  // RUTAS PÚBLICAS MÍNIMAS (SOLO LECTURA WHITELIST, PVPC, AUDITORÍA STATELESS Y LEAD)
  // ============================================================================

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      catalogVersion: repo.catalogVersion,
      authConfigured: authConfig.configured,
      persistence: repo.persistenceMeta,
    });
  });

  app.get('/api/auth/session', (req, res) => {
    if (!authConfig.configured || !req.auth?.authenticated || !req.auth.user) {
      res.json({
        authenticated: false,
        authConfigured: authConfig.configured,
        persistence: repo.persistenceMeta,
      });
      return;
    }
    res.json({
      authenticated: true,
      authConfigured: true,
      csrfToken: req.auth.csrfToken,
      user: req.auth.user,
      persistence: repo.persistenceMeta,
    });
  });

  app.post('/api/auth/login', loginLimiter, (req, res) => {
    if (!authConfig.configured) {
      res.status(503).json({
        error: 'Acceso cerrado: no hay proveedor de identidad configurado en este entorno.',
      });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password || email.length > 160 || password.length > 200) {
      res.status(400).json({ error: 'Credenciales incompletas' });
      return;
    }
    const matchedUser = authConfig.users.find((u) => u.email.toLowerCase() === email);
    const valid = matchedUser && verifyPasswordScrypt(password, matchedUser.passwordHash);

    if (!valid) {
      repo.appendAuditLog({
        tenantId: matchedUser?.tenantId || 'security',
        actorId: matchedUser?.id || 'unknown',
        actorRole: matchedUser?.role || 'anonymous',
        action: 'POST /api/auth/login',
        resourceType: 'session',
        outcome: 'denied',
        requestId: req.requestId,
        meta: { reason: 'invalid_credentials' },
      });
      res.status(401).json({ error: 'Credenciales inválidas' });
      return;
    }

    const { token, csrfToken } = createSessionToken(matchedUser, authConfig.secret);
    auth.setSessionCookies(req, res, token, csrfToken);
    repo.appendAuditLog({
      tenantId: matchedUser.tenantId,
      actorId: matchedUser.id,
      actorRole: matchedUser.role,
      action: 'POST /api/auth/login',
      resourceType: 'session',
      outcome: 'allowed',
      requestId: req.requestId,
    });

    res.json({
      authenticated: true,
      csrfToken,
      user: {
        id: matchedUser.id,
        email: matchedUser.email,
        name: matchedUser.name || matchedUser.email,
        role: matchedUser.role,
        tenantId: matchedUser.tenantId,
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (req.auth?.user) {
      repo.appendAuditLog({
        tenantId: req.auth.user.tenantId,
        actorId: req.auth.user.id,
        actorRole: req.auth.user.role,
        action: 'POST /api/auth/logout',
        resourceType: 'session',
        outcome: 'allowed',
        requestId: req.requestId,
      });
    }
    auth.clearSessionCookies(req, res);
    res.json({ ok: true });
  });

  // Catálogos públicos con whitelist estricta (NUNCA exponen comisiones ni clawback)
  const servePublicTariffs = (_req, res) => {
    const list = repo.listTariffs(DEFAULT_TENANT_ID).map(sanitizePublicTariff).filter(Boolean);
    res.json(list);
  };
  app.get('/api/public/tariffs', servePublicTariffs);
  app.get('/api/tariffs', servePublicTariffs);

  const servePublicB2bTelecom = (_req, res) => {
    const list = repo
      .listEnterpriseTelecom(DEFAULT_TENANT_ID)
      .map(sanitizePublicEnterpriseTelecom)
      .filter(Boolean);
    res.json(list);
  };
  app.get('/api/public/b2b-telecom-catalog', servePublicB2bTelecom);
  app.get('/api/b2b-telecom-catalog', servePublicB2bTelecom);

  app.get('/api/pvpc-today', async (_req, res) => {
    res.json(await fetchLiveReePvpc(emitMetric));
  });

  // Endpoint público de lead mínimo: validado, consentido explícitamente, rate-limit e idempotencia
  app.post('/api/public/leads', leadLimiter, (req, res) => {
    const body = req.body || {};
    const idemKey = String(req.headers['idempotency-key'] || '').trim().slice(0, 80);
    if (idemKey) {
      const cached = repo.getIdempotency(DEFAULT_TENANT_ID, 'POST:/api/public/leads', idemKey);
      if (cached) {
        res.status(cached.status).json(cached.body);
        return;
      }
    }

    const clientName = String(body.clientName || '').trim().slice(0, 120);
    const contactPhone = String(body.contactPhone || '').trim().slice(0, 40);
    const contactEmail = body.contactEmail ? String(body.contactEmail).trim().slice(0, 120) : undefined;
    const postalCode = String(body.postalCode || '').trim();
    const supplyType = String(body.supplyType || '');
    const rgpdAuditConsent = body.rgpdAuditConsent === true;
    const consentPolicyVersion = String(body.consentPolicyVersion || '').trim().slice(0, 40);

    if (clientName.length < 2) {
      res.status(400).json({ error: 'Nombre de contacto obligatorio (mínimo 2 caracteres).' });
      return;
    }
    if (!isValidPhone(contactPhone)) {
      res.status(400).json({ error: 'Teléfono de contacto inválido.' });
      return;
    }
    if (!isValidPostalCode(postalCode)) {
      res.status(400).json({ error: 'Código postal español inválido.' });
      return;
    }
    if (!VALID_VERTICALS.has(supplyType)) {
      res.status(400).json({ error: 'Tipo de suministro no válido.' });
      return;
    }
    if (!rgpdAuditConsent || !consentPolicyVersion) {
      res.status(400).json({
        error: 'Se requiere consentimiento RGPD expreso e informado (rgpdAuditConsent y versión de política).',
      });
      return;
    }

    const now = new Date().toISOString();
    const leadId = `LEAD-${crypto.randomUUID()}`;
    const leadRecord = {
      id: leadId,
      tenantId: DEFAULT_TENANT_ID,
      ownerUserId: req.auth?.user?.id || undefined,
      createdAt: now,
      clientName,
      clientType: body.clientType === 'empresa' ? 'empresa' : 'hogar',
      contactPhone,
      contactEmail,
      postalCode,
      supplyType,
      cupsOrLine: String(body.cupsOrLine || 'Pendiente de confirmación').slice(0, 80),
      currentProvider: String(body.currentProvider || 'Por confirmar').slice(0, 80),
      targetProvider: String(body.targetProvider || 'Pendiente de estudio').slice(0, 80),
      targetTariffName: String(body.targetTariffName || 'Estudio solicitado').slice(0, 120),
      estimatedAnnualSavingEur: 0, // Nunca aceptar ahorro inventado desde cliente público
      status: 'lead',
      grossCommissionEur: 0, // Solo backoffice autenticado asigna comisiones
      partnerSplitPercent: repo.getPartnerSettings(DEFAULT_TENANT_ID).partnerSplitPercent || 70,
      myNetCommissionEur: 0,
      clawbackMonths: 0,
      rgpdAuditConsent: true,
      rgpdGuardianConsent: body.rgpdGuardianConsent === true,
      rgpdCommsConsent: body.rgpdCommsConsent === true,
      consentTimestamp: now,
      consentPolicyVersion,
      sourceChannel: ['web_auditor', 'comparador', 'b2b_portal'].includes(body.sourceChannel)
        ? body.sourceChannel
        : 'web_auditor',
      collaboratorCode: body.collaboratorCode
        ? String(body.collaboratorCode).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 28)
        : undefined,
      notes: body.notes ? String(body.notes).slice(0, 400) : '',
    };

    repo.withTransaction(() => {
      repo.insertExpediente(DEFAULT_TENANT_ID, leadRecord);
      repo.appendAuditLog({
        tenantId: DEFAULT_TENANT_ID,
        actorId: req.auth?.user?.id || 'public_visitor',
        actorRole: req.auth?.user?.role || 'anonymous',
        action: 'POST /api/public/leads',
        resourceType: 'lead',
        resourceId: leadId,
        outcome: 'allowed',
        requestId: req.requestId,
        meta: {
          supplyType,
          consentPolicyVersion,
          guardianOptIn: leadRecord.rgpdGuardianConsent,
          commsOptIn: leadRecord.rgpdCommsConsent,
        },
      });
    });

    const responseBody = {
      leadId,
      status: 'received',
      createdAt: now,
      consentRecordedAt: now,
    };

    if (idemKey) {
      repo.saveIdempotency(DEFAULT_TENANT_ID, 'POST:/api/public/leads', idemKey, 201, responseBody);
    }

    emitMetric('leads.public_created', 1, { supply_type: supplyType });
    res.status(201).json(responseBody);
  });

  // Análisis PDF stateless (sin guardar PII, firma mágica %PDF-, tamaño <= 5 MB, timeout estricto, sin OCR ficticio)
  app.post('/api/audit/pdf', pdfLimiter, upload.single('file'), async (req, res) => {
    const startedAt = performance.now();
    let outcome = 'error';
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No se ha recibido ningún archivo.' });
        return;
      }
      const fileName = String(req.file.originalname || 'factura.pdf').slice(0, 140);
      const isPdfMime = req.file.mimetype === 'application/pdf';
      const isPdfExt = fileName.toLowerCase().endsWith('.pdf');

      if (!isPdfMime && !isPdfExt) {
        outcome = 'rejected_no_ocr';
        res.status(422).json({
          code: 'NO_OCR_AVAILABLE',
          error:
            'No disponemos de OCR automático fiable para imágenes sin código QR CNMC. Sube el PDF digital original de tu comercializadora, escanea el QR oficial o introduce los datos manualmente.',
        });
        return;
      }

      if (!isValidPdfSignature(req.file.buffer)) {
        outcome = 'invalid_signature';
        res.status(400).json({
          code: 'INVALID_PDF_SIGNATURE',
          error: 'El archivo no tiene una firma PDF válida (%PDF-).',
        });
        return;
      }

      const parsed = await parsePdfWithTimeout(req.file.buffer, PDF_PARSE_TIMEOUT_MS);
      const extracted = extractInvoiceFromPdfText(parsed?.text || '', fileName, Number(parsed?.numpages || 1));

      outcome = extracted.isScannedPdf ? 'scanned_pdf' : 'success';
      emitMetric('audit.pdf_processed', 1, {
        outcome,
        supply_type: extracted.input.supplyType,
      });

      // Nunca devolver texto crudo de factura con posible DNI/IBAN/dirección
      res.json({
        input: extracted.input,
        warnings: extracted.warnings,
        isScannedPdf: extracted.isScannedPdf,
        numPages: extracted.numPages,
        extractor: extracted.isScannedPdf ? 'pdf_scanned_no_text' : 'pdf_text_verified_fields',
      });
    } catch (err) {
      emitMetric('audit.pdf_processed', 1, { outcome: 'error' });
      if (err instanceof Error && err.message === 'PDF_TIMEOUT') {
        res.status(408).json({
          code: 'PDF_PARSE_TIMEOUT',
          error: 'El archivo PDF tardó demasiado en procesarse. Prueba con el PDF original o el código QR CNMC.',
        });
        return;
      }
      res.status(400).json({
        code: 'PDF_PARSE_ERROR',
        error: 'No se pudo procesar el archivo PDF de forma segura.',
      });
    } finally {
      emitMetric('audit.pdf_duration_ms', Math.round(performance.now() - startedAt), { outcome });
    }
  });

  // ============================================================================
  // RUTAS PRIVADAS (AUTENTICACIÓN VERIFICADA + RBAC + AISLAMIENTO DE TENANT)
  // ============================================================================

  // Catálogos completos con comisiones internas (solo partner/admin)
  app.get('/api/partner/tariffs', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    res.json(repo.listTariffs(req.auth.user.tenantId));
  });

  app.post('/api/tariffs', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const body = req.body || {};
    if (!VALID_VERTICALS.has(body.vertical) || !body.provider || !body.name) {
      res.status(400).json({ error: 'Datos de tarifa incompletos o vertical no válida.' });
      return;
    }
    const created = repo.createTariff(req.auth.user.tenantId, body);
    repo.appendAuditLog({
      tenantId: req.auth.user.tenantId,
      actorId: req.auth.user.id,
      actorRole: req.auth.user.role,
      action: 'POST /api/tariffs',
      resourceType: 'tariff',
      resourceId: created.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.status(201).json(created);
  });

  app.put('/api/tariffs/:id', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const updated = repo.updateTariff(req.auth.user.tenantId, req.params.id, req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'Tarifa no encontrada' });
      return;
    }
    repo.appendAuditLog({
      tenantId: req.auth.user.tenantId,
      actorId: req.auth.user.id,
      actorRole: req.auth.user.role,
      action: 'PUT /api/tariffs/:id',
      resourceType: 'tariff',
      resourceId: updated.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json(updated);
  });

  app.post('/api/tariffs/reset', auth.requireAuth, auth.requireRoles(['admin']), (req, res) => {
    const list = repo.resetTariffs(req.auth.user.tenantId);
    repo.appendAuditLog({
      tenantId: req.auth.user.tenantId,
      actorId: req.auth.user.id,
      actorRole: req.auth.user.role,
      action: 'POST /api/tariffs/reset',
      resourceType: 'tariff_catalog',
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json(list);
  });

  app.get(
    '/api/partner/b2b-telecom-catalog',
    auth.requireAuth,
    auth.requireRoles(['partner', 'admin']),
    (req, res) => {
      res.json(repo.listEnterpriseTelecom(req.auth.user.tenantId));
    }
  );

  app.post(
    '/api/b2b-telecom-catalog',
    auth.requireAuth,
    auth.requireRoles(['partner', 'admin']),
    (req, res) => {
      const body = req.body || {};
      if (!body.provider || !body.name || !body.category) {
        res.status(400).json({ error: 'Faltan campos obligatorios en la ficha B2B.' });
        return;
      }
      const created = repo.createEnterpriseTelecom(req.auth.user.tenantId, body);
      repo.appendAuditLog({
        tenantId: req.auth.user.tenantId,
        actorId: req.auth.user.id,
        actorRole: req.auth.user.role,
        action: 'POST /api/b2b-telecom-catalog',
        resourceType: 'enterprise_telecom',
        resourceId: created.id,
        outcome: 'allowed',
        requestId: req.requestId,
      });
      res.status(201).json(created);
    }
  );

  app.put(
    '/api/b2b-telecom-catalog/:id',
    auth.requireAuth,
    auth.requireRoles(['partner', 'admin']),
    (req, res) => {
      const updated = repo.updateEnterpriseTelecom(req.auth.user.tenantId, req.params.id, req.body || {});
      if (!updated) {
        res.status(404).json({ error: 'Opción B2B no encontrada' });
        return;
      }
      repo.appendAuditLog({
        tenantId: req.auth.user.tenantId,
        actorId: req.auth.user.id,
        actorRole: req.auth.user.role,
        action: 'PUT /api/b2b-telecom-catalog/:id',
        resourceType: 'enterprise_telecom',
        resourceId: updated.id,
        outcome: 'allowed',
        requestId: req.requestId,
      });
      res.json(updated);
    }
  );

  app.post(
    '/api/b2b-telecom-catalog/reset',
    auth.requireAuth,
    auth.requireRoles(['admin']),
    (req, res) => {
      const list = repo.resetEnterpriseTelecom(req.auth.user.tenantId);
      repo.appendAuditLog({
        tenantId: req.auth.user.tenantId,
        actorId: req.auth.user.id,
        actorRole: req.auth.user.role,
        action: 'POST /api/b2b-telecom-catalog/reset',
        resourceType: 'enterprise_telecom_catalog',
        outcome: 'allowed',
        requestId: req.requestId,
      });
      res.json(list);
    }
  );

  // --- Expedientes (aislados por tenant y por ownerUserId para rol client) ---
  app.get('/api/expedientes', auth.requireAuth, (req, res) => {
    const { tenantId, role, id: userId } = req.auth.user;
    const ownerFilter = role === 'client' ? userId : null;
    res.json(repo.listExpedientes(tenantId, ownerFilter));
  });

  app.post('/api/expedientes', auth.requireAuth, (req, res) => {
    const { tenantId, role, id: userId } = req.auth.user;
    const idemKey = String(req.headers['idempotency-key'] || '').trim().slice(0, 80);
    if (idemKey) {
      const cached = repo.getIdempotency(tenantId, 'POST:/api/expedientes', idemKey);
      if (cached) {
        res.status(cached.status).json(cached.body);
        return;
      }
    }

    const body = req.body || {};
    if (body.rgpdAuditConsent !== true) {
      res.status(400).json({ error: 'Consentimiento RGPD obligatorio para crear expediente.' });
      return;
    }
    const clientName = String(body.clientName || '').trim().slice(0, 120);
    if (clientName.length < 2) {
      res.status(400).json({ error: 'Nombre del cliente obligatorio.' });
      return;
    }

    const settings = repo.getPartnerSettings(tenantId);
    const isStaff = role === 'partner' || role === 'admin';
    const split = isStaff
      ? Math.max(10, Math.min(100, Number(body.partnerSplitPercent ?? settings.partnerSplitPercent ?? 70)))
      : settings.partnerSplitPercent || 70;
    const gross = isStaff ? Math.max(0, Number(body.grossCommissionEur ?? 0) || 0) : 0;
    const myNet = Number(((gross * split) / 100).toFixed(2));
    const now = new Date().toISOString();
    const clawbackMonths = isStaff ? Math.max(0, Math.min(36, Number(body.clawbackMonths ?? 6) || 0)) : 0;
    const status = isStaff && VALID_EXP_STATUS.has(body.status) ? body.status : 'lead';
    const isActive = status === 'activo' || status === 'liquidado';
    const activationDate = isActive ? now.slice(0, 10) : undefined;
    const { collaboratorCode, collaboratorCommissionEur } = computeCollaboratorCut(
      repo,
      tenantId,
      body.collaboratorCode,
      myNet
    );

    const newExp = {
      id: `EXP-${crypto.randomUUID()}`,
      tenantId,
      ownerUserId: role === 'client' ? userId : body.ownerUserId ? String(body.ownerUserId) : userId,
      createdAt: now,
      clientName,
      clientType: body.clientType === 'empresa' ? 'empresa' : 'hogar',
      contactPhone: String(body.contactPhone || '').slice(0, 40),
      contactEmail: body.contactEmail ? String(body.contactEmail).slice(0, 120) : undefined,
      postalCode: isValidPostalCode(String(body.postalCode || '')) ? String(body.postalCode) : '28010',
      supplyType: VALID_VERTICALS.has(body.supplyType) ? body.supplyType : 'luz_20td',
      cupsOrLine: String(body.cupsOrLine || 'Pendiente').slice(0, 80),
      currentProvider: String(body.currentProvider || 'Por confirmar').slice(0, 80),
      targetProvider: String(body.targetProvider || 'Pendiente').slice(0, 80),
      targetTariffName: String(body.targetTariffName || 'Estudio').slice(0, 120),
      estimatedAnnualSavingEur: isStaff ? Math.max(0, Number(body.estimatedAnnualSavingEur || 0) || 0) : 0,
      status,
      grossCommissionEur: gross,
      partnerSplitPercent: split,
      myNetCommissionEur: myNet,
      clawbackMonths,
      activationDate,
      clawbackEndDate: activationDate && clawbackMonths > 0 ? addMonthsIso(activationDate, clawbackMonths) : undefined,
      renewalAlertDate: activationDate ? addMonthsIso(activationDate, 11) : undefined,
      rgpdAuditConsent: true,
      rgpdGuardianConsent: body.rgpdGuardianConsent === true,
      rgpdCommsConsent: body.rgpdCommsConsent === true,
      consentTimestamp: now,
      consentPolicyVersion: String(body.consentPolicyVersion || '2027-01-v1').slice(0, 40),
      sourceChannel: ['web_auditor', 'comparador', 'whatsapp', 'b2b_portal', 'manual'].includes(body.sourceChannel)
        ? body.sourceChannel
        : 'manual',
      collaboratorCode,
      collaboratorCommissionEur,
      notes: body.notes ? String(body.notes).slice(0, 500) : '',
    };

    repo.withTransaction(() => {
      repo.insertExpediente(tenantId, newExp);
      repo.appendAuditLog({
        tenantId,
        actorId: userId,
        actorRole: role,
        action: 'POST /api/expedientes',
        resourceType: 'expediente',
        resourceId: newExp.id,
        outcome: 'allowed',
        requestId: req.requestId,
      });
    });

    if (idemKey) {
      repo.saveIdempotency(tenantId, 'POST:/api/expedientes', idemKey, 201, newExp);
    }

    res.status(201).json(newExp);
  });

  app.patch('/api/expedientes/:id', auth.requireAuth, (req, res) => {
    const { tenantId, role, id: userId } = req.auth.user;
    const found = repo.getExpediente(tenantId, req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Expediente no encontrado' });
      return;
    }
    if (role === 'client' && found.ownerUserId !== userId) {
      res.status(403).json({ error: 'No tienes permiso para modificar este expediente' });
      return;
    }

    const current = found.record;
    const body = req.body || {};

    let updated;
    if (role === 'client') {
      // Un cliente solo puede revocar/actualizar consentimientos opcionales y notas propias
      updated = {
        ...current,
        rgpdGuardianConsent:
          body.rgpdGuardianConsent !== undefined ? Boolean(body.rgpdGuardianConsent) : current.rgpdGuardianConsent,
        rgpdCommsConsent:
          body.rgpdCommsConsent !== undefined ? Boolean(body.rgpdCommsConsent) : current.rgpdCommsConsent,
        notes: body.notes !== undefined ? String(body.notes).slice(0, 500) : current.notes,
      };
    } else {
      const nextGross =
        body.grossCommissionEur !== undefined
          ? Math.max(0, Number(body.grossCommissionEur) || 0)
          : current.grossCommissionEur;
      const nextSplit =
        body.partnerSplitPercent !== undefined
          ? Math.max(10, Math.min(100, Number(body.partnerSplitPercent) || current.partnerSplitPercent))
          : current.partnerSplitPercent;
      const nextNet = Number(((nextGross * nextSplit) / 100).toFixed(2));
      const nextStatus = body.status && VALID_EXP_STATUS.has(body.status) ? body.status : current.status;
      let activationDate = current.activationDate;
      let clawbackEndDate = current.clawbackEndDate;
      let renewalAlertDate = current.renewalAlertDate;

      if ((nextStatus === 'activo' || nextStatus === 'liquidado') && !activationDate) {
        activationDate = new Date().toISOString().slice(0, 10);
        if (current.clawbackMonths > 0) {
          clawbackEndDate = addMonthsIso(activationDate, current.clawbackMonths);
        }
        renewalAlertDate = addMonthsIso(activationDate, 11);
      }

      const nextColCode = body.collaboratorCode !== undefined ? body.collaboratorCode : current.collaboratorCode;
      const { collaboratorCode, collaboratorCommissionEur } = computeCollaboratorCut(
        repo,
        tenantId,
        nextColCode,
        nextNet
      );

      updated = {
        ...current,
        status: nextStatus,
        notes: body.notes !== undefined ? String(body.notes).slice(0, 500) : current.notes,
        grossCommissionEur: nextGross,
        partnerSplitPercent: nextSplit,
        myNetCommissionEur: nextNet,
        activationDate,
        clawbackEndDate,
        renewalAlertDate,
        collaboratorCode,
        collaboratorCommissionEur,
      };
    }

    const saved = repo.updateExpediente(tenantId, current.id, updated);
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'PATCH /api/expedientes/:id',
      resourceType: 'expediente',
      resourceId: current.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json(saved);
  });

  app.delete('/api/expedientes/:id', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const deleted = repo.deleteExpediente(tenantId, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Expediente no encontrado' });
      return;
    }
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'DELETE /api/expedientes/:id',
      resourceType: 'expediente',
      resourceId: req.params.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json({ ok: true });
  });

  // --- Colaboradores (partner/admin del tenant) ---
  app.get('/api/collaborators', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const { tenantId } = req.auth.user;
    const cols = repo.listCollaborators(tenantId);
    const exps = repo.listExpedientes(tenantId);
    res.json(
      cols.map((c) => ({
        ...c,
        leadsCount: exps.filter(
          (e) => e.collaboratorCode && e.collaboratorCode.toUpperCase() === c.code.toUpperCase()
        ).length,
      }))
    );
  });

  app.post('/api/collaborators', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const b = req.body || {};
    const rawCode = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '-').slice(0, 28);
    const code = rawCode || `REF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    if (repo.findCollaboratorByCode(tenantId, code)) {
      res.status(409).json({ error: `Ya existe un colaborador con el código ${code}` });
      return;
    }
    const col = {
      id: `COL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      tenantId,
      code,
      name: String(b.name || 'Colaborador').slice(0, 120),
      category: ['fincas', 'gestoria', 'inmobiliaria', 'instalador', 'particular'].includes(b.category)
        ? b.category
        : 'particular',
      commissionSharePercent: Math.max(5, Math.min(70, Number(b.commissionSharePercent ?? 20))),
      contactPhone: String(b.contactPhone || '').slice(0, 40),
      leadsCount: 0,
      createdAt: new Date().toISOString(),
    };
    const created = repo.insertCollaborator(tenantId, col);
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'POST /api/collaborators',
      resourceType: 'collaborator',
      resourceId: created.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.status(201).json(created);
  });

  app.delete('/api/collaborators/:id', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const deleted = repo.deleteCollaborator(tenantId, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Colaborador no encontrado' });
      return;
    }
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'DELETE /api/collaborators/:id',
      resourceType: 'collaborator',
      resourceId: req.params.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json({ ok: true });
  });

  // --- Conciliación CSV Partner (RFC-4180, sin match ambiguo, idempotente) ---
  app.post(
    '/api/reconcile-settlement',
    auth.requireAuth,
    auth.requireRoles(['partner', 'admin']),
    (req, res) => {
      const { tenantId } = req.auth.user;
      const csvText = String(req.body?.csvText || '');
      if (csvText.length > 500_000) {
        res.status(413).json({ error: 'Archivo CSV demasiado grande.' });
        return;
      }
      const report = reconcileSettlementCsv(csvText, repo.listExpedientes(tenantId));
      emitMetric('settlement.reconciled', 1, { outcome: 'success' });
      res.json(report);
    }
  );

  app.post(
    '/api/reconcile-settlement/apply',
    auth.requireAuth,
    auth.requireRoles(['partner', 'admin']),
    (req, res) => {
      const { tenantId, id: userId, role } = req.auth.user;
      const idemKey = String(req.headers['idempotency-key'] || '').trim().slice(0, 80);
      if (idemKey) {
        const cached = repo.getIdempotency(tenantId, 'POST:/api/reconcile-settlement/apply', idemKey);
        if (cached) {
          res.status(cached.status).json(cached.body);
          return;
        }
      }

      const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
      repo.withTransaction(() => {
        for (const upd of updates) {
          const found = repo.getExpediente(tenantId, String(upd.expedienteId || ''));
          if (!found) continue;
          const current = found.record;
          const nextGross =
            upd.grossCommissionEur !== undefined
              ? Math.max(0, Number(upd.grossCommissionEur) || 0)
              : current.grossCommissionEur;
          const nextNet = Number(((nextGross * current.partnerSplitPercent) / 100).toFixed(2));
          const nextStatus = upd.status && VALID_EXP_STATUS.has(upd.status) ? upd.status : current.status;
          let activationDate = current.activationDate;
          let clawbackEndDate = current.clawbackEndDate;
          let renewalAlertDate = current.renewalAlertDate;
          if ((nextStatus === 'activo' || nextStatus === 'liquidado') && !activationDate) {
            activationDate = new Date().toISOString().slice(0, 10);
            if (current.clawbackMonths > 0) clawbackEndDate = addMonthsIso(activationDate, current.clawbackMonths);
            renewalAlertDate = addMonthsIso(activationDate, 11);
          }
          const { collaboratorCode, collaboratorCommissionEur } = computeCollaboratorCut(
            repo,
            tenantId,
            current.collaboratorCode,
            nextNet
          );
          repo.updateExpediente(tenantId, current.id, {
            ...current,
            status: nextStatus,
            grossCommissionEur: nextGross,
            myNetCommissionEur: nextNet,
            activationDate,
            clawbackEndDate,
            renewalAlertDate,
            collaboratorCode,
            collaboratorCommissionEur,
          });
        }
        repo.appendAuditLog({
          tenantId,
          actorId: userId,
          actorRole: role,
          action: 'POST /api/reconcile-settlement/apply',
          resourceType: 'reconciliation',
          outcome: 'allowed',
          requestId: req.requestId,
          meta: { updatesCount: updates.length },
        });
      });

      const list = repo.listExpedientes(tenantId);
      if (idemKey) {
        repo.saveIdempotency(tenantId, 'POST:/api/reconcile-settlement/apply', idemKey, 200, list);
      }
      res.json(list);
    }
  );

  // --- Facturas B2B Pre-contabilizadas (borrador, deduplicación por hash, prorrata, abonos) ---
  app.get('/api/b2b-invoices', auth.requireAuth, (req, res) => {
    const { tenantId, role, id: userId } = req.auth.user;
    const ownerFilter = role === 'client' ? userId : null;
    res.json(repo.listB2BInvoices(tenantId, ownerFilter));
  });

  app.post('/api/b2b-invoices', auth.requireAuth, (req, res) => {
    const { tenantId, role, id: userId } = req.auth.user;
    const b = req.body || {};
    const supplyType = b.supplyType === 'gas' ? 'gas' : b.supplyType === 'teleco' ? 'teleco' : 'luz';
    const baseImponible = Number(b.baseImponible);
    const ieeOrSpecialTax = Number(b.ieeOrSpecialTax ?? 0);
    const taxAmount = Number(b.taxAmount);
    const totalEur = Number(b.totalEur);

    if (
      !Number.isFinite(baseImponible) ||
      !Number.isFinite(ieeOrSpecialTax) ||
      !Number.isFinite(taxAmount) ||
      !Number.isFinite(totalEur)
    ) {
      res.status(400).json({ error: 'Importes contables inválidos (base, IEE, cuota o total).' });
      return;
    }

    // Verificar coherencia aritmética con tolerancia de redondeo de 0,03 €
    const computedSum = Number((baseImponible + ieeOrSpecialTax + taxAmount).toFixed(2));
    if (Math.abs(computedSum - totalEur) > 0.03) {
      res.status(400).json({
        error: `Descuadre aritmético: Base + IEE + Impuesto (${computedSum.toFixed(2)} €) no coincide con Total (${totalEur.toFixed(2)} €).`,
      });
      return;
    }

    const invoiceDate = typeof b.invoiceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.invoiceDate)
      ? b.invoiceDate
      : undefined;
    const period =
      typeof b.period === 'string' && /^\d{4}-\d{2}$/.test(b.period)
        ? b.period
        : invoiceDate
          ? invoiceDate.slice(0, 7)
          : new Date().toISOString().slice(0, 7);

    const deductibleVatPercent = Math.max(0, Math.min(100, Number(b.deductibleVatPercent ?? 100)));
    const isCreditNote = Boolean(b.isCreditNote) || totalEur < 0;
    // Toda alta entra en borrador salvo revisión explícita del staff
    const allowedStatus =
      role === 'client'
        ? 'borrador'
        : ['borrador', 'verificada', 'alerta_sobrecoste', 'optimizada'].includes(b.status)
          ? b.status
          : 'borrador';

    const record = {
      id: `B2B-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      tenantId,
      ownerUserId: userId,
      createdAt: new Date().toISOString(),
      period,
      invoiceNumber: b.invoiceNumber ? String(b.invoiceNumber).trim().slice(0, 48) : undefined,
      invoiceDate,
      issuerNif: b.issuerNif ? String(b.issuerNif).trim().toUpperCase().slice(0, 20) : undefined,
      siteName: String(b.siteName || 'Sede Principal').slice(0, 120),
      supplyType,
      pgcAccount: b.pgcAccount || (supplyType === 'gas' ? '628.1' : supplyType === 'teleco' ? '629.4' : '628.0'),
      pgcLabel:
        b.pgcLabel ||
        (supplyType === 'gas'
          ? 'Gas natural / calefacción'
          : supplyType === 'teleco'
            ? 'Telecomunicaciones e Internet'
            : 'Suministro eléctrico'),
      provider: String(b.provider || 'Proveedor').slice(0, 80),
      cupsOrRef: String(b.cupsOrRef || 'Pendiente').slice(0, 80),
      postalCode: isValidPostalCode(String(b.postalCode || '')) ? String(b.postalCode) : '28010',
      taxName: ['IVA', 'IGIC', 'IPSI'].includes(b.taxName) ? b.taxName : 'IVA',
      taxRatePercent: Math.max(0, Math.min(30, Number(b.taxRatePercent ?? 21))),
      deductibleVatPercent,
      isCreditNote,
      baseImponible: Number(baseImponible.toFixed(2)),
      ieeOrSpecialTax: Number(ieeOrSpecialTax.toFixed(2)),
      taxAmount: Number(taxAmount.toFixed(2)),
      totalEur: Number(totalEur.toFixed(2)),
      consumptionSummary: String(b.consumptionSummary || '').slice(0, 140),
      status: allowedStatus,
    };
    record.contentHash = computeInvoiceContentHash(tenantId, record);

    const inserted = repo.insertB2BInvoice(tenantId, record);
    if (inserted.duplicate) {
      res.status(409).json({
        error: 'Factura duplicada detectada (mismo proveedor, número, fecha, referencia e importe).',
        duplicateId: inserted.record.id,
      });
      return;
    }

    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'POST /api/b2b-invoices',
      resourceType: 'b2b_invoice',
      resourceId: inserted.record.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.status(201).json(inserted.record);
  });

  app.patch('/api/b2b-invoices/:id', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const found = repo.getB2BInvoice(tenantId, req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Factura B2B no encontrada' });
      return;
    }
    const b = req.body || {};
    const nextStatus = ['borrador', 'verificada', 'alerta_sobrecoste', 'optimizada'].includes(b.status)
      ? b.status
      : found.record.status;

    const updated = repo.updateB2BInvoice(tenantId, found.record.id, {
      ...found.record,
      status: nextStatus,
      reviewedBy: nextStatus === 'verificada' ? userId : found.record.reviewedBy,
      reviewedAt: nextStatus === 'verificada' ? new Date().toISOString() : found.record.reviewedAt,
    });
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'PATCH /api/b2b-invoices/:id',
      resourceType: 'b2b_invoice',
      resourceId: updated.id,
      outcome: 'allowed',
      requestId: req.requestId,
      meta: { nextStatus },
    });
    res.json(updated);
  });

  app.delete('/api/b2b-invoices/:id', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const deleted = repo.deleteB2BInvoice(tenantId, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Factura B2B no encontrada' });
      return;
    }
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'DELETE /api/b2b-invoices/:id',
      resourceType: 'b2b_invoice',
      resourceId: req.params.id,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json({ ok: true });
  });

  // --- Ajustes Partner (lectura partner/admin; escritura SOLO admin) ---
  app.get('/api/partner-settings', auth.requireAuth, auth.requireRoles(['partner', 'admin']), (req, res) => {
    res.json(repo.getPartnerSettings(req.auth.user.tenantId));
  });

  app.put('/api/partner-settings', auth.requireAuth, auth.requireRoles(['admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const b = req.body || {};
    const next = {
      partnerName: String(b.partnerName || DEFAULT_PARTNER_SETTINGS.partnerName).slice(0, 120),
      partnerSplitPercent: Math.max(10, Math.min(100, Number(b.partnerSplitPercent ?? 70))),
      clawbackReservePercent: Math.max(0, Math.min(40, Number(b.clawbackReservePercent ?? 12))),
      honestyThresholdEurYear: Math.max(0, Math.min(300, Number(b.honestyThresholdEurYear ?? 50))),
      whatsappNumber: String(b.whatsappNumber || '').replace(/[^\d]/g, '').slice(0, 18),
      defaultAdvisorName: String(b.defaultAdvisorName || DEFAULT_PARTNER_SETTINGS.defaultAdvisorName).slice(0, 80),
      notes: String(b.notes || '').slice(0, 400),
    };
    const saved = repo.updatePartnerSettings(tenantId, next);
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'PUT /api/partner-settings',
      resourceType: 'partner_settings',
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json(saved);
  });

  // --- Backup, Restore supervisado y Audit Logs (EXCLUSIVO ADMIN) ---
  app.get('/api/store/snapshot', auth.requireAuth, auth.requireRoles(['admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const snap = repo.exportTenantSnapshot(tenantId);
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'GET /api/store/snapshot',
      resourceType: 'snapshot',
      outcome: 'allowed',
      requestId: req.requestId,
    });
    res.json(snap);
  });

  app.get('/api/store/backups', auth.requireAuth, auth.requireRoles(['admin']), (req, res) => {
    res.json(repo.listBackups(req.auth.user.tenantId));
  });

  app.post('/api/store/restore', auth.requireAuth, auth.requireRoles(['admin']), (req, res) => {
    const { tenantId, id: userId, role } = req.auth.user;
    const payload = req.body || {};
    const incomingStore = payload.store && typeof payload.store === 'object' ? payload.store : null;

    if (!incomingStore) {
      res.status(400).json({ error: 'Formato de snapshot inválido: falta el objeto store.' });
      return;
    }
    if (payload.schemaVersion && payload.schemaVersion !== SCHEMA_VERSION) {
      res.status(400).json({
        error: `Versión de esquema incompatible (${payload.schemaVersion}); esperada ${SCHEMA_VERSION}.`,
      });
      return;
    }
    if (payload.tenantId && payload.tenantId !== tenantId) {
      res.status(403).json({
        error: 'El snapshot pertenece a otro tenant y no puede restaurarse aquí.',
      });
      return;
    }

    const result = repo.restoreTenantSnapshot(tenantId, incomingStore, userId);
    repo.appendAuditLog({
      tenantId,
      actorId: userId,
      actorRole: role,
      action: 'POST /api/store/restore',
      resourceType: 'snapshot',
      resourceId: result.preBackupId,
      outcome: 'allowed',
      requestId: req.requestId,
    });
    emitMetric('store.snapshot_restored', 1, { outcome: 'success' });
    res.json({
      preBackupId: result.preBackupId,
      store: result.store,
    });
  });

  app.get('/api/audit-logs', auth.requireAuth, auth.requireRoles(['admin']), (req, res) => {
    res.json(repo.listAuditLogs(req.auth.user.tenantId, Number(req.query.limit) || 100));
  });

  // Estáticos SPA en local
  if (!IS_VERCEL && !options.skipStatic && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/')) {
        res.sendFile(path.join(DIST_DIR, 'index.html'));
        return;
      }
      next();
    });
  }

  // Manejador de errores genérico (sin stack traces ni detalles internos)
  app.use((err, _req, res, _next) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'El archivo supera el tamaño máximo permitido (5 MB).' });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'JSON malformado en el cuerpo de la solicitud.' });
      return;
    }
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return { app, repo, authConfig };
}
