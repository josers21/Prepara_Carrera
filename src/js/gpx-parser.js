/**
 * Lector nativo de archivos .gpx (exportados desde Zepp / Amazfit) usando DOMParser.
 * No requiere librerías externas ni conexión a internet.
 */

const EARTH_RADIUS_M = 6371000;
const MAX_PLAUSIBLE_SPEED_MPS = 12; // ~1:23/km: descarta saltos GPS absurdos
const MOVING_MIN_SPEED_MPS = 0.5;   // < 0.5 m/s se considera pausa en semáforo o parada
const MOVING_MAX_DT_SEC = 30;       // huecos > 30s se tratan como pausa de reloj

/**
 * Calcula la distancia en metros entre dos coordenadas geográficas (Haversine).
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number} Distancia en metros
 */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Formatea segundos por kilómetro a MM:SS.
 * @param {number} secondsPerKm
 * @returns {string}
 */
export function formatPace(secondsPerKm) {
  if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return '--:--';
  const total = Math.round(secondsPerKm);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Formatea duración en segundos a H:MM:SS o MM:SS.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatDuration(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '00:00';
  const rounded = Math.round(totalSeconds);
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Convierte texto "H:MM:SS" o "MM:SS" a segundos totales.
 * @param {string} value
 * @returns {number|null}
 */
export function parseDurationToSeconds(value) {
  if (!value || typeof value !== 'string') return null;
  const clean = value.trim();
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

/**
 * Convierte texto de ritmo "M:SS" o "MM:SS" a segundos por km.
 * @param {string} value
 * @returns {number|null}
 */
export function parsePaceToSeconds(value) {
  if (!value || typeof value !== 'string') return null;
  const clean = value.replace('/km', '').trim();
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }
  return parts[0] * 60 + parts[1];
}

/**
 * Extrae el valor de frecuencia cardíaca de un <trkpt>, soportando extensiones Zepp/Garmin/Strava.
 * @param {Element} pt
 * @returns {number|null}
 */
function extractHeartRate(pt) {
  const candidates = [
    ...Array.from(pt.getElementsByTagNameNS ? pt.getElementsByTagNameNS('*', 'hr') : []),
    ...Array.from(pt.getElementsByTagName('gpxtpx:hr')),
    ...Array.from(pt.getElementsByTagName('ns3:hr')),
    ...Array.from(pt.getElementsByTagName('hr')),
    ...Array.from(pt.getElementsByTagNameNS ? pt.getElementsByTagNameNS('*', 'heartrate') : []),
    ...Array.from(pt.getElementsByTagName('heartrate')),
  ];

  for (const node of candidates) {
    const val = Number((node.textContent || '').trim());
    if (Number.isFinite(val) && val > 30 && val < 240) {
      return Math.round(val);
    }
  }
  return null;
}

function getFirstTagText(parent, tagName) {
  const nodes = parent.getElementsByTagName(tagName);
  if (!nodes || nodes.length === 0) return null;
  return (nodes[0].textContent || '').trim() || null;
}

function toLocalIsoDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parsea el contenido XML de un archivo .gpx y devuelve métricas de entrenamiento.
 * @param {string} xmlText
 * @returns {{
 *   date: string,
 *   startTimeIso: string|null,
 *   distanceKm: number,
 *   elapsedSec: number,
 *   movingSec: number,
 *   durationSec: number,
 *   durationFormatted: string,
 *   avgPaceSecPerKm: number,
 *   avgPaceFormatted: string,
 *   avgHr: number|null,
 *   maxHr: number|null,
 *   elevationGainM: number,
 *   pointCount: number,
 *   hrPointCount: number
 * }}
 */
export function parseGpxString(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') {
    throw new Error('El archivo GPX está vacío.');
  }
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser no está disponible en este entorno.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.getElementsByTagName('parsererror');
  if (parseError && parseError.length > 0) {
    throw new Error('El archivo no es un XML/GPX válido.');
  }

  const trksegs = Array.from(doc.getElementsByTagName('trkseg'));
  const segments = trksegs.length > 0
    ? trksegs.map((seg) => Array.from(seg.getElementsByTagName('trkpt')))
    : [Array.from(doc.getElementsByTagName('trkpt'))];

  let totalMeters = 0;
  let movingSec = 0;
  let firstTimeMs = null;
  let lastTimeMs = null;
  let hrSum = 0;
  let hrCount = 0;
  let maxHr = null;
  let pointCount = 0;
  let elevationGainM = 0;
  let prevAnchorEle = null;

  for (const pts of segments) {
    let prevPt = null;

    for (const pt of pts) {
      const lat = Number(pt.getAttribute('lat'));
      const lon = Number(pt.getAttribute('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      pointCount += 1;

      const timeStr = getFirstTagText(pt, 'time');
      const timeMs = timeStr ? Date.parse(timeStr) : NaN;
      if (Number.isFinite(timeMs)) {
        if (firstTimeMs === null || timeMs < firstTimeMs) firstTimeMs = timeMs;
        if (lastTimeMs === null || timeMs > lastTimeMs) lastTimeMs = timeMs;
      }

      const hr = extractHeartRate(pt);
      if (hr !== null) {
        hrSum += hr;
        hrCount += 1;
        if (maxHr === null || hr > maxHr) maxHr = hr;
      }

      const eleStr = getFirstTagText(pt, 'ele');
      const ele = eleStr !== null ? Number(eleStr) : NaN;
      if (Number.isFinite(ele)) {
        if (prevAnchorEle === null) {
          prevAnchorEle = ele;
        } else if (ele - prevAnchorEle >= 1.5) {
          elevationGainM += ele - prevAnchorEle;
          prevAnchorEle = ele;
        } else if (prevAnchorEle - ele >= 1.5) {
          prevAnchorEle = ele;
        }
      }

      if (prevPt) {
        const distM = haversineMeters(prevPt.lat, prevPt.lon, lat, lon);
        const dtSec =
          Number.isFinite(timeMs) && Number.isFinite(prevPt.timeMs)
            ? (timeMs - prevPt.timeMs) / 1000
            : null;

        if (dtSec === null || dtSec <= 0) {
          if (distM < 150) {
            totalMeters += distM;
          }
        } else {
          const speedMps = distM / dtSec;
          if (speedMps <= MAX_PLAUSIBLE_SPEED_MPS) {
            totalMeters += distM;
            if (dtSec <= MOVING_MAX_DT_SEC && (speedMps >= MOVING_MIN_SPEED_MPS || distM >= 0.5)) {
              movingSec += dtSec;
            }
          }
        }
      }

      prevPt = { lat, lon, timeMs };
    }
  }

  if (pointCount < 2) {
    throw new Error('El GPX no contiene suficientes puntos <trkpt> para calcular el entreno.');
  }

  const elapsedSec =
    firstTimeMs !== null && lastTimeMs !== null && lastTimeMs > firstTimeMs
      ? Math.round((lastTimeMs - firstTimeMs) / 1000)
      : 0;

  const movingRounded = Math.round(movingSec);
  const durationSec = movingRounded > 0 ? movingRounded : elapsedSec;
  const distanceKm = Number((totalMeters / 1000).toFixed(2));
  const avgPaceSecPerKm =
    distanceKm > 0 && durationSec > 0 ? Math.round(durationSec / distanceKm) : 0;

  let date = toLocalIsoDate(new Date());
  let startTimeIso = null;
  if (firstTimeMs !== null) {
    const startDate = new Date(firstTimeMs);
    date = toLocalIsoDate(startDate);
    startTimeIso = startDate.toISOString();
  } else {
    const metaTime = getFirstTagText(doc, 'time');
    const metaMs = metaTime ? Date.parse(metaTime) : NaN;
    if (Number.isFinite(metaMs)) {
      const startDate = new Date(metaMs);
      date = toLocalIsoDate(startDate);
      startTimeIso = startDate.toISOString();
    }
  }

  return {
    date,
    startTimeIso,
    distanceKm,
    elapsedSec,
    movingSec: movingRounded,
    durationSec,
    durationFormatted: formatDuration(durationSec),
    avgPaceSecPerKm,
    avgPaceFormatted: formatPace(avgPaceSecPerKm),
    avgHr: hrCount > 0 ? Math.round(hrSum / hrCount) : null,
    maxHr,
    elevationGainM: Math.round(elevationGainM),
    pointCount,
    hrPointCount: hrCount,
  };
}

/**
 * Lee un objeto File (.gpx) del input del navegador y devuelve el resumen parseado.
 * @param {File} file
 * @returns {Promise<ReturnType<typeof parseGpxString>>}
 */
export async function parseGpxFile(file) {
  if (!file) throw new Error('No se ha seleccionado ningún archivo.');
  const xmlText = await file.text();
  return parseGpxString(xmlText);
}
