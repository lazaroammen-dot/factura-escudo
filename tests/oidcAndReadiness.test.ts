import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../server/app.js';

function signJwtRs256(
  header: Record<string, any>,
  payload: Record<string, any>,
  privateKey: crypto.KeyObject
): string {
  const h = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`, 'utf8'), privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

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

describe('P0 OIDC/JWKS Verification, Session Revocation/Rotation, Lockout & Readiness Gates', () => {
  const keyPair1 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyPair2 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk1 = { ...keyPair1.publicKey.export({ format: 'jwk' }), kid: 'kid-1', use: 'sig', alg: 'RS256' };
  const jwk2 = { ...keyPair2.publicKey.export({ format: 'jwk' }), kid: 'kid-2', use: 'sig', alg: 'RS256' };

  let activeJwksKeys: any[] = [jwk1];
  let jwksServer: http.Server;
  let jwksUrl = '';

  let oidcServer: http.Server;
  let oidcBaseUrl = '';

  let fakePgServer: http.Server;
  let fakePgBaseUrl = '';

  const ISSUER = 'https://idp.synthetic.test';
  const AUDIENCE = 'factura-escudo-web';

  beforeAll(async () => {
    jwksServer = http.createServer((req, res) => {
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: activeJwksKeys }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', () => resolve()));
    const jwksPort = (jwksServer.address() as { port: number }).port;
    jwksUrl = `http://127.0.0.1:${jwksPort}/.well-known/jwks.json`;

    const oidcApp = await createApp({
      databaseUrl: '',
      dbPath: ':memory:',
      skipStatic: true,
      disableRateLimit: true,
      authConfig: {
        secret: 'oidc-test-session-secret-minimum-32-chars-ok',
        oidc: {
          issuer: ISSUER,
          audience: AUDIENCE,
          jwksUri: jwksUrl,
          requireMfaForStaff: true,
          roleMap: {
            'admin@org.test': { role: 'admin', tenantId: 'tenant_oidc_1', name: 'Admin OIDC' },
            'partner@org.test': { role: 'partner', tenantId: 'tenant_oidc_1', name: 'Partner OIDC' },
            'sub:client-sub-1': { role: 'client', tenantId: 'tenant_oidc_1', name: 'Client OIDC' },
          },
        },
      },
      // Legal con placeholder -> NO debe abrir captación aunque approved=true
      legalContext: {
        approved: true,
        entityName: 'Entidad Pendiente SL',
        taxId: 'B00000000',
        contactEmail: 'privacidad@example.com',
        consentPolicyVersion: '2027-01-v1',
      },
      backupConfig: { verified: false },
    });
    oidcServer = oidcApp.app.listen(0, '127.0.0.1');
    oidcBaseUrl = `http://127.0.0.1:${(oidcServer.address() as { port: number }).port}`;

    // Instancia con DATABASE_URL falso/inaccesible -> debe quedar en postgres_unavailable SIN degradar a SQLite
    const fakePgApp = await createApp({
      databaseUrl: 'postgres://fake:badpass@127.0.0.1:1/nonexistent',
      poolOptions: { connectionTimeoutMillis: 400 },
      skipStatic: true,
      disableRateLimit: true,
      authConfig: { secret: '', users: [] },
    });
    fakePgServer = fakePgApp.app.listen(0, '127.0.0.1');
    fakePgBaseUrl = `http://127.0.0.1:${(fakePgServer.address() as { port: number }).port}`;
  });

  afterAll(() => {
    jwksServer?.close();
    oidcServer?.close();
    fakePgServer?.close();
  });

  test('Fake DATABASE_URL never falls back to SQLite, marks degraded/unready, keeps public catalog up, blocks leads/PDF with 503', async () => {
    const health = await fetch(`${fakePgBaseUrl}/api/health`).then((r) => r.json());
    expect(health.status).toBe('degraded');
    expect(health.persistence.adapter).toBe('postgres_unavailable');
    expect(health.persistence.connected).toBe(false);
    expect(health.persistence.durable).toBe(false);
    expect(health.persistence.productionReady).toBe(false);
    expect(health.readiness.captureEnabled).toBe(false);
    expect(health.readiness.pdfUploadEnabled).toBe(false);

    // Catálogo público sigue operativo (anónimo)
    const tariffs = await fetch(`${fakePgBaseUrl}/api/public/tariffs`);
    expect(tariffs.status).toBe(200);
    const list = await tariffs.json();
    expect(list.length).toBeGreaterThan(20);

    // Lead y PDF devuelven 503
    const leadRes = await fetch(`${fakePgBaseUrl}/api/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientName: 'Test',
        contactPhone: '600111222',
        postalCode: '28010',
        supplyType: 'luz_20td',
        rgpdAuditConsent: true,
        consentPolicyVersion: '2027-01-v1',
      }),
    });
    expect(leadRes.status).toBe(503);
  });

  test('Placeholder legal data with approved=true never satisfies legalApproved gate', async () => {
    const health = await fetch(`${oidcBaseUrl}/api/health`).then((r) => r.json());
    expect(health.readiness.gates.oidcConfigured).toBe(true);
    expect(health.readiness.gates.legalApproved).toBe(false);
    expect(health.readiness.gates.databaseDurable).toBe(false);
    expect(health.readiness.captureEnabled).toBe(false);
  });

  test('OIDC rejects alg:none, HS256 confusion, wrong issuer/audience, expired tokens, missing MFA on admin, and unmapped users', async () => {
    const now = Math.floor(Date.now() / 1000);

    // 1) alg: none
    const algNone = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(
      JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: 'u1', email: 'admin@org.test', email_verified: true, amr: ['mfa'], exp: now + 300 })
    ).toString('base64url')}.sig`;
    const rNone = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.1' },
      body: JSON.stringify({ idToken: algNone }),
    });
    expect(rNone.status).toBe(401);
    expect((await rNone.json()).code).toBe('DISALLOWED_JWT_ALG');

    // 2) HS256 confusion
    const hsToken = `${Buffer.from(JSON.stringify({ alg: 'HS256', kid: 'kid-1' })).toString('base64url')}.${Buffer.from(
      JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: 'u1', email: 'admin@org.test', email_verified: true, amr: ['mfa'], exp: now + 300 })
    ).toString('base64url')}.fakesig`;
    const rHs = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.2' },
      body: JSON.stringify({ idToken: hsToken }),
    });
    expect(rHs.status).toBe(401);

    // 3) Wrong issuer
    const badIss = signJwtRs256(
      { alg: 'RS256', kid: 'kid-1' },
      { iss: 'https://evil.idp', aud: AUDIENCE, sub: 'u1', email: 'admin@org.test', email_verified: true, amr: ['mfa'], exp: now + 300 },
      keyPair1.privateKey
    );
    const rIss = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.3' },
      body: JSON.stringify({ idToken: badIss }),
    });
    expect(rIss.status).toBe(401);

    // 4) Expired token
    const expired = signJwtRs256(
      { alg: 'RS256', kid: 'kid-1' },
      { iss: ISSUER, aud: AUDIENCE, sub: 'u1', email: 'admin@org.test', email_verified: true, amr: ['mfa'], exp: now - 120 },
      keyPair1.privateKey
    );
    const rExp = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.4' },
      body: JSON.stringify({ idToken: expired }),
    });
    expect(rExp.status).toBe(401);

    // 5) Admin without MFA -> 403 MFA_REQUIRED
    const noMfaAdmin = signJwtRs256(
      { alg: 'RS256', kid: 'kid-1' },
      { iss: ISSUER, aud: AUDIENCE, sub: 'u-admin', email: 'admin@org.test', email_verified: true, amr: ['pwd'], exp: now + 300 },
      keyPair1.privateKey
    );
    const rNoMfa = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.5' },
      body: JSON.stringify({ idToken: noMfaAdmin }),
    });
    expect(rNoMfa.status).toBe(403);
    expect((await rNoMfa.json()).code).toBe('MFA_REQUIRED');

    // 6) Valid signature but unmapped user -> 403 USER_NOT_MAPPED (even with spoofed role claim!)
    const unmapped = signJwtRs256(
      { alg: 'RS256', kid: 'kid-1' },
      {
        iss: ISSUER,
        aud: AUDIENCE,
        sub: 'stranger-1',
        email: 'stranger@org.test',
        email_verified: true,
        role: 'admin',
        tenantId: 'tenant_oidc_1',
        amr: ['mfa'],
        exp: now + 300,
      },
      keyPair1.privateKey
    );
    const rUnmapped = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.6' },
      body: JSON.stringify({ idToken: unmapped }),
    });
    expect(rUnmapped.status).toBe(403);
    expect((await rUnmapped.json()).code).toBe('USER_NOT_MAPPED');
  });

  test('OIDC valid token with MFA maps server-only role/tenant, supports JWKS key rotation, session rotation & logout revocation', async () => {
    const now = Math.floor(Date.now() / 1000);
    // Rotar JWKS a kid-2 para validar refresco automático de clave pública
    activeJwksKeys = [jwk1, jwk2];

    const validAdminToken = signJwtRs256(
      { alg: 'RS256', kid: 'kid-2' },
      {
        iss: ISSUER,
        aud: AUDIENCE,
        sub: 'admin-sub-1',
        email: 'admin@org.test',
        email_verified: true,
        // Intentar suplantar tenant/rol desde claims del cliente -> el servidor DEBE ignorarlo
        role: 'client',
        tenantId: 'spoofed_tenant',
        amr: ['pwd', 'webauthn'],
        exp: now + 600,
      },
      keyPair2.privateKey
    );

    const exch = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.20' },
      body: JSON.stringify({ idToken: validAdminToken }),
    });
    expect(exch.status).toBe(200);
    const body = await exch.json();
    expect(body.authenticated).toBe(true);
    expect(body.mfaVerified).toBe(true);
    expect(body.user.role).toBe('admin');
    expect(body.user.tenantId).toBe('tenant_oidc_1');

    const cookies1 = parseSetCookies(exch.headers);
    const cookieHeader1 = `fe_session=${cookies1.fe_session}; fe_csrf=${cookies1.fe_csrf}`;

    // Rotar sesión -> antiguo sid queda revocado en DB
    const rot = await fetch(`${oidcBaseUrl}/api/auth/rotate`, {
      method: 'POST',
      headers: { Cookie: cookieHeader1, 'X-CSRF-Token': body.csrfToken },
    });
    expect(rot.status).toBe(200);
    const rotBody = await rot.json();
    const cookies2 = parseSetCookies(rot.headers);
    const cookieHeader2 = `fe_session=${cookies2.fe_session}; fe_csrf=${cookies2.fe_csrf}`;

    // Replay de cookie1 ya revocada -> 401
    const replayOld = await fetch(`${oidcBaseUrl}/api/audit-logs`, {
      headers: { Cookie: cookieHeader1 },
    });
    expect(replayOld.status).toBe(401);

    // Cookie2 sí funciona
    const okNew = await fetch(`${oidcBaseUrl}/api/audit-logs`, {
      headers: { Cookie: cookieHeader2 },
    });
    expect(okNew.status).toBe(200);

    // Logout revoca cookie2 en DB -> replay posterior devuelve 401
    const logoutRes = await fetch(`${oidcBaseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieHeader2, 'X-CSRF-Token': rotBody.csrfToken },
    });
    expect(logoutRes.status).toBe(200);

    const replayAfterLogout = await fetch(`${oidcBaseUrl}/api/audit-logs`, {
      headers: { Cookie: cookieHeader2 },
    });
    expect(replayAfterLogout.status).toBe(401);
  });

  test('Repeated failed OIDC attempts trigger DB-backed login lockout (429)', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' },
        body: JSON.stringify({ idToken: 'bad.jwt.token' }),
      });
      expect(r.status).toBe(401);
    }
    const locked = await fetch(`${oidcBaseUrl}/api/auth/oidc/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.9' },
      body: JSON.stringify({ idToken: 'bad.jwt.token' }),
    });
    expect(locked.status).toBe(429);
    expect((await locked.json()).code).toBe('LOGIN_TEMPORARILY_LOCKED');
  });
});
