export type Vertical = 'luz_20td' | 'luz_30td' | 'gas' | 'teleco';
export type AudienceMode = 'hogar' | 'empresa';
export type FiscalRegime = 'PENINSULA' | 'BALEARES' | 'CANARIAS' | 'CEUTA' | 'MELILLA';
export type WholesaleNetwork = 'Movistar' | 'Orange' | 'Yoigo' | 'Vodafone' | 'Digi' | 'Adamo';

export interface PostalTaxInfo {
  postalCode: string;
  province: string;
  community: string;
  regime: FiscalRegime;
  taxName: 'IVA' | 'IGIC' | 'IPSI';
  electricityTaxRate: number; // 0.21, 0.00 (Canarias dom.), 0.01 (IPSI)
  businessElectricityTaxRate: number; // 0.21, 0.03 (Canarias biz), 0.01
  gasTaxRate: number;
  telecomTaxRate: number; // 0.21, 0.07 (IGIC), 0.04/0.10 (IPSI)
  ieeRate: number; // Impuesto Especial sobre Electricidad (0.0511269632)
  hasCanalizedGas: boolean;
  fiberNote: string;
}

export interface TariffCatalogMeta {
  verificationStatus?: PriceVerificationStatus;
  verifiedAt?: string;
  validUntil?: string;
  sourceUrl?: string;
  priceBasis?: TaxPriceBasis;
  eligibilityNote?: string;
}

export interface ElectricityTariff extends TariffCatalogMeta {
  id: string;
  vertical: 'luz_20td' | 'luz_30td';
  provider: string;
  name: string;
  tariffType: 'Fija 24h' | 'Tramos 3P' | 'Indexada' | 'Regulada PVPC' | 'Solar + BV';
  priceP1: number; // €/kWh Punta
  priceP2: number; // €/kWh Llano
  priceP3: number; // €/kWh Valle
  priceP4?: number; // €/kWh 3.0TD P4
  priceP5?: number; // €/kWh 3.0TD P5
  priceP6?: number; // €/kWh 3.0TD P6
  powerP1Year: number; // €/kW·año
  powerP2Year: number; // €/kW·año
  powerP3Year?: number;
  powerP4Year?: number;
  powerP5Year?: number;
  powerP6Year?: number;
  surplusPrice?: number; // €/kWh excedentes solares
  virtualBattery?: boolean;
  virtualBatteryMonthlyFeeEur?: number;
  permanenceMonths: number;
  greenEnergy: boolean;
  crossDiscountTelecoEurMonth?: number; // Dto. si contrata teleco del mismo grupo
  crossBundleProviderId?: string;
  isReferenceNoCommission: boolean;
  estimatedChannelCommissionEur?: number; // Solo privado en Partner/Admin (nunca en catálogo público)
  clawbackMonths?: number;
  notes: string;
  score: number; // Nota multicriterio 0-10
  updatedAt: string;
  regionsAvailable: FiscalRegime[];
}

export interface GasTariff extends TariffCatalogMeta {
  id: string;
  vertical: 'gas';
  provider: string;
  name: string;
  accessToll: 'RL.1' | 'RL.2' | 'RL.3';
  fixedEurMonth: number;
  energyEurKwh: number;
  permanenceMonths: number;
  isReferenceNoCommission: boolean;
  estimatedChannelCommissionEur?: number;
  clawbackMonths?: number;
  notes: string;
  score: number;
  updatedAt: string;
  regionsAvailable?: FiscalRegime[];
}

export interface TelecomTariff extends TariffCatalogMeta {
  id: string;
  vertical: 'teleco';
  segment: 'hogar' | 'empresa';
  provider: string;
  name: string;
  fiberMbps: number;
  mobileLines: number;
  mobileGb: string; // e.g. '60 GB', 'Ilimitados'
  includesFixedPhone: boolean;
  includesCentralita?: boolean;
  promoPriceEurMonth: number;
  promoMonths: number;
  standardPriceEurMonth: number;
  routerOrInstallFee: number;
  permanenceMonths: number;
  wholesaleNetworks: WholesaleNetwork[];
  antiOperatorOrigin?: string[]; // ej. ['DIGI', 'Lowi']
  crossDiscountEnergyEurMonth?: number; // Dto. si contrata luz+gas del grupo
  crossBundleGroup?: string;
  isReferenceNoCommission: boolean;
  estimatedChannelCommissionEur?: number;
  clawbackMonths?: number;
  notes: string;
  score: number;
  updatedAt: string;
  regionsAvailable: FiscalRegime[];
}

