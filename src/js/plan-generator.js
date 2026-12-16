/**
 * Motor generador de zonas fisiológicas, planes semana a semana (2-5 días/sem)
 * y calculadora dinámica de parciales para cualquier distancia y fecha.
 */
import { formatPace, formatDuration, parseDurationToSeconds } from './gpx-parser.js';

const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function toIsoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function getMondayOfWeek(dateObj = new Date()) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  const day = d.getDay(); // 0 dom .. 6 sab
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMon);
  return d;
}

function addDays(dateObj, days) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function formatWeekRange(monday, sunday) {
  const d1 = monday.getDate();
  const m1 = MONTHS_ES[monday.getMonth()];
  const d2 = sunday.getDate();
  const m2 = MONTHS_ES[sunday.getMonth()];
  const y2 = sunday.getFullYear();
  if (monday.getMonth() === sunday.getMonth()) {
    return `${d1} – ${d2} ${m2} ${y2}`;
  }
  return `${d1} ${m1} – ${d2} ${m2} ${y2}`;
}

export function formatShortDateEs(iso) {
  const d = parseIsoDate(iso);
  if (!d) return iso || '--';
  return `${d.getDate()} ${MONTHS_ES[d.getMonth()]} ${d.getFullYear()}`;
}

export function getDefaultConfig() {
  const startMon = getMondayOfWeek(new Date());
  const raceSun = addDays(startMon, 12 * 7 - 1);
  return {
    raceId: 'custom',
    raceName: '10K Valencia Ibercaja',
    city: 'Valencia',
    distanceKm: 10,
    raceDate: toIsoDate(raceSun),
    startDate: toIsoDate(startMon),
    daysPerWeek: 3,
    targetTime: '00:52:00',
    maxHr: 195,
    approach: 'norwegian',
    paceRef10k: '00:52:00',
  };
}

export const DEFAULT_CONFIG = getDefaultConfig();

/**
 * Calcula las 5 zonas de ritmo y pulso calibradas según distancia, tiempo objetivo y FC máx.
 * Usa la fórmula de Riegel para estimar tu ritmo de umbral anaeróbico (~60 min).
 */
export function computeZones(distanceKm, targetTimeSec, maxHr = 195) {
  const dist = Math.max(1, Number(distanceKm) || 10);
  const totalSec = Math.max(180, Number(targetTimeSec) || dist * 330);
  const safeMaxHr = Math.max(140, Math.min(225, Math.round(Number(maxHr) || 195)));

  const racePaceSec = totalSec / dist;
  // Equivalente aproximado en 10K y ritmo umbral LT2 (~ritmo sostenible ~55-60 min)
  const equiv10kSec = totalSec * Math.pow(10 / dist, 1.06);
  const equiv10kPace = equiv10kSec / 10;
  const ltPaceSec = Math.max(195, Math.min(480, equiv10kPace * 1.015));

  const z1HrMax = Math.round(safeMaxHr * 0.7);
  const z2HrMax = Math.round(safeMaxHr * 0.775);
  const z3HrMax = Math.round(safeMaxHr * 0.845);
  const z4HrMax = Math.round(safeMaxHr * 0.925);

  const z1PaceMin = Math.round(ltPaceSec * 1.28);
  const z2PaceMin = Math.round(ltPaceSec * 1.16);
  const z2PaceMax = z1PaceMin;
  const z3PaceMin = Math.round(ltPaceSec * 1.045);
  const z3PaceMax = Math.round(ltPaceSec * 1.115);
  const z4PaceMin = Math.round(ltPaceSec * 0.965);
  const z4PaceMax = Math.round(ltPaceSec * 1.025);

  return {
    maxHr: safeMaxHr,
    racePaceSec: Math.round(racePaceSec),
    racePaceFormatted: formatPace(racePaceSec),
    ltPaceSec: Math.round(ltPaceSec),
    zones: [
      {
        id: 'Z1',
        key: 'z1',
        colorClass: 'slate',
        badgeText: 'Z1 · Recuperación',
        paceLabel: `> ${formatPace(z1PaceMin)}`,
        hrMin: null,
        hrMax: z1HrMax,
        hrLabel: `≤ ${z1HrMax} lpm`,
        shortDesc: 'Calentamientos, vueltas a la calma y rodajes regenerativos sin impacto.',
      },
      {
        id: 'Z2',
        key: 'z2',
        colorClass: 'sky',
        badgeText: 'Z2 · Base Aeróbica',
        paceLabel: `${formatPace(z2PaceMin)} – ${formatPace(z2PaceMax)}`,
        hrMin: z1HrMax + 1,
        hrMax: z2HrMax,
        hrLabel: `${z1HrMax + 1} – ${z2HrMax} lpm`,
        shortDesc: 'Ritmo conversacional para tiradas largas y rodajes suaves de resistencia.',
      },
      {
        id: 'Z3',
        key: 'z3',
        colorClass: 'emerald',
        badgeText: 'Z3 · Ritmo Sostenido',
        paceLabel: `${formatPace(z3PaceMin)} – ${formatPace(z3PaceMax)}`,
        hrMin: z2HrMax + 1,
        hrMax: z3HrMax,
        hrLabel: `${z2HrMax + 1} – ${z3HrMax} lpm`,
        shortDesc: 'Ritmo de crucero firme y controlado, cercano a pruebas de 15K–21K.',
      },
      {
        id: 'Z4',
        key: 'z4',
        colorClass: 'amber',
        badgeText: 'Z4 · Umbral Noruego',
        paceLabel: `${formatPace(z4PaceMin)} – ${formatPace(z4PaceMax)}`,
        hrMin: z3HrMax + 1,
        hrMax: z4HrMax,
        hrLabel: `${z3HrMax + 1} – ${z4HrMax} lpm`,
        shortDesc: 'Motor de mejora (LT2). Exigente pero bajo control: acabas con margen para 1–2 bloques más.',
      },
      {
        id: 'Z5',
        key: 'z5',
        colorClass: 'rose',
        badgeText: 'Z5 · Remate / VO2 Máx',
        paceLabel: `< ${formatPace(z4PaceMin)}`,
        hrMin: z4HrMax + 1,
        hrMax: safeMaxHr,
        hrLabel: `${z4HrMax + 1} – ${safeMaxHr} lpm`,
        shortDesc: 'Solo para últimos kilómetros de competición o toques finales muy cortos.',
      },
    ],
  };
}

