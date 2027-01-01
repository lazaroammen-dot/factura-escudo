import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { hashPasswordScrypt } from '../server/auth.js';

const PG_URL = process.env.TEST_DATABASE_URL || '';
const describePg = PG_URL ? describe : describe.skip;

function parseSetCookies(headers: Headers): Record<string, string> {
  const rawList =
    typeof (headers as any).getSetCookie === 'function'
      ? (headers as any).getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie')!]
        : [];
  const out: Record<string, string> = {};
  for (const raw of rawList) {
    const first = raw.split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0) out[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return out;
}

describePg('P0 Real PostgreSQL Adapter: Migrations, Readiness, Atomic Idempotency, Distributed Rate-Limit, Restore & DB-Down 503', () => {
  let app1: Awaited<ReturnType<typeof createApp>>;
  let app2: Awaited<ReturnType<typeof createApp>>;
  let server1: http.Server;
  let server2: http.Server;
  let url1 = '';
  let url2 = '';

  const users = [
    {
      id: 'pg-admin-1',
      email: 'admin1@pg.test',
      name: 'Admin PG 1',
      role: 'admin',
      tenantId: 'tenant_pg_a',
      passwordHash: hashPasswordScrypt('PgAdminPass!2027'),
    },
    {
      id: 'pg-admin-2',
      email: 'admin2@pg.test',
      name: 'Admin PG 2',
      role: 'admin',
      tenantId: 'tenant_pg_b',
      passwordHash: hashPasswordScrypt('PgAdminPassB!2027'),
    },
  ];

  const validLegal = {
    approved: true,
    entityName: 'FacturaEscudo Iberica SL',
    taxId: 'B87654321',
    contactEmail: 'privacidad@facturaescudo-real.es',
    consentPolicyVersion: '2027-01-v1',
  };

  beforeAll(async () => {
    // Arranque concurrente de 2 instancias contra el MISMO PostgreSQL para verificar advisory lock de migraciones
    [app1, app2] = await Promise.all([
      createApp({
        databaseUrl: PG_URL,
        skipStatic: true,
        leadMaxRequests: 3,
        authConfig: { secret: 'pg-test-session-secret-32-chars-minimum', users },
        legalContext: validLegal,
        backupConfig: { verified: true },
      }),
      createApp({
        databaseUrl: PG_URL,
        skipStatic: true,
        leadMaxRequests: 3,
        authConfig: { secret: 'pg-test-session-secret-32-chars-minimum', users },
        legalContext: validLegal,
        backupConfig: { verified: true },
      }),
    ]);

    server1 = app1.app.listen(0, '127.0.0.1');
    server2 = app2.app.listen(0, '127.0.0.1');
    url1 = `http://127.0.0.1:${(server1.address() as { port: number }).port}`;
    url2 = `http://127.0.0.1:${(server2.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    server1?.close();
    server2?.close();
    await app1?.repo.close().catch(() => {});
    await app2?.repo.close().catch(() => {});
  });

  test('All 6 readiness gates are true on connected durable PostgreSQL with valid legal, auth & backups', async () => {
    const health = await fetch(`${url1}/api/health`).then((r) => r.json());
    expect(health.status).toBe('ok');
    expect(health.persistence.adapter).toBe('postgres_transactional');
    expect(health.persistence.durable).toBe(true);
    expect(health.persistence.ephemeral).toBe(false);
    expect(health.persistence.productionReady).toBe(true);
    expect(health.readiness.productionReady).toBe(true);
    expect(health.readiness.captureEnabled).toBe(true);
    expect(health.readiness.pdfUploadEnabled).toBe(true);
    expect(health.readiness.reasons).toEqual([]);
  });

  test('Public leads reject CUPS/notes (minimization), enforce atomic concurrent idempotency & distributed rate limit across 2 instances', async () => {
    // 1) CUPS en lead público -> rechazado 400 DISALLOWED_PUBLIC_FIELDS
    const withCups = await fetch(`${url1}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
      body: JSON.stringify({
        clientName: 'Cliente Real Sintético',
        contactPhone: '600123456',
        postalCode: '28010',
        supplyType: 'luz_20td',
        cupsOrLine: 'ES0021000012345678AB',
        rgpdAuditConsent: true,
        consentPolicyVersion: '2027-01-v1',
      }),
    });
    expect(withCups.status).toBe(400);
    expect((await withCups.json()).code).toBe('DISALLOWED_PUBLIC_FIELDS');

    // 2) Email inválido -> 400
    const badEmail = await fetch(`${url1}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2' },
      body: JSON.stringify({
        clientName: 'Cliente Real Sintético',
        contactPhone: '600123456',
        contactEmail: 'correo-invalido',
        postalCode: '28010',
        supplyType: 'luz_20td',
        rgpdAuditConsent: true,
        consentPolicyVersion: '2027-01-v1',
      }),
    });
    expect(badEmail.status).toBe(400);

    // 3) Idempotencia atómica concurrente contra 2 instancias distintas
    const payload = {
      clientName: 'Cliente Concurrente',
      clientType: 'hogar',
      contactPhone: '600987654',
      contactEmail: 'cliente@empresa.es',
      postalCode: '28010',
      supplyType: 'luz_20td',
      rgpdAuditConsent: true,
      rgpdGuardianConsent: true,
      rgpdCommsConsent: false,
      consentPolicyVersion: '2027-01-v1',
      consentConfirmedAt: new Date().toISOString(),
      sourceChannel: 'comparador',
    };
    const [r1, r2] = await Promise.all([
      fetch(`${url1}/api/public/leads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'pg-concurrent-key-1',
          'X-Forwarded-For': '198.51.100.10',
        },
        body: JSON.stringify(payload),
      }),
      fetch(`${url2}/api/public/leads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'pg-concurrent-key-1',
          'X-Forwarded-For': '198.51.100.11',
        },
        body: JSON.stringify(payload),
      }),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    const b1 = await r1.json();
    const b2 = await r2.json();
    expect(b1.leadId).toBe(b2.leadId);

    // 4) Rate limit distribuido compartido entre url1 y url2 (leadMaxRequests = 3)
    const sharedIp = '198.51.100.99';
    const rl1 = await fetch(`${url1}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedIp },
      body: JSON.stringify(payload),
    });
    const rl2 = await fetch(`${url2}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedIp },
      body: JSON.stringify(payload),
    });
    const rl3 = await fetch(`${url1}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedIp },
      body: JSON.stringify(payload),
    });
    const rl4 = await fetch(`${url2}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': sharedIp },
      body: JSON.stringify(payload),
    });
    expect(rl1.status).toBe(201);
    expect(rl2.status).toBe(201);
    expect(rl3.status).toBe(201);
    expect(rl4.status).toBe(429);
  });

  test('Tenant isolation, duplicate B2B invoice constraint & FOR UPDATE transactional restore work on PostgreSQL', async () => {
    const login1 = await fetch(`${url1}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin1@pg.test', password: 'PgAdminPass!2027' }),
    });
    expect(login1.status).toBe(200);
    const body1 = await login1.json();
    const cookies1 = parseSetCookies(login1.headers);
    const ck1 = `fe_session=${cookies1.fe_session}; fe_csrf=${cookies1.fe_csrf}`;

    const login2 = await fetch(`${url2}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin2@pg.test', password: 'PgAdminPassB!2027' }),
    });
    const cookies2 = parseSetCookies(login2.headers);
    const ck2 = `fe_session=${cookies2.fe_session}; fe_csrf=${cookies2.fe_csrf}`;

    const inv = {
      siteName: 'Sede PG Central',
      invoiceNumber: 'PG-2027-01',
      invoiceDate: '2027-01-10',
      supplyType: 'luz',
      provider: 'Comercializadora PG',
      cupsOrRef: 'ES0021000055556666PG',
      postalCode: '28010',
      taxName: 'IVA',
      taxRatePercent: 21,
      baseImponible: 100,
      ieeOrSpecialTax: 5.11,
      taxAmount: 22.07,
      totalEur: 127.18,
    };

    const createInv = await fetch(`${url1}/api/b2b-invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ck1, 'X-CSRF-Token': body1.csrfToken },
      body: JSON.stringify(inv),
    });
    expect(createInv.status).toBe(201);

    // Duplicado en el mismo tenant -> 409 por constraint UNIQUE(tenant_id, content_hash)
    const dupInv = await fetch(`${url2}/api/b2b-invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ck1, 'X-CSRF-Token': body1.csrfToken },
      body: JSON.stringify(inv),
    });
    expect(dupInv.status).toBe(409);

    // Tenant B no ve la factura de Tenant A
    const listB = await fetch(`${url2}/api/b2b-invoices`, { headers: { Cookie: ck2 } }).then((r) => r.json());
    expect(listB.length).toBe(0);

    // Snapshot & restore transaccional FOR UPDATE con pre-backup automático
    const snap = await fetch(`${url1}/api/store/snapshot`, { headers: { Cookie: ck1 } }).then((r) => r.json());
    const restored = await fetch(`${url2}/api/store/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ck1, 'X-CSRF-Token': body1.csrfToken },
      body: JSON.stringify(snap),
    });
    expect(restored.status).toBe(200);
    const restBody = await restored.json();
    expect(restBody.preBackupId).toMatch(/^BKP-/);
  });

  test('If PostgreSQL drops mid-flight, readiness immediately flips false and leads return 503', async () => {
    const ephemeralApp = await createApp({
      databaseUrl: PG_URL,
      skipStatic: true,
      disableRateLimit: true,
      authConfig: { secret: 'pg-test-session-secret-32-chars-minimum', users },
      legalContext: validLegal,
      backupConfig: { verified: true },
    });
    const srv = ephemeralApp.app.listen(0, '127.0.0.1');
    const u = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      // Cerrar pool simulando caída de DB
      await ephemeralApp.repo.close();
      const health = await fetch(`${u}/api/health`).then((r) => r.json());
      expect(health.status).toBe('degraded');
      expect(health.readiness.gates.databaseConnected).toBe(false);
      expect(health.readiness.captureEnabled).toBe(false);

      const lead = await fetch(`${u}/api/public/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName: 'Caida DB',
          contactPhone: '600123456',
          postalCode: '28010',
          supplyType: 'luz_20td',
          rgpdAuditConsent: true,
          consentPolicyVersion: '2027-01-v1',
        }),
      });
      expect(lead.status).toBe(503);
    } finally {
      srv.close();
    }
  });
});