export type AnyTariff = ElectricityTariff | GasTariff | TelecomTariff;

export type ExtractionFieldConfidence = 'high' | 'medium' | 'low' | 'none';
export type ExtractionFieldSource =
  | 'qr_cnmc'
  | 'pdf_text'
  | 'datadis_csv'
  | 'manual'
  | 'sample'
  | 'missing';

export interface ExtractedFieldMeta<T = string | number | boolean> {
  value: T | null;
  source: ExtractionFieldSource;
  confidence: ExtractionFieldConfidence;
  requiresConfirmation: boolean;
  note?: string;
}

export interface DatadisCurveDiagnostics {
  validRows: number;
  distinctDays: number;
  hourConvention: '0-23' | '1-24' | 'hh:mm';
  duplicateRowsRemoved: number;
  missingHoursEstimated: number;
  dst23hDays: number;
  dst25hDays: number;
  multipleCupsDetected: boolean;
  cupsDetectedList: string[];
  seasonalityWarning: boolean;
  maxHourlyKwhObserved: number;
}

export interface AuditInput {
  source: 'qr_cnmc' | 'pdf_upload' | 'image_ocr' | 'datadis_csv' | 'shared_link' | 'sample' | 'manual';
  fileName?: string;
  hourlyRecordsCount?: number;
  segment: AudienceMode;
  supplyType: 'luz_20td' | 'luz_30td' | 'gas' | 'teleco';
  provider: string;
  cups?: string;
  postalCode: string;
  billingDays: number;
  invoiceNumber?: string;
  invoiceDate?: string;
  isCreditNote?: boolean;
  // Trazabilidad y confirmación de extracción
  extractedFields?: Record<string, ExtractedFieldMeta>;
  missingRequiredFields?: string[];
  requiresUserConfirmation?: boolean;
  extractionWarnings?: string[];
  curveDiagnostics?: DatadisCurveDiagnostics;
  // Electricidad
  powerP1Kw?: number;
  powerP2Kw?: number;
  powerP3Kw?: number;
  powerP4Kw?: number;
  powerP5Kw?: number;
  powerP6Kw?: number;
  powerPeakMeasuredKw?: number; // Demanda maxímetro real
  hasMeasuredMaximeter?: boolean; // Solo true si proviene de lectura real de maxímetro
  kwhP1?: number;
  kwhP2?: number;
  kwhP3?: number;
  kwhP4?: number;
  kwhP5?: number;
  kwhP6?: number;
  reactivePenaltyEur?: number;
  excessPowerPenaltyEur?: number;
  hasBonoSocial?: boolean;
  hasSolarSurplus?: boolean;
  surplusKwh?: number;
  vampireServiceName?: string;
  vampireMonthlyEur?: number;
  // Gas
  gasToll?: 'RL.1' | 'RL.2' | 'RL.3';
  gasKwhPeriod?: number;
  // Telecom
  currentFiberMbps?: number;
  currentMobileLines?: number;
  currentPromoPrice?: number;
  currentPostPromoPrice?: number;
  currentPromoMonthsLeft?: number;
  currentPermanencePenaltyEur?: number;
  currentOperator?: string;
  orphanLinesCount?: number;
  orphanLineMonthlyEur?: number;
  b2bTelecomProfile?: B2BTelecomRequirements;
  // Factura total (puede ser null si falta confirmar tras extracción)
  currentTotalEurPeriod: number;
}

export interface AuditFinding {
  id: string;
  severity: 'ok' | 'warning' | 'critical';
  title: string;
  description: string;
  estimatedAnnualImpactEur: number; // positivo = ahorro potencial recuperable
}

export interface AuditRecommendation {
  tariffId: string;
  provider: string;
  name: string;
  estimatedAnnualCostEur: number;
  estimatedAnnualNetCostEur?: number; // Base sin impuestos (relevante para deducibilidad empresa)
  estimated24MonthsCostEur?: number; // TCO 24 meses
  estimatedMonthlyCostEur: number;
  estimatedAnnualSavingEur: number;
  isReferenceNoCommission: boolean;
  estimatedChannelCommissionEur: number;
  clawbackMonths: number;
  permanenceMonths: number;
  verificationStatus?: PriceVerificationStatus;
  verifiedAt?: string;
  badge?: string;
}

