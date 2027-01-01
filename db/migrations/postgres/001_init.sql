-- Migración PostgreSQL 001: Esquema relacional transaccional multi-tenant + seguridad distribuida
-- FacturaEscudo (producción real con PostgreSQL >= 15)

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expedientes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  owner_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL,
  cups_or_line TEXT NOT NULL DEFAULT '',
  payload_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_expedientes_tenant ON expedientes(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_expedientes_owner ON expedientes(tenant_id, owner_user_id);

CREATE TABLE IF NOT EXISTS b2b_invoices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  owner_user_id TEXT,
  content_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  period TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  UNIQUE(tenant_id, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_pg_b2b_invoices_tenant ON b2b_invoices(tenant_id, period DESC);
CREATE INDEX IF NOT EXISTS idx_pg_b2b_invoices_owner ON b2b_invoices(tenant_id, owner_user_id);

CREATE TABLE IF NOT EXISTS collaborators (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload_json JSONB NOT NULL,
  UNIQUE(tenant_id, code)
);
CREATE INDEX IF NOT EXISTS idx_pg_collaborators_tenant ON collaborators(tenant_id);

CREATE TABLE IF NOT EXISTS partner_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload_json JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS tariffs (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  created_seq BIGSERIAL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_pg_tariffs_order ON tariffs(tenant_id, created_seq ASC);

CREATE TABLE IF NOT EXISTS enterprise_telecom (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  created_seq BIGSERIAL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_pg_enterprise_telecom_order ON enterprise_telecom(tenant_id, created_seq ASC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  route TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (key, tenant_id, route)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  outcome TEXT NOT NULL,
  request_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_pg_audit_logs_tenant ON audit_logs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS store_backups (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  schema_version TEXT NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason TEXT NOT NULL,
  snapshot_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_store_backups_tenant ON store_backups(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL CHECK (count >= 0),
  reset_at_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_rate_limit_reset ON rate_limit_buckets(reset_at_ms);

CREATE TABLE IF NOT EXISTS revoked_sessions (
  sid TEXT PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at_sec BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_revoked_sessions_exp ON revoked_sessions(expires_at_sec);

CREATE TABLE IF NOT EXISTS login_attempts (
  attempt_key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  locked_until_ms BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
