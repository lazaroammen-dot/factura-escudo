/**
 * Servicio PVPC 2.0TD (REE / ESIOS) con soporte completo para cambios de hora DST (23h / 25h),
 * ventana de 4h consecutivas por continuidad real de timestamp y etiquetado transparente de modo demo.
 */

const SPANISH_FIXED_HOLIDAYS_MMDD = new Set([
  '01-01', '01-06', '05-01', '08-15', '10-12', '11-01', '12-06', '12-08', '12-25',
]);

let pvpcCache = { dateKey: '', expiresAt: 0, data: null };

export function getMadridDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function formatMadridDateLabel(now = new Date()) {
  return now.toLocaleDateString('es-ES', {
    timeZone: 'Europe/Madrid',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function classify20TdPeriod(dateKey, hour) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const mmdd = dateKey.slice(5, 10);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (dow === 0 || dow === 6 || SPANISH_FIXED_HOLIDAYS_MMDD.has(mmdd)) {
    return 'valle';
  }
  if (hour < 8) return 'valle';
  if ((hour >= 10 && hour < 14) || (hour >= 18 && hour < 22)) return 'punta';
  return 'llano';
}

/**
 * Calcula la mejor ventana de 4 horas estrictamente consecutivas usando timestamps reales
 * (evita errores en huecos o días DST de 23h/25h).
 */
export function computeBest4hWindowByTimestamp(hours) {
  if (!Array.isArray(hours) || hours.length < 4) return 'Sin datos suficientes';
  const sorted = [...hours].sort((a, b) => (a.timestampMs ?? a.hour * 3_600_000) - (b.timestampMs ?? b.hour * 3_600_000));

  let bestStartEntry = null;
  let bestEndHour = null;
  let bestSum = Number.POSITIVE_INFINITY;

  for (let i = 0; i <= sorted.length - 4; i += 1) {
    const windowEntries = sorted.slice(i, i + 4);
    let consecutive = true;
    for (let j = 0; j < 3; j += 1) {
      const t1 = windowEntries[j].timestampMs;
      const t2 = windowEntries[j + 1].timestampMs;
      if (typeof t1 === 'number' && typeof t2 === 'number') {
        if (t2 - t1 !== 3_600_000) {
          consecutive = false;
          break;
        }
      } else if (windowEntries[j + 1].hour - windowEntries[j].hour !== 1) {
        consecutive = false;
        break;
      }
    }
    if (!consecutive) continue;

    const sum = windowEntries.reduce((acc, h) => acc + h.priceEurKwh, 0);
    if (sum < bestSum) {
      bestSum = sum;
      bestStartEntry = windowEntries[0];
      const last = windowEntries[3];
      bestEndHour = (last.hour + 1) % 24;
    }
  }

  if (!bestStartEntry) return 'Sin 4h consecutivas disponibles';
  const startLabel = `${String(bestStartEntry.hour).padStart(2, '0')}:00`;
  const endLabel = `${String(bestEndHour === 0 ? 24 : bestEndHour).padStart(2, '0')}:00`;
  return `${startLabel} – ${endLabel}`;
}

/**
 * Normaliza valores crudos de REE conservando entradas repetidas en días DST de 25h
 * mediante clave por timestamp ISO completo.
 */
export function normalizeReePvpcValues(rawValues, dateKey) {
  const byTimestamp = new Map();
  for (const entry of rawValues || []) {
    const dt = String(entry?.datetime || '');
    const m = dt.match(/T(\d{2}):/);
    const ts = Date.parse(dt);
    const valMwh = Number(entry?.value);
    if (!m || !Number.isFinite(ts) || !Number.isFinite(valMwh)) continue;
    const hour = Number(m[1]);
    if (hour < 0 || hour > 23) continue;
    byTimestamp.set(ts, {
      hour,
      datetime: dt,
      timestampMs: ts,
      priceEurKwh: Number((valMwh / 1000).toFixed(4)),
      period: classify20TdPeriod(dateKey, hour),
    });
  }
  return Array.from(byTimestamp.values()).sort((a, b) => a.timestampMs - b.timestampMs);
}

export function buildDemoPvpcCurve(dateKey = getMadridDateKey()) {
  const baseProfile = [
    0.132, 0.125, 0.121, 0.119, 0.122, 0.129, 0.141, 0.155,
    0.205, 0.221, 0.289, 0.296, 0.282, 0.264, 0.218, 0.194,
    0.198, 0.228, 0.292, 0.304, 0.285, 0.269, 0.211, 0.154,
  ];
  const baseTs = Date.parse(`${dateKey}T00:00:00+01:00`);
  const hours = baseProfile.map((priceEurKwh, hour) => {
    const ts = baseTs + hour * 3_600_000;
    return {
      hour,
      datetime: new Date(ts).toISOString(),
      timestampMs: ts,
      priceEurKwh,
      period: classify20TdPeriod(dateKey, hour),
    };
  });
  const prices = hours.map((h) => h.priceEurKwh);
  const avgPrice = Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(3));
  const minPrice = Number(Math.min(...prices).toFixed(3));
  const maxPrice = Number(Math.max(...prices).toFixed(3));

  return {
    dateLabel: formatMadridDateLabel(),
    sourceNote: 'DATO DE DEMOSTRACIÓN (feed REE no disponible temporalmente · curva ilustrativa sin impuestos)',
    isLiveRee: false,
    isDemoData: true,
    unit: '€/kWh',
    taxesIncluded: false,
    zone: 'Península, Baleares y Canarias (PVPC 2.0TD)',
    timezone: 'Europe/Madrid',
    hoursCount: hours.length,
    updatedAtLabel: new Date().toLocaleTimeString('es-ES', {
      timeZone: 'Europe/Madrid',
      hour: '2-digit',
      minute: '2-digit',
    }),
    avgPrice,
    minPrice,
    maxPrice,
    bestHoursRange: computeBest4hWindowByTimestamp(hours),
    hours,
  };
}

export async function fetchLiveReePvpc(emitMetric = () => {}) {
  const dateKey = getMadridDateKey();
  if (pvpcCache.data && pvpcCache.dateKey === dateKey && Date.now() < pvpcCache.expiresAt) {
    return pvpcCache.data;
  }

  const startedAt = performance.now();
  try {
    const url = `https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real?start_date=${dateKey}T00:00&end_date=${dateKey}T23:59&time_trunc=hour`;
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      throw new Error(`REE HTTP ${response.status}`);
    }
    const json = await response.json();
    const series = Array.isArray(json?.included)
      ? json.included.find(
          (item) =>
            String(item?.id) === '1001' ||
            /pvpc/i.test(String(item?.type || item?.attributes?.title || ''))
        )
      : null;
    const rawValues = series?.attributes?.values;
    const hours = normalizeReePvpcValues(rawValues, dateKey);
    // Días DST pueden tener 23h (marzo) o 25h (octubre)
    if (hours.length < 23) {
      throw new Error('Serie PVPC incompleta en respuesta REE');
    }

    const prices = hours.map((h) => h.priceEurKwh);
    const avgPrice = Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(3));
    const minPrice = Number(Math.min(...prices).toFixed(3));
    const maxPrice = Number(Math.max(...prices).toFixed(3));

    const data = {
      dateLabel: formatMadridDateLabel(),
      sourceNote: 'Datos oficiales Red Eléctrica (REE · ESIOS PVPC 2.0TD · €/kWh sin impuestos · Europe/Madrid)',
      isLiveRee: true,
      isDemoData: false,
      unit: '€/kWh',
      taxesIncluded: false,
      zone: 'Península, Baleares y Canarias (PVPC 2.0TD)',
      timezone: 'Europe/Madrid',
      hoursCount: hours.length,
      updatedAtLabel: new Date().toLocaleTimeString('es-ES', {
        timeZone: 'Europe/Madrid',
        hour: '2-digit',
        minute: '2-digit',
      }),
      avgPrice,
      minPrice,
      maxPrice,
      bestHoursRange: computeBest4hWindowByTimestamp(hours),
      hours,
    };

    pvpcCache = { dateKey, expiresAt: Date.now() + 30 * 60 * 1000, data };
    emitMetric('ree.pvpc_fetch', 1, { outcome: 'success' });
    emitMetric('ree.pvpc_duration_ms', Math.round(performance.now() - startedAt), { outcome: 'success' });
    return data;
  } catch {
    const fallback = buildDemoPvpcCurve(dateKey);
    pvpcCache = { dateKey, expiresAt: Date.now() + 5 * 60 * 1000, data: fallback };
    emitMetric('ree.pvpc_fetch', 1, { outcome: 'fallback' });
    emitMetric('ree.pvpc_duration_ms', Math.round(performance.now() - startedAt), { outcome: 'fallback' });
    return fallback;
  }
}
