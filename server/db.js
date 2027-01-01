import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CATALOG_PATH = path.join(ROOT_DIR, 'src', 'data', 'catalog.v1.json');
const MIGRATION_001_PATH = path.join(ROOT_DIR, 'db', 'migrations', '001_init.sql');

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

export function loadUnifiedCatalog() {
  const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf-8'));
  return {
    catalogVersion: String(raw.catalogVersion || '1.1.0'),
    updatedAt: String(raw.updatedAt || '2027-01-01'),
    tariffs: Array.isArray(raw.tariffs) ? raw.tariffs : [],
    enterpriseTelecom: Array.isArray(raw.enterpriseTelecom) ? raw.enterpriseTelecom : [],
  };
}

async function openSqlite(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  if (typeof process.versions?.bun === 'string') {
    const mod = await import('bun:sqlite');
    return new mod.Database(dbPath, { create: true });
  }
  const mod = await import('node:sqlite');
  return new mod.DatabaseSync(dbPath);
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

/**
 * Repositorio transaccional multi-tenant respaldado por SQLite (WAL + BEGIN IMMEDIATE).
 * En producción real debe sustituirse o enlazarse a PostgreSQL gestionado (DATABASE_URL).
 */
export async function createRepository(options = {}) {
  const isVercel = Boolean(process.env.VERCEL);
  const dbPath =
    options.dbPath ||
    process.env.FE_DB_PATH ||
    (isVercel
      ? '/tmp/factura-escudo-runtime/factura-escudo.sqlite'
      : path.join(ROOT_DIR, '.runtime-data', 'factura-escudo.sqlite'));

  const db = await openSqlite(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  const migrationSql = fs.readFileSync(MIGRATION_001_PATH, 'utf-8');
  db.exec(migrationSql);

  const hasMig = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(SCHEMA_VERSION);
  if (!hasMig) {
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      SCHEMA_VERSION,
      new Date().toISOString()
    );
  }

  const catalog = loadUnifiedCatalog();

  function withTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  function ensureTenant(tenantId, tenantName = tenantId) {
    const existing = db.prepare('SELECT id FROM tenants WHERE id = ?').get(tenantId);
    if (!existing) {
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare('INSERT OR IGNORE INTO tenants (id, name, created_at) VALUES (?, ?, ?)').run(
          tenantId,
          tenantName,
          now
        );
        db.prepare(
          'INSERT OR IGNORE INTO partner_settings (tenant_id, updated_at, payload_json) VALUES (?, ?, ?)'
        ).run(tenantId, now, JSON.stringify(DEFAULT_PARTNER_SETTINGS));

        const insTariff = db.prepare(
          'INSERT OR IGNORE INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
        );
        for (const t of catalog.tariffs) {
          insTariff.run(tenantId, t.id, t.updatedAt || now.slice(0, 10), JSON.stringify(t));
        }

        const insB2b = db.prepare(
          'INSERT OR IGNORE INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
        );
        for (const item of catalog.enterpriseTelecom) {
          insB2b.run(tenantId, item.id, item.updatedAt || now.slice(0, 10), JSON.stringify(item));
        }
      });
    }
  }

  ensureTenant(DEFAULT_TENANT_ID, 'Tenant Público / Base');

  const persistenceMeta = {
    adapter: 'sqlite_transactional',
    ephemeral: dbPath === ':memory:' || (isVercel && !process.env.DATABASE_URL),
    productionReady: Boolean(process.env.DATABASE_URL),
    migrationsVersion: SCHEMA_VERSION,
  };

  return {
    db,
    dbPath,
    catalogVersion: catalog.catalogVersion,
    persistenceMeta,
    withTransaction,
    ensureTenant,

    // --- Catálogo (tariffs & enterprise_telecom) ---
    listTariffs(tenantId = DEFAULT_TENANT_ID) {
      ensureTenant(tenantId);
      const rows = db
        .prepare('SELECT payload_json FROM tariffs WHERE tenant_id = ? ORDER BY rowid ASC')
        .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    createTariff(tenantId, tariff) {
      ensureTenant(tenantId);
      const today = new Date().toISOString().slice(0, 10);
      const entry = {
        ...tariff,
        id: String(tariff.id || `custom-${crypto.randomUUID().slice(0, 8)}`),
        updatedAt: today,
      };
      db.prepare(
        'INSERT OR REPLACE INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
      ).run(tenantId, entry.id, today, JSON.stringify(entry));
      return entry;
    },

    updateTariff(tenantId, id, patch) {
      ensureTenant(tenantId);
      const row = db
        .prepare('SELECT payload_json FROM tariffs WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      if (!row) return null;
      const today = new Date().toISOString().slice(0, 10);
      const updated = {
        ...JSON.parse(row.payload_json),
        ...patch,
        id,
        updatedAt: today,
      };
      db.prepare('UPDATE tariffs SET updated_at = ?, payload_json = ? WHERE tenant_id = ? AND id = ?').run(
        today,
        JSON.stringify(updated),
        tenantId,
        id
      );
      return updated;
    },

    resetTariffs(tenantId) {
      ensureTenant(tenantId);
      const fresh = loadUnifiedCatalog().tariffs;
      withTransaction(() => {
        db.prepare('DELETE FROM tariffs WHERE tenant_id = ?').run(tenantId);
        const ins = db.prepare(
          'INSERT INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
        );
        for (const t of fresh) {
          ins.run(tenantId, t.id, t.updatedAt || '2027-01-01', JSON.stringify(t));
        }
      });
      return this.listTariffs(tenantId);
    },

    listEnterpriseTelecom(tenantId = DEFAULT_TENANT_ID) {
      ensureTenant(tenantId);
      const rows = db
        .prepare('SELECT payload_json FROM enterprise_telecom WHERE tenant_id = ? ORDER BY rowid ASC')
        .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    createEnterpriseTelecom(tenantId, entryInput) {
      ensureTenant(tenantId);
      const today = new Date().toISOString().slice(0, 10);
      const entry = {
        ...entryInput,
        id: String(entryInput.id || `b2b-custom-${crypto.randomUUID().slice(0, 8)}`),
        updatedAt: today,
        verifiedAt: entryInput.verifiedAt || today,
      };
      db.prepare(
        'INSERT OR REPLACE INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
      ).run(tenantId, entry.id, today, JSON.stringify(entry));
      return entry;
    },

    updateEnterpriseTelecom(tenantId, id, patch) {
      ensureTenant(tenantId);
      const row = db
        .prepare('SELECT payload_json FROM enterprise_telecom WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      if (!row) return null;
      const today = new Date().toISOString().slice(0, 10);
      const updated = {
        ...JSON.parse(row.payload_json),
        ...patch,
        id,
        updatedAt: today,
      };
      db.prepare(
        'UPDATE enterprise_telecom SET updated_at = ?, payload_json = ? WHERE tenant_id = ? AND id = ?'
      ).run(today, JSON.stringify(updated), tenantId, id);
      return updated;
    },

    resetEnterpriseTelecom(tenantId) {
      ensureTenant(tenantId);
      const fresh = loadUnifiedCatalog().enterpriseTelecom;
      withTransaction(() => {
        db.prepare('DELETE FROM enterprise_telecom WHERE tenant_id = ?').run(tenantId);
        const ins = db.prepare(
          'INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
        );
        for (const item of fresh) {
          ins.run(tenantId, item.id, item.updatedAt || '2027-01-01', JSON.stringify(item));
        }
      });
      return this.listEnterpriseTelecom(tenantId);
    },

    // --- Partner Settings ---
    getPartnerSettings(tenantId) {
      ensureTenant(tenantId);
      const row = db
        .prepare('SELECT payload_json FROM partner_settings WHERE tenant_id = ?')
        .get(tenantId);
      return row ? JSON.parse(row.payload_json) : { ...DEFAULT_PARTNER_SETTINGS };
    },

    updatePartnerSettings(tenantId, nextSettings) {
      ensureTenant(tenantId);
      const now = new Date().toISOString();
      db.prepare(
        'INSERT OR REPLACE INTO partner_settings (tenant_id, updated_at, payload_json) VALUES (?, ?, ?)'
      ).run(tenantId, now, JSON.stringify(nextSettings));
      return nextSettings;
    },

    // --- Expedientes ---
    listExpedientes(tenantId, ownerUserId = null) {
      ensureTenant(tenantId);
      const rows = ownerUserId
        ? db
            .prepare(
              'SELECT payload_json FROM expedientes WHERE tenant_id = ? AND owner_user_id = ? ORDER BY created_at DESC'
            )
            .all(tenantId, ownerUserId)
        : db
            .prepare('SELECT payload_json FROM expedientes WHERE tenant_id = ? ORDER BY created_at DESC')
            .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    getExpediente(tenantId, id) {
      const row = db
        .prepare('SELECT payload_json, owner_user_id FROM expedientes WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      if (!row) return null;
      return { record: JSON.parse(row.payload_json), ownerUserId: row.owner_user_id };
    },

    insertExpediente(tenantId, exp) {
      ensureTenant(tenantId);
      const now = new Date().toISOString();
      const record = { ...exp, tenantId };
      db.prepare(
        'INSERT INTO expedientes (id, tenant_id, owner_user_id, created_at, updated_at, status, cups_or_line, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        record.id,
        tenantId,
        record.ownerUserId || null,
        record.createdAt || now,
        now,
        record.status,
        record.cupsOrLine || '',
        JSON.stringify(record)
      );
      return record;
    },

    updateExpediente(tenantId, id, nextRecord) {
      const now = new Date().toISOString();
      const record = { ...nextRecord, tenantId, id };
      db.prepare(
        'UPDATE expedientes SET updated_at = ?, status = ?, cups_or_line = ?, payload_json = ? WHERE tenant_id = ? AND id = ?'
      ).run(now, record.status, record.cupsOrLine || '', JSON.stringify(record), tenantId, id);
      return record;
    },

    deleteExpediente(tenantId, id) {
      const info = db
        .prepare('DELETE FROM expedientes WHERE tenant_id = ? AND id = ?')
        .run(tenantId, id);
      return Number(info?.changes || 0) > 0;
    },

    // --- B2B Invoices (con deduplicación por hash) ---
    listB2BInvoices(tenantId, ownerUserId = null) {
      ensureTenant(tenantId);
      const rows = ownerUserId
        ? db
            .prepare(
              'SELECT payload_json FROM b2b_invoices WHERE tenant_id = ? AND owner_user_id = ? ORDER BY created_at DESC'
            )
            .all(tenantId, ownerUserId)
        : db
            .prepare('SELECT payload_json FROM b2b_invoices WHERE tenant_id = ? ORDER BY created_at DESC')
            .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    getB2BInvoice(tenantId, id) {
      const row = db
        .prepare('SELECT payload_json, owner_user_id FROM b2b_invoices WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      if (!row) return null;
      return { record: JSON.parse(row.payload_json), ownerUserId: row.owner_user_id };
    },

    findB2BInvoiceByHash(tenantId, contentHash) {
      const row = db
        .prepare('SELECT payload_json FROM b2b_invoices WHERE tenant_id = ? AND content_hash = ?')
        .get(tenantId, contentHash);
      return row ? JSON.parse(row.payload_json) : null;
    },

    insertB2BInvoice(tenantId, rec) {
      ensureTenant(tenantId);
      const contentHash = rec.contentHash || computeInvoiceContentHash(tenantId, rec);
      const existing = this.findB2BInvoiceByHash(tenantId, contentHash);
      if (existing) {
        return { duplicate: true, record: existing };
      }
      const record = { ...rec, tenantId, contentHash };
      db.prepare(
        'INSERT INTO b2b_invoices (id, tenant_id, owner_user_id, content_hash, created_at, period, status, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        record.id,
        tenantId,
        record.ownerUserId || null,
        contentHash,
        record.createdAt,
        record.period,
        record.status,
        JSON.stringify(record)
      );
      return { duplicate: false, record };
    },

    updateB2BInvoice(tenantId, id, nextRecord) {
      const contentHash = computeInvoiceContentHash(tenantId, nextRecord);
      const record = { ...nextRecord, tenantId, id, contentHash };
      db.prepare(
        'UPDATE b2b_invoices SET content_hash = ?, period = ?, status = ?, payload_json = ? WHERE tenant_id = ? AND id = ?'
      ).run(contentHash, record.period, record.status, JSON.stringify(record), tenantId, id);
      return record;
    },

    deleteB2BInvoice(tenantId, id) {
      const info = db
        .prepare('DELETE FROM b2b_invoices WHERE tenant_id = ? AND id = ?')
        .run(tenantId, id);
      return Number(info?.changes || 0) > 0;
    },

    // --- Collaborators ---
    listCollaborators(tenantId) {
      ensureTenant(tenantId);
      const rows = db
        .prepare('SELECT payload_json FROM collaborators WHERE tenant_id = ? ORDER BY created_at DESC')
        .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    findCollaboratorByCode(tenantId, code) {
      const row = db
        .prepare('SELECT payload_json FROM collaborators WHERE tenant_id = ? AND UPPER(code) = UPPER(?)')
        .get(tenantId, code);
      return row ? JSON.parse(row.payload_json) : null;
    },

    insertCollaborator(tenantId, col) {
      ensureTenant(tenantId);
      const record = { ...col, tenantId };
      db.prepare(
        'INSERT INTO collaborators (id, tenant_id, code, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
      ).run(record.id, tenantId, record.code.toUpperCase(), record.createdAt, JSON.stringify(record));
      return record;
    },

    deleteCollaborator(tenantId, id) {
      const info = db
        .prepare('DELETE FROM collaborators WHERE tenant_id = ? AND id = ?')
        .run(tenantId, id);
      return Number(info?.changes || 0) > 0;
    },

    // --- Idempotencia ---
    getIdempotency(tenantId, route, key) {
      const row = db
        .prepare(
          'SELECT response_status, response_json FROM idempotency_keys WHERE key = ? AND tenant_id = ? AND route = ?'
        )
        .get(key, tenantId, route);
      if (!row) return null;
      return { status: row.response_status, body: JSON.parse(row.response_json) };
    },

    saveIdempotency(tenantId, route, key, status, body) {
      db.prepare(
        'INSERT OR IGNORE INTO idempotency_keys (key, tenant_id, route, response_status, response_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(key, tenantId, route, status, JSON.stringify(body), new Date().toISOString());
    },

    // --- Audit Logs (estrictamente sin PII) ---
    appendAuditLog(entry) {
      const id = `AUDLOG-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO audit_logs (id, tenant_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        id,
        entry.tenantId || DEFAULT_TENANT_ID,
        entry.actorId || 'anonymous',
        entry.actorRole || 'anonymous',
        entry.action,
        entry.resourceType,
        entry.resourceId || null,
        entry.outcome || 'allowed',
        entry.requestId || crypto.randomUUID(),
        now,
        JSON.stringify(entry.meta || {})
      );
      return id;
    },

    listAuditLogs(tenantId, limit = 100) {
      const safeLimit = Math.max(1, Math.min(250, Number(limit) || 100));
      const rows = db
        .prepare(
          'SELECT id, tenant_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, created_at FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(tenantId, safeLimit);
      return rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id || undefined,
        outcome: r.outcome,
        requestId: r.request_id,
        createdAt: r.created_at,
      }));
    },

    // --- Snapshots, backups versionados y restore transaccional ---
    exportTenantSnapshot(tenantId) {
      ensureTenant(tenantId);
      const store = {
        tariffs: this.listTariffs(tenantId),
        enterpriseTelecom: this.listEnterpriseTelecom(tenantId),
        expedientes: this.listExpedientes(tenantId),
        b2bInvoices: this.listB2BInvoices(tenantId),
        collaborators: this.listCollaborators(tenantId),
        partnerSettings: this.getPartnerSettings(tenantId),
      };
      const serialized = JSON.stringify(store);
      return {
        version: '2.0',
        schemaVersion: SCHEMA_VERSION,
        tenantId,
        checksumSha256: computeSha256(serialized),
        exportedAt: new Date().toISOString(),
        store,
      };
    },

    saveBackup(tenantId, actorId, reason) {
      const snap = this.exportTenantSnapshot(tenantId);
      const id = `BKP-${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        'INSERT INTO store_backups (id, tenant_id, schema_version, checksum_sha256, created_by, created_at, reason, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        id,
        tenantId,
        SCHEMA_VERSION,
        snap.checksumSha256,
        actorId,
        snap.exportedAt,
        reason,
        JSON.stringify(snap)
      );
      return {
        id,
        schemaVersion: SCHEMA_VERSION,
        checksumSha256: snap.checksumSha256,
        createdAt: snap.exportedAt,
        reason,
      };
    },

    listBackups(tenantId, limit = 20) {
      const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));
      return db
        .prepare(
          'SELECT id, schema_version, checksum_sha256, created_by, created_at, reason FROM store_backups WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(tenantId, safeLimit);
    },

    restoreTenantSnapshot(tenantId, incomingStore, actorId) {
      ensureTenant(tenantId);
      const preBackup = this.saveBackup(tenantId, actorId, 'pre_restore_auto');
      const now = new Date().toISOString();

      withTransaction(() => {
        if (Array.isArray(incomingStore.tariffs) && incomingStore.tariffs.length > 0) {
          db.prepare('DELETE FROM tariffs WHERE tenant_id = ?').run(tenantId);
          const insT = db.prepare(
            'INSERT INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
          );
          for (const t of incomingStore.tariffs) {
            insT.run(tenantId, String(t.id), String(t.updatedAt || now.slice(0, 10)), JSON.stringify(t));
          }
        }
        if (Array.isArray(incomingStore.enterpriseTelecom) && incomingStore.enterpriseTelecom.length > 0) {
          db.prepare('DELETE FROM enterprise_telecom WHERE tenant_id = ?').run(tenantId);
          const insE = db.prepare(
            'INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
          );
          for (const item of incomingStore.enterpriseTelecom) {
            insE.run(tenantId, String(item.id), String(item.updatedAt || now.slice(0, 10)), JSON.stringify(item));
          }
        }
        if (Array.isArray(incomingStore.expedientes)) {
          db.prepare('DELETE FROM expedientes WHERE tenant_id = ?').run(tenantId);
          const insExp = db.prepare(
            'INSERT INTO expedientes (id, tenant_id, owner_user_id, created_at, updated_at, status, cups_or_line, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          );
          for (const e of incomingStore.expedientes) {
            const scoped = { ...e, tenantId };
            insExp.run(
              String(scoped.id),
              tenantId,
              scoped.ownerUserId || null,
              String(scoped.createdAt || now),
              now,
              String(scoped.status || 'lead'),
              String(scoped.cupsOrLine || ''),
              JSON.stringify(scoped)
            );
          }
        }
        if (Array.isArray(incomingStore.b2bInvoices)) {
          db.prepare('DELETE FROM b2b_invoices WHERE tenant_id = ?').run(tenantId);
          const insInv = db.prepare(
            'INSERT OR IGNORE INTO b2b_invoices (id, tenant_id, owner_user_id, content_hash, created_at, period, status, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          );
          for (const inv of incomingStore.b2bInvoices) {
            const hash = computeInvoiceContentHash(tenantId, inv);
            const scoped = { ...inv, tenantId, contentHash: hash };
            insInv.run(
              String(scoped.id),
              tenantId,
              scoped.ownerUserId || null,
              hash,
              String(scoped.createdAt || now),
              String(scoped.period || now.slice(0, 7)),
              String(scoped.status || 'borrador'),
              JSON.stringify(scoped)
            );
          }
        }
        if (Array.isArray(incomingStore.collaborators)) {
          db.prepare('DELETE FROM collaborators WHERE tenant_id = ?').run(tenantId);
          const insCol = db.prepare(
            'INSERT OR IGNORE INTO collaborators (id, tenant_id, code, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
          );
          for (const c of incomingStore.collaborators) {
            const scoped = { ...c, tenantId };
            insCol.run(
              String(scoped.id),
              tenantId,
              String(scoped.code || '').toUpperCase(),
              String(scoped.createdAt || now),
              JSON.stringify(scoped)
            );
          }
        }
        if (incomingStore.partnerSettings && typeof incomingStore.partnerSettings === 'object') {
          db.prepare(
            'INSERT OR REPLACE INTO partner_settings (tenant_id, updated_at, payload_json) VALUES (?, ?, ?)'
          ).run(tenantId, now, JSON.stringify(incomingStore.partnerSettings));
        }
      });

      return {
        preBackupId: preBackup.id,
        store: this.exportTenantSnapshot(tenantId).store,
      };
    },

    close() {
      if (typeof db.close === 'function') {
        db.close();
      }
    },
  };
}