function getLongRunCapKm(distanceKm) {
  if (distanceKm <= 6) return 9;
  if (distanceKm <= 11) return 13;
  if (distanceKm <= 16) return 14.5;
  if (distanceKm <= 23) return 19;
  if (distanceKm <= 32) return 24;
  return 31;
}

function getLongRunStartKm(distanceKm, capKm) {
  if (distanceKm <= 6) return 4.5;
  if (distanceKm <= 11) return 6;
  if (distanceKm <= 16) return 7;
  if (distanceKm <= 23) return 9;
  return Math.max(12, Math.round(capKm * 0.45));
}

function getSpacingRule(daysPerWeek) {
  if (daysPerWeek <= 2) {
    return "Día 1 → Día 2: mín. 48 h | Día 2 (>65') → Día 1: mín. 48–72 h";
  }
  if (daysPerWeek === 3) {
    return 'Deja al menos 48 h entre sesiones de calidad (Z3–Z4) y la tirada larga';
  }
  if (daysPerWeek === 4) {
    return 'Alterna días exigentes (Umbral / Específico) con rodajes suaves en Z2';
  }
  return '5 días: solo 2 sesiones de calidad (Z3–Z4) + tirada larga; el resto en Z1–Z2 suave';
}

function buildQualitySession(weekIdx, totalWeeks, phase, isCutback, config, zonesMeta) {
  const z3 = zonesMeta.zones[2];
  const z4 = zonesMeta.zones[3];
  const dist = config.distanceKm;
  const racePace = zonesMeta.racePaceFormatted;
  const useNorwegian = config.approach !== 'balanced';
  const progressRatio = totalWeeks > 1 ? weekIdx / (totalWeeks - 1) : 1;

  if (isCutback) {
    return {
      dayKey: 'd1',
      type: `Día 1 · Ritmo Controlado de Descarga (3 x 5')`,
      zone: `Z3 · ${z3.paceLabel}/km`,
      zoneColor: 'emerald',
      warmup: `10 min trote suave en Z1–Z2 (≤ ${zonesMeta.zones[1].hrMax} lpm) + movilidad articular.`,
      main: `3 bloques de 5 min a ritmo sostenido en Z3 (${z3.paceLabel} min/km · ♥ ${z3.hrMin}–${z3.hrMax} lpm) con 1 min 30 s caminando o a trote muy suave para asimilar la carga previa.`,
      cooldown: `5 min trote muy suave en Z1 (≤ ${zonesMeta.zones[0].hrMax} lpm).`,
    };
  }

  // En enfoque equilibrado o semanas específicas de distancia, alternamos Z3 específico con Z4
  const specificRatioBlock = !useNorwegian && (phase === 2 || phase === 3) && weekIdx % 2 === 1;
  if (specificRatioBlock || (phase === 3 && weekIdx === totalWeeks - 2 && dist >= 14)) {
    const blockMin = dist >= 21 ? 15 : dist >= 10 ? 12 : 8;
    const reps = dist >= 21 ? 2 : 2;
    return {
      dayKey: 'd1',
      type: `Día 1 · Bloques a Ritmo Objetivo (${reps} x ${blockMin}')`,
      zone: `Z3 · ~${racePace}/km`,
      zoneColor: 'emerald',
      warmup: `10 min suaves (Z1–Z2) + 2 progresivos de 50 m (aceleraciones suaves de ~10 s sin sprint máximo).`,
      main: `${reps} bloques largos de ${blockMin} min cerca de tu ritmo objetivo de carrera (~${racePace} min/km · ♥ ${z3.hrMin}–${z3.hrMax} lpm · Z3) con 2 min de trote muy suave entre bloques.`,
      cooldown: `6 min trote suave en Z1.`,
    };
  }

  // Progresión de Umbral Noruego (Z4) adaptada a distancia y progreso
  let reps = 4;
  let durMin = 4;
  let rest = '1 min';

  if (dist <= 6) {
    if (progressRatio < 0.35) { reps = 5; durMin = 3; rest = '1 min'; }
    else if (progressRatio < 0.7) { reps = 4; durMin = 4; rest = '1 min'; }
    else { reps = 5; durMin = 4; rest = '1 min 15 s'; }
  } else if (dist <= 12) {
    if (progressRatio < 0.3) { reps = 4; durMin = 4; rest = '1 min'; }
    else if (progressRatio < 0.6) { reps = 4; durMin = 5; rest = '1 min 15 s'; }
    else if (progressRatio < 0.85) { reps = 4; durMin = 6; rest = '1 min 15 s'; }
    else { reps = 3; durMin = 8; rest = '1 min 30 s'; }
  } else {
    if (progressRatio < 0.25) { reps = 4; durMin = 4; rest = '1 min'; }
    else if (progressRatio < 0.5) { reps = 4; durMin = 6; rest = '1 min 15 s'; }
    else if (progressRatio < 0.75) { reps = 3; durMin = 8; rest = '1 min 30 s'; }
    else { reps = 3; durMin = 10; rest = '1 min 45 s'; }
  }

  return {
    dayKey: 'd1',
    type: `Día 1 · Umbral Noruego (${reps} x ${durMin}')`,
    zone: `Z4 · ${z4.paceLabel}/km`,
    zoneColor: 'amber',
    warmup: `10 min trote muy suave en Z1–Z2 (≤ ${zonesMeta.zones[1].hrMax} lpm) + 2 progresivos suaves de 50 m (aceleraciones cortas de ~10 s sin sprint).`,
    main: `${reps} bloques de ${durMin} min en Z4 (${z4.paceLabel} min/km · ♥ ${z4.hrMin}–${z4.hrMax} lpm, esfuerzo vivo pero controlado: debes acabar sintiendo que podrías hacer 1–2 bloques más) con ${rest} caminando o trotando muy lento entre bloques.`,
    cooldown: `5–6 min trote suave en Z1 para bajar pulsaciones.`,
  };
}

