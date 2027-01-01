# FacturaEscudo — Arquitectura de Seguridad, Persistencia y Requisitos Previos a Producción

> **Estado actual:** `productionReady: false` en Vercel Serverless hasta completar la provisión aprobada de base de datos persistente gestionada (PostgreSQL), proveedor de identidad real y aprobación legal del titular.

## 1. Modelo de Seguridad Implementado (Fail-Closed)

- **Autenticación y sesiones (`server/auth.js`):**
  - Verificación de contraseñas con `crypto.scryptSync` + comparación en tiempo constante (`crypto.timingSafeEqual`).
  - Tokens de sesión firmados con HMAC-SHA256 (`FE_AUTH_SECRET` mínimo 24 caracteres) entregados exclusivamente en cookie `HttpOnly; SameSite=Strict; Path=/` (`Secure` automático en HTTPS/Vercel).
  - **Modo cerrado por defecto:** si `FE_AUTH_SECRET` o `FE_AUTH_USERS_JSON` no están configurados, el sistema **no simula autenticación** y bloquea todas las rutas privadas (`401`/`503`).
- **Autorización RBAC y aislamiento por tenant (`server/app.js`, `server/db.js`):**
  - Roles: `client` (solo sus propios expedientes y facturas B2B del tenant; solo puede actualizar sus consentimientos opcionales y notas), `partner` (gestión operativa de su tenant: expedientes, facturas B2B, colaboradores, conciliación y edición de tarifas), `admin` (exclusivo para ajustes globales de partner, `GET /api/store/snapshot`, `GET /api/store/backups`, `POST /api/store/restore`, `GET /api/audit-logs` y resets de catálogo).
  - Todas las tablas filtran por `tenant_id` en SQL; una restauración con `tenantId` distinto devuelve `403`.
- **Protección CSRF y cabeceras HTTP (`server/auth.js`, `server/security.js`):**
  - Doble envío `fe_csrf` + cabecera `X-CSRF-Token` verificada con `timingSafeEqual` en toda mutación autenticada (`POST`/`PUT`/`PATCH`/`DELETE`).
  - Cabeceras activas: `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: no-store` y `X-Robots-Tag: noindex, nofollow` en `/api/`.
- **Superficie pública mínima:**
  - `GET /api/public/tariffs` y `GET /api/public/b2b-telecom-catalog` aplican whitelist estricta que elimina `estimatedChannelCommissionEur` y `clawbackMonths`.
  - `POST /api/public/leads` exige validación de teléfono/CP/vertical, consentimiento RGPD expreso (`rgpdAuditConsent: true` + `consentPolicyVersion`), rate-limiting, soporta `Idempotency-Key`, fuerza `estimatedAnnualSavingEur: 0` / `grossCommissionEur: 0` y devuelve recibo mínimo (`leadId`, `status`, `createdAt`, `consentRecordedAt`).
  - `POST /api/audit/pdf` valida firma mágica `%PDF-`, límite 5 MB, timeout estricto (`5s`), rechaza imágenes sin QR con `422 NO_OCR_AVAILABLE` y nunca persiste archivos ni devuelve texto crudo con DNI/IBAN.

## 2. Persistencia, Migraciones y Camino a PostgreSQL Gestionado

- **Adaptador actual (`server/db.js`, `db/migrations/001_init.sql`):**
  - SQLite transaccional (`BEGIN IMMEDIATE`, modo `WAL`, claves foráneas activas) con tabla `schema_migrations`, aislamiento `tenant_id`, deduplicación contable `UNIQUE(tenant_id, content_hash)`, tabla `idempotency_keys`, `audit_logs` sin PII y `store_backups` versionados (se crea un backup previo automático antes de cada `POST /api/store/restore`).
  - Se ha eliminado completamente el espejo en `localStorage` (`fe_store_mirror_v1`) y cualquier restauración automática desde navegador.
  - `data/store.json` ha sido retirado del control de versiones y `.gitignore` excluye `data/`, `.runtime-data/` y `*.sqlite*`.
- **Limitación conocida en Vercel Serverless:**
  - Sin base de datos externa provisionada, Vercel solo dispone de `/tmp` efímero (se pierde tras cold-start). Por ello `/api/health` y `/api/auth/session` informan `persistence.ephemeral: true` y `persistence.productionReady: false`.
- **Opciones recomendadas para producción (sin provisionar todavía — requiere aprobación):**
  1. **Neon Postgres (Vercel Marketplace / plan gratuito inicial):** compatible con `DATABASE_URL` con pooling serverless, backups automáticos PITR y ejecución directa del esquema `db/migrations/001_init.sql` adaptado a PostgreSQL (`JSONB`, `TEXT`, `TIMESTAMPTZ`).
  2. **Supabase Postgres / Cloud SQL PostgreSQL:** alternativa con RLS nativo por `tenant_id` y Auth OIDC/SSO gestionado.

## 3. Pasos Exactos de Aprobación Antes de Admitir Clientes Reales

1. **Base de datos persistente:** Aprobar y provisionar PostgreSQL gestionado (`DATABASE_URL`) y migrar `server/db.js` al pool `pg` usando las mismas migraciones versionadas.
2. **Proveedor de identidad real:** Configurar `FE_AUTH_SECRET` (>=32 bytes aleatorios) y `FE_AUTH_USERS_JSON` (o conectar OIDC/Better Auth/Clerk) en las variables de entorno de Vercel, rotando credenciales por usuario.
3. **Datos legales reales:** Sustituir en `src/config/brand.ts` los marcadores `[Pendiente de aprobación]` con Razón Social, NIF, domicilio social, email RGPD y número comercial real aprobados por el titular.
4. **Catálogo comercial verificado:** Revisar fechas `validUntil` en `src/data/publicCatalog.v1.json` y sustituir presupuestos B2B pendientes (`presupuesto_pendiente`) solo en panel privado cuando existan ofertas firmadas. Consulta también `docs/OIDC_AND_POSTGRES_SETUP.md`.
5. **Revisión y merge:** Tras revisar la rama aislada y su preview de Vercel, aprobar explícitamente el merge a `main` y el despliegue a producción.
