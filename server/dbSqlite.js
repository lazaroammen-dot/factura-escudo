import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SQLITE_MIGRATION_001_PATH = path.join(ROOT_DIR, 'db', 'migrations', '001_init.sql');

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

/**
 * Adaptador SQLite EXCLUSIVO para modo demostración, fixtures sintéticos y pruebas unitarias.
 * Nunca escribe datos reales en /tmp ni se declara durable para producción.
 * Expone la misma interfaz asíncrona que dbPostgres.js.
 */
export async function createSqliteFixtureRepository({
  dbPath,
  catalog,
  schemaVersion,
  defaultTenantId,
  defaultPartnerSettings,
  computeSha256,
  computeInvoiceContentHash,
}) {
  // Nunca usar /tmp para almacenar datos reales en serverless; demo/Vercel usa :memory:
  const safePath =
    dbPath && !String(dbPath).startsWith('/tmp/')
      ? dbPath
      : dbPath === ':memory:' || !dbPath || Boolean(process.env.VERCEL)
        ? ':memory:'
        : dbPath;

  const db = await openSqlite(safePath);
  if (safePath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  const migrationSql = fs.readFileSync(SQLITE_MIGRATION_001_PATH, 'utf-8');
  db.exec(migrationSql);

  const hasMig = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(schemaVersion);
  if (!hasMig) {
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      schemaVersion,
      new Date().toISOString()
    );
  }

  let inTransaction = false;

  async function withTransaction(fn) {
    if (inTransaction) {
      return fn();
    }
    inTransaction = true;
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = await fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignorar fallo de rollback
      }
      throw err;
    } finally {
      inTransaction = false;
    }
  }

  async function ensureTenant(tenantId, tenantName = tenantId) {
    const existing = db.prepare('SELECT id FROM tenants WHERE id = ?').get(tenantId);
    if (!existing) {
      const now = new Date().toISOString();
      await withTransaction(async () => {
        db.prepare('INSERT OR IGNORE INTO tenants (id, name, created_at) VALUES (?, ?, ?)').run(
          tenantId,
          tenantName,
          now
        );
        db.prepare(
          'INSERT OR IGNORE INTO partner_settings (tenant_id, updated_at, payload_json) VALUES (?, ?, ?)'
        ).run(tenantId, now, JSON.stringify(defaultPartnerSettings));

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

  await ensureTenant(defaultTenantId, 'Tenant Demo / Fixtures');

  const persistenceMeta = {
    adapter: 'sqlite_demo_fixture',
    durable: false,
    ephemeral: true,
    connected: true,
    migrated: true,
    migrationsVersion: schemaVersion,
  };

  return {
    db,
    dbPath: safePath,
    catalogVersion: catalog.catalogVersion,
    persistenceMeta,
    withTransaction,
    ensureTenant,

    async ping() {
      try {
        const row = db.prepare('SELECT 1 AS ok').get();
        return Number(row?.ok) === 1;
      } catch {
        return false;
      }
    },

    // --- Catálogo ---
    async listTariffs(tenantId = defaultTenantId) {
      await ensureTenant(tenantId);
      const rows = db
        .prepare('SELECT payload_json FROM tariffs WHERE tenant_id = ? ORDER BY rowid ASC')
        .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    async createTariff(tenantId, tariff) {
      await ensureTenant(tenantId);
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

    async updateTariff(tenantId, id, patch) {
      await ensureTenant(tenantId);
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

    async resetTariffs(tenantId, freshTariffs = catalog.tariffs) {
      await ensureTenant(tenantId);
      await withTransaction(async () => {
        db.prepare('DELETE FROM tariffs WHERE tenant_id = ?').run(tenantId);
        const ins = db.prepare(
          'INSERT INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
        );
        for (const t of freshTariffs) {
          ins.run(tenantId, t.id, t.updatedAt || '2027-01-01', JSON.stringify(t));
        }
      });
      return this.listTariffs(tenantId);
    },

    async listEnterpriseTelecom(tenantId = defaultTenantId) {
      await ensureTenant(tenantId);
      const rows = db
        .prepare('SELECT payload_json FROM enterprise_telecom WHERE tenant_id = ? ORDER BY rowid ASC')
        .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    async createEnterpriseTelecom(tenantId, entryInput) {
      await ensureTenant(tenantId);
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

    async updateEnterpriseTelecom(tenantId, id, patch) {
      await ensureTenant(tenantId);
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

    async resetEnterpriseTelecom(tenantId, freshEnterprise = catalog.enterpriseTelecom) {
      await ensureTenant(tenantId);
      await withTransaction(async () => {
        db.prepare('DELETE FROM enterprise_telecom WHERE tenant_id = ?').run(tenantId);
        const ins = db.prepare(
          'INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES (?, ?, ?, ?)'
        );
        for (const item of freshEnterprise) {
          ins.run(tenantId, item.id, item.updatedAt || '2027-01-01', JSON.stringify(item));
        }
      });
      return this.listEnterpriseTelecom(tenantId);
    },

    // --- Partner Settings ---
    async getPartnerSettings(tenantId) {
      await ensureTenant(tenantId);
      const row = db
        .prepare('SELECT payload_json FROM partner_settings WHERE tenant_id = ?')
        .get(tenantId);
      return row ? JSON.parse(row.payload_json) : { ...defaultPartnerSettings };
    },

    async updatePartnerSettings(tenantId, nextSettings) {
      await ensureTenant(tenantId);
      const now = new Date().toISOString();
      db.prepare(
        'INSERT OR REPLACE INTO partner_settings (tenant_id, updated_at, payload_json) VALUES (?, ?, ?)'
      ).run(tenantId, now, JSON.stringify(nextSettings));
      return nextSettings;
    },

    // --- Expedientes ---
    async listExpedientes(tenantId, ownerUserId = null) {
      await ensureTenant(tenantId);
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

    async getExpediente(tenantId, id) {
      const row = db
        .prepare('SELECT payload_json, owner_user_id FROM expedientes WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      if (!row) return null;
      return { record: JSON.parse(row.payload_json), ownerUserId: row.owner_user_id };
    },

    async insertExpediente(tenantId, exp) {
      await ensureTenant(tenantId);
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

    async updateExpediente(tenantId, id, nextRecord) {
      const now = new Date().toISOString();
      const record = { ...nextRecord, tenantId, id };
      db.prepare(
        'UPDATE expedientes SET updated_at = ?, status = ?, cups_or_line = ?, payload_json = ? WHERE tenant_id = ? AND id = ?'
      ).run(now, record.status, record.cupsOrLine || '', JSON.stringify(record), tenantId, id);
      return record;
    },

    async deleteExpediente(tenantId, id) {
      const info = db
        .prepare('DELETE FROM expedientes WHERE tenant_id = ? AND id = ?')
        .run(tenantId, id);
      return Number(info?.changes || 0) > 0;
    },

    // --- B2B Invoices ---
    async listB2BInvoices(tenantId, ownerUserId = null) {
      await ensureTenant(tenantId);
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

    async getB2BInvoice(tenantId, id) {
      const row = db
        .prepare('SELECT payload_json, owner_user_id FROM b2b_invoices WHERE tenant_id = ? AND id = ?')
        .get(tenantId, id);
      if (!row) return null;
      return { record: JSON.parse(row.payload_json), ownerUserId: row.owner_user_id };
    },

    async findB2BInvoiceByHash(tenantId, contentHash) {
      const row = db
        .prepare('SELECT payload_json FROM b2b_invoices WHERE tenant_id = ? AND content_hash = ?')
        .get(tenantId, contentHash);
      return row ? JSON.parse(row.payload_json) : null;
    },

    async insertB2BInvoice(tenantId, rec) {
      await ensureTenant(tenantId);
      const contentHash = rec.contentHash || computeInvoiceContentHash(tenantId, rec);
      const existing = await this.findB2BInvoiceByHash(tenantId, contentHash);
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

    async updateB2BInvoice(tenantId, id, nextRecord) {
      const contentHash = computeInvoiceContentHash(tenantId, nextRecord);
      const record = { ...nextRecord, tenantId, id, contentHash };
      db.prepare(
        'UPDATE b2b_invoices SET content_hash = ?, period = ?, status = ?, payload_json = ? WHERE tenant_id = ? AND id = ?'
      ).run(contentHash, record.period, record.status, JSON.stringify(record), tenantId, id);
      return record;
    },

    async deleteB2BInvoice(tenantId, id) {
      const info = db
        .prepare('DELETE FROM b2b_invoices WHERE tenant_id = ? AND id = ?')
        .run(tenantId, id);
      return Number(info?.changes || 0) > 0;
    },

    // --- Collaborators ---
    async listCollaborators(tenantId) {
      await ensureTenant(tenantId);
      const rows = db
        .prepare('SELECT payload_json FROM collaborators WHERE tenant_id = ? ORDER BY created_at DESC')
        .all(tenantId);
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    async findCollaboratorByCode(tenantId, code) {
      const row = db
        .prepare('SELECT payload_json FROM collaborators WHERE tenant_id = ? AND UPPER(code) = UPPER(?)')
        .get(tenantId, code);
      return row ? JSON.parse(row.payload_json) : null;
    },

    async insertCollaborator(tenantId, col) {
      await ensureTenant(tenantId);
      const record = { ...col, tenantId };
      db.prepare(
        'INSERT INTO collaborators (id, tenant_id, code, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
      ).run(record.id, tenantId, record.code.toUpperCase(), record.createdAt, JSON.stringify(record));
      return record;
    },

    async deleteCollaborator(tenantId, id) {
      const info = db
        .prepare('DELETE FROM collaborators WHERE tenant_id = ? AND id = ?')
        .run(tenantId, id);
      return Number(info?.changes || 0) > 0;
    },

    // --- Idempotencia ---
    async getIdempotency(tenantId, route, key) {
      const row = db
        .prepare(
          'SELECT response_status, response_json FROM idempotency_keys WHERE key = ? AND tenant_id = ? AND route = ?'
        )
        .get(key, tenantId, route);
      if (!row) return null;
      return { status: row.response_status, body: JSON.parse(row.response_json) };
    },

    async saveIdempotency(tenantId, route, key, status, body) {
      const info = db
        .prepare(
          'INSERT OR IGNORE INTO idempotency_keys (key, tenant_id, route, response_status, response_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(key, tenantId, route, status, JSON.stringify(body), new Date().toISOString());
      return Number(info?.changes || 0) > 0;
    },

    // --- Rate limit persistido en DB ---
    async consumeRateLimit(bucketKey, windowMs, maxRequests) {
      const now = Date.now();
      const nextReset = now + windowMs;
      const existing = db
        .prepare('SELECT count, reset_at_ms FROM rate_limit_buckets WHERE bucket_key = ?')
        .get(bucketKey);

      if (!existing || Number(existing.reset_at_ms) <= now) {
        db.prepare(
          'INSERT OR REPLACE INTO rate_limit_buckets (bucket_key, count, reset_at_ms) VALUES (?, ?, ?)'
        ).run(bucketKey, 1, nextReset);
        return {
          allowed: 1 <= maxRequests,
          count: 1,
          remaining: Math.max(0, maxRequests - 1),
          retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
        };
      }

      const nextCount = Number(existing.count) + 1;
      db.prepare('UPDATE rate_limit_buckets SET count = ? WHERE bucket_key = ?').run(
        nextCount,
        bucketKey
      );
      return {
        allowed: nextCount <= maxRequests,
        count: nextCount,
        remaining: Math.max(0, maxRequests - nextCount),
        retryAfterSec: Math.max(1, Math.ceil((Number(existing.reset_at_ms) - now) / 1000)),
      };
    },

    // --- Sesiones revocables ---
    async revokeSession(sid, expiresAtSec) {
      if (!sid) return;
      db.prepare(
        'INSERT OR IGNORE INTO revoked_sessions (sid, revoked_at, expires_at_sec) VALUES (?, ?, ?)'
      ).run(
        String(sid),
        new Date().toISOString(),
        Number(expiresAtSec) || Math.floor(Date.now() / 1000) + 86400
      );
    },

    async isSessionRevoked(sid) {
      if (!sid) return false;
      const row = db.prepare('SELECT 1 AS ok FROM revoked_sessions WHERE sid = ?').get(String(sid));
      return Boolean(row);
    },

    // --- Control de intentos de login ---
    async getLoginLockout(attemptKey) {
      const row = db
        .prepare('SELECT fail_count, locked_until_ms FROM login_attempts WHERE attempt_key = ?')
        .get(attemptKey);
      if (!row) return { locked: false, retryAfterSec: 0, failCount: 0 };
      const now = Date.now();
      const lockedUntil = Number(row.locked_until_ms || 0);
      if (lockedUntil > now) {
        return {
          locked: true,
          retryAfterSec: Math.max(1, Math.ceil((lockedUntil - now) / 1000)),
          failCount: Number(row.fail_count || 0),
        };
      }
      return { locked: false, retryAfterSec: 0, failCount: Number(row.fail_count || 0) };
    },

    async recordLoginFailure(attemptKey, maxFailures = 5, lockMs = 15 * 60 * 1000) {
      const now = Date.now();
      const existing = db
        .prepare('SELECT fail_count, locked_until_ms FROM login_attempts WHERE attempt_key = ?')
        .get(attemptKey);
      const resetWindow = existing && Number(existing.locked_until_ms) > 0 && Number(existing.locked_until_ms) <= now;
      const failCount = !existing || resetWindow ? 1 : Number(existing.fail_count) + 1;
      const lockedUntil = failCount >= maxFailures ? now + lockMs : 0;
      db.prepare(
        'INSERT OR REPLACE INTO login_attempts (attempt_key, fail_count, locked_until_ms, updated_at) VALUES (?, ?, ?, ?)'
      ).run(attemptKey, failCount, lockedUntil, new Date().toISOString());
      return { failCount, locked: lockedUntil > now };
    },

    async clearLoginFailures(attemptKey) {
      db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(attemptKey);
    },

    // --- Audit Logs ---
    async appendAuditLog(entry) {
      const id = `AUDLOG-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO audit_logs (id, tenant_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        id,
        entry.tenantId || defaultTenantId,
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

    async listAuditLogs(tenantId, limit = 100) {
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

    // --- Snapshots & Restore ---
    async exportTenantSnapshot(tenantId) {
      await ensureTenant(tenantId);
      const store = {
        tariffs: await this.listTariffs(tenantId),
        enterpriseTelecom: await this.listEnterpriseTelecom(tenantId),
        expedientes: await this.listExpedientes(tenantId),
        b2bInvoices: await this.listB2BInvoices(tenantId),
        collaborators: await this.listCollaborators(tenantId),
        partnerSettings: await this.getPartnerSettings(tenantId),
      };
      const serialized = JSON.stringify(store);
      return {
        version: '2.0',
        schemaVersion,
        tenantId,
        checksumSha256: computeSha256(serialized),
        exportedAt: new Date().toISOString(),
        store,
      };
    },

    async saveBackup(tenantId, actorId, reason) {
      const snap = await this.exportTenantSnapshot(tenantId);
      const id = `BKP-${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        'INSERT INTO store_backups (id, tenant_id, schema_version, checksum_sha256, created_by, created_at, reason, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        id,
        tenantId,
        schemaVersion,
        snap.checksumSha256,
        actorId,
        snap.exportedAt,
        reason,
        JSON.stringify(snap)
      );
      return {
        id,
        schemaVersion,
        checksumSha256: snap.checksumSha256,
        createdAt: snap.exportedAt,
        reason,
      };
    },

    async listBackups(tenantId, limit = 20) {
      const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20));
      return db
        .prepare(
          'SELECT id, schema_version, checksum_sha256, created_by, created_at, reason FROM store_backups WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(tenantId, safeLimit);
    },

    async restoreTenantSnapshot(tenantId, incomingStore, actorId) {
      await ensureTenant(tenantId);
      const preBackup = await this.saveBackup(tenantId, actorId, 'pre_restore_auto');
      const now = new Date().toISOString();

      await withTransaction(async () => {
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

      const refreshed = await this.exportTenantSnapshot(tenantId);
      return {
        preBackupId: preBackup.id,
        store: refreshed.store,
      };
    },

    async close() {
      if (typeof db.close === 'function') {
        db.close();
      }
    },
  };
}