function buildLongRunSession(dayKey, weekIdx, totalWeeks, phase, isCutback, config, zonesMeta) {
  const z1 = zonesMeta.zones[0];
  const z2 = zonesMeta.zones[1];
  const z3 = zonesMeta.zones[2];
  const dist = config.distanceKm;

  const capKm = getLongRunCapKm(dist);
  const startKm = getLongRunStartKm(dist, capKm);
  const buildWeeks = Math.max(1, totalWeeks - 2);
  const ratio = Math.min(1, weekIdx / buildWeeks);
  let targetKm = startKm + (capKm - startKm) * ratio;
  if (isCutback) targetKm = Math.max(startKm * 0.85, targetKm * 0.7);
  if (weekIdx === totalWeeks - 2) targetKm = Math.max(startKm * 0.8, targetKm * 0.72); // Tapering pre-carrera

  const kmRounded = Number(targetKm.toFixed(1));
  const estMin = Math.round(kmRounded * ((zonesMeta.ltPaceSec * 1.22) / 60));
  const includeFastFinish = !isCutback && phase === 3 && dist >= 10 && weekIdx % 2 === 1;

  if (includeFastFinish) {
    const fastKm = Math.max(2, Math.round(kmRounded * 0.25));
    const easyKm = Number(Math.max(3, kmRounded - fastKm).toFixed(1));
    return {
      dayKey,
      type: `Día ${dayKey.slice(1)} · Tirada Larga Progresiva (~${kmRounded} km)`,
      zone: `Z2 → Z3 final`,
      zoneColor: 'emerald',
      warmup: `Primeros 5 min muy suaves en Z1 (≤ ${z1.hrMax} lpm).`,
      main: `${kmRounded} km seguidos sin parar: primeros ${easyKm} km suaves en Z2 (${z2.paceLabel} min/km · ♥ ${z2.hrMin}–${z2.hrMax} lpm, trote conversacional) + últimos ${fastKm} km subiendo a ritmo sostenido Z3 (${z3.paceLabel} min/km · ♥ ${z3.hrMin}–${z3.hrMax} lpm).`,
      cooldown: `5 min caminando.`,
    };
  }

  return {
    dayKey,
    type: `Día ${dayKey.slice(1)} · ${isCutback ? 'Rodaje Suave de Descarga' : 'Tirada Larga Aeróbica'} (~${kmRounded} km / ${estMin}')`,
    zone: `Z2 · ${z2.paceLabel}/km`,
    zoneColor: 'sky',
    warmup: `5 min muy tranquilos en Z1 (≤ ${z1.hrMax} lpm).`,
    main: `${estMin} min continuos (~${kmRounded} km) en Z2 (${z2.paceLabel} min/km · ♥ ${z2.hrMin}–${z2.hrMax} lpm). Trote suave conversacional con pasos cortos y ligeros (~170 pasos/min de cadencia, sin relación con el pulso). Si subes de ${z2.hrMax} lpm, afloja el paso.`,
    cooldown: `5 min caminando.`,
  };
}

