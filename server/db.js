import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPostgresRepository } from './dbPostgres.js';
import { createSqliteFixtureRepository } from './dbSqlite.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PUBLIC_CATALOG_PATH = path.join(ROOT_DIR, 'src', 'data', 'publicCatalog.v1.json');

export const SCHEMA_VERSION = '001_init';
export const DEFAULT_TENANT_ID = 'tenant-default';

export const DEFAULT_PARTNER_SETTINGS = {
  partnerName: 'Entorno Partner [Pendiente de configuración]',
  partnerSplitPercent: 70,
  clawbackReservePercent: 12,
  honestyThresholdEurYear: 50,
  whatsappNumber: '',
  defaultAdvisorName: 'Equipo FacturaEscudo',
  notes: 'Configura estos parámetros con credenciales de administrador reales.',
};

export function loadPublicCatalog() {
  const raw = JSON.parse(fs.readFileSync(PUBLIC_CATALOG_PATH, 'utf-8'));
  return {
    catalogVersion: String(raw.catalogVersion || '1.2.0'),
    updatedAt: String(raw.updatedAt || '2027-01-01'),
    tariffs: Array.isArray(raw.tariffs) ? raw.tariffs : [],
    enterpriseTelecom: Array.isArray(raw.enterpriseTelecom) ? raw.enterpriseTelecom : [],
  };
}

export function computeSha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

export function computeInvoiceContentHash(tenantId, rec) {
  const key = [
    tenantId,
    String(rec.provider || '').trim().toUpperCase(),
    String(rec.invoiceNumber || '').trim().toUpperCase(),
    String(rec.invoiceDate || rec.period || '').trim(),
    String(rec.cupsOrRef || '').trim().toUpperCase().replace(/\s+/g, ''),
    Number(rec.totalEur || 0).toFixed(2),
  ].join('|');
  return computeSha256(key);
}

function makeDbUnavailableError() {
  const err = new Error('Servicio de base de datos no disponible (modo seguro fail-closed).');
  err.code = 'DB_UNAVAILABLE';
  err.statusCode = 503;
  return err;
}

/**
 * Repositorio degradado de solo lectura pública cuando DATABASE_URL está configurado
 * pero PostgreSQL es inaccesible o inválido.
 * CRÍTICO: NUNCA degrada silenciosamente a SQLite ni permite escrituras/captación.
 */
function createDegradedCatalogRepository(catalog, errorCode) {
  const fail = async () => {
    throw makeDbUnavailableError();
  };

  return {
    catalogVersion: catalog.catalogVersion,
    persistenceMeta: {
      adapter: 'postgres_unavailable',
      durable: false,
      ephemeral: true,
      connected: false,
      migrated: false,
      migrationsVersion: null,
      errorCode: String(errorCode || 'POSTGRES_CONNECTION_FAILED'),
    },

    async ping() {
      return false;
    },

    // Lectura pública anónima del catálogo estático sin comisiones (mantiene útil la app)
    async listTariffs() {
      return catalog.tariffs.map((t) => ({ ...t }));
    },
    async listEnterpriseTelecom() {
      return catalog.enterpriseTelecom.map((item) => ({ ...item }));
    },

    // Todas las operaciones privadas o de escritura fallan cerradas (503)
    withTransaction: fail,
    ensureTenant: fail,
    createTariff: fail,
    updateTariff: fail,
    resetTariffs: fail,
    createEnterpriseTelecom: fail,
    updateEnterpriseTelecom: fail,
    resetEnterpriseTelecom: fail,
    getPartnerSettings: fail,
    updatePartnerSettings: fail,
    listExpedientes: fail,
    getExpediente: fail,
    insertExpediente: fail,
    updateExpediente: fail,
    deleteExpediente: fail,
    listB2BInvoices: fail,
    getB2BInvoice: fail,
    findB2BInvoiceByHash: fail,
    insertB2BInvoice: fail,
    updateB2BInvoice: fail,
    deleteB2BInvoice: fail,
    listCollaborators: fail,
    findCollaboratorByCode: fail,
    insertCollaborator: fail,
    deleteCollaborator: fail,
    getIdempotency: fail,
    saveIdempotency: fail,
    consumeRateLimit: async () => ({
      allowed: true,
      count: 0,
      remaining: 1,
      retryAfterSec: 1,
    }),
    revokeSession: fail,
    isSessionRevoked: async () => true, // Fail-closed: ninguna sesión activa sin DB
    getLoginLockout: fail,
    recordLoginFailure: fail,
    clearLoginFailures: fail,
    appendAuditLog: async () => null, // No rompe respuestas 401/503
    listAuditLogs: fail,
    exportTenantSnapshot: fail,
    saveBackup: fail,
    listBackups: fail,
    restoreTenantSnapshot: fail,
    async close() {},
  };
}

/**
 * Factoría de persistencia explícita:
 * - Si existe DATABASE_URL (o options.databaseUrl): conecta exclusivamente a PostgreSQL real.
 *   Si la URL es falsa o la DB está caída, NUNCA degrada a SQLite; entra en modo fail-closed.
 * - Si NO existe DATABASE_URL: usa SQLite en memoria (o ruta explícita de fixture local)
 *   marcado como `durable: false, ephemeral: true` (modo demo cerrado para PII real).
 */
export async function createRepository(options = {}) {
  const catalog = loadPublicCatalog();
  const databaseUrl =
    options.databaseUrl !== undefined
      ? String(options.databaseUrl || '').trim()
      : String(process.env.DATABASE_URL || '').trim();

  if (databaseUrl) {
    const validScheme =
      databaseUrl.startsWith('postgres://') || databaseUrl.startsWith('postgresql://');
    if (!validScheme) {
      return createDegradedCatalogRepository(catalog, 'INVALID_DATABASE_URL_SCHEME');
    }

    try {
      return await createPostgresRepository({
        databaseUrl,
        catalog,
        schemaVersion: SCHEMA_VERSION,
        defaultTenantId: DEFAULT_TENANT_ID,
        defaultPartnerSettings: DEFAULT_PARTNER_SETTINGS,
        computeSha256,
        computeInvoiceContentHash,
        poolOptions: options.poolOptions,
      });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err && err.code
          ? String(err.code)
          : 'POSTGRES_UNREACHABLE';
      return createDegradedCatalogRepository(catalog, code);
    }
  }

  return createSqliteFixtureRepository({
    dbPath: options.dbPath || process.env.FE_DEMO_SQLITE_PATH || ':memory:',
    catalog,
    schemaVersion: SCHEMA_VERSION,
    defaultTenantId: DEFAULT_TENANT_ID,
    defaultPartnerSettings: DEFAULT_PARTNER_SETTINGS,
    computeSha256,
    computeInvoiceContentHash,
  });
}
