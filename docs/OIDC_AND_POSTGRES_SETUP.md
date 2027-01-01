# Guía de Activación de Producción Real: PostgreSQL, OIDC y Readiness (FacturaEscudo)

> **Estado actual en rama de desarrollo / preview:** **MODO DEMOSTRACIÓN CERRADO (`demo_closed`)**.
> No se aceptan datos personales reales (`POST /api/public/leads` devuelve `503`), no se suben PDFs reales al servidor (`POST /api/audit/pdf` devuelve `503`) y las rutas privadas permanecen bloqueadas (`401`/`503`) hasta completar los **6 requisitos de preparación (`readiness`)**.

---

## 1. Los 6 requisitos obligatorios (`server/readiness.js`)

La aplicación evalúa en tiempo real (`GET /api/health` y `GET /api/auth/session`) seis compuertas independientes. **Ninguna bandera aislada abre la captación**:

1. **`databaseConnected`**: `DATABASE_URL` apunta a PostgreSQL (`postgres://` o `postgresql://`) y responde a `SELECT 1`. Si falla o la URL es falsa, **nunca degrada a SQLite** (`adapter: postgres_unavailable`).
2. **`databaseMigrated`**: Esquema `db/migrations/postgres/001_init.sql` aplicado con *advisory lock* (`pg_advisory_xact_lock`) y registrado en `schema_migrations`.
3. **`databaseDurable`**: Adaptador durable real (`postgres_transactional`). SQLite queda restringido únicamente a memoria/fixtures de demostración y tests.
4. **`authConfigured` / `oidcConfigured`**: Proveedor de identidad OIDC configurado con validación criptográfica JWKS y secreto de firma de sesión (`FE_AUTH_SECRET`, mínimo 32 bytes aleatorios).
5. **`legalApproved`**: Cumplimiento simultáneo de:
   - `FE_LEGAL_APPROVED=true`
   - `FE_LEGAL_ENTITY_NAME` (razón social real, sin placeholders)
   - `FE_LEGAL_TAX_ID` (NIF/CIF/NIE español válido)
   - `FE_LEGAL_CONTACT_EMAIL` (email real de privacidad/RGPD, no `example.com`)
   - `FE_CONSENT_POLICY_VERSION` (formato `YYYY-MM-vN`, ej. `2027-01-v1`)
6. **`backupsEnabled`**: `FE_BACKUPS_VERIFIED=true` únicamente tras confirmar snapshots automáticos / PITR en el proveedor PostgreSQL y ensayar un *restore* supervisado.

---

## 2. Configuración de PostgreSQL gestionado

Variables de entorno requeridas en producción (nunca subir a Git):

```bash
DATABASE_URL="postgresql://usuario:clave@host-postgres:5432/factura_escudo?sslmode=require"
DATABASE_SSL="true"
PG_POOL_MAX="8"
FE_BACKUPS_VERIFIED="true"
```

### Garantías implementadas en `server/dbPostgres.js`
- **Migraciones seguras en serverless**: `BEGIN` + `pg_advisory_xact_lock(74829104)` + `db/migrations/postgres/001_init.sql`.
- **Transacciones ACID**: `AsyncLocalStorage` mantiene la misma conexión `PoolClient` en operaciones compuestas (`withTransaction`).
- **Aislamiento multi-tenant y por propietario**: todas las consultas parametrizadas filtran por `tenant_id` (y `owner_user_id` para rol `client`).
- **Idempotencia atómica**: `INSERT INTO idempotency_keys ... ON CONFLICT (key, tenant_id, route) DO NOTHING`.
- **Bloqueo en restauración**: `SELECT id FROM tenants WHERE id = $1 FOR UPDATE` + copia preventiva automática en `store_backups`.
- **Rate-limiting y revocación distribuidos**: tablas `rate_limit_buckets`, `revoked_sessions` y `login_attempts` compartidas entre todas las instancias.

---

## 3. Configuración de Identidad Gestionada (OIDC + JWKS + MFA)

FacturaEscudo valida ID Tokens OIDC en servidor (`server/oidc.js`) usando criptografía asimétrica nativa (`RS256`, `ES256`, `EdDSA`), rechazando `alg: none` y algoritmos simétricos `HS*`.

Variables requeridas:

```bash
# Secreto aleatorio de sesión (generar con: openssl rand -hex 32)
FE_AUTH_SECRET="<secreto-minimo-32-caracteres>"

# Parámetros del proveedor OIDC aprobado (Auth0, Clerk, Entra ID, Keycloak, Google Workspace, etc.)
FE_OIDC_ISSUER="https://tu-idp.ejemplo.es/"
FE_OIDC_AUDIENCE="factura-escudo-prod"
FE_OIDC_JWKS_URI="https://tu-idp.ejemplo.es/.well-known/jwks.json"

# Obligatorio true en producción: exige MFA (amr/acr) para roles partner y admin
FE_OIDC_REQUIRE_MFA_STAFF="true"

# Mapa EXCLUSIVO de servidor (nunca se confía en claims role/tenantId enviados por el cliente)
FE_OIDC_ROLE_MAP_JSON='{"admin@tudominio.es":{"role":"admin","tenantId":"tenant-principal","name":"Dirección"},"gestor@tudominio.es":{"role":"partner","tenantId":"tenant-principal","name":"Equipo Partner"}}'
```

### Controles de sesión activos
- Cookies `HttpOnly; SameSite=Strict; Secure` y doble verificación `X-CSRF-Token` en mutaciones.
- Revocación persistida en `revoked_sessions` en `POST /api/auth/logout` y rotación en `POST /api/auth/rotate`.
- Bloqueo temporal de intentos fallidos (`login_attempts`, 5 fallos → bloqueo 15 min, HTTP `429`).

---

## 4. Lista de verificación previa a pasar a clientes reales

1. Probar contra PostgreSQL de staging que `GET /api/health` devuelve `readiness.productionReady === true` y `reasons: []`.
2. Ejecutar prueba de caída de DB y verificar que `GET /api/health` pasa a `degraded` y `POST /api/public/leads` devuelve `503`.
3. Verificar login OIDC con usuario `admin` sin MFA (`403 MFA_REQUIRED`) y con MFA (`200`), rotación de sesión y revocación tras logout (`401`).
4. Ejecutar backup y restore en staging comprobando `preBackupId` y ausencia de mezcla entre tenants.
5. Confirmar vigencia de fuentes públicas en `src/data/publicCatalog.v1.json` y sustituir presupuestos pendientes únicamente en panel privado (nunca en Git).
6. Obtener aprobación expresa del titular legal para los textos de `LegalModal` y `FE_LEGAL_*` antes de habilitar producción.