function buildSupportSession(dayKey, role, isCutback, config, zonesMeta, weekIdx) {
  const z1 = zonesMeta.zones[0];
  const z2 = zonesMeta.zones[1];
  const z3 = zonesMeta.zones[2];
  const dist = config.distanceKm;

  if (role === 'recovery') {
    const mins = isCutback ? 25 : 30;
    return {
      dayKey,
      type: `Día ${dayKey.slice(1)} · Rodaje Regenerativo (${mins}')`,
      zone: `Z1–Z2 · ${z1.paceLabel}/km`,
      zoneColor: 'sky',
      warmup: `5 min caminando o trote muy suave.`,
      main: `${mins} min muy fáciles en Z1–Z2 (≤ ${Math.round((z1.hrMax + z2.hrMax) / 2)} lpm, sensación de soltar piernas sin fatiga) para favorecer la recuperación entre días de calidad.`,
      cooldown: `5 min caminando + movilidad suave.`,
    };
  }

  if (role === 'specific') {
    const mins = dist >= 21 ? (isCutback ? 18 : 28) : dist >= 10 ? (isCutback ? 15 : 22) : 14;
    const blocks = mins >= 20 ? 2 : 1;
    const each = Math.round(mins / blocks);
    return {
      dayKey,
      type: `Día ${dayKey.slice(1)} · Ritmo Específico Z3 (${blocks > 1 ? `${blocks} x ${each}'` : `${each}'`})`,
      zone: `Z3 · ${z3.paceLabel}/km`,
      zoneColor: 'emerald',
      warmup: `10 min suaves en Z1–Z2 (≤ ${z2.hrMax} lpm).`,
      main:
        blocks > 1
          ? `${blocks} bloques de ${each} min en Z3 (${z3.paceLabel} min/km · ♥ ${z3.hrMin}–${z3.hrMax} lpm, ritmo firme y controlado) con 2 min trotando suave entre medias.`
          : `${each} min continuos en Z3 (${z3.paceLabel} min/km · ♥ ${z3.hrMin}–${z3.hrMax} lpm) buscando economía de carrera sin forzar respiración.`,
      cooldown: `6 min suaves en Z1.`,
    };
  }

  // role === 'easy'
  const baseMin = dist >= 21 ? 45 : dist >= 10 ? 38 : 30;
  const mins = isCutback ? Math.round(baseMin * 0.8) : baseMin;
  const addStrides = weekIdx % 2 === 0 && !isCutback;
  return {
    dayKey,
    type: `Día ${dayKey.slice(1)} · Rodaje Aeróbico Z2 (${mins}')`,
    zone: `Z2 · ${z2.paceLabel}/km`,
    zoneColor: 'sky',
    warmup: `Primeros 5 min tranquilos en Z1 (≤ ${z1.hrMax} lpm).`,
    main: `${mins} min continuos suaves en Z2 (${z2.paceLabel} min/km · ♥ ${z2.hrMin}–${z2.hrMax} lpm, ritmo cómodo de charla)${addStrides ? ' + al terminar, 4 progresivos cortos de 50 m (aceleraciones suaves de ~10 s de menos a más sin sprint máximo, volviendo caminando).' : '.'}`,
    cooldown: `5 min caminando.`,
  };
}

