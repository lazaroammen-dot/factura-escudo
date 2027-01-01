const PLACEHOLDER_REGEX = /pendiente|placeholder|ejemplo|demo|test|sin\s+definir|tbd|xxxx|0000000/i;
const SPANISH_TAX_ID_REGEX = /^[ABCDEFGHJKLMNPQRSUVWXYZ0-9][0-9]{7}[A-Z0-9]$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const POLICY_VERSION_REGEX = /^\d{4}-\d{2}-v\d+$/;

export const ACTIVE_CONSENT_POLICY_VERSION =
  process.env.FE_CONSENT_POLICY_VERSION || '2027-01-v1';

/**
 * Carga y valida el contexto legal/consentimiento para captación real.
 * Nunca basta una sola bandera booleana: exige titular real no placeholder,
 * NIF/CIF español válido, correo de privacidad real y versión de política vigente.
 */
export function loadLegalContext(override = null) {
  const approvedFlag =
    override?.approved !== undefined
      ? Boolean(override.approved)
      : String(process.env.FE_LEGAL_APPROVED || '').toLowerCase() === 'true';

  const entityName = String(
    override?.entityName ?? process.env.FE_LEGAL_ENTITY_NAME ?? ''
  ).trim();
  const taxId = String(
    override?.taxId ?? process.env.FE_LEGAL_TAX_ID ?? ''
  )
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '');
  const contactEmail = String(
    override?.contactEmail ?? process.env.FE_LEGAL_CONTACT_EMAIL ?? ''
  )
    .trim()
    .toLowerCase();
  const consentPolicyVersion = String(
    override?.consentPolicyVersion ??
      process.env.FE_CONSENT_POLICY_VERSION ??
      ACTIVE_CONSENT_POLICY_VERSION
  ).trim();

  const entityValid = entityName.length >= 3 && !PLACEHOLDER_REGEX.test(entityName);
  const taxIdValid = SPANISH_TAX_ID_REGEX.test(taxId) && !PLACEHOLDER_REGEX.test(taxId);
  const emailValid =
    EMAIL_REGEX.test(contactEmail) &&
    !contactEmail.endsWith('@example.com') &&
    !contactEmail.endsWith('@example.org') &&
    !PLACEHOLDER_REGEX.test(contactEmail);
  const policyValid = POLICY_VERSION_REGEX.test(consentPolicyVersion);

  const verified = Boolean(
    approvedFlag && entityValid && taxIdValid && emailValid && policyValid
  );

  return {
    verified,
    approvedFlag,
    entityValid,
    taxIdValid,
    emailValid,
    policyValid,
    consentPolicyVersion: policyValid ? consentPolicyVersion : ACTIVE_CONSENT_POLICY_VERSION,
  };
}

export function loadBackupConfig(override = null) {
  const verified =
    override?.verified !== undefined
      ? Boolean(override.verified)
      : String(process.env.FE_BACKUPS_VERIFIED || '').toLowerCase() === 'true';
  return { verified };
}

/**
 * Evalúa en tiempo real si el sistema cumple TODOS los criterios de preparación
 * para producción y captación real de datos personales (fail-closed).
 */
export async function evaluateReadiness({
  repo,
  authConfig,
  legalContext,
  backupConfig,
}) {
  let livePingOk = false;
  try {
    livePingOk = Boolean(await repo.ping());
  } catch {
    livePingOk = false;
  }

  const meta = repo.persistenceMeta || {};
  const databaseConnected = Boolean(livePingOk && meta.connected === true);
  const databaseMigrated = Boolean(
    databaseConnected && meta.migrated === true && Boolean(meta.migrationsVersion)
  );
  const databaseDurable = Boolean(
    databaseConnected && databaseMigrated && meta.durable === true && !meta.ephemeral
  );
  const authConfigured = Boolean(authConfig?.configured === true);
  const oidcConfigured = Boolean(authConfig?.oidcConfigured === true);
  const legalApproved = Boolean(legalContext?.verified === true);
  const backupsEnabled = Boolean(databaseDurable && backupConfig?.verified === true);

  const reasons = [];
  if (!databaseConnected) {
    reasons.push(
      meta.adapter === 'postgres_unavailable'
        ? 'PostgreSQL configurado pero inaccesible o credenciales inválidas (sin degradación silenciosa).'
        : 'Base de datos no conectada o sin respuesta a verificación activa.'
    );
  }
  if (!databaseMigrated) {
    reasons.push('Migraciones de esquema no aplicadas o no verificadas.');
  }
  if (!databaseDurable) {
    reasons.push(
      'Persistencia efímera/demo (SQLite): se requiere PostgreSQL gestionado durable para captación real.'
    );
  }
  if (!authConfigured) {
    reasons.push('Identidad gestionada (OIDC / acceso privado) no configurada.');
  }
  if (!legalApproved) {
    reasons.push(
      'Contexto legal y de consentimiento pendiente de aprobación (titular, NIF/CIF, email RGPD y versión de política).'
    );
  }
  if (!backupsEnabled) {
    reasons.push('Copias de seguridad automatizadas y restore supervisado pendientes de verificación.');
  }

  const productionReady = Boolean(
    databaseConnected &&
      databaseMigrated &&
      databaseDurable &&
      authConfigured &&
      legalApproved &&
      backupsEnabled
  );

  // Captación pública de PII y subida de PDFs reales al backend SOLO abiertas con readiness real
  const captureEnabled = productionReady;
  const pdfUploadEnabled = productionReady;

  return {
    mode: productionReady ? 'production_ready' : 'demo_closed',
    productionReady,
    captureEnabled,
    pdfUploadEnabled,
    activeConsentPolicyVersion:
      legalContext?.consentPolicyVersion || ACTIVE_CONSENT_POLICY_VERSION,
    gates: {
      databaseConnected,
      databaseMigrated,
      databaseDurable,
      authConfigured,
      oidcConfigured,
      legalApproved,
      backupsEnabled,
    },
    reasons,
  };
}
