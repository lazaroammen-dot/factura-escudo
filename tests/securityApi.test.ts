import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { hashPasswordScrypt } from '../server/auth.js';

interface TestResponse {
  status: number;
  headers: Headers;
  body: any;
  setCookies: string[];
}

async function reqJson(
  baseUrl: string,
  method: string,
  route: string,
  opts: {
    body?: any;
    cookies?: Record<string, string>;
    headers?: Record<string, string>;
  } = {}
): Promise<TestResponse> {
  const cookieHeader = opts.cookies
    ? Object.entries(opts.cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; ')
    : undefined;

  const isFormData = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(!isFormData && opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    ...(opts.headers || {}),
  };

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: isFormData ? opts.body : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  const setCookies =
    typeof (res.headers as any).getSetCookie === 'function'
      ? (res.headers as any).getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];

  let body: any = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    body = await res.json();
  } else {
    body = await res.text();
  }

  return { status: res.status, headers: res.headers, body, setCookies };
}

function parseCookies(setCookies: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of setCookies) {
    const first = raw.split(';')[0];
    const eq = first.indexOf('=');
    if (eq > 0) {
      out[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return out;
}

describe('P0 Security, Auth/RBAC, Multi-Tenant Isolation, CSRF, Demo 503 & Persistence', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fe-sec-test-'));
  let serverAuth: http.Server;
  let baseUrlAuth = '';
  let serverClosed: http.Server;
  let baseUrlClosed = '';

  const users = [
    {
      id: 'usr-client-a',
      email: 'clienta@test.local',
      name: 'Cliente A',
      role: 'client',
      tenantId: 'tenant_a',
      passwordHash: hashPasswordScrypt('PassClientA!2027'),
    },
    {
      id: 'usr-client-b',
      email: 'clientb@test.local',
      name: 'Cliente B',
      role: 'client',
      tenantId: 'tenant_a',
      passwordHash: hashPasswordScrypt('PassClientB!2027'),
    },
    {
      id: 'usr-partner-a',
      email: 'partnera@test.local',
      name: 'Partner A',
      role: 'partner',
      tenantId: 'tenant_a',
      passwordHash: hashPasswordScrypt('PassPartnerA!2027'),
    },
    {
      id: 'usr-admin-a',
      email: 'admina@test.local',
      name: 'Admin A',
      role: 'admin',
      tenantId: 'tenant_a',
      passwordHash: hashPasswordScrypt('PassAdminA!2027'),
    },
    {
      id: 'usr-admin-b',
      email: 'adminb@test.local',
      name: 'Admin B',
      role: 'admin',
      tenantId: 'tenant_b',
      passwordHash: hashPasswordScrypt('PassAdminB!2027'),
    },
  ];

  async function loginAs(email: string, password: string) {
    const res = await reqJson(baseUrlAuth, 'POST', '/api/auth/login', {
      body: { email, password },
    });
    expect(res.status).toBe(200);
    const cookies = parseCookies(res.setCookies);
    return {
      cookies,
      csrf: res.body.csrfToken as string,
      setCookies: res.setCookies,
    };
  }

  beforeAll(async () => {
    const authApp = await createApp({
      databaseUrl: '',
      dbPath: path.join(tmpDir, 'auth.sqlite'),
      skipStatic: true,
      allowPdfInTest: true,
      leadMaxRequests: 3,
      authConfig: {
        secret: 'test-only-super-secret-signing-key-32bytes-minimum',
        users,
      },
    });
    serverAuth = authApp.app.listen(0);
    const addr1 = serverAuth.address() as { port: number };
    baseUrlAuth = `http://127.0.0.1:${addr1.port}`;

    const closedApp = await createApp({
      databaseUrl: '',
      dbPath: ':memory:',
      skipStatic: true,
      disableRateLimit: true,
      authConfig: { secret: '', users: [] },
    });
    serverClosed = closedApp.app.listen(0);
    const addr2 = serverClosed.address() as { port: number };
    baseUrlClosed = `http://127.0.0.1:${addr2.port}`;
  });

  afterAll(() => {
    serverAuth?.close();
    serverClosed?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Fail-closed demo mode blocks login (503), private endpoints (401), public leads (503) and PDF uploads (503)', async () => {
    const sess = await reqJson(baseUrlClosed, 'GET', '/api/auth/session');
    expect(sess.status).toBe(200);
    expect(sess.body.authenticated).toBe(false);
    expect(sess.body.authConfigured).toBe(false);
    expect(sess.body.readiness.productionReady).toBe(false);
    expect(sess.body.readiness.captureEnabled).toBe(false);
    expect(sess.body.readiness.pdfUploadEnabled).toBe(false);

    const login = await reqJson(baseUrlClosed, 'POST', '/api/auth/login', {
      body: { email: 'admina@test.local', password: 'x' },
    });
    expect(login.status).toBe(503);

    // Captación pública bloqueada con 503 ANTES de procesar PII
    const demoLead = await reqJson(baseUrlClosed, 'POST', '/api/public/leads', {
      body: {
        clientName: 'Visitante Demo',
        contactPhone: '600111222',
        postalCode: '28010',
        supplyType: 'luz_20td',
        rgpdAuditConsent: true,
        consentPolicyVersion: '2027-01-v1',
      },
    });
    expect(demoLead.status).toBe(503);
    expect(demoLead.body.code).toBe('CAPTURE_CLOSED_DEMO_MODE');

    // Subida de PDF bloqueada con 503 ANTES de aceptar el archivo
    const pdfForm = new FormData();
    pdfForm.append('file', new Blob(['%PDF-1.4 demo'], { type: 'application/pdf' }), 'real.pdf');
    const demoPdf = await reqJson(baseUrlClosed, 'POST', '/api/audit/pdf', { body: pdfForm });
    expect(demoPdf.status).toBe(503);
    expect(demoPdf.body.code).toBe('PDF_UPLOAD_DISABLED_DEMO_MODE');

    for (const route of [
      '/api/expedientes',
      '/api/b2b-invoices',
      '/api/collaborators',
      '/api/partner-settings',
      '/api/store/snapshot',
      '/api/partner/tariffs',
      '/api/audit-logs',
    ]) {
      const r = await reqJson(baseUrlClosed, 'GET', route);
      expect(r.status).toBe(401);
    }
  });

  test('Public catalog whitelist strips internal commissions/clawback and sets strict security headers', async () => {
    const r = await reqJson(baseUrlAuth, 'GET', '/api/public/tariffs');
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body)).toBe(true);
    expect(r.body.length).toBeGreaterThan(20);
    for (const t of r.body) {
      expect(t.estimatedChannelCommissionEur).toBeUndefined();
      expect(t.clawbackMonths).toBeUndefined();
    }

    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(r.headers.get('cache-control')).toContain('max-age=60');
    expect(r.headers.get('x-robots-tag')).toContain('noindex');

    const sessHeaders = await reqJson(baseUrlAuth, 'GET', '/api/auth/session');
    expect(sessHeaders.headers.get('cache-control')).toContain('no-store');

    const b2bPub = await reqJson(baseUrlAuth, 'GET', '/api/public/b2b-telecom-catalog');
    expect(b2bPub.status).toBe(200);
    for (const item of b2bPub.body) {
      expect(item.estimatedChannelCommissionEur).toBeUndefined();
      expect(item.clawbackMonths).toBeUndefined();
    }
  });

  test('Anonymous user receives 401 on every private route (GET, POST, PATCH, PUT, DELETE, restore)', async () => {
    const checks: [string, string][] = [
      ['GET', '/api/expedientes'],
      ['POST', '/api/expedientes'],
      ['PATCH', '/api/expedientes/EXP-1'],
      ['DELETE', '/api/expedientes/EXP-1'],
      ['GET', '/api/b2b-invoices'],
      ['POST', '/api/b2b-invoices'],
      ['GET', '/api/collaborators'],
      ['GET', '/api/partner-settings'],
      ['PUT', '/api/partner-settings'],
      ['GET', '/api/store/snapshot'],
      ['POST', '/api/store/restore'],
      ['POST', '/api/reconcile-settlement'],
    ];
    for (const [method, route] of checks) {
      const r = await reqJson(baseUrlAuth, method, route, { body: method === 'GET' ? undefined : {} });
      expect(r.status).toBe(401);
    }
  });

  test('SQLite fixture server keeps public leads closed (503) even when auth is configured', async () => {
    const res = await reqJson(baseUrlAuth, 'POST', '/api/public/leads', {
      body: {
        clientName: 'Visitante SQLite',
        contactPhone: '600111222',
        postalCode: '28010',
        supplyType: 'luz_20td',
        rgpdAuditConsent: true,
        consentPolicyVersion: '2027-01-v1',
      },
    });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('CAPTURE_CLOSED_DEMO_MODE');
  });

  test('PDF endpoint rejects non-QR images (422 NO_OCR_AVAILABLE) and fake PDF magic bytes (400)', async () => {
    const imgForm = new FormData();
    imgForm.append('file', new Blob(['fake-png-bytes'], { type: 'image/png' }), 'factura.png');
    const imgRes = await reqJson(baseUrlAuth, 'POST', '/api/audit/pdf', { body: imgForm });
    expect(imgRes.status).toBe(422);
    expect(imgRes.body.code).toBe('NO_OCR_AVAILABLE');

    const badPdfForm = new FormData();
    badPdfForm.append('file', new Blob(['NOT_A_REAL_PDF_HEADER'], { type: 'application/pdf' }), 'spoof.pdf');
    const badPdfRes = await reqJson(baseUrlAuth, 'POST', '/api/audit/pdf', { body: badPdfForm });
    expect(badPdfRes.status).toBe(400);
    expect(badPdfRes.body.code).toBe('INVALID_PDF_SIGNATURE');
  });

  test('Session cookies are HttpOnly + SameSite=Strict and CSRF token is strictly enforced on mutations', async () => {
    const sess = await loginAs('clienta@test.local', 'PassClientA!2027');
    const sessionCookieRaw = sess.setCookies.find((c) => c.startsWith('fe_session=')) || '';
    expect(sessionCookieRaw).toContain('HttpOnly');
    expect(sessionCookieRaw).toContain('SameSite=Strict');

    // Mutación sin X-CSRF-Token -> 403
    const noCsrf = await reqJson(baseUrlAuth, 'POST', '/api/expedientes', {
      cookies: sess.cookies,
      body: {
        clientName: 'Cliente A',
        contactPhone: '600222333',
        postalCode: '28010',
        supplyType: 'luz_20td',
        rgpdAuditConsent: true,
      },
    });
    expect(noCsrf.status).toBe(403);
  });

  test('Client A cannot read or modify Client B records, and cannot access Partner/Admin endpoints', async () => {
    const clientA = await loginAs('clienta@test.local', 'PassClientA!2027');
    const clientB = await loginAs('clientb@test.local', 'PassClientB!2027');

    const createdA = await reqJson(baseUrlAuth, 'POST', '/api/expedientes', {
      cookies: clientA.cookies,
      headers: { 'X-CSRF-Token': clientA.csrf },
      body: {
        clientName: 'Suministro Cliente A',
        contactPhone: '600333444',
        postalCode: '28010',
        supplyType: 'luz_20td',
        cupsOrLine: 'ES0021000011112222AA',
        rgpdAuditConsent: true,
      },
    });
    expect(createdA.status).toBe(201);
    const expAId = createdA.body.id;

    // Client B lista expedientes -> NO ve el de Client A
    const listB = await reqJson(baseUrlAuth, 'GET', '/api/expedientes', { cookies: clientB.cookies });
    expect(listB.status).toBe(200);
    expect(listB.body.some((e: any) => e.id === expAId)).toBe(false);

    // Client B intenta modificar el de Client A -> 403
    const patchB = await reqJson(baseUrlAuth, 'PATCH', `/api/expedientes/${expAId}`, {
      cookies: clientB.cookies,
      headers: { 'X-CSRF-Token': clientB.csrf },
      body: { notes: 'Intento no autorizado' },
    });
    expect(patchB.status).toBe(403);

    // Client A intenta leer rutas partner/admin -> 403
    const colA = await reqJson(baseUrlAuth, 'GET', '/api/collaborators', { cookies: clientA.cookies });
    expect(colA.status).toBe(403);
    const partnerTariffsA = await reqJson(baseUrlAuth, 'GET', '/api/partner/tariffs', { cookies: clientA.cookies });
    expect(partnerTariffsA.status).toBe(403);
  });

  test('Partner private commissions never leak to public catalog; Partner cannot touch Admin routes; Admin restore is tenant-isolated', async () => {
    const partnerA = await loginAs('partnera@test.local', 'PassPartnerA!2027');
    const adminA = await loginAs('admina@test.local', 'PassAdminA!2027');
    const adminB = await loginAs('adminb@test.local', 'PassAdminB!2027');

    // Partner A crea una tarifa privada con comisión en su tenant -> visible en /api/partner/tariffs, NUNCA en /api/public/tariffs
    const createdPriv = await reqJson(baseUrlAuth, 'POST', '/api/tariffs', {
      cookies: partnerA.cookies,
      headers: { 'X-CSRF-Token': partnerA.csrf },
      body: {
        id: 'priv-luz-test-01',
        vertical: 'luz_20td',
        provider: 'Proveedor Privado Sintético',
        name: 'Tarifa Privada Canal',
        tariffType: 'Fija 24h',
        priceP1: 0.12,
        priceP2: 0.12,
        priceP3: 0.12,
        powerP1Year: 35,
        powerP2Year: 15,
        permanenceMonths: 0,
        greenEnergy: true,
        isReferenceNoCommission: false,
        isPrivateOffer: true,
        estimatedChannelCommissionEur: 120,
        clawbackMonths: 6,
        notes: 'Privada de prueba',
        score: 8.5,
        regionsAvailable: ['PENINSULA'],
      },
    });
    expect(createdPriv.status).toBe(201);

    const pt = await reqJson(baseUrlAuth, 'GET', '/api/partner/tariffs', { cookies: partnerA.cookies });
    expect(pt.status).toBe(200);
    expect(pt.body.some((t: any) => t.id === 'priv-luz-test-01' && t.estimatedChannelCommissionEur === 120)).toBe(true);

    const pubAfter = await reqJson(baseUrlAuth, 'GET', '/api/public/tariffs');
    expect(pubAfter.body.some((t: any) => t.id === 'priv-luz-test-01')).toBe(false);
    expect(pubAfter.body.every((t: any) => t.estimatedChannelCommissionEur === undefined)).toBe(true);

    // Partner A recibe 403 en rutas exclusivas de admin
    expect(
      (
        await reqJson(baseUrlAuth, 'PUT', '/api/partner-settings', {
          cookies: partnerA.cookies,
          headers: { 'X-CSRF-Token': partnerA.csrf },
          body: { partnerName: 'Hack', partnerSplitPercent: 99 },
        })
      ).status
    ).toBe(403);
    expect((await reqJson(baseUrlAuth, 'GET', '/api/store/snapshot', { cookies: partnerA.cookies })).status).toBe(403);
    expect(
      (
        await reqJson(baseUrlAuth, 'POST', '/api/store/restore', {
          cookies: partnerA.cookies,
          headers: { 'X-CSRF-Token': partnerA.csrf },
          body: { store: {} },
        })
      ).status
    ).toBe(403);
    expect((await reqJson(baseUrlAuth, 'GET', '/api/audit-logs', { cookies: partnerA.cookies })).status).toBe(403);

    // Admin A exporta snapshot de tenant_a
    const snapA = await reqJson(baseUrlAuth, 'GET', '/api/store/snapshot', { cookies: adminA.cookies });
    expect(snapA.status).toBe(200);
    expect(snapA.body.tenantId).toBe('tenant_a');

    // Admin B intenta restaurar el snapshot de tenant_a en tenant_b -> 403 (aislamiento cross-tenant)
    const crossRestore = await reqJson(baseUrlAuth, 'POST', '/api/store/restore', {
      cookies: adminB.cookies,
      headers: { 'X-CSRF-Token': adminB.csrf },
      body: snapA.body,
    });
    expect(crossRestore.status).toBe(403);

    // Admin A intenta restaurar con schemaVersion incompatible -> 400
    const badSchema = await reqJson(baseUrlAuth, 'POST', '/api/store/restore', {
      cookies: adminA.cookies,
      headers: { 'X-CSRF-Token': adminA.csrf },
      body: { ...snapA.body, schemaVersion: '999_incompatible' },
    });
    expect(badSchema.status).toBe(400);

    // Admin A restaura su propio snapshot -> 200 + preBackupId en /api/store/backups
    const okRestore = await reqJson(baseUrlAuth, 'POST', '/api/store/restore', {
      cookies: adminA.cookies,
      headers: { 'X-CSRF-Token': adminA.csrf },
      body: snapA.body,
    });
    expect(okRestore.status).toBe(200);
    expect(okRestore.body.preBackupId).toMatch(/^BKP-/);

    const backups = await reqJson(baseUrlAuth, 'GET', '/api/store/backups', { cookies: adminA.cookies });
    expect(backups.status).toBe(200);
    expect(backups.body.some((b: any) => b.id === okRestore.body.preBackupId)).toBe(true);
  });

  test('B2B accounting enforces arithmetic validation, draft default for clients, duplicate hash 409, and staff verification', async () => {
    const clientA = await loginAs('clienta@test.local', 'PassClientA!2027');
    const partnerA = await loginAs('partnera@test.local', 'PassPartnerA!2027');

    // Descuadre aritmético -> 400
    const mismatch = await reqJson(baseUrlAuth, 'POST', '/api/b2b-invoices', {
      cookies: clientA.cookies,
      headers: { 'X-CSRF-Token': clientA.csrf },
      body: {
        siteName: 'Sede Test',
        supplyType: 'luz',
        provider: 'Demo',
        baseImponible: 100,
        ieeOrSpecialTax: 5,
        taxAmount: 21,
        totalEur: 200,
      },
    });
    expect(mismatch.status).toBe(400);

    const invoicePayload = {
      siteName: 'Sede Norte',
      invoiceNumber: 'F-2027-9001',
      invoiceDate: '2027-01-15',
      issuerNif: 'B12345678',
      supplyType: 'luz',
      provider: 'Comercializadora Test',
      cupsOrRef: 'ES0021000099998888BB',
      postalCode: '28010',
      taxName: 'IVA',
      taxRatePercent: 21,
      deductibleVatPercent: 100,
      baseImponible: 100,
      ieeOrSpecialTax: 5.11,
      taxAmount: 22.07,
      totalEur: 127.18,
      status: 'verificada',
    };

    const created = await reqJson(baseUrlAuth, 'POST', '/api/b2b-invoices', {
      cookies: clientA.cookies,
      headers: { 'X-CSRF-Token': clientA.csrf },
      body: invoicePayload,
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('borrador');

    const dup = await reqJson(baseUrlAuth, 'POST', '/api/b2b-invoices', {
      cookies: clientA.cookies,
      headers: { 'X-CSRF-Token': clientA.csrf },
      body: invoicePayload,
    });
    expect(dup.status).toBe(409);

    const verified = await reqJson(baseUrlAuth, 'PATCH', `/api/b2b-invoices/${created.body.id}`, {
      cookies: partnerA.cookies,
      headers: { 'X-CSRF-Token': partnerA.csrf },
      body: { status: 'verificada' },
    });
    expect(verified.status).toBe(200);
    expect(verified.body.status).toBe('verificada');
    expect(verified.body.reviewedBy).toBe('usr-partner-a');
  });
});