function buildRaceWeekSessions(config, zonesMeta) {
  const z1 = zonesMeta.zones[0];
  const z2 = zonesMeta.zones[1];
  const z3 = zonesMeta.zones[2];
  const z4 = zonesMeta.zones[3];
  const z5 = zonesMeta.zones[4];
  const dist = config.distanceKm;
  const racePaceSec = zonesMeta.racePaceSec;
  const p1 = formatPace(racePaceSec + 6);
  const p2 = formatPace(racePaceSec);
  const p3 = formatPace(Math.max(180, racePaceSec - 6));

  const activationSession = {
    dayKey: 'd1',
    type: 'Día 1 · Activación Pre-Carrera (Inicio de semana)',
    zone: `Z3 · ~${p2}/km`,
    zoneColor: 'emerald',
    warmup: `10 min trote muy suave en Z1 (≤ ${z1.hrMax} lpm).`,
    main: `Sesión muy corta para mantener chispa sin cansancio: 2 bloques de 4 min a tu ritmo objetivo (~${p2} min/km · ♥ ${z3.hrMin}–${z3.hrMax} lpm · Z3, 2 min caminando entre bloques) + 3 progresivos cortos de 50 m.`,
    cooldown: `5 min suaves en Z1.`,
  };

  const raceDayKey = `d${Math.min(5, Math.max(2, Number(config.daysPerWeek) || 2))}`;
  const raceSession = {
    dayKey: raceDayKey,
    type: `Día ${raceDayKey.slice(1)} · CARRERA · ${config.raceName} (${dist} km)`,
    zone: `Competición · ${p2}/km`,
    zoneColor: 'rose',
    warmup: `10–12 min trote muy suave (Z1–Z2) + movilidad articular + 3 progresivos de 50 m unos 15 min antes de entrar al cajón de salida.`,
    main: `Estrategia en negativo (de menos a más): primer tercio contenido a ~${p1}/km (♥ ${z3.hrMin}–${z3.hrMax} lpm · Z3) · segundo tercio estable a ~${p2}/km (Z3–Z4) · último tercio acelerando a ~${p3}/km o menos si queda gasolina (♥ ${z4.hrMin}–${z5.hrMax} lpm · Z4–Z5).`,
    cooldown: `5–10 min caminando tras meta, hidratación y recuperación.`,
  };

  const sessions = [activationSession];
  if (Number(config.daysPerWeek) >= 3) {
    sessions.push({
      dayKey: 'd2',
      type: 'Día 2 · Trote Corto de Descarga (20–25\')',
      zone: `Z1–Z2 · ${z1.paceLabel}/km`,
      zoneColor: 'sky',
      warmup: `5 min caminando.`,
      main: `20–25 min muy suaves en Z1–Z2 (≤ ${z2.hrMax} lpm) solo para soltar piernas a 48–72 h de la carrera.`,
      cooldown: `5 min caminando.`,
    });
  }
  if (Number(config.daysPerWeek) >= 4) {
    sessions.push({
      dayKey: 'd3',
      type: 'Día 3 · Movilidad + 15\' Trote Ligero (Día previo)',
      zone: `Z1 · ≤ ${z1.hrMax} lpm`,
      zoneColor: 'sky',
      warmup: `Movilidad de tobillos y cadera.`,
      main: `15 min muy suaves en Z1 (≤ ${z1.hrMax} lpm) + 2 progresivos suaves de 40 m para sentir fluidez sin desgaste.`,
      cooldown: `Estiramiento suave e hidratación.`,
    });
  }
  if (Number(config.daysPerWeek) >= 5) {
    sessions.push({
      dayKey: 'd4',
      type: 'Día 4 · Descanso Activo (Caminar / Bici suave)',
      zone: `Z1 · Recuperación`,
      zoneColor: 'sky',
      warmup: `Sin impacto.`,
      main: `20–30 min de paseo o bici muy tranquila en Z1 (≤ ${z1.hrMax} lpm) guardando energía total para el día de carrera.`,
      cooldown: `Preparar dorsal, zapatillas y desayuno.`,
    });
  }
  sessions.push(raceSession);
  return sessions;
}

