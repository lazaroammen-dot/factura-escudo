import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PG_MIGRATION_001_PATH = path.join(ROOT_DIR, 'db', 'migrations', 'postgres', '001_init.sql');

const MIGRATION_ADVISORY_LOCK_KEY = 74829104;

function parseJsonCol(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') return JSON.parse(val);
  return val;
}

function buildPoolConfig(databaseUrl, options = {}) {
  const sslEnv = String(process.env.DATABASE_SSL || '').toLowerCase();
  const wantsSsl =
    options.ssl === true ||
    sslEnv === 'true' ||
    sslEnv === 'require' ||
    /[?&]sslmode=(require|verify-full|verify-ca)/i.test(databaseUrl);

  return {
    connectionString: databaseUrl,
    max: Math.max(2, Math.min(20, Number(options.poolMax || process.env.PG_POOL_MAX || 8))),
    connectionTimeoutMillis: Number(options.connectionTimeoutMillis || 4000),
    idleTimeoutMillis: 15_000,
    statement_timeout: 15_000,
    ssl: wantsSsl
      ? { rejectUnauthorized: String(process.env.DATABASE_SSL_REJECT_UNAUTHORIZED || 'true') !== 'false' }
      : false,
  };
}

/**
 * Adaptador PostgreSQL real y durable para FacturaEscudo.
 * Incluye migraciones versionadas con advisory lock, transacciones ACID con AsyncLocalStorage,
 * bloqueo de fila FOR UPDATE en restores, idempotencia atómica ON CONFLICT,
 * rate-limit distribuido, revocación de sesiones y bloqueo de intentos de login.
 */