export interface AuditResult {
  id: string;
  createdAt: string;
  input: AuditInput;
  taxInfo: PostalTaxInfo;
  normalizedAnnualCurrentEur: number;
  normalizedMonthlyCurrentEur: number;
  bestAnnualOfferEur: number;
  bestAnnualSavingEur: number;
  powerOptimizationSavingEur: number;
  vampireAnnualCostEur: number;
  reactiveAnnualPenaltyEur: number;
  honestAdvice:
    | 'CAMBIAR'
    | 'NO_CAMBIAR_BONO_SOCIAL'
    | 'NO_CAMBIAR_YA_OPTIMO'
    | 'REQUIERE_CONFIRMACION_DATOS'
    | 'REQUIERE_REVISION_TECNICA';
  honestReason: string;
  findings: AuditFinding[];
  recommendations: AuditRecommendation[];
  b2bTelecomEvaluations?: EnterpriseTelecomEvaluation[];
  extractedNotice: string;
}

export interface SampleInvoice {
  id: string;
  label: string;
  shortTag: string;
  description: string;
  input: AuditInput;
}

export type ExpedienteStatus =
  | 'lead'
  | 'validacion'
  | 'consentimiento'
  | 'propuesta'
  | 'firmado'
  | 'tramitacion'
  | 'activo'
  | 'liquidado'
  | 'decomision'
  | 'renovacion';

export interface Expediente {
  id: string;
  tenantId?: string;
  ownerUserId?: string;
  createdAt: string;
  clientName: string;
  clientType: AudienceMode;
  contactPhone: string;
  contactEmail?: string;
  postalCode: string;
  supplyType: Vertical;
  cupsOrLine: string;
  currentProvider: string;
  targetProvider: string;
  targetTariffName: string;
  estimatedAnnualSavingEur: number;
  status: ExpedienteStatus;
  grossCommissionEur: number;
  partnerSplitPercent: number;
  myNetCommissionEur: number;
  clawbackMonths: number;
  activationDate?: string;
  clawbackEndDate?: string;
  renewalAlertDate?: string;
  rgpdAuditConsent: boolean;
  rgpdGuardianConsent: boolean;
  rgpdCommsConsent: boolean;
  consentTimestamp?: string;
  consentPolicyVersion?: string;
  sourceChannel: 'web_auditor' | 'comparador' | 'whatsapp' | 'b2b_portal' | 'manual';
  collaboratorCode?: string;
  collaboratorCommissionEur?: number;
  notes?: string;
}

export type CollaboratorCategory = 'fincas' | 'gestoria' | 'inmobiliaria' | 'instalador' | 'particular';

export interface Collaborator {
  id: string;
  tenantId?: string;
  code: string;
  name: string;
  category: CollaboratorCategory;
  commissionSharePercent: number;
  contactPhone: string;
  leadsCount: number;
  createdAt: string;
}

export interface SettlementRowInput {
  cupsOrLine: string;
  provider?: string;
  grossReportedEur: number;
  operatorStatus: 'ACTIVO' | 'BAJA_ANTICIPADA' | 'PENDIENTE';
}

export interface ReconciliationItem {
  cupsOrLine: string;
  matchedExpedienteId?: string;
  clientName?: string;
  expectedGrossEur: number;
  reportedGrossEur: number;
  diffEur: number;
  outcome: 'exacto' | 'discrepancia' | 'decomision' | 'huerfano' | 'ambiguo';
  suggestedStatus?: ExpedienteStatus;
  candidateIds?: string[];
}

export interface ReconciliationReport {
  summary: {
    exactCount: number;
    discrepancyCount: number;
    clawbackCount: number;
    orphanCount: number;
    ambiguousCount?: number;
    totalExpectedEur: number;
    totalReportedEur: number;
  };
  items: ReconciliationItem[];
}

export interface B2BInvoiceRecord {
  id: string;
  tenantId?: string;
  ownerUserId?: string;
  createdAt: string;
  period: string; // YYYY-MM
  invoiceNumber?: string;
  invoiceDate?: string; // YYYY-MM-DD
  issuerNif?: string;
  siteName: string; // Sede / local / comunidad
  supplyType: 'luz' | 'gas' | 'teleco';
  pgcAccount: '628.0' | '628.1' | '629.4';
  pgcLabel: string;
  provider: string;
  cupsOrRef: string;
  postalCode: string;
  taxName: 'IVA' | 'IGIC' | 'IPSI';
  taxRatePercent: number;
  deductibleVatPercent?: number; // 0..100 prorrata / deducibilidad
  isCreditNote?: boolean; // abono / rectificativa
  baseImponible: number;
  ieeOrSpecialTax: number;
  taxAmount: number;
  totalEur: number;
  consumptionSummary: string;
  contentHash?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  status: 'borrador' | 'verificada' | 'alerta_sobrecoste' | 'optimizada';
}

