import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  FileUp,
  Link2,
  MessageCircle,
  Printer,
  QrCode,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { BRAND_CONFIG, buildWhatsAppLink } from '../config/brand';
import { B2B_TELECOM_SAMPLE_INVOICES } from '../data/b2bTelecomSeed';
import { SAMPLE_INVOICES } from '../data/spanishMarketSeed';
import { api } from '../lib/api';
import { DEMO_CNMC_QR_URL, decodeQrFromImageFile, parseCnmcQrUrl } from '../lib/cnmcQrParser';
import { generateSampleDatadisCsv, parseDistributorHourlyCsv } from '../lib/datadisCsvParser';
import { runForensicAudit } from '../lib/forensicEngine';
import { encodeStudyParam } from '../lib/shareableStudy';
import {
  AnyTariff,
  AuditInput,
  AuditRecommendation,
  AuditResult,
  B2BInvoiceRecord,
  B2BTelecomRequirements,
  EnterpriseTelecomOption,
  Expediente,
  ReadinessState,
} from '../types/domain';

const ALL_SAMPLE_INVOICES = [...SAMPLE_INVOICES, ...B2B_TELECOM_SAMPLE_INVOICES];

interface AuditorViewProps {
  tariffs: AnyTariff[];
  enterpriseTelecom: EnterpriseTelecomOption[];
  honestyThreshold: number;
  partnerSplitPercent: number;
  whatsappNumber: string;
  activeRefCode?: string | null;
  isAuthenticated?: boolean;
  readiness?: ReadinessState | null;
  initialSampleId?: string | null;
  initialStudyInput?: AuditInput | null;
  onConsumeInitialSample: () => void;
  onConsumeInitialStudy?: () => void;
  onExpedienteCreated: (exp: Expediente) => void;
  onB2BInvoiceAdded: (inv: B2BInvoiceRecord) => void;
  onNotify: (msg: string) => void;
}