/**
 * Genera el plan completo de semanas adaptándose a fecha, distancia y días/semana.
 */
export function generateTrainingPlan(rawConfig = DEFAULT_CONFIG) {
  const config = { ...DEFAULT_CONFIG, ...rawConfig };
  const distanceKm = Math.max(2, Math.min(60, Number(config.distanceKm) || 10));
  const daysPerWeek = Math.max(2, Math.min(5, Math.round(Number(config.daysPerWeek) || 3)));
  const maxHr = Math.max(140, Math.min(225, Math.round(Number(config.maxHr) || 195)));
  const targetTimeSec = parseDurationToSeconds(config.targetTime) || Math.round(distanceKm * 330);

  config.distanceKm = distanceKm;
  config.daysPerWeek = daysPerWeek;
  config.maxHr = maxHr;

  const zonesMeta = computeZones(distanceKm, targetTimeSec, maxHr);

  const today = new Date();
  const rawStart = parseIsoDate(config.startDate) || today;
  let startMonday = getMondayOfWeek(rawStart);
  const raceDateObj = parseIsoDate(config.raceDate) || addDays(startMonday, 12 * 7 - 1);
  const raceWeekMonday = getMondayOfWeek(raceDateObj);

  const diffDays = Math.round((raceWeekMonday.getTime() - startMonday.getTime()) / 86400000);
  const rawWeeks = Math.floor(diffDays / 7) + 1;

  let totalWeeks = rawWeeks;
  let durationNote = '';
  if (rawWeeks < 4) {
    totalWeeks = 4;
    startMonday = addDays(raceWeekMonday, -(totalWeeks - 1) * 7);
    durationNote = `Faltan menos de 4 semanas (${Math.max(1, rawWeeks)} sem.): se ha ajustado un bloque mínimo de 4 semanas terminando en la semana de tu carrera.`;
  } else if (rawWeeks > 24) {
    totalWeeks = 24;
    startMonday = addDays(raceWeekMonday, -(totalWeeks - 1) * 7);
    durationNote = `Faltan ${rawWeeks} semanas para la prueba: se muestran las últimas 24 semanas específicas hasta el día de la carrera.`;
  }

  // Distribución proporcional de las 4 fases
  const p1End = Math.max(1, Math.round(totalWeeks * 0.28));
  const p2End = Math.max(p1End + 1, Math.round(totalWeeks * 0.62));
  const p3End = Math.max(p2End + 1, totalWeeks - Math.min(2, Math.max(1, Math.round(totalWeeks * 0.12))));

  const phaseLabels = {
    1: `Fase 1 · Base Aeróbica (Sem 1–${p1End})`,
    2: `Fase 2 · Fondo y Construcción (Sem ${p1End + 1}–${p2End})`,
    3: `Fase 3 · Pico Específico (Sem ${p2End + 1}–${p3End})`,
    4: totalWeeks - p3End > 1 ? `Fase 4 · Tapering y Carrera (Sem ${p3End + 1}–${totalWeeks})` : `Fase 4 · Semana de Carrera (Sem ${totalWeeks})`,
  };

  const weeks = [];
  for (let i = 0; i < totalWeeks; i += 1) {
    const weekNum = i + 1;
    const mon = addDays(startMonday, i * 7);
    const sun = addDays(mon, 6);
    const dates = formatWeekRange(mon, sun);

    let phase = 4;
    if (weekNum <= p1End) phase = 1;
    else if (weekNum <= p2End) phase = 2;
    else if (weekNum <= p3End) phase = 3;

    const isRaceWeek = weekNum === totalWeeks;
    const isCutback = !isRaceWeek && totalWeeks >= 8 && weekNum < totalWeeks - 1 && (weekNum === p1End || weekNum === p2End);

    let title = '';
    let focus = '';
    let badge = '';

    if (isRaceWeek) {
      title = `SEMANA DE CARRERA · ${config.raceName}`;
      focus = `Llegar con piernas ligeras al ${formatShortDateEs(config.raceDate)} y ejecutar la estrategia en negativo.`;
      badge = `${formatShortDateEs(config.raceDate)}`;
    } else if (weekNum === 1) {
      title = 'Arranque del Ciclo · Toma de contacto';
      focus = 'Fijar sensaciones cómodas en Z2 y controlar los primeros bloques de umbral sin prisas.';
      badge = 'Inicio Plan';
    } else if (isCutback) {
      title = `Descarga y Asimilación (Fin de Fase ${phase})`;
      focus = 'Recortar ligeramente la carga para absorber semanas anteriores y evitar sobrecargas.';
      badge = 'Descarga';
    } else if (phase === 1) {
      title = `Base Aeróbica y Umbral · Semana ${weekNum}`;
      focus = 'Construir resistencia sin impacto excesivo combinando Z2 y calidad controlada.';
    } else if (phase === 2) {
      title = `Construcción Específica ${distanceKm}K · Semana ${weekNum}`;
      focus = 'Ampliar minutos útiles en Z3–Z4 y progresar la tirada larga aeróbica.';
    } else if (phase === 3) {
      title = weekNum === p3End ? 'Último Empujón Específico · Semana Pico' : `Pico Específico ${distanceKm}K · Semana ${weekNum}`;
      focus = 'Afianzar el ritmo objetivo de competición sobre volumen acumulado.';
      if (weekNum === p3End) badge = 'Pico de forma';
    } else {
      title = 'Tapering · Bajar volumen y guardar chispa';
      focus = 'Eliminar fatiga acumulada manteniendo tono muscular vivo para la carrera.';
      badge = 'Tapering';
    }

    let sessions = [];
    if (isRaceWeek) {
      sessions = buildRaceWeekSessions(config, zonesMeta);
    } else {
      const s1 = buildQualitySession(i, totalWeeks, phase, isCutback, config, zonesMeta);
      if (daysPerWeek === 2) {
        const s2 = buildLongRunSession('d2', i, totalWeeks, phase, isCutback, config, zonesMeta);
        sessions = [s1, s2];
      } else if (daysPerWeek === 3) {
        const s2 = buildSupportSession('d2', phase >= 2 && i % 2 === 1 ? 'specific' : 'easy', isCutback, config, zonesMeta, i);
        const s3 = buildLongRunSession('d3', i, totalWeeks, phase, isCutback, config, zonesMeta);
        sessions = [s1, s2, s3];
      } else if (daysPerWeek === 4) {
        const s2 = buildSupportSession('d2', 'easy', isCutback, config, zonesMeta, i);
        const s3 = buildSupportSession('d3', 'specific', isCutback, config, zonesMeta, i);
        const s4 = buildLongRunSession('d4', i, totalWeeks, phase, isCutback, config, zonesMeta);
        sessions = [s1, s2, s3, s4];
      } else {
        const s2 = buildSupportSession('d2', 'recovery', isCutback, config, zonesMeta, i);
        const s3 = buildSupportSession('d3', 'specific', isCutback, config, zonesMeta, i);
        const s4 = buildSupportSession('d4', 'easy', isCutback, config, zonesMeta, i);
        const s5 = buildLongRunSession('d5', i, totalWeeks, phase, isCutback, config, zonesMeta);
        sessions = [s1, s2, s3, s4, s5];
      }
    }

    weeks.push({
      week: weekNum,
      phase,
      dates,
      title,
      badge,
      highlight: weekNum === 1 || isRaceWeek,
      spacingRule: isRaceWeek ? 'Activación al inicio de semana y descanso previo al día D' : getSpacingRule(daysPerWeek),
      focus,
      sessions,
    });
  }

  return {
    config,
    zonesMeta,
    phaseLabels,
    totalWeeks,
    totalSessions: weeks.reduce((acc, w) => acc + w.sessions.length, 0),
    durationNote,
    weeks,
  };
}