export interface PartnerSettings {
  partnerName: string;
  partnerSplitPercent: number;
  clawbackReservePercent: number;
  honestyThresholdEurYear: number;
  whatsappNumber: string;
  defaultAdvisorName: string;
  notes: string;
}

export interface PvpcHour {
  hour: number;
  datetime?: string;
  timestampMs?: number;
  priceEurKwh: number;
  period: 'valle' | 'llano' | 'punta';
}

export interface PvpcTodayData {
  dateLabel: string;
  sourceNote: string;
  isLiveRee?: boolean;
  isDemoData?: boolean;
  unit?: string;
  taxesIncluded?: boolean;
  zone?: string;
  timezone?: string;
  hoursCount?: number;
  updatedAtLabel?: string;
  avgPrice: number;
  minPrice: number;
  maxPrice: number;
  bestHoursRange: string;
  hours: PvpcHour[];
}

export interface StoreData {
  tariffs: AnyTariff[];
  expedientes: Expediente[];
  b2bInvoices: B2BInvoiceRecord[];
  collaborators: Collaborator[];
  partnerSettings: PartnerSettings;
  enterpriseTelecom?: EnterpriseTelecomOption[];
}

export interface StoreSnapshot {
  version: string;
  schemaVersion?: string;
  tenantId?: string;
  checksumSha256?: string;
  exportedAt: string;
  store: StoreData;
}

export type AuthRole = 'client' | 'partner' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: AuthRole;
  tenantId: string;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  authConfigured: boolean;
  csrfToken?: string;
  user?: AuthUser;
  persistence?: {
    adapter: string;
    ephemeral: boolean;
    productionReady: boolean;
    migrationsVersion: string;
  };
}

export interface PublicLeadPayload {
  clientName: string;
  clientType: AudienceMode;
  contactPhone: string;
  contactEmail?: string;
  postalCode: string;
  supplyType: Vertical;
  cupsOrLine?: string;
  currentProvider?: string;
  targetProvider?: string;
  targetTariffName?: string;
  rgpdAuditConsent: boolean;
  rgpdGuardianConsent: boolean;
  rgpdCommsConsent: boolean;
  consentPolicyVersion: string;
  sourceChannel: 'web_auditor' | 'comparador' | 'b2b_portal';
  collaboratorCode?: string;
  notes?: string;
}

export interface PublicLeadResponse {
  leadId: string;
  status: 'received';
  createdAt: string;
  consentRecordedAt: string;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string;
  actorId: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'allowed' | 'denied' | 'error';
  requestId: string;
  createdAt: string;
}

export interface ComboComparisonResult {
  compatible: boolean;
  incompatibilityReason?: string;
  convergent?: {
    groupName: string;
    energyProvider: string;
    energyTariff: string;
    energyAnnualEur: number;
    telecomProvider: string;
    telecomTariff: string;
    telecomAnnualEur: number;
    bundleDiscountAnnualEur: number;
    totalAnnualEur: number;
    totalMonthlyEur: number;
  };
  freeCombo?: {
    energyProvider: string;
    energyTariff: string;
    energyAnnualEur: number;
    telecomProvider: string;
    telecomTariff: string;
    telecomAnnualEur: number;
    totalAnnualEur: number;
    totalMonthlyEur: number;
  };
  winner?: 'convergente' | 'libre';
  annualDifferenceEur: number;
}

export interface ComparatorPreset {
  powerKw?: number;
  hasSolar?: boolean;
  surplusKwhMonth?: number;
  postalCode?: string;
}

export type PriceVerificationStatus =
  | 'verificado_publico'
  | 'presupuesto_pendiente'
  | 'ejemplo_sintetico';

export type TaxPriceBasis = 'sin_impuestos' | 'iva_21_incluido';

export type EnterpriseTelecomCategory =
  | 'conectividad_movil'
  | 'centralita_voip_ia'
  | 'paquete_integral';