export const AuditorView: React.FC<AuditorViewProps> = ({
  tariffs,
  enterpriseTelecom,
  honestyThreshold,
  partnerSplitPercent,
  whatsappNumber,
  activeRefCode,
  isAuthenticated = false,
  readiness = null,
  initialSampleId,
  initialStudyInput,
  onConsumeInitialSample,
  onConsumeInitialStudy,
  onExpedienteCreated,
  onB2BInvoiceAdded,
  onNotify,
}) => {
  const captureEnabled = Boolean(readiness?.captureEnabled);
  const pdfUploadEnabled = Boolean(readiness?.pdfUploadEnabled);
  const activePolicyVersion = readiness?.activeConsentPolicyVersion || BRAND_CONFIG.consentPolicyVersion;
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AuditResult | null>(null);
  const [selectedRec, setSelectedRec] = useState<AuditRecommendation | null>(null);
  const [showProposalPreview, setShowProposalPreview] = useState(false);
  const [showLiveEditor, setShowLiveEditor] = useState(false);
  const [draftInput, setDraftInput] = useState<AuditInput | null>(null);
  const [showShareConfirm, setShowShareConfirm] = useState(false);
  const [maskShareCp, setMaskShareCp] = useState(true);

  // Campos de cierre (consentimientos SIEMPRE desmarcados por defecto)
  const [clientName, setClientName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [siteNameB2B, setSiteNameB2B] = useState('Sede Principal');
  const [rgpdAudit, setRgpdAudit] = useState(false);
  const [rgpdGuardian, setRgpdGuardian] = useState(false);
  const [rgpdComms, setRgpdComms] = useState(false);
  const [savingExp, setSavingExp] = useState(false);

  const runAnalysis = (input: AuditInput) => {
    setErrorMsg(null);
    const audit = runForensicAudit(input, tariffs, honestyThreshold, enterpriseTelecom);
    setResult(audit);
    setSelectedRec(audit.recommendations[0] || null);
    setDraftInput({ ...input });
    if (audit.honestAdvice === 'REQUIERE_CONFIRMACION_DATOS') {
      setShowLiveEditor(true);
    }
  };

  useEffect(() => {
    if (initialSampleId) {
      const sample = ALL_SAMPLE_INVOICES.find((s) => s.id === initialSampleId);
      if (sample) {
        runAnalysis(sample.input);
        setClientName(sample.input.segment === 'empresa' ? 'Empresa Ejemplo SL' : '');
      }
      onConsumeInitialSample();
    }
  }, [initialSampleId]);

  useEffect(() => {
    if (initialStudyInput) {
      runAnalysis(initialStudyInput);
      onConsumeInitialStudy?.();
      onNotify('Estudio técnico cargado desde enlace compartido.');
    }
  }, [initialStudyInput]);

  const handleFileProcess = async (file: File) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      // 0) Si es CSV de contador inteligente (Datadis / distribuidora), procesamos 100% en navegador
      if (file.name.toLowerCase().endsWith('.csv') || file.type.includes('csv')) {
        const text = await file.text();
        const parsedCsv = parseDistributorHourlyCsv(text, file.name);
        if (!parsedCsv) {
          setErrorMsg('El archivo CSV no parece una curva horaria válida de distribuidora (mínimo 24 filas con Fecha, Hora y Consumo_kWh).');
          return;
        }
        runAnalysis(parsedCsv);
        onNotify(`Curva horaria procesada localmente (${parsedCsv.hourlyRecordsCount || 0} lecturas). Confirma potencia, CP e importe real.`);
        return;
      }
      // 1) Si es imagen, SOLO decodificamos QR CNMC localmente (sin OCR sintético)
      if (file.type.startsWith('image/')) {
        const qrText = await decodeQrFromImageFile(file);
        if (qrText) {
          const parsedQr = parseCnmcQrUrl(qrText);
          if (parsedQr) {
            runAnalysis(parsedQr);
            onNotify('QR oficial CNMC leído directamente en tu navegador.');
            return;
          }
        }
        setErrorMsg(
          'No se detectó un código QR oficial de la CNMC en la imagen. No disponemos de OCR automático fiable para fotos sin QR: escanea el QR oficial o introduce los datos manualmente.'
        );
        return;
      }
      // 2) En modo demostración cerrado, NINGÚN PDF real sale del navegador hacia el backend
      if (!pdfUploadEnabled) {
        setErrorMsg(
          'Modo demostración cerrado: por privacidad, las facturas PDF reales no se envían al servidor en este entorno. Usa el QR CNMC local, un CSV Datadis local, los ejemplos sintéticos o la entrada manual anónima.'
        );
        return;
      }
      // 3) PDF digital en producción habilitada: enviar al extractor stateless del servidor
      const res = await api.parsePdfInvoice(file);
      runAnalysis(res.input);
      if (res.isScannedPdf) {
        onNotify('PDF escaneado sin texto seleccionable: completa los datos en el editor antes de comparar.');
      } else if (res.input.requiresUserConfirmation) {
        onNotify(`PDF «${file.name}» leído parcialmente: confirma los campos pendientes en el editor.`);
      } else {
        onNotify(`Factura «${file.name}» extraída correctamente.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No pudimos leer el archivo. Usa el QR CNMC local o la entrada manual anónima.');
    } finally {
      setBusy(false);
    }
  };

  const handleQrParse = (raw: string) => {
    const parsed = parseCnmcQrUrl(raw);
    if (!parsed) {
      setErrorMsg('URL no válida. Debe ser un código QR oficial HTTPS de la CNMC (*.cnmc.gob.es) con parámetros eléctricos válidos.');
      return;
    }
    runAnalysis(parsed);
    onNotify('Datos del código QR CNMC extraídos con validación estricta.');
  };

  const handleSendToB2B = async () => {
    if (!result) return;
    if (!isAuthenticated) {
      setErrorMsg('El módulo de Pre-Contabilización B2B requiere sesión autenticada. Inicia sesión en la pestaña Empresas.');
      return;
    }
    const isGas = result.input.supplyType === 'gas';
    const isTel = result.input.supplyType === 'teleco';
    const taxRate = isTel
      ? result.taxInfo.telecomTaxRate
      : isGas
        ? result.taxInfo.gasTaxRate
        : result.input.segment === 'empresa'
          ? result.taxInfo.businessElectricityTaxRate
          : result.taxInfo.electricityTaxRate;

    const total = result.input.currentTotalEurPeriod;
    if (!Number.isFinite(total) || total === 0) {
      setErrorMsg('Confirma un importe total válido antes de enviar el borrador a Pre-Contabilización B2B.');
      return;
    }
    const baseAndIee = total / (1 + taxRate);
    const iee = !isGas && !isTel ? Number((baseAndIee * (result.taxInfo.ieeRate / (1 + result.taxInfo.ieeRate))).toFixed(2)) : 0;
    const base = Number((baseAndIee - iee).toFixed(2));
    const taxAmount = Number((total - base - iee).toFixed(2));

    try {
      const created = await api.createB2BInvoice({
        period: (result.input.invoiceDate || new Date().toISOString().slice(0, 10)).slice(0, 7),
        invoiceNumber: result.input.invoiceNumber,
        invoiceDate: result.input.invoiceDate,
        siteName: siteNameB2B || 'Sede Principal',
        supplyType: isGas ? 'gas' : isTel ? 'teleco' : 'luz',
        pgcAccount: isGas ? '628.1' : isTel ? '629.4' : '628.0',
        pgcLabel: isGas
          ? 'Gas natural / calefacción'
          : isTel
            ? 'Telecomunicaciones e Internet'
            : 'Suministro eléctrico',
        provider: result.input.provider,
        cupsOrRef: result.input.cups || 'Pendiente',
        postalCode: result.taxInfo.postalCode,
        taxName: result.taxInfo.taxName,
        taxRatePercent: Math.round(taxRate * 100),
        deductibleVatPercent: 100,
        isCreditNote: Boolean(result.input.isCreditNote) || total < 0,
        baseImponible: base,
        ieeOrSpecialTax: iee,
        taxAmount,
        totalEur: Number(total.toFixed(2)),
        consumptionSummary: 'Borrador volcado desde Auditor — revisar bases e impuestos exactos',
        status: 'borrador',
      });
      onB2BInvoiceAdded(created);
      onNotify('Borrador añadido al Panel B2B Pre-Contabilizado para revisión humana.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error guardando borrador contable');
    }
  };

  const handleSaveExpediente = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result) return;
    if (!isAuthenticated && !captureEnabled) {
      setErrorMsg(
        'Captación cerrada en modo demostración. Ningún dato personal se envía ni se guarda en este entorno.'
      );
      return;
    }
    if (!rgpdAudit) {
      setErrorMsg('Debes marcar expresamente el consentimiento RGPD de estudio precontractual.');
      return;
    }
    if (!clientName.trim() || !contactPhone.trim()) {
      setErrorMsg('Introduce tu nombre y teléfono/WhatsApp para enviar la solicitud.');
      return;
    }
    setSavingExp(true);
    setErrorMsg(null);
    const idemKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {
      if (isAuthenticated) {
        const created = await api.createExpediente(
          {
            clientName: clientName.trim(),
            clientType: result.input.segment,
            contactPhone: contactPhone.trim(),
            contactEmail: contactEmail.trim() || undefined,
            postalCode: result.taxInfo.postalCode,
            supplyType: result.input.supplyType,
            cupsOrLine: result.input.cups || 'Pendiente',
            currentProvider: result.input.provider,
            targetProvider: selectedRec?.provider || 'Pendiente de cotización',
            targetTariffName: selectedRec?.name || 'Estudio técnico solicitado',
            estimatedAnnualSavingEur:
              result.honestAdvice === 'CAMBIAR' && selectedRec
                ? Math.max(0, selectedRec.estimatedAnnualSavingEur)
                : 0,
            status: 'lead',
            grossCommissionEur: selectedRec?.estimatedChannelCommissionEur ?? 0,
            partnerSplitPercent,
            clawbackMonths: selectedRec?.clawbackMonths ?? 0,
            rgpdAuditConsent: rgpdAudit,
            rgpdGuardianConsent: rgpdGuardian,
            rgpdCommsConsent: rgpdComms,
            consentPolicyVersion: activePolicyVersion,
            sourceChannel: 'web_auditor',
            collaboratorCode: activeRefCode || undefined,
            notes: `Auditoría ${result.id} (${result.input.source}).`,
          },
          idemKey
        );
        onExpedienteCreated(created);
        onNotify(`Expediente ${created.id} registrado.`);
      } else {
        // Minimización estricta en lead público: sin CUPS ni notas libres
        const receipt = await api.createPublicLead(
          {
            clientName: clientName.trim(),
            clientType: result.input.segment,
            contactPhone: contactPhone.trim(),
            contactEmail: contactEmail.trim() || undefined,
            postalCode: result.taxInfo.postalCode,
            supplyType: result.input.supplyType,
            rgpdAuditConsent: rgpdAudit,
            rgpdGuardianConsent: rgpdGuardian,
            rgpdCommsConsent: rgpdComms,
            consentPolicyVersion: activePolicyVersion,
            consentConfirmedAt: new Date().toISOString(),
            sourceChannel: 'web_auditor',
            collaboratorCode: activeRefCode || undefined,
          },
          idemKey
        );
        onNotify(`Solicitud registrada (${receipt.leadId}). Consentimiento archivado.`);
      }
      setClientName('');
      setContactPhone('');
      setContactEmail('');
      setRgpdAudit(false);
      setRgpdGuardian(false);
      setRgpdComms(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo registrar la solicitud');
    } finally {
      setSavingExp(false);
    }
  };

  const handleStartManualAnonymous = () => {
    const baseManual: AuditInput = {
      source: 'manual',
      segment: 'hogar',
      supplyType: 'luz_20td',
      provider: 'Tarifa actual (entrada manual)',
      postalCode: '28010',
      billingDays: 30,
      powerP1Kw: 4.6,
      powerP2Kw: 4.6,
      kwhP1: 85,
      kwhP2: 75,
      kwhP3: 130,
      hasMeasuredMaximeter: false,
      currentTotalEurPeriod: 78,
    };
    runAnalysis(baseManual);
    setShowLiveEditor(true);
    onNotify('Entrada manual anónima lista: ajusta tus kWh, potencia e importe sin enviar datos personales.');
  };

  const currentStep = !result ? 1 : showLiveEditor || result.honestAdvice === 'REQUIERE_CONFIRMACION_DATOS' ? 2 : 3;

  const whatsappAuditText = result
    ? `Hola ${BRAND_CONFIG.name}, he auditado mi factura (${result.input.supplyType}, CP ${result.taxInfo.postalCode}). Gasto anual est.: ${result.normalizedAnnualCurrentEur.toFixed(0)} €. ¿Podemos revisarla?`
    : '';
  const waAuditHref = buildWhatsAppLink(whatsappAuditText, whatsappNumber);

  return (
    <div className="container section">
      <div className="section-header no-print">
        <div>
          <span className="section-eyebrow">Auditoría Zero-Gate · Flujo por pasos anónimo</span>
          <h1>Diagnóstico de tu factura sin registro previo</h1>
          <p className="section-lead">
            Escanea el código QR oficial CNMC o una curva CSV Datadis (100% local en tu navegador), prueba ejemplos
            sintéticos o introduce los datos manualmente. Si falta algún dato indispensable, te pedimos confirmarlo sin
            inventar ahorros.
          </p>
        </div>
      </div>

      {/* Indicador accesible de pasos (móvil y escritorio) */}
      <nav aria-label="Pasos de auditoría" className="card-stone no-print" style={{ marginBottom: 20, padding: '10px 14px' }}>
        <ol
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            listStyle: 'none',
            margin: 0,
            padding: 0,
            fontSize: '0.84rem',
          }}
        >
          <li style={{ fontWeight: currentStep === 1 ? 700 : 500, color: currentStep >= 1 ? 'var(--emerald-dark)' : 'var(--text-muted)' }}>
            1. Origen de datos (local/anónimo)
          </li>
          <li aria-hidden="true" className="text-muted">→</li>
          <li style={{ fontWeight: currentStep === 2 ? 700 : 500, color: currentStep >= 2 ? 'var(--emerald-dark)' : 'var(--text-muted)' }}>
            2. Confirmación y datos pendientes
          </li>
          <li aria-hidden="true" className="text-muted">→</li>
          <li style={{ fontWeight: currentStep === 3 ? 700 : 500, color: currentStep === 3 ? 'var(--emerald-dark)' : 'var(--text-muted)' }}>
            3. Comparativa TCO 12m/24m y propuesta PDF
          </li>
        </ol>
      </nav>

      {/* ENTRADA: SUBIDA + QR + CASOS DE PRUEBA */}
      <div className="grid-2 no-print" style={{ marginBottom: 26 }}>
        <div className="card stack-md">
          <div
            id="auditor-dropzone"
            role="button"
            tabIndex={0}
            className={`dropzone ${dragging ? 'dragging' : ''}`}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFileProcess(f);
            }}
          >
            <input
              ref={fileRef}
              id="auditor-file-input"
              type="file"
              accept={pdfUploadEnabled ? '.pdf,.csv,text/csv,image/*' : '.csv,text/csv,image/*'}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileProcess(f);
              }}
            />
            <FileUp size={32} className="text-emerald" style={{ marginBottom: 10 }} />
            <h3>
              {busy
                ? 'Analizando documento...'
                : pdfUploadEnabled
                  ? 'Arrastra tu factura (PDF digital, foto con QR CNMC o CSV Datadis)'
                  : 'Carga local: foto con QR CNMC o curva CSV Datadis (sin subir PDFs al servidor)'}
            </h3>
            <p className="text-muted" style={{ marginTop: 6 }}>
              {pdfUploadEnabled ? (
                <>
                  <strong>Privacidad previa a la carga:</strong> QR CNMC y CSV Datadis se procesan localmente en tu navegador.
                  Los PDFs digitales se analizan en memoria del servidor (máx. 5 MB) y se descartan al instante sin guardarse.
                </>
              ) : (
                <>
                  <strong>Modo demostración cerrado:</strong> Ningún PDF real sale de tu navegador ni se envía al backend.
                  Usa QR CNMC local, CSV Datadis local, los ejemplos sintéticos o la entrada manual anónima.
                </>
              )}
            </p>
          </div>

          <div className="stack-sm">
            <label htmlFor="qr-url-input" className="text-secondary fw-bold" style={{ fontSize: '0.84rem' }}>
              <QrCode size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              ¿Tienes la URL del QR oficial CNMC o prefieres entrada manual anónima?
            </label>
            <div className="row-wrap">
              <input
                id="qr-url-input"
                className="input mono"
                style={{ flex: 1, minWidth: 200 }}
                placeholder="https://comparador.cnmc.gob.es/facturaluz/..."
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
              />
              <button
                id="qr-parse-btn"
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => handleQrParse(qrInput)}
              >
                Analizar QR
              </button>
              <button
                id="qr-demo-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setQrInput(DEMO_CNMC_QR_URL);
                  handleQrParse(DEMO_CNMC_QR_URL);
                }}
              >
                Probar QR ejemplo
              </button>
              <button
                id="datadis-demo-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const csv = generateSampleDatadisCsv();
                  const parsedCsv = parseDistributorHourlyCsv(csv, 'curva_datadis_ejemplo_720h.csv');
                  if (parsedCsv) {
                    runAnalysis(parsedCsv);
                    onNotify(`Curva Datadis de ejemplo procesada (${parsedCsv.hourlyRecordsCount} lecturas horarias).`);
                  }
                }}
              >
                <Activity size={14} />
                Probar curva CSV Datadis (720h)
              </button>
              <button
                id="aud-manual-anonymous-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleStartManualAnonymous}
              >
                <SlidersHorizontal size={14} />
                Entrada manual anónima
              </button>
            </div>
          </div>
        </div>

        <div className="card stack-md">
          <div>
            <h3>Prueba al instante con {ALL_SAMPLE_INVOICES.length} facturas de ejemplo</h3>
            <p className="text-muted" style={{ marginTop: 4 }}>
              Explora hogares, Bono Social, hostelería 3.0TD, fibra/móvil y telecomunicaciones empresariales (1 sede y multisede con VoIP/IA).
            </p>
          </div>
          <div className="stack-sm">
            {ALL_SAMPLE_INVOICES.map((sample) => (
              <button
                key={sample.id}
                id={`sample-btn-${sample.id}`}
                type="button"
                className="card-stone"
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  padding: '13px 15px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                }}
                onClick={() => runAnalysis(sample.input)}
              >
                <div>
                  <div className="row-wrap" style={{ gap: 7, marginBottom: 3 }}>
                    <span className="tag tag-neutral">{sample.shortTag}</span>
                    <span className="fw-bold" style={{ fontSize: '0.9rem' }}>{sample.label}</span>
                  </div>
                  <div className="text-muted" style={{ fontSize: '0.8rem' }}>{sample.description}</div>
                </div>
                <Sparkles size={16} className="text-emerald" style={{ flexShrink: 0 }} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="finding-row critical no-print" style={{ marginBottom: 22 }}>
          <div className="row-wrap">
            <AlertTriangle size={18} />
            <span>{errorMsg}</span>
          </div>
        </div>
      )}

      {/* RESULTADO ZERO-GATE */}
      {result && (
        <div className="stack-lg">
          {/* Barra de informe formal PDF / Impresión */}
          <div className="card-stone row-between no-print" style={{ padding: '14px 18px' }}>
            <div>
              <div className="fw-bold" style={{ fontSize: '0.94rem' }}>
                ¿Quieres presentar este estudio a tu empresa, comunidad o familia?
              </div>
              <div className="text-muted">
                Genera una hoja de propuesta formal con marca, CUPS, desglose fiscal ({result.taxInfo.taxName}) y ahorro a 12 meses.
              </div>
            </div>
            <div className="row-wrap">
              <button
                id="aud-toggle-live-editor"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setDraftInput({ ...result.input });
                  setShowLiveEditor((prev) => !prev);
                }}
              >
                <SlidersHorizontal size={15} />
                {showLiveEditor ? 'Cerrar ajuste' : 'Ajustar datos / Simular'}
              </button>
              <button
                id="aud-share-study-link"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowShareConfirm((prev) => !prev)}
              >
                <Link2 size={15} />
                Compartir enlace estudio
              </button>
              <button
                id="aud-toggle-proposal-preview"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowProposalPreview((prev) => !prev)}
              >
                <FileText size={15} />
                {showProposalPreview ? 'Ocultar vista previa' : 'Vista previa propuesta formal'}
              </button>
              <button
                id="aud-print-pdf"
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => window.print()}
              >
                <Printer size={15} />
                Imprimir / Guardar Informe PDF
              </button>
            </div>
          </div>

          {showShareConfirm && (
            <div className="card-stone stack-sm no-print" role="region" aria-label="Confirmación de privacidad del enlace">
              <div className="fw-bold">Aviso antes de copiar el enlace del estudio (?estudio=)</div>
              <p className="text-secondary" style={{ fontSize: '0.84rem', margin: 0 }}>
                El enlace utiliza codificación <strong>Base64URL (no cifrada)</strong>. No incluye CUPS, nombre ni teléfono,
                pero la combinación de código postal, consumo e importe puede resultar identificable para quien reciba la URL.
              </p>
              <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
                <label className="checkbox-line" style={{ fontSize: '0.84rem' }}>
                  <input
                    type="checkbox"
                    checked={maskShareCp}
                    onChange={(e) => setMaskShareCp(e.target.checked)}
                  />
                  <span>Generalizar código postal a nivel provincial ({result.taxInfo.postalCode.slice(0, 2)}001) para mayor privacidad</span>
                </label>
                <div className="row-wrap" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowShareConfirm(false)}>
                    Cancelar
                  </button>
                  <button
                    id="aud-share-confirm-copy"
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const encoded = encodeStudyParam(result.input, { maskPostalCode: maskShareCp });
                      const url = `${window.location.origin}/?estudio=${encoded}`;
                      if (navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(url);
                      }
                      setShowShareConfirm(false);
                      onNotify('Enlace del estudio copiado (Base64URL no cifrado, sin CUPS ni datos de contacto).');
                    }}
                  >
                    Entendido, copiar enlace
                  </button>
                </div>
              </div>
            </div>
          )}

          {showLiveEditor && draftInput && (
            <form
              className="card stack-md no-print"
              onSubmit={(e) => {
                e.preventDefault();
                runAnalysis({
                  ...draftInput,
                  source: draftInput.source === 'datadis_csv' ? 'datadis_csv' : 'manual',
                  requiresUserConfirmation: false,
                  missingRequiredFields: [],
                  isCreditNote: draftInput.currentTotalEurPeriod < 0,
                  extractionWarnings: [],
                });
                setShowLiveEditor(false);
                onNotify('Datos confirmados y estudio recalculado.');
              }}
            >
              <div className="row-between">
                <div>
                  <span className="section-eyebrow" style={{ marginBottom: 2 }}>Editor en vivo · Simulador</span>
                  <h3 style={{ fontSize: '1.05rem' }}>Ajusta consumo, potencia, factura actual o código postal</h3>
                </div>
              </div>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="edit-supply-type">Tipo de suministro</label>
                  <select
                    id="edit-supply-type"
                    className="select"
                    value={draftInput.supplyType}
                    onChange={(e) =>
                      setDraftInput({
                        ...draftInput,
                        supplyType: e.target.value as AuditInput['supplyType'],
                      })
                    }
                  >
                    <option value="luz_20td">Luz 2.0TD (Hogar)</option>
                    <option value="luz_30td">Luz 3.0TD (Empresa)</option>
                    <option value="gas">Gas natural</option>
                    <option value="teleco">Fibra y móvil</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="edit-segment">Segmento</label>
                  <select
                    id="edit-segment"
                    className="select"
                    value={draftInput.segment}
                    onChange={(e) =>
                      setDraftInput({
                        ...draftInput,
                        segment: e.target.value as AuditInput['segment'],
                      })
                    }
                  >
                    <option value="hogar">Hogar / Particular</option>
                    <option value="empresa">Empresa / Autónomo</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="edit-cp">Código postal</label>
                  <input
                    id="edit-cp"
                    className="input mono"
                    maxLength={5}
                    value={draftInput.postalCode}
                    onChange={(e) =>
                      setDraftInput({
                        ...draftInput,
                        postalCode: e.target.value.replace(/\D/g, '').slice(0, 5),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-billing-days">Días del periodo</label>
                  <input
                    id="edit-billing-days"
                    type="number"
                    min={15}
                    max={366}
                    className="input tabular"
                    value={draftInput.billingDays}
                    onChange={(e) =>
                      setDraftInput({
                        ...draftInput,
                        billingDays: Math.max(15, Math.min(366, Number(e.target.value) || 30)),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-total-eur">Importe factura actual (€)</label>
                  <input
                    id="edit-total-eur"
                    type="number"
                    step="0.01"
                    min={1}
                    className="input tabular"
                    value={draftInput.currentTotalEurPeriod}
                    onChange={(e) =>
                      setDraftInput({
                        ...draftInput,
                        currentTotalEurPeriod: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-provider">Compañía actual</label>
                  <input
                    id="edit-provider"
                    className="input"
                    value={draftInput.provider}
                    onChange={(e) => setDraftInput({ ...draftInput, provider: e.target.value })}
                  />
                </div>
              </div>

              {(draftInput.supplyType === 'luz_20td' || draftInput.supplyType === 'luz_30td') && (
                <>
                  <div className="field-grid">
                    <div className="field">
                      <label htmlFor="edit-p1-kw">Potencia P1 (kW)</label>
                      <input
                        id="edit-p1-kw"
                        type="number"
                        step="0.05"
                        className="input tabular"
                        value={draftInput.powerP1Kw ?? 4.6}
                        onChange={(e) => setDraftInput({ ...draftInput, powerP1Kw: Number(e.target.value) || 4.6 })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-p2-kw">Potencia P2 (kW)</label>
                      <input
                        id="edit-p2-kw"
                        type="number"
                        step="0.05"
                        className="input tabular"
                        value={draftInput.powerP2Kw ?? draftInput.powerP1Kw ?? 4.6}
                        onChange={(e) => setDraftInput({ ...draftInput, powerP2Kw: Number(e.target.value) || 4.6 })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-kwh-p1">Consumo P1 Punta (kWh)</label>
                      <input
                        id="edit-kwh-p1"
                        type="number"
                        step="1"
                        className="input tabular"
                        value={draftInput.kwhP1 ?? 0}
                        onChange={(e) => setDraftInput({ ...draftInput, kwhP1: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-kwh-p2">Consumo P2 Llano (kWh)</label>
                      <input
                        id="edit-kwh-p2"
                        type="number"
                        step="1"
                        className="input tabular"
                        value={draftInput.kwhP2 ?? 0}
                        onChange={(e) => setDraftInput({ ...draftInput, kwhP2: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-kwh-p3">Consumo P3 Valle (kWh)</label>
                      <input
                        id="edit-kwh-p3"
                        type="number"
                        step="1"
                        className="input tabular"
                        value={draftInput.kwhP3 ?? 0}
                        onChange={(e) => setDraftInput({ ...draftInput, kwhP3: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-surplus-kwh">Excedente solar (kWh)</label>
                      <input
                        id="edit-surplus-kwh"
                        type="number"
                        step="1"
                        className="input tabular"
                        value={draftInput.surplusKwh ?? 0}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          setDraftInput({ ...draftInput, surplusKwh: val, hasSolarSurplus: val > 0 });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-vampire-eur">Seguro / Vampiro (€/mes)</label>
                      <input
                        id="edit-vampire-eur"
                        type="number"
                        step="0.1"
                        className="input tabular"
                        value={draftInput.vampireMonthlyEur ?? 0}
                        onChange={(e) => setDraftInput({ ...draftInput, vampireMonthlyEur: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-reactive-eur">Penalización reactiva (€/fact.)</label>
                      <input
                        id="edit-reactive-eur"
                        type="number"
                        step="1"
                        className="input tabular"
                        value={draftInput.reactivePenaltyEur ?? 0}
                        onChange={(e) => setDraftInput({ ...draftInput, reactivePenaltyEur: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                  </div>
                  <label className="checkbox-line">
                    <input
                      type="checkbox"
                      checked={Boolean(draftInput.hasBonoSocial)}
                      onChange={(e) => setDraftInput({ ...draftInput, hasBonoSocial: e.target.checked })}
                    />
                    <span>Tiene Bono Social eléctrico activo (activa escudo de protección PVPC).</span>
                  </label>
                </>
              )}

              {draftInput.supplyType === 'gas' && (
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="edit-gas-toll">Peaje gas</label>
                    <select
                      id="edit-gas-toll"
                      className="select"
                      value={draftInput.gasToll || 'RL.2'}
                      onChange={(e) => setDraftInput({ ...draftInput, gasToll: e.target.value as AuditInput['gasToll'] })}
                    >
                      <option value="RL.1">RL.1 (agua / cocina)</option>
                      <option value="RL.2">RL.2 (calefacción hogar)</option>
                      <option value="RL.3">RL.3 (alto consumo / negocio)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="edit-gas-kwh">Consumo gas periodo (kWh)</label>
                    <input
                      id="edit-gas-kwh"
                      type="number"
                      className="input tabular"
                      value={draftInput.gasKwhPeriod ?? 600}
                      onChange={(e) => setDraftInput({ ...draftInput, gasKwhPeriod: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="edit-gas-vampire">Mantenimiento Servigas (€/mes)</label>
                    <input
                      id="edit-gas-vampire"
                      type="number"
                      step="0.1"
                      className="input tabular"
                      value={draftInput.vampireMonthlyEur ?? 0}
                      onChange={(e) => setDraftInput({ ...draftInput, vampireMonthlyEur: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </div>
                </div>
              )}

              {draftInput.supplyType === 'teleco' && (
                <div className="stack-md">
                  <div className="field-grid">
                    <div className="field">
                      <label htmlFor="edit-tel-fiber">Fibra actual (Mbps)</label>
                      <input
                        id="edit-tel-fiber"
                        type="number"
                        className="input tabular"
                        value={draftInput.currentFiberMbps ?? 600}
                        onChange={(e) => setDraftInput({ ...draftInput, currentFiberMbps: Math.max(100, Number(e.target.value) || 600) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-tel-lines">Líneas móviles</label>
                      <input
                        id="edit-tel-lines"
                        type="number"
                        min={1}
                        className="input tabular"
                        value={draftInput.currentMobileLines ?? 1}
                        onChange={(e) => setDraftInput({ ...draftInput, currentMobileLines: Math.max(1, Number(e.target.value) || 1) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-tel-promo">Cuota promo inicial (€/mes)</label>
                      <input
                        id="edit-tel-promo"
                        type="number"
                        step="0.1"
                        className="input tabular"
                        value={draftInput.currentPromoPrice ?? 29}
                        onChange={(e) => setDraftInput({ ...draftInput, currentPromoPrice: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="edit-tel-post">Cuota tras promo (€/mes)</label>
                      <input
                        id="edit-tel-post"
                        type="number"
                        step="0.1"
                        className="input tabular"
                        value={draftInput.currentPostPromoPrice ?? draftInput.currentTotalEurPeriod}
                        onChange={(e) => setDraftInput({ ...draftInput, currentPostPromoPrice: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                  </div>
                  {draftInput.segment === 'empresa' && (() => {
                    const b2b: B2BTelecomRequirements = draftInput.b2bTelecomProfile || {
                      postalCode: draftInput.postalCode,
                      sitesCount: 1,
                      minFiberMbps: draftInput.currentFiberMbps || 600,
                      operationType: 'portabilidad',
                      mobileLinesCount: draftInput.currentMobileLines || 3,
                      minMobileGb: 50,
                      needsFixedIpOrBackup: false,
                      needsCentralitaVoip: false,
                      extensionsCount: 0,
                      geographicNumbersCount: 1,
                      needsIvrQueues: false,
                      needsSchedulesForwarding: false,
                      needsCallRecording: false,
                      needsAiReception: false,
                      estimatedAiMinutesMonth: 0,
                      needsTranscriptionSummary: false,
                      needsCrmAndTickets: false,
                      needsCallLogExport: false,
                      noPermanenceOnly: false,
                      includePendingQuotes: true,
                      includeSyntheticExamples: true,
                      currentMonthlySpendWithTaxEur: draftInput.currentTotalEurPeriod,
                    };
                    const updateB2b = (patch: Partial<B2BTelecomRequirements>) =>
                      setDraftInput({
                        ...draftInput,
                        b2bTelecomProfile: {
                          ...b2b,
                          postalCode: draftInput.postalCode,
                          currentMonthlySpendWithTaxEur: draftInput.currentTotalEurPeriod,
                          ...patch,
                        },
                      });
                    return (
                      <fieldset style={{ border: '1px solid var(--border-subtle)', borderRadius: 10, padding: 12 }}>
                        <legend style={{ fontSize: '0.82rem', fontWeight: 700, padding: '0 6px' }}>
                          Perfil Telecomunicaciones Empresariales (VoIP e IA de terceros)
                        </legend>
                        <div className="field-grid">
                          <div className="field">
                            <label htmlFor="edit-b2b-sites">Sedes (fibra)</label>
                            <input
                              id="edit-b2b-sites"
                              type="number"
                              min={1}
                              className="input tabular"
                              value={b2b.sitesCount}
                              onChange={(e) => updateB2b({ sitesCount: Math.max(1, Number(e.target.value) || 1) })}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="edit-b2b-lines">Líneas móviles</label>
                            <input
                              id="edit-b2b-lines"
                              type="number"
                              min={0}
                              className="input tabular"
                              value={b2b.mobileLinesCount}
                              onChange={(e) => updateB2b({ mobileLinesCount: Math.max(0, Number(e.target.value) || 0) })}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="edit-b2b-ext">Extensiones VoIP</label>
                            <input
                              id="edit-b2b-ext"
                              type="number"
                              min={0}
                              className="input tabular"
                              value={b2b.extensionsCount}
                              onChange={(e) => updateB2b({ extensionsCount: Math.max(0, Number(e.target.value) || 0) })}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="edit-b2b-geo">Núm. fijos/geográficos</label>
                            <input
                              id="edit-b2b-geo"
                              type="number"
                              min={0}
                              className="input tabular"
                              value={b2b.geographicNumbersCount}
                              onChange={(e) => updateB2b({ geographicNumbersCount: Math.max(0, Number(e.target.value) || 0) })}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="edit-b2b-ai-min">Minutos IA / mes</label>
                            <input
                              id="edit-b2b-ai-min"
                              type="number"
                              min={0}
                              className="input tabular"
                              value={b2b.estimatedAiMinutesMonth}
                              onChange={(e) => updateB2b({ estimatedAiMinutesMonth: Math.max(0, Number(e.target.value) || 0) })}
                            />
                          </div>
                        </div>
                        <div className="row-wrap" style={{ marginTop: 10, gap: 14 }}>
                          <label className="checkbox-line" htmlFor="edit-b2b-voip">
                            <input id="edit-b2b-voip" type="checkbox" checked={b2b.needsCentralitaVoip} onChange={(e) => updateB2b({ needsCentralitaVoip: e.target.checked })} />
                            <span>Centralita VoIP</span>
                          </label>
                          <label className="checkbox-line" htmlFor="edit-b2b-ai">
                            <input id="edit-b2b-ai" type="checkbox" checked={b2b.needsAiReception} onChange={(e) => updateB2b({ needsAiReception: e.target.checked })} />
                            <span>Recepción IA</span>
                          </label>
                          <label className="checkbox-line" htmlFor="edit-b2b-rec">
                            <input id="edit-b2b-rec" type="checkbox" checked={b2b.needsCallRecording} onChange={(e) => updateB2b({ needsCallRecording: e.target.checked })} />
                            <span>Grabación</span>
                          </label>
                          <label className="checkbox-line" htmlFor="edit-b2b-crm">
                            <input id="edit-b2b-crm" type="checkbox" checked={b2b.needsCrmAndTickets} onChange={(e) => updateB2b({ needsCrmAndTickets: e.target.checked })} />
                            <span>CRM / Tickets</span>
                          </label>
                          <label className="checkbox-line" htmlFor="edit-b2b-ip">
                            <input id="edit-b2b-ip" type="checkbox" checked={b2b.needsFixedIpOrBackup} onChange={(e) => updateB2b({ needsFixedIpOrBackup: e.target.checked })} />
                            <span>IP fija / Backup 4G-5G</span>
                          </label>
                        </div>
                      </fieldset>
                    );
                  })()}
                </div>
              )}

              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowLiveEditor(false)}>
                  Cancelar
                </button>
                <button id="aud-apply-live-edit" type="submit" className="btn btn-primary btn-sm">
                  Aplicar cambios y recalcular
                </button>
              </div>
            </form>
          )}

          {/* HOJA DE PROPUESTA FORMAL (solo visible en vista previa o al imprimir/PDF) */}
          <section
            id="aud-proposal-sheet"
            aria-label="Propuesta formal de ahorro"
            className={`print-proposal-sheet ${showProposalPreview ? 'preview-open' : ''}`}
          >
            <div className="proposal-header-grid">
              <div>
                <div className="row-wrap" style={{ gap: 10, marginBottom: 6 }}>
                  <span className="brand-emblem">{BRAND_CONFIG.shortName}</span>
                  <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.3rem' }}>
                    {BRAND_CONFIG.name}
                  </span>
                </div>
                <div className="text-muted" style={{ fontSize: '0.84rem' }}>
                  {BRAND_CONFIG.tagline} · Informe Técnico de Auditoría y Optimización
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: '0.82rem' }}>
                <div className="fw-bold mono">Ref: {result.id}</div>
                <div className="text-muted">
                  Fecha: {new Date(result.createdAt).toLocaleDateString('es-ES')}
                </div>
                <div className="text-muted">
                  {BRAND_CONFIG.email} · WhatsApp +{whatsappNumber}
                </div>
              </div>
            </div>

            <div className="proposal-meta-strip">
              <div>
                <div className="kpi-label">Titular / Empresa</div>
                <div className="fw-bold" style={{ marginTop: 2 }}>
                  {clientName.trim() || 'Estudio Preliminar Sin Datos Personales'}
                </div>
              </div>
              <div>
                <div className="kpi-label">Suministro</div>
                <div className="fw-bold" style={{ marginTop: 2 }}>
                  {result.input.supplyType.toUpperCase()} ({result.input.segment === 'empresa' ? 'Empresa / Pyme' : 'Hogar'})
                </div>
              </div>
              <div>
                <div className="kpi-label">CUPS / Referencia</div>
                <div className="mono fw-bold" style={{ marginTop: 2, wordBreak: 'break-all' }}>
                  {result.input.cups || 'No indicado'}
                </div>
              </div>
              <div>
                <div className="kpi-label">Ubicación y Régimen</div>
                <div className="fw-bold" style={{ marginTop: 2 }}>
                  CP {result.taxInfo.postalCode} · {result.taxInfo.province} ({result.taxInfo.taxName})
                </div>
              </div>
            </div>

            {(() => {
              const target = selectedRec || result.recommendations[0];
              const targetAnnual = target ? target.estimatedAnnualCostEur : result.bestAnnualOfferEur;
              const savingEur = Math.max(0, result.normalizedAnnualCurrentEur - targetAnnual);
              const savingPct =
                result.normalizedAnnualCurrentEur > 0
                  ? Math.round((savingEur / result.normalizedAnnualCurrentEur) * 100)
                  : 0;

              return (
                <div className="proposal-verdict-box">
                  <div className="proposal-metric">
                    <div className="kpi-label">Coste anual actual</div>
                    <div className="kpi-value" style={{ fontSize: '1.45rem' }}>
                      {result.normalizedAnnualCurrentEur.toFixed(0)} €
                    </div>
                    <div className="kpi-sub">
                      {result.normalizedMonthlyCurrentEur.toFixed(2)} €/mes normalizado
                    </div>
                  </div>
                  <div className="proposal-metric">
                    <div className="kpi-label">Propuesta seleccionada</div>
                    <div className="kpi-value text-emerald" style={{ fontSize: '1.45rem' }}>
                      {targetAnnual.toFixed(0)} €
                    </div>
                    <div className="kpi-sub">
                      {target ? `${target.provider} · ${target.name}` : 'Mejor opción de mercado'}
                    </div>
                  </div>
                  <div className="proposal-metric highlight">
                    <div className="kpi-label">Ahorro anual estimado</div>
                    <div className="kpi-value text-emerald" style={{ fontSize: '1.45rem' }}>
                      {savingEur.toFixed(0)} € ({savingPct}%)
                    </div>
                    <div className="kpi-sub">
                      {result.honestAdvice === 'CAMBIAR'
                        ? 'Cambio recomendado (supera umbral)'
                        : 'Recomendación: mantener tarifa actual'}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className={`finding-row ${result.honestAdvice === 'CAMBIAR' ? 'warning' : 'ok'}`} style={{ marginBottom: 18 }}>
              <div>
                <div className="fw-bold">
                  Dictamen de Honestidad Radical: {result.honestAdvice === 'CAMBIAR' ? 'CAMBIO RECOMENDADO' : 'NO RECOMENDAMOS CAMBIAR'}
                </div>
                <p className="text-secondary" style={{ marginTop: 4, fontSize: '0.86rem' }}>
                  {result.honestReason}
                </p>
              </div>
            </div>

            <div className="stack-sm" style={{ marginBottom: 18 }}>
              <h3 style={{ fontSize: '1rem' }}>Hallazgos técnicos detectados en la auditoría</h3>
              {result.findings.map((f) => (
                <div key={`pdf-${f.id}`} className={`finding-row ${f.severity}`} style={{ padding: '10px 13px' }}>
                  <div>
                    <div className="fw-bold" style={{ fontSize: '0.86rem' }}>{f.title}</div>
                    <div className="text-secondary" style={{ fontSize: '0.8rem', marginTop: 2 }}>{f.description}</div>
                  </div>
                  {f.estimatedAnnualImpactEur > 0 && (
                    <span className="tag tag-terracotta tabular" style={{ flexShrink: 0 }}>
                      {f.estimatedAnnualImpactEur.toFixed(0)} €/año
                    </span>
                  )}
                </div>
              ))}
            </div>

            {result.b2bTelecomEvaluations && result.input.b2bTelecomProfile && (
              <div className="card-stone stack-sm" style={{ marginBottom: 14, padding: '10px 14px', fontSize: '0.82rem' }}>
                <div className="fw-bold">
                  Alcance Telecomunicaciones Empresariales ({result.input.b2bTelecomProfile.operationType === 'alta_nueva' ? 'Alta nueva' : result.input.b2bTelecomProfile.operationType === 'mixta' ? 'Mixta' : 'Portabilidad'})
                </div>
                <div className="text-secondary">
                  {result.input.b2bTelecomProfile.sitesCount} sede(s) fibra ≥ {result.input.b2bTelecomProfile.minFiberMbps} Mb ·{' '}
                  {result.input.b2bTelecomProfile.mobileLinesCount} línea(s) móvil(es) ·{' '}
                  {result.input.b2bTelecomProfile.needsCentralitaVoip ? `VoIP ${result.input.b2bTelecomProfile.extensionsCount} ext. / ${result.input.b2bTelecomProfile.geographicNumbersCount} fijo(s)` : 'Sin centralita VoIP'} ·{' '}
                  {result.input.b2bTelecomProfile.needsCallRecording ? 'Grabación' : 'Sin grabación'} ·{' '}
                  {result.input.b2bTelecomProfile.needsAiReception ? `IA ${result.input.b2bTelecomProfile.estimatedAiMinutesMonth} min/mes` : 'Sin recepción IA'} ·{' '}
                  {result.input.b2bTelecomProfile.needsCrmAndTickets ? 'CRM/Tickets' : 'Sin CRM'}
                </div>
                <div className="text-muted">
                  Nota: centralita VoIP, grabación, recepción de llamadas por IA y CRM se comparan como prestaciones de{' '}
                  <strong>proveedores terceros</strong>, no como servicio propio de {BRAND_CONFIG.name}.
                </div>
              </div>
            )}

            <div className="stack-sm">
              <h3 style={{ fontSize: '1rem' }}>
                {result.b2bTelecomEvaluations
                  ? 'Comparativa B2B (verificados, sintéticos y presupuestos pendientes)'
                  : 'Comparativa transparente de las 4 mejores opciones'}
              </h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Compañía y tarifa</th>
                      <th>Estado / Fuente</th>
                      <th>Est. / mes ({result.taxInfo.taxName})</th>
                      <th>TCO 12m / 24m</th>
                      <th>Ahorro / año</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.b2bTelecomEvaluations
                      ? result.b2bTelecomEvaluations.slice(0, 6).map((ev) => (
                          <tr key={`pdf-b2b-${ev.id}`}>
                            <td>
                              <strong>{ev.providersLabel}</strong> — {ev.title}
                              {ev.missingCapabilities.length > 0 && (
                                <div style={{ fontSize: '0.72rem', color: '#9a3412' }}>
                                  Parcial: {ev.missingCapabilities.join(' · ')}
                                </div>
                              )}
                              {ev.pendingQuoteReasons.length > 0 && (
                                <div style={{ fontSize: '0.72rem', color: '#9a3412' }}>
                                  Pendiente: {ev.pendingQuoteReasons.join(' · ')}
                                </div>
                              )}
                            </td>
                            <td style={{ fontSize: '0.74rem' }}>
                              {ev.verificationStatus === 'verificado_publico'
                                ? 'Precio público verificado'
                                : ev.verificationStatus === 'presupuesto_privado_local'
                                  ? 'Presupuesto local'
                                  : ev.verificationStatus === 'ejemplo_sintetico'
                                    ? 'Ejemplo sintético'
                                    : 'Presupuesto pendiente'}
                              {ev.sourcesSummary[0] ? ` (${ev.sourcesSummary[0].verifiedAt})` : ''}
                            </td>
                            <td className="tabular">
                              {ev.canComputeExactCost && ev.totalMonthlyWithTaxEur !== null
                                ? `${ev.totalMonthlyWithTaxEur.toFixed(2)} €`
                                : 'Pendiente'}
                            </td>
                            <td className="tabular">
                              {ev.canComputeExactCost && ev.year1TotalWithTaxEur !== null
                                ? `${ev.year1TotalWithTaxEur.toFixed(0)} € / ${(ev.tco24MonthsWithTaxEur ?? ev.year1TotalWithTaxEur * 2).toFixed(0)} €`
                                : 'Pendiente'}
                            </td>
                            <td className="tabular fw-bold">
                              {!ev.canComputeExactCost
                                ? 'Sin cotización'
                                : ev.annualSavingWithTaxEur === null
                                  ? '—'
                                  : ev.annualSavingWithTaxEur > 0
                                    ? `+${ev.annualSavingWithTaxEur.toFixed(0)} €`
                                    : `${ev.annualSavingWithTaxEur.toFixed(0)} €`}
                            </td>
                          </tr>
                        ))
                      : result.recommendations.slice(0, 4).map((rec) => (
                          <tr key={`pdf-rec-${rec.tariffId}`}>
                            <td>
                              <strong>{rec.provider}</strong> — {rec.name}
                            </td>
                            <td>
                              {rec.isReferenceNoCommission ? 'Referencia sin comisión' : (rec.badge || 'Oferta canal')}
                            </td>
                            <td className="tabular">{rec.estimatedMonthlyCostEur.toFixed(2)} €</td>
                            <td className="tabular">
                              {rec.estimatedAnnualCostEur.toFixed(0)} € / {(rec.estimated24MonthsCostEur ?? rec.estimatedAnnualCostEur * 2).toFixed(0)} €
                            </td>
                            <td className="tabular fw-bold">
                              {rec.estimatedAnnualSavingEur > 0 ? `+${rec.estimatedAnnualSavingEur.toFixed(0)} €` : '0 €'}
                            </td>
                          </tr>
                        ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="proposal-legal-foot">
              <span>
                © 2027 {BRAND_CONFIG.name} · {BRAND_CONFIG.legalEntity} · {BRAND_CONFIG.address}
              </span>
              <span>
                Estudio orientativo basado en datos aportados y tarifas vigentes; sin PII en URL ni cesión automática de datos.
              </span>
            </div>
          </section>

          {/* Banner Honestidad */}
          <div
            className={`finding-row no-print ${
              result.honestAdvice === 'CAMBIAR' ? 'warning' : 'ok'
            }`}
            style={{ padding: 20 }}
          >
            <div className="stack-sm">
              <div className="row-wrap">
                {result.honestAdvice === 'CAMBIAR' ? (
                  <AlertTriangle size={20} className="text-terracotta" />
                ) : (
                  <ShieldCheck size={20} className="text-emerald" />
                )}
                <h2 style={{ fontSize: '1.25rem' }}>
                  {result.honestAdvice === 'NO_CAMBIAR_BONO_SOCIAL'
                    ? 'Escudo Bono Social: nuestra recomendación es NO cambiar'
                    : result.honestAdvice === 'REQUIERE_CONFIRMACION_DATOS'
                      ? 'Faltan datos obligatorios por confirmar antes de calcular ahorro'
                      : result.honestAdvice === 'REQUIERE_REVISION_TECNICA'
                        ? 'Requiere revisión técnica personalizada (sin ahorro automático)'
                        : result.honestAdvice === 'NO_CAMBIAR_YA_OPTIMO'
                          ? 'Sin cambio recomendado en este momento'
                          : `Ahorro potencial estimado: hasta ${result.bestAnnualSavingEur.toFixed(0)} €/año`}
                </h2>
              </div>
              <p className="text-secondary">{result.honestReason}</p>
              <span className="text-muted">{result.extractedNotice}</span>
            </div>
            <div className="row-wrap" style={{ gap: 6, flexShrink: 0 }}>
              <span
                className={`tag ${
                  result.honestAdvice === 'REQUIERE_CONFIRMACION_DATOS'
                    ? 'tag-terracotta'
                    : result.input.source === 'qr_cnmc' || result.input.source === 'manual'
                      ? 'tag-emerald'
                      : 'tag-amber'
                }`}
              >
                {result.honestAdvice === 'REQUIERE_CONFIRMACION_DATOS'
                  ? 'Datos pendientes'
                  : result.input.source === 'qr_cnmc' || result.input.source === 'manual'
                    ? 'Cálculo exacto'
                    : 'Estimación orientativa'}
              </span>
              <span className="tag tag-neutral">
                {result.taxInfo.province} · {result.taxInfo.taxName}
              </span>
            </div>
          </div>

          {/* KPIs */}
          <div className="grid-4 no-print">
            <div className="card">
              <div className="kpi-label">Gasto anual actual</div>
              <div className="kpi-value">{result.normalizedAnnualCurrentEur.toFixed(0)} €</div>
              <div className="kpi-sub">{result.normalizedMonthlyCurrentEur.toFixed(2)} €/mes normalizado</div>
            </div>
            <div className="card">
              <div className="kpi-label">Mejor opción mercado</div>
              <div className="kpi-value text-emerald">{result.bestAnnualOfferEur.toFixed(0)} €</div>
              <div className="kpi-sub">{(result.bestAnnualOfferEur / 12).toFixed(2)} €/mes estimado</div>
            </div>
            <div className="card">
              <div className="kpi-label">Servicios vampiro / extras</div>
              <div className="kpi-value text-terracotta">
                {(result.vampireAnnualCostEur + result.reactiveAnnualPenaltyEur).toFixed(0)} €
              </div>
              <div className="kpi-sub">Sobrecoste anual evitable</div>
            </div>
            <div className="card">
              <div className="kpi-label">CUPS / Referencia</div>
              <div className="mono fw-bold" style={{ marginTop: 8, wordBreak: 'break-all' }}>
                {result.input.cups || 'Sin CUPS'}
              </div>
              <div className="kpi-sub">
                {result.input.supplyType.toUpperCase()} · {result.input.billingDays} días
              </div>
            </div>
          </div>

          {/* Hallazgos forenses */}
          <div className="card stack-md no-print">
            <h3>Radiografía de sobrecostes detectados</h3>
            <div className="stack-sm">
              {result.findings.map((f) => (
                <div key={f.id} className={`finding-row ${f.severity}`}>
                  <div>
                    <div className="fw-bold">{f.title}</div>
                    <p className="text-secondary" style={{ marginTop: 3, fontSize: '0.86rem' }}>
                      {f.description}
                    </p>
                  </div>
                  {f.estimatedAnnualImpactEur > 0 && (
                    <span className="tag tag-terracotta tabular" style={{ flexShrink: 0 }}>
                      {f.estimatedAnnualImpactEur.toFixed(0)} €/año
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Ranking recomendado */}
          <div className="card stack-md no-print">
            <div className="row-between">
              <h3>Ranking transparente según tu consumo real</h3>
              <span className="text-muted">Ordenado por coste anual total con impuestos (TCO 12m y 24m)</span>
            </div>
            {result.recommendations.length === 0 ? (
              <div className="finding-row warning">
                <div>
                  <strong>Sin ofertas compatibles para este perfil o código postal.</strong> Ajusta los datos confirmados
                  o solicita una revisión técnica personalizada.
                </div>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Elegir</th>
                      <th>Compañía y tarifa</th>
                      <th>Condición</th>
                      <th>Estimado / mes</th>
                      <th>TCO 12m / 24m</th>
                      <th>Ahorro anual</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.recommendations.map((rec) => {
                      const isSel = selectedRec?.tariffId === rec.tariffId;
                      return (
                        <tr key={rec.tariffId}>
                          <td>
                            <input
                              type="radio"
                              name="selected-rec"
                              checked={isSel}
                              onChange={() => setSelectedRec(rec)}
                              aria-label={`Seleccionar ${rec.provider} ${rec.name}`}
                            />
                          </td>
                          <td>
                            <div className="fw-bold">{rec.provider}</div>
                            <div className="text-muted">{rec.name}</div>
                          </td>
                          <td>
                            <span className={`tag ${rec.isReferenceNoCommission ? 'tag-emerald' : 'tag-neutral'}`}>
                              {rec.isReferenceNoCommission ? 'Referencia sin comisión' : rec.badge}
                            </span>
                          </td>
                          <td className="tabular fw-bold">{rec.estimatedMonthlyCostEur.toFixed(2)} €</td>
                          <td className="tabular">
                            <div>{rec.estimatedAnnualCostEur.toFixed(0)} € (12m)</div>
                            <div className="text-muted" style={{ fontSize: '0.76rem' }}>
                              {(rec.estimated24MonthsCostEur ?? rec.estimatedAnnualCostEur * 2).toFixed(0)} € (24m)
                            </div>
                          </td>
                          <td className="tabular">
                            <span className={rec.estimatedAnnualSavingEur >= honestyThreshold ? 'text-emerald fw-bold' : 'text-muted'}>
                              {rec.estimatedAnnualSavingEur > 0 ? `+${rec.estimatedAnnualSavingEur.toFixed(0)} €` : '0 €'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {result.b2bTelecomEvaluations && (
            <div className="card stack-md no-print" role="region" aria-label="Desglose B2B de telecomunicaciones empresariales">
              <div className="row-between">
                <div>
                  <h3>Desglose B2B: Conectividad, VoIP, IA de terceros y presupuestos pendientes</h3>
                  <p className="text-muted" style={{ fontSize: '0.84rem', marginTop: 3 }}>
                    La centralita VoIP, la grabación, la recepción IA y el CRM se evalúan como servicios de{' '}
                    <strong>proveedores terceros</strong>, no como servicio propio operativo. Las fichas pendientes o
                    parciales no computan ahorro inventado.
                  </p>
                </div>
                <span className="tag tag-neutral">{result.b2bTelecomEvaluations.length} alternativa(s)</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Solución y fuente</th>
                      <th>Estado / Pendientes</th>
                      <th>Neto/mes (Conect. / VoIP / IA / Alta)</th>
                      <th>Total/mes ({result.taxInfo.taxName})</th>
                      <th>TCO 12m / 24m</th>
                      <th>Ahorro anual</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.b2bTelecomEvaluations.map((ev) => {
                      const badge =
                        ev.verificationStatus === 'verificado_publico'
                          ? { label: 'Precio público verificado', cls: 'tag-emerald' }
                          : ev.verificationStatus === 'presupuesto_privado_local'
                            ? { label: 'Presupuesto local', cls: 'tag-emerald' }
                            : ev.verificationStatus === 'ejemplo_sintetico'
                              ? { label: 'Ejemplo sintético', cls: 'tag-amber' }
                              : { label: 'Presupuesto pendiente', cls: 'tag-neutral' };
                      return (
                        <tr key={`aud-b2b-${ev.id}`}>
                          <td style={{ minWidth: 230 }}>
                            <div className="fw-bold">{ev.providersLabel}</div>
                            <div className="text-muted" style={{ fontSize: '0.8rem' }}>{ev.title}</div>
                            <div className="text-muted" style={{ fontSize: '0.73rem', marginTop: 3 }}>
                              {ev.sourcesSummary.map((src, i) => (
                                <div key={`aud-src-${ev.id}-${i}`}>
                                  {src.url ? (
                                    <a
                                      href={src.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{ textDecoration: 'underline', color: 'var(--emerald-dark)' }}
                                    >
                                      {src.label}
                                    </a>
                                  ) : (
                                    <span>{src.label}</span>
                                  )}{' '}
                                  · <span className="mono">{src.verifiedAt}</span>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td style={{ fontSize: '0.78rem', maxWidth: 240 }}>
                            <div className="row-wrap" style={{ gap: 4, marginBottom: 4 }}>
                              <span className={`tag ${badge.cls}`}>{badge.label}</span>
                              {!ev.meetsAllRequirements && (
                                <span className="tag tag-terracotta">Parcial</span>
                              )}
                            </div>
                            {ev.missingCapabilities.length > 0 && (
                              <div className="text-terracotta">
                                No cubre: {ev.missingCapabilities.join(' · ')}
                              </div>
                            )}
                            {ev.pendingQuoteReasons.length > 0 && (
                              <div className="text-terracotta">
                                Sin cotizar: {ev.pendingQuoteReasons.join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="tabular" style={{ fontSize: '0.78rem' }}>
                            {ev.canComputeExactCost ? (
                              <span>
                                {ev.connectivityNetMonthlyEur!.toFixed(2)} € / {ev.pbxAndExtensionsNetMonthlyEur!.toFixed(2)} € /{' '}
                                {ev.aiAndCrmNetMonthlyEur!.toFixed(2)} € / {ev.setupNetOneTimeEur!.toFixed(2)} €
                              </span>
                            ) : (
                              <span className="text-muted">Pendiente de cotizar</span>
                            )}
                          </td>
                          <td className="tabular fw-bold">
                            {ev.canComputeExactCost && ev.totalMonthlyWithTaxEur !== null
                              ? `${ev.totalMonthlyWithTaxEur.toFixed(2)} €`
                              : '—'}
                          </td>
                          <td className="tabular fw-bold text-emerald">
                            {ev.canComputeExactCost && ev.year1TotalWithTaxEur !== null ? (
                              <>
                                <div>{ev.year1TotalWithTaxEur.toFixed(0)} € (12m)</div>
                                <div className="text-muted" style={{ fontSize: '0.76rem' }}>
                                  {(ev.tco24MonthsWithTaxEur ?? ev.year1TotalWithTaxEur * 2).toFixed(0)} € (24m)
                                </div>
                              </>
                            ) : (
                              'Pendiente'
                            )}
                          </td>
                          <td className="tabular fw-bold">
                            {!ev.canComputeExactCost
                              ? 'Sin cotización'
                              : ev.annualSavingWithTaxEur === null
                                ? 'No equivalente'
                                : ev.annualSavingWithTaxEur > 0
                                  ? `+${ev.annualSavingWithTaxEur.toFixed(0)} €`
                                  : `${ev.annualSavingWithTaxEur.toFixed(0)} €`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Bloque de acción posterior: WhatsApp + Registrar Expediente (cerrado en demo) + Volcar a B2B */}
          <div className="grid-2 no-print">
            {!isAuthenticated && !captureEnabled ? (
              <div className="card stack-md" role="status" aria-live="polite">
                <div>
                  <span className="section-eyebrow">Captación cerrada · Modo demostración seguro</span>
                  <h3>Envío de datos personales desactivado en este entorno</h3>
                  <p className="text-secondary" style={{ marginTop: 6, fontSize: '0.88rem' }}>
                    Este entorno de revisión no dispone todavía de infraestructura de producción completa (PostgreSQL
                    durable, identidad OIDC, copias verificadas y datos legales definitivos). Por seguridad, el alta
                    pública de leads está bloqueada (HTTP 503) para no almacenar datos personales en entornos efímeros.
                  </p>
                </div>
                {readiness?.reasons && readiness.reasons.length > 0 && (
                  <div className="card-stone stack-xs" style={{ fontSize: '0.8rem' }}>
                    <strong>Requisitos pendientes antes de habilitar captación real:</strong>
                    <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                      {readiness.reasons.map((r, i) => (
                        <li key={`aud-readiness-reason-${i}`}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-muted" style={{ fontSize: '0.82rem', margin: 0 }}>
                  Puedes seguir usando libremente el comparador anónimo, los ejemplos sintéticos, el QR CNMC local,
                  el CSV Datadis local y la propuesta PDF imprimible sin enviar ningún dato personal.
                </p>
              </div>
            ) : (
              <form className="card stack-md" onSubmit={handleSaveExpediente}>
                <div>
                  <span className="section-eyebrow">Paso opcional · Tramitación o Guardián</span>
                  <h3>Guardar y derivar solicitud de estudio</h3>
                  <p className="text-muted" style={{ marginTop: 4 }}>
                    Solo enviamos los datos mínimos de contacto (sin CUPS ni notas libres en alta pública).
                  </p>
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="aud-client-name">Nombre o empresa *</label>
                    <input
                      id="aud-client-name"
                      className="input"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="Ej. Laura García / Café Sol SL"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="aud-client-phone">Teléfono / WhatsApp *</label>
                    <input
                      id="aud-client-phone"
                      className="input"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="Ej. 600 123 456"
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="aud-client-email">Email (opcional, para enviarte informe PDF)</label>
                  <input
                    id="aud-client-email"
                    type="email"
                    className="input"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="cliente@dominio.es"
                  />
                </div>

                <div className="stack-sm">
                  <label className="checkbox-line">
                    <input type="checkbox" checked={rgpdAudit} onChange={(e) => setRgpdAudit(e.target.checked)} />
                    <span>
                      Acepto el tratamiento de estos datos únicamente para gestionar el estudio solicitado (RGPD ·{' '}
                      {activePolicyVersion}).
                    </span>
                  </label>
                  <label className="checkbox-line">
                    <input type="checkbox" checked={rgpdGuardian} onChange={(e) => setRgpdGuardian(e.target.checked)} />
                    <span>Guardián de renovaciones: avisadme 45 días antes del vencimiento si aparece una tarifa mejor.</span>
                  </label>
                  <label className="checkbox-line">
                    <input type="checkbox" checked={rgpdComms} onChange={(e) => setRgpdComms(e.target.checked)} />
                    <span>Acepto recibir alertas informativas por email o WhatsApp (revocable en 1 clic).</span>
                  </label>
                </div>

                <button id="aud-save-expediente" type="submit" className="btn btn-primary" disabled={savingExp || !rgpdAudit}>
                  <CheckCircle2 size={17} />
                  {savingExp ? 'Registrando...' : 'Enviar solicitud con consentimiento RGPD'}
                </button>
              </form>
            )}

            <div className="card-stone stack-md" style={{ justifyContent: 'space-between' }}>
              <div className="stack-md">
                <h3>¿Prefieres resolverlo por chat o contabilidad?</h3>
                <p className="text-secondary">
                  {waAuditHref
                    ? 'Te preparamos el resumen listo para enviar por WhatsApp a nuestro equipo sin volver a explicar nada.'
                    : 'El canal directo de WhatsApp se habilitará una vez aprobado el número comercial definitivo por el titular.'}
                </p>
                {waAuditHref && (
                  <a
                    id="aud-whatsapp-send"
                    href={waAuditHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-emerald"
                  >
                    <MessageCircle size={18} />
                    Enviar diagnóstico por WhatsApp
                  </a>
                )}
              </div>

              <div style={{ paddingTop: 18, borderTop: '1px solid var(--border-subtle)' }} className="stack-sm">
                <div className="row-wrap">
                  <Building2 size={18} className="text-emerald" />
                  <span className="fw-bold">¿Es factura de empresa o autónomo?</span>
                </div>
                <div className="field">
                  <label htmlFor="aud-b2b-site">Nombre de la sede / centro de coste</label>
                  <input
                    id="aud-b2b-site"
                    className="input"
                    value={siteNameB2B}
                    onChange={(e) => setSiteNameB2B(e.target.value)}
                    placeholder="Ej. Restaurante Centro"
                  />
                </div>
                <button
                  id="aud-send-b2b"
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleSendToB2B()}
                >
                  Volcar a Pre-Contabilización B2B (PGC {result.input.supplyType === 'gas' ? '628.1' : result.input.supplyType === 'teleco' ? '629.4' : '628.0'})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