/**
 * Calcula los pasos parciales para cualquier distancia y tiempo objetivo.
 */
export function computeSplitsCheckpoints(distanceKm, targetTimeSec, pacingMode = 'negative', zonesMeta = null) {
  const dist = Math.max(1, Number(distanceKm) || 10);
  const totalSec = Math.max(180, Number(targetTimeSec) || dist * 330);
  const avgPace = totalSec / dist;
  const z3 = zonesMeta?.zones?.[2];
  const z4 = zonesMeta?.zones?.[3];
  const z5 = zonesMeta?.zones?.[4];
  const z3Range = z3 ? `${z3.hrMin}–${z3.hrMax} lpm` : 'Z3';
  const z4Range = z4 ? `${z4.hrMin}–${z4.hrMax} lpm` : 'Z4';
  const z5Range = z5 ? `${z4?.hrMin || ''}-${z5.hrMax} lpm` : 'Z4–Z5';

  // Estrategia en negativo: -6s / +6s en distancias >= 8 km; -4s / +4s en 5K
  const delta = dist >= 8 ? 6 : 4;
  const pace1 = pacingMode === 'negative' ? avgPace + delta : avgPace;
  const pace2 = avgPace;
  const pace3 = pacingMode === 'negative' ? Math.max(150, avgPace - delta) : avgPace;

  let splitMarks = [];
  if (Math.abs(dist - 5) < 0.4) splitMarks = [1.5, 3.5, dist];
  else if (Math.abs(dist - 10) < 0.4) splitMarks = [3, 7, dist];
  else if (Math.abs(dist - 15) < 0.5) splitMarks = [5, 10, dist];
  else if (Math.abs(dist - 21.1) <= 1.2) splitMarks = [5, 10, 15, dist];
  else if (Math.abs(dist - 42.2) <= 1.5) splitMarks = [10, 21.1, 30, dist];
  else splitMarks = [Number((dist / 3).toFixed(1)), Number(((dist * 2) / 3).toFixed(1)), dist];

  let prevKm = 0;
  let cumSec = 0;
  const checkpoints = splitMarks.map((km, idx) => {
    const segKm = km - prevKm;
    const progress = km / dist;
    const segPace = progress <= 0.36 ? pace1 : progress >= 0.99 ? pace3 : idx === splitMarks.length - 1 ? pace3 : pace2;
    cumSec += segKm * segPace;
    prevKm = km;

    const isFirst = idx === 0;
    const isLast = idx === splitMarks.length - 1;
    const label = isLast ? `Km ${km} (META)` : `Km ${km}`;
    const note = isFirst
      ? pacingMode === 'negative'
        ? `Salida contenida guardando fuerzas (♥ ${z3Range} · Z3)`
        : `Ritmo de crucero estable desde salida (♥ ${z3Range} · Z3)`
      : isLast
        ? pacingMode === 'negative'
          ? `Aceleración progresiva en el tramo final (♥ ${z5Range} · Z4–Z5)`
          : `Sostener el ritmo constante hasta meta (♥ ${z5Range} · Z4–Z5)`
        : `Consolidando ritmo objetivo en tramo intermedio (♥ ${z4Range} · Z3–Z4)`;

    return {
      label,
      pace: segPace,
      cumSec: isLast ? totalSec : cumSec,
      note,
    };
  });

  return {
    avgPace,
    pace1,
    pace3,
    firstMarkKm: splitMarks[0],
    firstMarkCumSec: checkpoints[0]?.cumSec || 0,
    lastSegKm: Number((dist - splitMarks[splitMarks.length - 2]).toFixed(1)),
    lastSegSec: (dist - splitMarks[splitMarks.length - 2]) * pace3,
    checkpoints,
  };
}