export interface EnterpriseTelecomFeatures {
  portabilityIncluded: boolean;
  multiSiteCapable: boolean;
  fixedIpAvailable: 'incluida' | 'opcional_extra' | 'no_disponible';
  backup4g5g: 'incluido' | 'opcional_extra' | 'no_disponible';
  voipPbx: boolean;
  geographicNumbers: boolean;
  ivrAndQueues: boolean;
  schedulesAndForwarding: boolean;
  callRecording: 'incluida' | 'opcional_extra' | 'no_disponible';
  analyticsReports: boolean;
  aiCallReception: 'incluida' | 'opcional_extra' | 'no_disponible';
  aiTranscriptionSummary: 'incluida' | 'opcional_extra' | 'no_disponible';
  crmAndTickets: 'incluido' | 'opcional_extra' | 'no_disponible';
  crmIntegrationsList: string[];
  callLogExport: boolean;
}

export interface EnterpriseTelecomOption {
  id: string;
  category: EnterpriseTelecomCategory;
  provider: string;
  name: string;
  verificationStatus: PriceVerificationStatus;
  priceBasis: TaxPriceBasis;
  verifiedAt: string;
  validUntil?: string;
  sourceLabel: string;
  sourceUrl?: string;
  wholesaleNetworks: WholesaleNetwork[];
  regionsAvailable: FiscalRegime[];
  permanenceMonths: number;
  fiberMbps: number;
  includedSites: number;
  extraSiteFiberEurMonth: number | null;
  setupFeePerSiteEur: number | null;
  includedMobileLines: number;
  mobileDataLabel: string;
  extraMobileLineEurMonth: number | null;
  billingModel: 'por_cuenta' | 'por_usuario' | 'por_sede' | 'bajo_presupuesto';
  minExtensions: number;
  includedExtensions: number;
  baseMonthlyEur: number | null;
  monthlyNoCommitmentEur?: number | null;
  perExtensionEurMonth: number | null;
  includedGeographicNumbers: number;
  extraGeographicNumberEurMonth: number | null;
  includedOutboundMinutesLabel: string;
  recordingAddonEurMonth: number;
  aiReceptionAddonEurMonth: number;
  includedAiMinutesMonth: number;
  extraAiMinuteEur: number | null;
  crmAddonPerUserEurMonth: number;
  features: EnterpriseTelecomFeatures;
  exclusions: string[];
  notes: string;
  isReferenceNoCommission: boolean;
  estimatedChannelCommissionEur?: number;
  clawbackMonths?: number;
  updatedAt: string;
}

export interface B2BTelecomRequirements {
  postalCode: string;
  sitesCount: number;
  minFiberMbps: number;
  operationType: 'portabilidad' | 'alta_nueva' | 'mixta';
  mobileLinesCount: number;
  minMobileGb: number;
  needsFixedIpOrBackup: boolean;
  needsCentralitaVoip: boolean;
  extensionsCount: number;
  geographicNumbersCount: number;
  needsIvrQueues: boolean;
  needsSchedulesForwarding: boolean;
  needsCallRecording: boolean;
  needsAiReception: boolean;
  estimatedAiMinutesMonth: number;
  needsTranscriptionSummary: boolean;
  needsCrmAndTickets: boolean;
  needsCallLogExport: boolean;
  noPermanenceOnly: boolean;
  includePendingQuotes: boolean;
  includeSyntheticExamples: boolean;
  currentMonthlySpendWithTaxEur?: number;
}

export interface EnterpriseTelecomEvaluation {
  id: string;
  title: string;
  providersLabel: string;
  isCompositeStack: boolean;
  components: EnterpriseTelecomOption[];
  verificationStatus: PriceVerificationStatus;
  canComputeExactCost: boolean;
  pendingQuoteReasons: string[];
  meetsAllRequirements: boolean;
  missingCapabilities: string[];
  permanenceMonths: number;
  networks: WholesaleNetwork[];
  connectivityNetMonthlyEur: number | null;
  pbxAndExtensionsNetMonthlyEur: number | null;
  aiAndCrmNetMonthlyEur: number | null;
  setupNetOneTimeEur: number | null;
  totalNetMonthlyEur: number | null;
  taxName: 'IVA' | 'IGIC' | 'IPSI';
  taxRatePercent: number;
  monthlyTaxEur: number | null;
  totalMonthlyWithTaxEur: number | null;
  year1TotalWithTaxEur: number | null;
  effectiveMonthlyYear1WithTaxEur: number | null;
  annualSavingWithTaxEur: number | null;
  exclusions: string[];
  sourcesSummary: { label: string; url?: string; verifiedAt: string }[];
  estimatedChannelCommissionEur: number;
  clawbackMonths: number;
  isReferenceNoCommission: boolean;
}