export async function createPostgresRepository({
  databaseUrl,
  catalog,
  schemaVersion,
  defaultTenantId,
  defaultPartnerSettings,
  computeSha256,
  computeInvoiceContentHash,
  poolOptions = {},
}) {
  const pool = new Pool(buildPoolConfig(databaseUrl, poolOptions));
  const txStorage = new AsyncLocalStorage();

  async function query(text, params = []) {
    const activeClient = txStorage.getStore();
    if (activeClient) {
      return activeClient.query(text, params);
    }
    return pool.query(text, params);
  }

  async function withTransaction(fn) {
    const existingClient = txStorage.getStore();
    if (existingClient) {
      return fn(existingClient);
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await txStorage.run(client, () => fn(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignorar fallo de rollback si la conexión se cerró
      }
      throw err;
    } finally {
      client.release();
    }
  }

  // Verificar conectividad activa y aplicar migraciones de forma idempotente bajo advisory lock
  try {
    await pool.query('SELECT 1 AS ok');
    const migrationSql = fs.readFileSync(PG_MIGRATION_001_PATH, 'utf-8');
    await withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
      await client.query(migrationSql);
      await client.query(
        'INSERT INTO schema_migrations (version, applied_at) VALUES ($1, NOW()) ON CONFLICT (version) DO NOTHING',
        [schemaVersion]
      );
    });
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }

  async function ensureTenant(tenantId, tenantName = tenantId) {
    const existing = await query('SELECT id FROM tenants WHERE id = $1', [tenantId]);
    if (existing.rowCount > 0) return;

    const today = new Date().toISOString().slice(0, 10);
    await withTransaction(async () => {
      await query(
        'INSERT INTO tenants (id, name, created_at) VALUES ($1, $2, NOW()) ON CONFLICT (id) DO NOTHING',
        [tenantId, tenantName]
      );
      await query(
        'INSERT INTO partner_settings (tenant_id, updated_at, payload_json) VALUES ($1, NOW(), $2::jsonb) ON CONFLICT (tenant_id) DO NOTHING',
        [tenantId, JSON.stringify(defaultPartnerSettings)]
      );
      for (const t of catalog.tariffs) {
        await query(
          'INSERT INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (tenant_id, id) DO NOTHING',
          [tenantId, t.id, t.updatedAt || today, JSON.stringify(t)]
        );
      }
      for (const item of catalog.enterpriseTelecom) {
        await query(
          'INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (tenant_id, id) DO NOTHING',
          [tenantId, item.id, item.updatedAt || today, JSON.stringify(item)]
        );
      }
    });
  }

  await ensureTenant(defaultTenantId, 'Tenant Público / Base');

  const persistenceMeta = {
    adapter: 'postgres_transactional',
    durable: true,
    ephemeral: false,
    connected: true,
    migrated: true,
    migrationsVersion: schemaVersion,
  };

  return {
    pool,
    catalogVersion: catalog.catalogVersion,
    persistenceMeta,
    withTransaction,
    ensureTenant,

    async ping() {
      try {
        const res = await pool.query('SELECT 1 AS ok');
        return res.rowCount === 1;
      } catch {
        return false;
      }
    },

    // --- Catálogo público/privado por tenant ---
    async listTariffs(tenantId = defaultTenantId) {
      await ensureTenant(tenantId);
      const res = await query(
        'SELECT payload_json FROM tariffs WHERE tenant_id = $1 ORDER BY created_seq ASC',
        [tenantId]
      );
      return res.rows.map((r) => parseJsonCol(r.payload_json));
    },

    async createTariff(tenantId, tariff) {
      await ensureTenant(tenantId);
      const today = new Date().toISOString().slice(0, 10);
      const entry = {
        ...tariff,
        id: String(tariff.id || `custom-${crypto.randomUUID().slice(0, 8)}`),
        updatedAt: today,
      };
      await query(
        `INSERT INTO tariffs (tenant_id, id, updated_at, payload_json)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (tenant_id, id) DO UPDATE SET updated_at = EXCLUDED.updated_at, payload_json = EXCLUDED.payload_json`,
        [tenantId, entry.id, today, JSON.stringify(entry)]
      );
      return entry;
    },

    async updateTariff(tenantId, id, patch) {
      await ensureTenant(tenantId);
      const row = await query(
        'SELECT payload_json FROM tariffs WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      if (row.rowCount === 0) return null;
      const today = new Date().toISOString().slice(0, 10);
      const updated = {
        ...parseJsonCol(row.rows[0].payload_json),
        ...patch,
        id,
        updatedAt: today,
      };
      await query(
        'UPDATE tariffs SET updated_at = $1, payload_json = $2::jsonb WHERE tenant_id = $3 AND id = $4',
        [today, JSON.stringify(updated), tenantId, id]
      );
      return updated;
    },

    async resetTariffs(tenantId, freshTariffs = catalog.tariffs) {
      await ensureTenant(tenantId);
      await withTransaction(async () => {
        await query('DELETE FROM tariffs WHERE tenant_id = $1', [tenantId]);
        for (const t of freshTariffs) {
          await query(
            'INSERT INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES ($1, $2, $3, $4::jsonb)',
            [tenantId, t.id, t.updatedAt || '2027-01-01', JSON.stringify(t)]
          );
        }
      });
      return this.listTariffs(tenantId);
    },

    async listEnterpriseTelecom(tenantId = defaultTenantId) {
      await ensureTenant(tenantId);
      const res = await query(
        'SELECT payload_json FROM enterprise_telecom WHERE tenant_id = $1 ORDER BY created_seq ASC',
        [tenantId]
      );
      return res.rows.map((r) => parseJsonCol(r.payload_json));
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
      await query(
        `INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (tenant_id, id) DO UPDATE SET updated_at = EXCLUDED.updated_at, payload_json = EXCLUDED.payload_json`,
        [tenantId, entry.id, today, JSON.stringify(entry)]
      );
      return entry;
    },

    async updateEnterpriseTelecom(tenantId, id, patch) {
      await ensureTenant(tenantId);
      const row = await query(
        'SELECT payload_json FROM enterprise_telecom WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      if (row.rowCount === 0) return null;
      const today = new Date().toISOString().slice(0, 10);
      const updated = {
        ...parseJsonCol(row.rows[0].payload_json),
        ...patch,
        id,
        updatedAt: today,
      };
      await query(
        'UPDATE enterprise_telecom SET updated_at = $1, payload_json = $2::jsonb WHERE tenant_id = $3 AND id = $4',
        [today, JSON.stringify(updated), tenantId, id]
      );
      return updated;
    },

    async resetEnterpriseTelecom(tenantId, freshEnterprise = catalog.enterpriseTelecom) {
      await ensureTenant(tenantId);
      await withTransaction(async () => {
        await query('DELETE FROM enterprise_telecom WHERE tenant_id = $1', [tenantId]);
        for (const item of freshEnterprise) {
          await query(
            'INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES ($1, $2, $3, $4::jsonb)',
            [tenantId, item.id, item.updatedAt || '2027-01-01', JSON.stringify(item)]
          );
        }
      });
      return this.listEnterpriseTelecom(tenantId);
    },

    // --- Partner Settings ---
    async getPartnerSettings(tenantId) {
      await ensureTenant(tenantId);
      const res = await query(
        'SELECT payload_json FROM partner_settings WHERE tenant_id = $1',
        [tenantId]
      );
      return res.rowCount > 0 ? parseJsonCol(res.rows[0].payload_json) : { ...defaultPartnerSettings };
    },

    async updatePartnerSettings(tenantId, nextSettings) {
      await ensureTenant(tenantId);
      await query(
        `INSERT INTO partner_settings (tenant_id, updated_at, payload_json)
         VALUES ($1, NOW(), $2::jsonb)
         ON CONFLICT (tenant_id) DO UPDATE SET updated_at = NOW(), payload_json = EXCLUDED.payload_json`,
        [tenantId, JSON.stringify(nextSettings)]
      );
      return nextSettings;
    },

    // --- Expedientes ---
    async listExpedientes(tenantId, ownerUserId = null) {
      await ensureTenant(tenantId);
      const res = ownerUserId
        ? await query(
            'SELECT payload_json FROM expedientes WHERE tenant_id = $1 AND owner_user_id = $2 ORDER BY created_at DESC',
            [tenantId, ownerUserId]
          )
        : await query(
            'SELECT payload_json FROM expedientes WHERE tenant_id = $1 ORDER BY created_at DESC',
            [tenantId]
          );
      return res.rows.map((r) => parseJsonCol(r.payload_json));
    },

    async getExpediente(tenantId, id) {
      const res = await query(
        'SELECT payload_json, owner_user_id FROM expedientes WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      if (res.rowCount === 0) return null;
      return {
        record: parseJsonCol(res.rows[0].payload_json),
        ownerUserId: res.rows[0].owner_user_id,
      };
    },

    async insertExpediente(tenantId, exp) {
      await ensureTenant(tenantId);
      const now = new Date().toISOString();
      const record = { ...exp, tenantId };
      await query(
        `INSERT INTO expedientes (id, tenant_id, owner_user_id, created_at, updated_at, status, cups_or_line, payload_json)
         VALUES ($1, $2, $3, $4::timestamptz, NOW(), $5, $6, $7::jsonb)`,
        [
          record.id,
          tenantId,
          record.ownerUserId || null,
          record.createdAt || now,
          record.status,
          record.cupsOrLine || '',
          JSON.stringify(record),
        ]
      );
      return record;
    },

    async updateExpediente(tenantId, id, nextRecord) {
      const record = { ...nextRecord, tenantId, id };
      await query(
        `UPDATE expedientes
         SET updated_at = NOW(), status = $1, cups_or_line = $2, payload_json = $3::jsonb
         WHERE tenant_id = $4 AND id = $5`,
        [record.status, record.cupsOrLine || '', JSON.stringify(record), tenantId, id]
      );
      return record;
    },

    async deleteExpediente(tenantId, id) {
      const res = await query(
        'DELETE FROM expedientes WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      return res.rowCount > 0;
    },

    // --- B2B Invoices (deduplicación atómica por constraint UNIQUE(tenant_id, content_hash)) ---
    async listB2BInvoices(tenantId, ownerUserId = null) {
      await ensureTenant(tenantId);
      const res = ownerUserId
        ? await query(
            'SELECT payload_json FROM b2b_invoices WHERE tenant_id = $1 AND owner_user_id = $2 ORDER BY created_at DESC',
            [tenantId, ownerUserId]
          )
        : await query(
            'SELECT payload_json FROM b2b_invoices WHERE tenant_id = $1 ORDER BY created_at DESC',
            [tenantId]
          );
      return res.rows.map((r) => parseJsonCol(r.payload_json));
    },

    async getB2BInvoice(tenantId, id) {
      const res = await query(
        'SELECT payload_json, owner_user_id FROM b2b_invoices WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      if (res.rowCount === 0) return null;
      return {
        record: parseJsonCol(res.rows[0].payload_json),
        ownerUserId: res.rows[0].owner_user_id,
      };
    },

    async findB2BInvoiceByHash(tenantId, contentHash) {
      const res = await query(
        'SELECT payload_json FROM b2b_invoices WHERE tenant_id = $1 AND content_hash = $2',
        [tenantId, contentHash]
      );
      return res.rowCount > 0 ? parseJsonCol(res.rows[0].payload_json) : null;
    },

    async insertB2BInvoice(tenantId, rec) {
      await ensureTenant(tenantId);
      const contentHash = rec.contentHash || computeInvoiceContentHash(tenantId, rec);
      const record = { ...rec, tenantId, contentHash };
      const inserted = await query(
        `INSERT INTO b2b_invoices (id, tenant_id, owner_user_id, content_hash, created_at, period, status, payload_json)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7, $8::jsonb)
         ON CONFLICT (tenant_id, content_hash) DO NOTHING
         RETURNING id`,
        [
          record.id,
          tenantId,
          record.ownerUserId || null,
          contentHash,
          record.createdAt || new Date().toISOString(),
          record.period,
          record.status,
          JSON.stringify(record),
        ]
      );
      if (inserted.rowCount === 0) {
        const existing = await this.findB2BInvoiceByHash(tenantId, contentHash);
        return { duplicate: true, record: existing };
      }
      return { duplicate: false, record };
    },

    async updateB2BInvoice(tenantId, id, nextRecord) {
      const contentHash = computeInvoiceContentHash(tenantId, nextRecord);
      const record = { ...nextRecord, tenantId, id, contentHash };
      await query(
        `UPDATE b2b_invoices
         SET content_hash = $1, period = $2, status = $3, payload_json = $4::jsonb
         WHERE tenant_id = $5 AND id = $6`,
        [contentHash, record.period, record.status, JSON.stringify(record), tenantId, id]
      );
      return record;
    },

    async deleteB2BInvoice(tenantId, id) {
      const res = await query(
        'DELETE FROM b2b_invoices WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      return res.rowCount > 0;
    },

    // --- Collaborators ---
    async listCollaborators(tenantId) {
      await ensureTenant(tenantId);
      const res = await query(
        'SELECT payload_json FROM collaborators WHERE tenant_id = $1 ORDER BY created_at DESC',
        [tenantId]
      );
      return res.rows.map((r) => parseJsonCol(r.payload_json));
    },

    async findCollaboratorByCode(tenantId, code) {
      const res = await query(
        'SELECT payload_json FROM collaborators WHERE tenant_id = $1 AND UPPER(code) = UPPER($2)',
        [tenantId, code]
      );
      return res.rowCount > 0 ? parseJsonCol(res.rows[0].payload_json) : null;
    },

    async insertCollaborator(tenantId, col) {
      await ensureTenant(tenantId);
      const record = { ...col, tenantId };
      await query(
        `INSERT INTO collaborators (id, tenant_id, code, created_at, payload_json)
         VALUES ($1, $2, $3, $4::timestamptz, $5::jsonb)`,
        [
          record.id,
          tenantId,
          record.code.toUpperCase(),
          record.createdAt || new Date().toISOString(),
          JSON.stringify(record),
        ]
      );
      return record;
    },

    async deleteCollaborator(tenantId, id) {
      const res = await query(
        'DELETE FROM collaborators WHERE tenant_id = $1 AND id = $2',
        [tenantId, id]
      );
      return res.rowCount > 0;
    },

    // --- Idempotencia atómica en PostgreSQL ---
    async getIdempotency(tenantId, route, key) {
      const res = await query(
        'SELECT response_status, response_json FROM idempotency_keys WHERE key = $1 AND tenant_id = $2 AND route = $3',
        [key, tenantId, route]
      );
      if (res.rowCount === 0) return null;
      return {
        status: Number(res.rows[0].response_status),
        body: parseJsonCol(res.rows[0].response_json),
      };
    },

    async saveIdempotency(tenantId, route, key, status, body) {
      await ensureTenant(tenantId);
      const res = await query(
        `INSERT INTO idempotency_keys (key, tenant_id, route, response_status, response_json, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
         ON CONFLICT (key, tenant_id, route) DO NOTHING
         RETURNING key`,
        [key, tenantId, route, status, JSON.stringify(body)]
      );
      return res.rowCount > 0;
    },

    // --- Rate-limiting distribuido en PostgreSQL ---
    async consumeRateLimit(bucketKey, windowMs, maxRequests) {
      const now = Date.now();
      const nextReset = now + windowMs;
      const res = await query(
        `INSERT INTO rate_limit_buckets (bucket_key, count, reset_at_ms)
         VALUES ($1, 1, $3)
         ON CONFLICT (bucket_key) DO UPDATE SET
           count = CASE WHEN rate_limit_buckets.reset_at_ms <= $2 THEN 1 ELSE rate_limit_buckets.count + 1 END,
           reset_at_ms = CASE WHEN rate_limit_buckets.reset_at_ms <= $2 THEN $3 ELSE rate_limit_buckets.reset_at_ms END
         RETURNING count, reset_at_ms`,
        [bucketKey, now, nextReset]
      );
      const row = res.rows[0];
      const count = Number(row.count);
      const resetAtMs = Number(row.reset_at_ms);
      return {
        allowed: count <= maxRequests,
        count,
        remaining: Math.max(0, maxRequests - count),
        retryAfterSec: Math.max(1, Math.ceil((resetAtMs - now) / 1000)),
      };
    },

    // --- Sesiones revocables en PostgreSQL ---
    async revokeSession(sid, expiresAtSec) {
      if (!sid) return;
      await query(
        `INSERT INTO revoked_sessions (sid, revoked_at, expires_at_sec)
         VALUES ($1, NOW(), $2)
         ON CONFLICT (sid) DO NOTHING`,
        [String(sid), Number(expiresAtSec) || Math.floor(Date.now() / 1000) + 86400]
      );
    },

    async isSessionRevoked(sid) {
      if (!sid) return false;
      const res = await query('SELECT 1 FROM revoked_sessions WHERE sid = $1', [String(sid)]);
      return res.rowCount > 0;
    },

    // --- Control distribuido de intentos de login ---
    async getLoginLockout(attemptKey) {
      const res = await query(
        'SELECT fail_count, locked_until_ms FROM login_attempts WHERE attempt_key = $1',
        [attemptKey]
      );
      if (res.rowCount === 0) return { locked: false, retryAfterSec: 0, failCount: 0 };
      const now = Date.now();
      const lockedUntil = Number(res.rows[0].locked_until_ms || 0);
      if (lockedUntil > now) {
        return {
          locked: true,
          retryAfterSec: Math.max(1, Math.ceil((lockedUntil - now) / 1000)),
          failCount: Number(res.rows[0].fail_count || 0),
        };
      }
      return { locked: false, retryAfterSec: 0, failCount: Number(res.rows[0].fail_count || 0) };
    },

    async recordLoginFailure(attemptKey, maxFailures = 5, lockMs = 15 * 60 * 1000) {
      const now = Date.now();
      const lockUntil = now + lockMs;
      const res = await query(
        `INSERT INTO login_attempts (attempt_key, fail_count, locked_until_ms, updated_at)
         VALUES ($1, 1, CASE WHEN 1 >= $2 THEN $3 ELSE 0 END, NOW())
         ON CONFLICT (attempt_key) DO UPDATE SET
           fail_count = CASE
             WHEN login_attempts.locked_until_ms > 0 AND login_attempts.locked_until_ms <= $4 THEN 1
             ELSE login_attempts.fail_count + 1
           END,
           locked_until_ms = CASE
             WHEN (CASE WHEN login_attempts.locked_until_ms > 0 AND login_attempts.locked_until_ms <= $4 THEN 1 ELSE login_attempts.fail_count + 1 END) >= $2
             THEN $3
             ELSE 0
           END,
           updated_at = NOW()
         RETURNING fail_count, locked_until_ms`,
        [attemptKey, maxFailures, lockUntil, now]
      );
      const row = res.rows[0];
      return {
        failCount: Number(row.fail_count),
        locked: Number(row.locked_until_ms) > now,
      };
    },

    async clearLoginFailures(attemptKey) {
      await query('DELETE FROM login_attempts WHERE attempt_key = $1', [attemptKey]);
    },

    // --- Audit Logs (estrictamente sin PII) ---
    async appendAuditLog(entry) {
      const id = `AUDLOG-${crypto.randomUUID()}`;
      await query(
        `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, created_at, meta_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), $10::jsonb)`,
        [
          id,
          entry.tenantId || defaultTenantId,
          entry.actorId || 'anonymous',
          entry.actorRole || 'anonymous',
          entry.action,
          entry.resourceType,
          entry.resourceId || null,
          entry.outcome || 'allowed',
          entry.requestId || crypto.randomUUID(),
          JSON.stringify(entry.meta || {}),
        ]
      );
      return id;
    },

    async listAuditLogs(tenantId, limit = 100) {
      const safeLimit = Math.max(1, Math.min(250, Number(limit) || 100));
      const res = await query(
        `SELECT id, tenant_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, created_at
         FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id || undefined,
        outcome: r.outcome,
        requestId: r.request_id,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));
    },

    // --- Snapshots, backups versionados y restore transaccional con bloqueo FOR UPDATE ---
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
      await query(
        `INSERT INTO store_backups (id, tenant_id, schema_version, checksum_sha256, created_by, created_at, reason, snapshot_json)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7, $8::jsonb)`,
        [
          id,
          tenantId,
          schemaVersion,
          snap.checksumSha256,
          actorId,
          snap.exportedAt,
          reason,
          JSON.stringify(snap),
        ]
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
      const res = await query(
        `SELECT id, schema_version, checksum_sha256, created_by, created_at, reason
         FROM store_backups WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        schema_version: r.schema_version,
        checksum_sha256: r.checksum_sha256,
        created_by: r.created_by,
        created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        reason: r.reason,
      }));
    },

    async restoreTenantSnapshot(tenantId, incomingStore, actorId) {
      await ensureTenant(tenantId);
      return withTransaction(async () => {
        // Bloqueo exclusivo por fila de tenant para serializar restores concurrentes
        await query('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]);
        const preBackup = await this.saveBackup(tenantId, actorId, 'pre_restore_auto');
        const now = new Date().toISOString();

        if (Array.isArray(incomingStore.tariffs) && incomingStore.tariffs.length > 0) {
          await query('DELETE FROM tariffs WHERE tenant_id = $1', [tenantId]);
          for (const t of incomingStore.tariffs) {
            await query(
              'INSERT INTO tariffs (tenant_id, id, updated_at, payload_json) VALUES ($1, $2, $3, $4::jsonb)',
              [tenantId, String(t.id), String(t.updatedAt || now.slice(0, 10)), JSON.stringify(t)]
            );
          }
        }
        if (Array.isArray(incomingStore.enterpriseTelecom) && incomingStore.enterpriseTelecom.length > 0) {
          await query('DELETE FROM enterprise_telecom WHERE tenant_id = $1', [tenantId]);
          for (const item of incomingStore.enterpriseTelecom) {
            await query(
              'INSERT INTO enterprise_telecom (tenant_id, id, updated_at, payload_json) VALUES ($1, $2, $3, $4::jsonb)',
              [tenantId, String(item.id), String(item.updatedAt || now.slice(0, 10)), JSON.stringify(item)]
            );
          }
        }
        if (Array.isArray(incomingStore.expedientes)) {
          await query('DELETE FROM expedientes WHERE tenant_id = $1', [tenantId]);
          for (const e of incomingStore.expedientes) {
            const scoped = { ...e, tenantId };
            await query(
              `INSERT INTO expedientes (id, tenant_id, owner_user_id, created_at, updated_at, status, cups_or_line, payload_json)
               VALUES ($1, $2, $3, $4::timestamptz, NOW(), $5, $6, $7::jsonb)`,
              [
                String(scoped.id),
                tenantId,
                scoped.ownerUserId || null,
                String(scoped.createdAt || now),
                String(scoped.status || 'lead'),
                String(scoped.cupsOrLine || ''),
                JSON.stringify(scoped),
              ]
            );
          }
        }
        if (Array.isArray(incomingStore.b2bInvoices)) {
          await query('DELETE FROM b2b_invoices WHERE tenant_id = $1', [tenantId]);
          for (const inv of incomingStore.b2bInvoices) {
            const hash = computeInvoiceContentHash(tenantId, inv);
            const scoped = { ...inv, tenantId, contentHash: hash };
            await query(
              `INSERT INTO b2b_invoices (id, tenant_id, owner_user_id, content_hash, created_at, period, status, payload_json)
               VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7, $8::jsonb)
               ON CONFLICT (tenant_id, content_hash) DO NOTHING`,
              [
                String(scoped.id),
                tenantId,
                scoped.ownerUserId || null,
                hash,
                String(scoped.createdAt || now),
                String(scoped.period || now.slice(0, 7)),
                String(scoped.status || 'borrador'),
                JSON.stringify(scoped),
              ]
            );
          }
        }
        if (Array.isArray(incomingStore.collaborators)) {
          await query('DELETE FROM collaborators WHERE tenant_id = $1', [tenantId]);
          for (const c of incomingStore.collaborators) {
            const scoped = { ...c, tenantId };
            await query(
              `INSERT INTO collaborators (id, tenant_id, code, created_at, payload_json)
               VALUES ($1, $2, $3, $4::timestamptz, $5::jsonb)
               ON CONFLICT (tenant_id, code) DO NOTHING`,
              [
                String(scoped.id),
                tenantId,
                String(scoped.code || '').toUpperCase(),
                String(scoped.createdAt || now),
                JSON.stringify(scoped),
              ]
            );
          }
        }
        if (incomingStore.partnerSettings && typeof incomingStore.partnerSettings === 'object') {
          await query(
            `INSERT INTO partner_settings (tenant_id, updated_at, payload_json)
             VALUES ($1, NOW(), $2::jsonb)
             ON CONFLICT (tenant_id) DO UPDATE SET updated_at = NOW(), payload_json = EXCLUDED.payload_json`,
            [tenantId, JSON.stringify(incomingStore.partnerSettings)]
          );
        }

        const refreshed = await this.exportTenantSnapshot(tenantId);
        return {
          preBackupId: preBackup.id,
          store: refreshed.store,
        };
      });
    },

    async close() {
      await pool.end();
    },
  };
}
