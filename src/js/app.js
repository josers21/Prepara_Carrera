import { searchRaces } from './races-catalog.js';
import {
  DEFAULT_CONFIG,
  generateTrainingPlan,
  computeSplitsCheckpoints,
  formatShortDateEs,
} from './plan-generator.js';
import {
  parseGpxFile,
  formatPace,
  formatDuration,
  parseDurationToSeconds,
  parsePaceToSeconds,
} from './gpx-parser.js';
import {
  isFirebaseConfigured,
  initFirebase,
  subscribeAuthState,
  signInWithGoogle,
  signInWithEmail,
  registerWithEmail,
  signOutUser,
  savePlanConfigToCloud,
  saveWorkoutToCloud,
  deleteWorkoutFromCloud,
  subscribePlannerFromCloud,
  syncLocalPlannerToCloud,
} from './firebase-config.js';

const STATE_STORAGE_KEY = 'prepara_carrera_v1';
const THEME_STORAGE_KEY = 'prepara_carrera_theme';
const STYLE_STORAGE_KEY = 'prepara_carrera_style';

let appState = loadInitialState();
let raceConfig = appState.config;
let workoutsMap = appState.workouts;
let generatedPlan = generateTrainingPlan(raceConfig);

let currentPhaseFilter = 'all';
let currentStatusFilter = 'all';
let currentChartFilter = 'all';
let searchQuery = '';
let calcPacingMode = 'negative';
let calcTargetTime = raceConfig.targetTime || '00:52:00';
let raceCatalogDistFilter = 'all';
let raceCatalogQuery = '';

let activeSessionId = null;
let currentGpxSource = null;
let currentUser = null;
let unsubscribeCloud = null;
let authTabMode = 'login';
let deferredInstallPrompt = null;
let toastTimer = null;
let lastFocusedElement = null;

function loadInitialState() {
  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          config: { ...DEFAULT_CONFIG, ...(parsed.config || {}) },
          workouts: parsed.workouts && typeof parsed.workouts === 'object' ? parsed.workouts : {},
        };
      }
    }
  } catch {
    // Ignorar storage corrupto
  }
  return { config: { ...DEFAULT_CONFIG }, workouts: {} };
}

function persistLocalState() {
  localStorage.setItem(
    STATE_STORAGE_KEY,
    JSON.stringify({ config: raceConfig, workouts: workoutsMap })
  );
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2500);
}

function getSessionMeta(sessionId) {
  const match = /^w(\d+)_(d[1-5])$/.exec(sessionId);
  if (!match) return null;
  const weekNum = Number(match[1]);
  const dayKey = match[2];
  const weekObj = generatedPlan.weeks.find((w) => w.week === weekNum);
  if (!weekObj) return null;
  const sessionObj = weekObj.sessions.find((s) => s.dayKey === dayKey);
  if (!sessionObj) return null;
  return { weekObj, dayKey, sessionObj };
}

function rebuildPlanAndSyncUi() {
  generatedPlan = generateTrainingPlan(raceConfig);
  calcTargetTime = raceConfig.targetTime;
  const validPhases = new Set(Object.keys(generatedPlan.phaseLabels));
  if (currentPhaseFilter !== 'all' && !validPhases.has(currentPhaseFilter)) {
    currentPhaseFilter = 'all';
  }
  renderPhaseFilters();
  renderAll();
  renderCalculatorPresets();
  updateCalculator();
}

// ==================== TEMA & ESTILO VISUAL ====================
function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function getPreferredStyle() {
  try {
    const saved = localStorage.getItem(STYLE_STORAGE_KEY);
    if (saved === 'sport' || saved === 'anime') return saved;
  } catch {}
  return 'sport';
}

function syncMetaThemeColor(theme, style) {
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (!metaTheme) return;
  const color = style === 'anime'
    ? (theme === 'light' ? '#fffcf5' : '#03050a')
    : (theme === 'light' ? '#ffffff' : '#090b10');
  metaTheme.setAttribute('content', color);
}

function applyAppearance(theme, style, persist = false) {
  const resolvedTheme = theme === 'light' ? 'light' : 'dark';
  const resolvedStyle = style === 'anime' ? 'anime' : 'sport';

  document.documentElement.setAttribute('data-theme', resolvedTheme);
  document.documentElement.setAttribute('data-style', resolvedStyle);
  syncMetaThemeColor(resolvedTheme, resolvedStyle);

  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, resolvedTheme);
      localStorage.setItem(STYLE_STORAGE_KEY, resolvedStyle);
    } catch {}
  }

  const toggleBtn = document.getElementById('themeToggleBtn');
  if (toggleBtn) {
    const isLight = resolvedTheme === 'light';
    toggleBtn.setAttribute('aria-label', isLight ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro');
    toggleBtn.setAttribute('aria-pressed', String(isLight));
    toggleBtn.querySelector('.icon-sun')?.classList.toggle('hidden', isLight);
    toggleBtn.querySelector('.icon-moon')?.classList.toggle('hidden', !isLight);
  }

  const styleText = resolvedStyle === 'anime' ? 'Estilo: Anime' : 'Estilo: Deportivo';
  const desktopStyleBtn = document.getElementById('styleToggleBtn');
  const mobileStyleBtn = document.getElementById('inlineStyleBtn');
  if (desktopStyleBtn) {
    desktopStyleBtn.textContent = styleText;
    desktopStyleBtn.setAttribute('aria-pressed', String(resolvedStyle === 'anime'));
  }
  if (mobileStyleBtn) {
    mobileStyleBtn.textContent = styleText;
  }
}

// ==================== SINCRONIZACION HIBRIDA FIREBASE ====================
function updateSyncBadge() {
  const dot = document.getElementById('syncDot');
  const label = document.getElementById('authBtnLabel');
  const mobileDot = document.getElementById('mobileSyncDot');
  const mobileLabel = document.getElementById('mobileAuthLabel');

  let stateClass = 'local';
  let desktopText = isFirebaseConfigured() ? 'Conectar nube' : 'Solo local';
  let mobileText = isFirebaseConfigured() ? 'Nube' : 'Local';

  if (!navigator.onLine) {
    stateClass = 'offline';
    desktopText = currentUser ? 'Sin red (local)' : 'Offline (local)';
    mobileText = 'Offline';
  } else if (currentUser) {
    stateClass = 'online';
    const shortName = currentUser.displayName || currentUser.email?.split('@')[0] || 'Nube';
    desktopText = `Nube · ${shortName}`;
    mobileText = 'Conectado';
  }

  if (dot && label) {
    dot.className = `sync-dot ${stateClass}`;
    label.textContent = desktopText;
  }
  if (mobileDot && mobileLabel) {
    mobileDot.className = `sync-dot ${stateClass}`;
    mobileLabel.textContent = mobileText;
  }
}

function mergeCloudPlanner({ config: cloudConfig, workouts: cloudWorkouts }) {
  let changedConfig = false;
  let changedWorkouts = false;

  if (cloudConfig && typeof cloudConfig === 'object') {
    const cloudTs = Number(cloudConfig.updatedAt || 0);
    const localTs = Number(raceConfig.updatedAt || 0);
    if (cloudTs > localTs) {
      raceConfig = { ...DEFAULT_CONFIG, ...cloudConfig };
      changedConfig = true;
    }
  }

  for (const [sessionId, cloudItem] of Object.entries(cloudWorkouts || {})) {
    const localItem = workoutsMap[sessionId];
    const cloudTs = Number(cloudItem.updatedAt || 0);
    const localTs = Number(localItem?.updatedAt || 0);
    if (!localItem || cloudTs >= localTs) {
      workoutsMap[sessionId] = { ...cloudItem, sessionId, completed: true };
      changedWorkouts = true;
    }
  }

  if (changedConfig || changedWorkouts) {
    persistLocalState();
    if (changedConfig) rebuildPlanAndSyncUi();
    else renderAll();
  }
}

async function handleCloudConnect(user) {
  currentUser = user;
  updateSyncBadge();
  renderAuthModalState();

  if (unsubscribeCloud) {
    unsubscribeCloud();
    unsubscribeCloud = null;
  }
  if (!user) return;

  try {
    await syncLocalPlannerToCloud(user.uid, raceConfig, workoutsMap);
  } catch (err) {
    console.warn('Error al sincronizar estado inicial:', err);
  }

  unsubscribeCloud = subscribePlannerFromCloud(
    user.uid,
    (payload) => mergeCloudPlanner(payload),
    (err) => console.warn('Error en suscripción Firestore:', err)
  );
}

async function saveConfigHybrid(nextConfig) {
  raceConfig = { ...nextConfig, updatedAt: Date.now() };
  persistLocalState();
  rebuildPlanAndSyncUi();

  if (currentUser && navigator.onLine) {
    try {
      await savePlanConfigToCloud(currentUser.uid, raceConfig);
      showToast('Plan generado y sincronizado en la nube');
      return;
    } catch (err) {
      console.warn('Fallo al guardar config en Firestore:', err);
    }
  }
  showToast('Plan generado y guardado localmente');
}

async function saveWorkoutHybrid(sessionId, payload) {
  workoutsMap[sessionId] = payload;
  persistLocalState();
  renderAll();

  if (currentUser && navigator.onLine) {
    try {
      await saveWorkoutToCloud(currentUser.uid, sessionId, payload);
      showToast('Entreno guardado y sincronizado en la nube');
      return;
    } catch (err) {
      console.warn('Fallo al sincronizar entreno:', err);
    }
  }
  showToast('Entreno guardado localmente');
}

async function deleteWorkoutHybrid(sessionId) {
  delete workoutsMap[sessionId];
  persistLocalState();
  renderAll();

  if (currentUser && navigator.onLine) {
    try {
      await deleteWorkoutFromCloud(currentUser.uid, sessionId);
      showToast('Registro eliminado (local y nube)');
      return;
    } catch (err) {
      console.warn('Fallo al borrar entreno en nube:', err);
    }
  }
  showToast('Registro eliminado');
}

// ==================== DASHBOARD & GRAFICAS SVG ====================
function getSortedWorkoutsForMetrics(typeFilter = 'all') {
  return Object.entries(workoutsMap)
    .filter(([, w]) => w && w.completed !== false)
    .map(([sessionId, w]) => {
      const meta = getSessionMeta(sessionId);
      if (!meta) return null;
      const isLong = /Tirada|Progresiva|Simulacro/i.test(meta.sessionObj.type);
      const isQuality = meta.dayKey === 'd1' || /Umbral|Específico|Bloques|Ritmo/i.test(meta.sessionObj.type);
      return {
        sessionId,
        week: meta.weekObj.week,
        dayKey: meta.dayKey,
        isLong,
        isQuality,
        ...w,
      };
    })
    .filter(Boolean)
    .filter((w) => {
      if (typeFilter === 'quality') return w.isQuality && !w.isLong;
      if (typeFilter === 'long') return w.isLong;
      return true;
    })
    .sort((a, b) => (a.week !== b.week ? a.week - b.week : a.dayKey.localeCompare(b.dayKey)));
}

function updateHeaderAndContext() {
  const { config, zonesMeta, totalWeeks, durationNote } = generatedPlan;
  document.title = `${config.raceName} · Prepara Carrera (PWA)`;
  document.getElementById('brandTitle').textContent = config.raceName;
  document.getElementById('brandSubtitle').textContent =
    `${config.daysPerWeek} días/sem · ${formatShortDateEs(config.raceDate)} · Obj. ${config.targetTime} (${zonesMeta.racePaceFormatted}/km)`;

  document.getElementById('raceContextMeta').textContent =
    `${config.raceName} · ${config.distanceKm} km · ${formatShortDateEs(config.raceDate)} · ${totalWeeks} sem (${config.daysPerWeek} d/sem)`;

  const noteEl = document.getElementById('raceDurationNote');
  if (durationNote) {
    noteEl.textContent = durationNote;
    noteEl.classList.remove('hidden');
  } else {
    noteEl.textContent = '';
    noteEl.classList.add('hidden');
  }

  document.getElementById('zonesSectionTitle').textContent =
    `Tus 5 Zonas de Ritmo y Pulso (FC máx. ${zonesMeta.maxHr} lpm)`;
  document.getElementById('planSectionTitle').textContent =
    `Planificación de ${totalWeeks} Semanas (${config.daysPerWeek} días/sem)`;
  document.getElementById('calcSectionTitle').textContent =
    `Calculadora de Parciales (${config.distanceKm} km)`;
  document.getElementById('footerSummary').textContent =
    `${config.raceName} · ${totalWeeks} semanas · ${config.daysPerWeek} días/semana`;
}

function updateDashboard() {
  updateHeaderAndContext();

  const totalSessions = generatedPlan.totalSessions;
  const allWorkouts = getSortedWorkoutsForMetrics('all');
  const doneCount = allWorkouts.length;
  const pct = totalSessions > 0 ? Math.min(100, Math.round((doneCount / totalSessions) * 100)) : 0;

  document.getElementById('progressText').textContent = `${doneCount} / ${totalSessions} (${pct}%)`;
  document.getElementById('progressBar').style.width = `${pct}%`;
  const mobilePill = document.getElementById('mobileProgressPill');
  if (mobilePill) mobilePill.textContent = `${pct}%`;

  document.getElementById('kpiPlanLabel').textContent = `Plan ${generatedPlan.totalWeeks} semanas`;
  document.getElementById('kpiPct').textContent = `${pct}%`;
  document.getElementById('kpiSessions').textContent = `${doneCount} / ${totalSessions} sesiones`;
  document.getElementById('kpiPctBar').style.width = `${pct}%`;

  const withDist = allWorkouts.filter((w) => Number(w.distanceKm) > 0);
  const totalKm = withDist.reduce((acc, w) => acc + Number(w.distanceKm), 0);
  const avgKm = withDist.length > 0 ? totalKm / withDist.length : 0;
  document.getElementById('kpiTotalKm').textContent = `${totalKm.toFixed(1)} km`;
  document.getElementById('kpiAvgKm').textContent =
    withDist.length > 0 ? `Media ${avgKm.toFixed(1)} km` : 'Media -- km';

  const withPace = allWorkouts.filter((w) => Number(w.avgPaceSecPerKm) > 0);
  let avgPaceSec = 0;
  if (withPace.length > 0) {
    const withDurAndDist = withPace.filter((w) => Number(w.durationSec) > 0 && Number(w.distanceKm) > 0);
    if (withDurAndDist.length > 0) {
      const sumDur = withDurAndDist.reduce((s, w) => s + Number(w.durationSec), 0);
      const sumDist = withDurAndDist.reduce((s, w) => s + Number(w.distanceKm), 0);
      avgPaceSec = Math.round(sumDur / sumDist);
    } else {
      avgPaceSec = Math.round(withPace.reduce((s, w) => s + Number(w.avgPaceSecPerKm), 0) / withPace.length);
    }
  }
  document.getElementById('kpiAvgPace').textContent = avgPaceSec > 0 ? `${formatPace(avgPaceSec)} /km` : '--:--';
  document.getElementById('kpiGoalPace').textContent = `${generatedPlan.zonesMeta.racePaceFormatted}/km`;

  const withHr = allWorkouts.filter((w) => Number(w.avgHr) > 0);
  const avgHr = withHr.length > 0 ? Math.round(withHr.reduce((s, w) => s + Number(w.avgHr), 0) / withHr.length) : null;
  const withRpe = allWorkouts.filter((w) => Number(w.rpe) > 0);
  const avgRpe = withRpe.length > 0 ? (withRpe.reduce((s, w) => s + Number(w.rpe), 0) / withRpe.length).toFixed(1) : '--';

  document.getElementById('kpiAvgHr').textContent = avgHr ? `${avgHr} lpm` : '-- lpm';
  document.getElementById('kpiAvgRpe').textContent = `RPE ${avgRpe} / 10`;

  document.getElementById('kpiGoalTime').textContent = raceConfig.targetTime;
  document.getElementById('kpiGoalDate').textContent = formatShortDateEs(raceConfig.raceDate);

  renderEvolutionChart();
  renderWeeklyVolumeChart();
}

function getThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  return {
    pace: styles.getPropertyValue('--chart-pace').trim() || '#38bdf8',
    hr: styles.getPropertyValue('--chart-hr').trim() || '#fb7185',
    target: styles.getPropertyValue('--chart-target').trim() || '#a3e635',
    grid: styles.getPropertyValue('--chart-grid').trim() || 'rgba(148,163,184,0.15)',
    axis: styles.getPropertyValue('--chart-axis').trim() || '#94a3b8',
    dotStroke: styles.getPropertyValue('--chart-dot-stroke').trim() || '#090b10',
    accent: styles.getPropertyValue('--accent').trim() || '#38bdf8',
    success: styles.getPropertyValue('--success').trim() || '#4ade80',
    surface3: styles.getPropertyValue('--surface-3').trim() || '#1e2638',
  };
}

function renderEvolutionChart() {
  const container = document.getElementById('evolutionChartContainer');
  const tooltip = document.getElementById('chartTooltip');
  if (!container) return;
  if (tooltip) tooltip.classList.add('hidden');

  const colors = getThemeColors();
  const points = getSortedWorkoutsForMetrics(currentChartFilter).filter(
    (w) => Number(w.avgPaceSecPerKm) > 0 || Number(w.avgHr) > 0
  );

  if (points.length === 0) {
    container.innerHTML = `<div class="chart-empty">Sin sesiones con ritmo o pulso todavía. Registra un entreno o importa un <code class="mono">.gpx</code> para ver la evolución.</div>`;
    return;
  }

  const width = 760;
  const height = 250;
  const pad = { top: 20, right: 52, bottom: 34, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const paceVals = points.map((p) => Number(p.avgPaceSecPerKm)).filter((v) => v > 0);
  const hrVals = points.map((p) => Number(p.avgHr)).filter((v) => v > 0);

  const rawMinPace = paceVals.length ? Math.min(...paceVals) : 280;
  const rawMaxPace = paceVals.length ? Math.max(...paceVals) : 420;
  const minPace = Math.max(180, Math.floor((rawMinPace - 15) / 10) * 10);
  const maxPace = Math.min(600, Math.ceil((rawMaxPace + 15) / 10) * 10);

  const rawMinHr = hrVals.length ? Math.min(...hrVals) : 135;
  const rawMaxHr = hrVals.length ? Math.max(...hrVals) : 185;
  const minHr = Math.max(100, Math.floor((rawMinHr - 8) / 5) * 5);
  const maxHr = Math.min(220, Math.ceil((rawMaxHr + 8) / 5) * 5);

  const xForIndex = (i) => (points.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (points.length - 1)) * plotW);
  const yForPace = (sec) => (maxPace === minPace ? pad.top + plotH / 2 : pad.top + ((sec - minPace) / (maxPace - minPace)) * plotH);
  const yForHr = (hr) => (maxHr === minHr ? pad.top + plotH / 2 : pad.top + plotH - ((hr - minHr) / (maxHr - minHr)) * plotH);

  const gridLinesSvg = [0, 0.33, 0.66, 1]
    .map((t) => {
      const y = pad.top + t * plotH;
      const paceTick = minPace + t * (maxPace - minPace);
      const hrTick = maxHr - t * (maxHr - minHr);
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-dasharray="4 4" stroke-width="1" />
        <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="${colors.pace}" font-size="11" font-family="JetBrains Mono, monospace">${formatPace(paceTick)}</text>
        <text x="${width - pad.right + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" fill="${colors.hr}" font-size="11" font-family="JetBrains Mono, monospace">${Math.round(hrTick)}</text>
      `;
    })
    .join('');

  const targetPaceSec = generatedPlan.zonesMeta.racePaceSec;
  let targetPaceLine = '';
  if (targetPaceSec >= minPace && targetPaceSec <= maxPace) {
    const ty = yForPace(targetPaceSec);
    targetPaceLine = `
      <line x1="${pad.left}" y1="${ty.toFixed(1)}" x2="${width - pad.right}" y2="${ty.toFixed(1)}" stroke="${colors.target}" stroke-opacity="0.65" stroke-dasharray="6 4" stroke-width="1.5" />
      <text x="${pad.left + 6}" y="${(ty - 5).toFixed(1)}" fill="${colors.target}" font-size="10.5" font-weight="700" font-family="JetBrains Mono, monospace">Obj (${formatPace(targetPaceSec)}/km)</text>
    `;
  }

  const paceCoords = points.map((p, i) => (Number(p.avgPaceSecPerKm) > 0 ? { x: xForIndex(i), y: yForPace(Number(p.avgPaceSecPerKm)) } : null)).filter(Boolean);
  const hrCoords = points.map((p, i) => (Number(p.avgHr) > 0 ? { x: xForIndex(i), y: yForHr(Number(p.avgHr)) } : null)).filter(Boolean);

  const pacePath = paceCoords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const hrPath = hrCoords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');

  const stepX = Math.max(1, Math.ceil(points.length / 9));
  const xLabelsSvg = points
    .map((p, i) => (i % stepX === 0 || i === points.length - 1
      ? `<text x="${xForIndex(i).toFixed(1)}" y="${height - 10}" text-anchor="middle" fill="${colors.axis}" font-size="11" font-family="JetBrains Mono, monospace">S${p.week}·${p.dayKey.slice(1)}</text>`
      : ''))
    .join('');

  const paceDotsSvg = paceCoords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="5" fill="${colors.pace}" stroke="${colors.dotStroke}" stroke-width="2" />`).join('');
  const hrDotsSvg = hrCoords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="5" fill="${colors.hr}" stroke="${colors.dotStroke}" stroke-width="2" />`).join('');
  const hitTargetsSvg = points.map((_, i) => `<rect class="chart-hit-target" data-idx="${i}" x="${(xForIndex(i) - 14).toFixed(1)}" y="${pad.top}" width="28" height="${plotH}" fill="transparent" style="cursor:pointer;" />`).join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="Evolución Ritmo Medio vs Pulso Medio">
      ${gridLinesSvg}
      ${targetPaceLine}
      ${pacePath ? `<path d="${pacePath}" fill="none" stroke="${colors.pace}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${hrPath ? `<path d="${hrPath}" fill="none" stroke="${colors.hr}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${paceDotsSvg}
      ${hrDotsSvg}
      ${xLabelsSvg}
      ${hitTargetsSvg}
    </svg>
  `;

  container.querySelectorAll('.chart-hit-target').forEach((rect) => {
    const showForIdx = () => {
      const idx = Number(rect.getAttribute('data-idx'));
      const item = points[idx];
      if (!item || !tooltip) return;
      tooltip.innerHTML = `
        <div class="tooltip-title">Sem ${item.week} (Día ${item.dayKey.slice(1)})</div>
        <div class="tooltip-meta">${escapeHtml(item.date || '')} · ${item.distanceKm ? `${Number(item.distanceKm).toFixed(2)} km` : '--'}</div>
        <div class="mono tooltip-pace">Ritmo: <strong>${item.avgPaceSecPerKm ? `${formatPace(item.avgPaceSecPerKm)} /km` : '--'}</strong></div>
        <div class="mono tooltip-hr">Pulso: <strong>${item.avgHr ? `${item.avgHr} lpm` : '--'}</strong></div>
      `;
      const leftPx = (xForIndex(idx) / width) * container.getBoundingClientRect().width;
      tooltip.style.left = `${Math.max(90, Math.min(container.getBoundingClientRect().width - 90, leftPx))}px`;
      tooltip.style.top = '18px';
      tooltip.classList.remove('hidden');
    };
    rect.addEventListener('mouseenter', showForIdx);
    rect.addEventListener('click', showForIdx);
  });

  container.addEventListener('mouseleave', () => tooltip?.classList.add('hidden'));
}

function renderWeeklyVolumeChart() {
  const container = document.getElementById('weeklyVolumeChartContainer');
  const tooltip = document.getElementById('weeklyVolumeTooltip');
  const summaryEl = document.getElementById('weeklyVolumeSummary');
  if (!container) return;
  if (tooltip) tooltip.classList.add('hidden');

  const colors = getThemeColors();
  const weeklyData = generatedPlan.weeks.map((w) => {
    let km = 0;
    let done = 0;
    for (const s of w.sessions) {
      const rec = workoutsMap[`w${w.week}_${s.dayKey}`];
      if (rec && rec.completed !== false) {
        done += 1;
        if (Number(rec.distanceKm) > 0) km += Number(rec.distanceKm);
      }
    }
    return { week: w.week, dates: w.dates, km: Number(km.toFixed(2)), sessionsDone: done, totalSessions: w.sessions.length };
  });

  const maxKm = Math.max(...weeklyData.map((d) => d.km), 0);
  const peakWeek = maxKm > 0 ? weeklyData.find((d) => d.km === maxKm) : null;

  if (summaryEl) {
    summaryEl.textContent = peakWeek ? `Pico: ${peakWeek.km.toFixed(1)} km (Sem ${peakWeek.week})` : '0.0 km registrados';
  }

  if (maxKm === 0) {
    container.innerHTML = `<div class="chart-empty">Sin kilómetros registrados todavía. El volumen de tus ${generatedPlan.totalWeeks} semanas aparecerá aquí al guardar entrenos.</div>`;
    return;
  }

  const width = 760;
  const height = 180;
  const pad = { top: 16, right: 16, bottom: 28, left: 42 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const yCeiling = Math.max(10, Math.ceil((maxKm * 1.15) / 5) * 5);

  const gridSvg = [0, 0.5, 1]
    .map((t) => {
      const y = pad.top + (1 - t) * plotH;
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-dasharray="4 4" stroke-width="1" />
        <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="${colors.axis}" font-size="11" font-family="JetBrains Mono, monospace">${Math.round(t * yCeiling)}</text>
      `;
    })
    .join('');

  const slotW = plotW / weeklyData.length;
  const barW = Math.max(10, Math.min(28, slotW - 8));
  const stepLbl = Math.max(1, Math.ceil(weeklyData.length / 8));

  const barsSvg = weeklyData
    .map((d, i) => {
      const cx = pad.left + i * slotW + slotW / 2;
      const barH = d.km > 0 ? Math.max(4, (d.km / yCeiling) * plotH) : 4;
      const y = pad.top + plotH - barH;
      const fill = d.km === 0 ? colors.surface3 : d.km === maxKm ? colors.success : colors.accent;
      const showLbl = d.week === 1 || d.week === weeklyData.length || d.week % stepLbl === 0;
      const labelSvg = showLbl ? `<text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="${colors.axis}" font-size="11" font-family="JetBrains Mono, monospace">S${d.week}</text>` : '';
      return `<rect class="volume-bar" data-widx="${i}" x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${fill}" />${labelSvg}`;
    })
    .join('');

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="Volumen semanal en kilómetros">${gridSvg}${barsSvg}</svg>`;

  container.querySelectorAll('.volume-bar').forEach((bar) => {
    const showForWeek = () => {
      const idx = Number(bar.getAttribute('data-widx'));
      const item = weeklyData[idx];
      if (!item || !tooltip) return;
      tooltip.innerHTML = `
        <div class="tooltip-title">Semana ${item.week}</div>
        <div class="tooltip-meta">${escapeHtml(item.dates)}</div>
        <div class="mono accent-text">Volumen: <strong>${item.km.toFixed(2)} km</strong></div>
        <div class="muted-copy">Sesiones: ${item.sessionsDone} / ${item.totalSessions}</div>
      `;
      const cx = pad.left + idx * slotW + slotW / 2;
      const leftPx = (cx / width) * container.getBoundingClientRect().width;
      tooltip.style.left = `${Math.max(88, Math.min(container.getBoundingClientRect().width - 88, leftPx))}px`;
      tooltip.style.top = '12px';
      tooltip.classList.remove('hidden');
    };
    bar.addEventListener('mouseenter', showForWeek);
    bar.addEventListener('click', showForWeek);
  });

  container.addEventListener('mouseleave', () => tooltip?.classList.add('hidden'));
}

// ==================== RESUMEN, ZONAS Y PLAN ====================
function renderSummaryAndZones() {
  const { config, zonesMeta, totalWeeks, totalSessions } = generatedPlan;
  const summaryEl = document.getElementById('summaryGrid');
  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="summary-card summary-card--goal">
        <div>
          <div class="row-between">
            <span class="kpi-label accent-text">Objetivo de Carrera</span>
            <span class="badge-pill badge-cyan">${escapeHtml(formatShortDateEs(config.raceDate))}</span>
          </div>
          <div class="summary-big-num mono">${escapeHtml(config.targetTime)}</div>
          <p class="accent-text" style="margin: var(--space-1) 0 0;">Ritmo medio objetivo: ${zonesMeta.racePaceFormatted} min/km (${config.distanceKm} km)</p>
        </div>
        <div class="summary-meta-list">
          <div class="summary-meta-row"><span>Prueba:</span><span class="primary-strong">${escapeHtml(config.raceName)}</span></div>
          <div class="summary-meta-row"><span>Duración del ciclo:</span><span class="mono primary-strong">${totalWeeks} semanas · ${totalSessions} sesiones</span></div>
        </div>
      </div>

      <div class="summary-card">
        <div>
          <div class="row-between">
            <span class="kpi-label">Disponibilidad y Enfoque</span>
            <span class="badge-pill badge-emerald">${config.daysPerWeek} días / semana</span>
          </div>
          <div class="summary-big-num" style="font-size: var(--text-xl);">${config.approach === 'balanced' ? 'Equilibrado (Z3 + Base Z2)' : 'Método Noruego (Umbral Z4 + Z2)'}</div>
          <p class="muted-copy" style="margin-top: var(--space-2);">
            Inicio del ciclo: <strong>${escapeHtml(formatShortDateEs(config.startDate))}</strong> · Ritmo umbral estimado: <strong class="mono">${formatPace(zonesMeta.ltPaceSec)}/km</strong>
          </p>
        </div>
        <div class="summary-meta-list">
          <div class="summary-meta-row"><span>Regla de reparto:</span><span class="primary-strong">${escapeHtml(generatedPlan.weeks[0]?.spacingRule || '')}</span></div>
        </div>
      </div>
    `;
  }

  const zonesEl = document.getElementById('zonesGrid');
  if (zonesEl) {
    zonesEl.innerHTML = zonesMeta.zones
      .map(
        (z) => `
      <div class="zone-card zone-card--${z.key}">
        <div class="row-between">
          <span class="kpi-label">${escapeHtml(z.badgeText)}</span>
          <span class="zone-dot" style="background: var(--${z.key}-color);"></span>
        </div>
        <div class="zone-pace mono">${escapeHtml(z.paceLabel)}</div>
        <div class="muted-copy">min/km</div>
        <div class="zone-hr-pill mono badge-${z.colorClass}">${escapeHtml(z.hrLabel)}</div>
        <p class="body-copy">${escapeHtml(z.shortDesc)}</p>
      </div>
    `
      )
      .join('');
  }
}

function renderPhaseFilters() {
  const container = document.getElementById('phaseFilterGroup');
  if (!container) return;
  const { totalWeeks, phaseLabels } = generatedPlan;
  const buttons = [
    `<button type="button" data-phase="all" class="filter-btn ${currentPhaseFilter === 'all' ? 'active' : ''}" aria-pressed="${currentPhaseFilter === 'all'}">Todas (${totalWeeks})</button>`,
    ...Object.entries(phaseLabels).map(
      ([phaseNum, label]) =>
        `<button type="button" data-phase="${phaseNum}" class="filter-btn ${currentPhaseFilter === phaseNum ? 'active' : ''}" aria-pressed="${currentPhaseFilter === phaseNum}">${escapeHtml(label)}</button>`
    ),
  ];
  container.innerHTML = buttons.join('');
}

function getZoneBadgeClass(color) {
  const map = { sky: 'badge-sky', emerald: 'badge-emerald', amber: 'badge-amber', rose: 'badge-rose' };
  return map[color] || 'badge-sky';
}

function parseTargetHrRule(session) {
  const text = `${session.main || ''} ${session.zone || ''}`;
  const rangeMatch = text.match(/(\d{3})\s*[–-]\s*(\d{3})\s*lpm/i);
  if (rangeMatch) {
    return { min: Number(rangeMatch[1]), max: Number(rangeMatch[2]), isIntervals: /\d+\s*x\s*\d+/i.test(session.type || '') };
  }
  const capMatch = text.match(/[≤<]\s*(\d{3})\s*lpm/i);
  if (capMatch) return { min: null, max: Number(capMatch[1]), isIntervals: false };

  const z = generatedPlan.zonesMeta.zones;
  const zoneStr = session.zone || '';
  if (zoneStr.includes('Z1')) return { min: null, max: z[0].hrMax, isIntervals: false };
  if (zoneStr.includes('Z2')) return { min: null, max: z[1].hrMax, isIntervals: false };
  if (zoneStr.includes('Z3')) return { min: z[2].hrMin, max: z[2].hrMax, isIntervals: false };
  if (zoneStr.includes('Z4')) return { min: z[3].hrMin, max: z[3].hrMax, isIntervals: /\d+\s*x\s*\d+/i.test(session.type || '') };
  return null;
}

function parseTargetPaceRange(session) {
  const m = (session.zone || '').match(/(\d+:\d{2})\s*[–-]\s*(\d+:\d{2})/);
  if (!m) return null;
  const minPace = parsePaceToSeconds(m[1]);
  const maxPace = parsePaceToSeconds(m[2]);
  return minPace && maxPace ? { minPace, maxPace } : null;
}

function evaluateZoneCompliance(session, workout) {
  if (!workout) return null;
  const hr = Number(workout.avgHr);
  const hrRule = parseTargetHrRule(session);

  if (Number.isFinite(hr) && hr > 0 && hrRule) {
    if (hrRule.min === null) {
      if (hr <= hrRule.max + 3) return { status: 'ok', label: `Pulso en zona (≤ ${hrRule.max} lpm)` };
      return { status: 'high', label: `Pulso elevado (+${hr - hrRule.max} lpm sobre ${hrRule.max})` };
    }
    const lowTol = hrRule.isIntervals ? 18 : 4;
    if (hr > hrRule.max + 3) return { status: 'high', label: `Por encima de zona (+${hr - hrRule.max} lpm)` };
    if (hr < hrRule.min - lowTol) return { status: 'low', label: `Pulso conservador (${hr} lpm)` };
    return { status: 'ok', label: 'En zona objetivo' };
  }

  const paceSec = Number(workout.avgPaceSecPerKm);
  const paceRange = parseTargetPaceRange(session);
  if (Number.isFinite(paceSec) && paceSec > 0 && paceRange) {
    if (paceSec < paceRange.minPace - 5) return { status: 'high', label: 'Ritmo más vivo del objetivo' };
    if (paceSec > paceRange.max + 8) return { status: 'low', label: 'Ritmo más suave del objetivo' };
    return { status: 'ok', label: 'Ritmo en zona objetivo' };
  }
  return null;
}

function renderSessionCard(weekNum, session, nextSessionId = null) {
  const sessionId = `w${weekNum}_${session.dayKey}`;
  const workout = workoutsMap[sessionId];
  const isDone = !!(workout && workout.completed !== false);
  const isNext = !isDone && nextSessionId === sessionId;
  const badgeClass = getZoneBadgeClass(session.zoneColor);

  let actualBlockHtml = '';
  if (isDone) {
    const distVal = workout.distanceKm ? `${Number(workout.distanceKm).toFixed(2)} km` : '--';
    const durVal = workout.durationSec ? formatDuration(workout.durationSec) : '--:--';
    const paceVal = workout.avgPaceSecPerKm ? `${formatPace(workout.avgPaceSecPerKm)} /km` : '--:--';
    const hrVal = workout.avgHr ? `${workout.avgHr} lpm` : '--';
    const maxHrVal = workout.maxHr ? ` (máx ${workout.maxHr})` : '';
    const rpeVal = workout.rpe ? `RPE ${workout.rpe}/10` : 'RPE --';
    const sourceBadge = workout.source === 'gpx' ? 'GPX' : 'Manual';
    const compliance = evaluateZoneCompliance(session, workout);

    const complianceHtml = compliance
      ? `<div class="compliance-pill compliance-pill--${compliance.status}"><span>${escapeHtml(compliance.label)}</span></div>`
      : '';

    actualBlockHtml = `
      <div class="session-actual-box">
        <div class="row-between">
          <span class="success-text" style="font-size: var(--text-sm);">Datos reales (${escapeHtml(workout.date || '')})</span>
          <span class="badge-pill badge-slate">${sourceBadge} · ${rpeVal}</span>
        </div>
        ${complianceHtml}
        <div class="session-actual-grid">
          <div class="actual-stat"><span class="actual-stat-label">Distancia</span><span class="actual-stat-val mono">${distVal}</span></div>
          <div class="actual-stat"><span class="actual-stat-label">Tiempo</span><span class="actual-stat-val mono">${durVal}</span></div>
          <div class="actual-stat"><span class="actual-stat-label">Ritmo medio</span><span class="actual-stat-val mono accent-text">${paceVal}</span></div>
          <div class="actual-stat"><span class="actual-stat-label">Pulso medio</span><span class="actual-stat-val mono danger-text">${hrVal}${maxHrVal}</span></div>
        </div>
        ${workout.notes ? `<div class="muted-copy" style="font-style:italic;">“${escapeHtml(workout.notes)}”</div>` : ''}
      </div>
    `;
  }

  const statusBadge = isDone
    ? '<span class="badge-pill badge-emerald">Completada</span>'
    : isNext
      ? '<span class="badge-pill badge-cyan">Siguiente</span>'
      : '<span class="badge-pill badge-slate">Pendiente</span>';

  return `
    <div id="session-${sessionId}" class="session-card ${isDone ? 'completed' : ''} ${isNext ? 'is-next' : ''}">
      <div>
        <div class="session-top-row">
          <span class="badge-pill ${badgeClass}">${escapeHtml(session.zone)}</span>
          ${statusBadge}
        </div>
        <h4 class="session-title">${escapeHtml(session.type)}</h4>
        <div class="session-details">
          <div><strong class="muted-copy">Calentamiento:</strong> ${escapeHtml(session.warmup)}</div>
          <div class="session-main-block">
            <strong class="accent-text" style="display:block; margin-bottom: var(--space-1);">Objetivo Bloque Principal:</strong>
            ${escapeHtml(session.main)}
          </div>
          <div><strong class="muted-copy">Vuelta a la calma:</strong> ${escapeHtml(session.cooldown)}</div>
        </div>
      </div>

      <div style="display:flex; flex-direction:column; gap: var(--space-3);">
        ${actualBlockHtml}
        <div class="session-actions">
          <span class="muted-copy">${isDone ? 'Edita datos o sube otro .gpx' : 'Sube .gpx o registra manual'}</span>
          <button type="button" class="btn btn-sm ${isDone ? 'btn-emerald' : 'btn-primary'}" data-open-workout="${sessionId}">
            ${isDone ? 'Editar entreno' : 'Registrar entreno'}
          </button>
        </div>
      </div>
    </div>
  `;
}

function findNextPendingSession() {
  for (const w of generatedPlan.weeks) {
    for (const sessionObj of w.sessions) {
      const sessionId = `w${w.week}_${sessionObj.dayKey}`;
      const existing = workoutsMap[sessionId];
      if (!existing || existing.completed === false) {
        return { sessionId, weekObj: w, dayKey: sessionObj.dayKey, sessionObj };
      }
    }
  }
  return null;
}

function renderWeeks() {
  const container = document.getElementById('weeksContainer');
  if (!container) return;
  const nextPending = findNextPendingSession();
  const nextSessionId = nextPending ? nextPending.sessionId : null;

  const filtered = generatedPlan.weeks.filter((w) => {
    const matchesPhase = currentPhaseFilter === 'all' || String(w.phase) === currentPhaseFilter;
    if (!matchesPhase) return false;

    const doneCount = w.sessions.filter((s) => !!workoutsMap[`w${w.week}_${s.dayKey}`]).length;
    if (currentStatusFilter === 'completed' && doneCount === 0) return false;
    if (currentStatusFilter === 'pending' && doneCount === w.sessions.length) return false;

    if (!searchQuery) return true;
    const text = `semana ${w.week} ${w.dates} ${w.title} ${w.focus} ${w.sessions.map((s) => `${s.type} ${s.main}`).join(' ')}`.toLowerCase();
    return text.includes(searchQuery.toLowerCase());
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="card" style="text-align:center; color:var(--text-muted); padding:var(--space-8);">No hay semanas que coincidan con los filtros actuales.</div>`;
    return;
  }

  const phasesMap = new Map();
  for (const w of filtered) {
    if (!phasesMap.has(w.phase)) phasesMap.set(w.phase, []);
    phasesMap.get(w.phase).push(w);
  }

  container.innerHTML = Array.from(phasesMap.entries())
    .map(([phaseNum, weeks]) => {
      const allPhaseWeeks = generatedPlan.weeks.filter((w) => w.phase === phaseNum);
      const totalPhaseSessions = allPhaseWeeks.reduce((a, w) => a + w.sessions.length, 0);
      const doneInPhase = allPhaseWeeks.reduce(
        (acc, w) => acc + w.sessions.filter((s) => !!workoutsMap[`w${w.week}_${s.dayKey}`]).length,
        0
      );

      const weeksHtml = weeks
        .map(
          (w) => `
          <article id="week-${w.week}" class="week-card ${w.highlight ? 'week-card--highlight' : ''}">
            <div class="week-header">
              <div>
                <div class="week-meta">
                  <span class="mono accent-text" style="font-weight:700; text-transform:uppercase;">Semana ${w.week}</span>
                  <span class="muted-copy">•</span>
                  <span class="muted-copy">${escapeHtml(w.dates)}</span>
                  ${w.badge ? `<span class="badge-pill badge-cyan">${escapeHtml(w.badge)}</span>` : ''}
                </div>
                <h3 class="section-heading" style="margin-top:var(--space-1);">${escapeHtml(w.title)}</h3>
                <p class="section-subheading">${escapeHtml(w.focus)}</p>
              </div>
              <div class="week-spacing-tag"><span>${escapeHtml(w.spacingRule)}</span></div>
            </div>
            <div class="sessions-grid">
              ${w.sessions.map((s) => renderSessionCard(w.week, s, nextSessionId)).join('')}
            </div>
          </article>
        `
        )
        .join('');

      return `
        <div class="phase-group" data-phase-group="${phaseNum}">
          <div class="phase-sticky-header">
            <h3 class="phase-sticky-title">${escapeHtml(generatedPlan.phaseLabels[phaseNum])}</h3>
            <span class="mono muted-copy">${doneInPhase} / ${totalPhaseSessions} sesiones</span>
          </div>
          ${weeksHtml}
        </div>
      `;
    })
    .join('');
}

function getHeroAnimeDecorHtml() {
  return `
    <svg class="hero-waves-luffy" viewBox="0 0 360 220" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 220 C56 176 98 158 148 164 C194 170 218 134 236 102 C256 66 296 42 332 52 C304 68 294 94 316 112 C336 128 352 118 360 108 L360 220 Z" fill="#1B5FA8" stroke="#14110F" stroke-width="3.5" stroke-linejoin="round"/>
      <path d="M98 220 C138 186 186 182 228 164 C264 148 288 118 326 118 C342 118 352 126 360 134 L360 220 Z" fill="#38BDF8" stroke="#14110F" stroke-width="2.5"/>
      <path d="M148 164 C172 152 198 148 220 120 C244 88 268 42 318 38 C340 36 352 46 346 58 C332 48 310 50 296 66 C282 82 288 102 308 106 C322 108 334 98 344 102 C336 118 316 124 294 114 C272 104 260 124 238 144 C216 164 184 174 148 164 Z" fill="#FFFFFF" stroke="#14110F" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="232" cy="52" r="5" fill="#FFFFFF" stroke="#14110F" stroke-width="2"/>
      <circle cx="256" cy="34" r="3.5" fill="#FFFFFF" stroke="#14110F" stroke-width="1.8"/>
    </svg>
    <svg class="hero-waves-luffy-left" viewBox="0 0 160 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M0 100 L0 48 C18 40 36 46 50 60 C68 78 96 72 118 82 C136 90 148 94 160 100 Z" fill="#1B5FA8" stroke="#14110F" stroke-width="3" stroke-linejoin="round"/>
      <path d="M0 50 C14 34 38 36 52 54 C64 68 82 68 96 76 C76 74 58 68 44 58 C30 48 14 52 0 60 Z" fill="#FFFFFF" stroke="#14110F" stroke-width="2.5" stroke-linejoin="round"/>
    </svg>
    <svg class="hero-art-killua" viewBox="0 0 340 270" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g filter="url(#kanmuru-glow)">
        <polygon points="274,-8 250,42 269,50 222,126 244,134 178,220 202,226 146,278 190,221 168,213 229,129 208,121 253,48 234,40 264,-8" fill="#FFFFFF"/>
        <polygon points="322,14 294,76 318,90 278,168 302,182 254,274 291,179 267,165 304,88 282,74 314,14" fill="#FFFFFF"/>
        <polygon points="229,126 176,112 192,135 144,122 184,140 169,118 221,132" fill="#FFFFFF"/>
        <polygon points="252,48 202,64 214,76 168,94 208,73 196,62 246,52" fill="#FFFFFF"/>
        <polygon points="184,36 198,28 190,41" fill="#FFFFFF"/>
        <polygon points="150,164 166,154 157,169" fill="#FFFFFF"/>
      </g>
    </svg>
    <svg class="hero-art-killua-left" viewBox="0 0 140 110" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g filter="url(#kanmuru-glow)">
        <polygon points="2,112 36,68 20,58 64,18 92,4 69,24 31,61 46,71 10,112" fill="#FFFFFF"/>
        <polygon points="37,68 68,78 52,65" fill="#FFFFFF"/>
      </g>
    </svg>
  `;
}

function renderNextSessionCard() {
  const container = document.getElementById('nextSessionCard');
  if (!container) return;

  const totalSessions = generatedPlan.totalSessions;
  const doneCount = getSortedWorkoutsForMetrics('all').length;
  const pct = totalSessions > 0 ? Math.min(100, Math.round((doneCount / totalSessions) * 100)) : 0;
  const next = findNextPendingSession();
  const decorHtml = getHeroAnimeDecorHtml();
  const sfxHtml = `
    <span class="hero-sfx hero-sfx--luffy" aria-hidden="true">GEAR 2 · DON!!</span>
    <span class="hero-sfx hero-sfx--killua" aria-hidden="true">KANMURU · BZZT!!</span>
  `;

  if (!next) {
    container.innerHTML = `
      ${decorHtml}
      <div class="row-between hoy-top-row">
        <div class="hoy-eyebrow">PLAN COMPLETADO · ${doneCount}/${totalSessions} (${pct}%)</div>
        ${sfxHtml}
      </div>
      <h2 class="hoy-title">Ciclo terminado</h2>
      <p class="hoy-presc">Todas las sesiones de ${escapeHtml(raceConfig.raceName)} están registradas.</p>
      <div class="hoy-actions">
        <button type="button" class="btn btn-primary hoy-cta-primary" data-jump-week="${generatedPlan.totalWeeks}">Ver semana de carrera</button>
      </div>
    `;
    return;
  }

  const badgeClass = getZoneBadgeClass(next.sessionObj.zoneColor);
  container.innerHTML = `
    ${decorHtml}
    <div class="row-between hoy-top-row">
      <span class="hoy-eyebrow">Próximo entreno · Sem ${next.weekObj.week} · ${escapeHtml(next.weekObj.dates)}</span>
      <div class="hoy-top-badges">
        <span class="badge-pill ${badgeClass}">${escapeHtml(next.sessionObj.zone)}</span>
        ${sfxHtml}
      </div>
    </div>
    <h2 class="hoy-title">${escapeHtml(next.sessionObj.type)}</h2>
    <p class="hoy-presc">${escapeHtml(next.sessionObj.main)}</p>
    <div class="muted-copy hoy-spacing">${escapeHtml(next.weekObj.spacingRule)}</div>
    <div class="hoy-actions">
      <button type="button" class="btn btn-primary hoy-cta-primary" data-open-workout="${next.sessionId}">Registrar entreno</button>
      <button type="button" class="btn btn-ghost hoy-cta-secondary" data-jump-week="${next.weekObj.week}">Ver semana ${next.weekObj.week}</button>
    </div>
  `;
}

function renderAll() {
  updateDashboard();
  renderSummaryAndZones();
  renderNextSessionCard();
  renderWeeks();
}

// ==================== CALCULADORA DINAMICA DE PARCIALES ====================
function renderCalculatorPresets() {
  const input = document.getElementById('calcTargetInput');
  const container = document.getElementById('calcQuickButtons');
  if (input) input.value = calcTargetTime;
  if (!container) return;

  const baseSec = parseDurationToSeconds(raceConfig.targetTime) || Math.round(raceConfig.distanceKm * 330);
  const stepSec = raceConfig.distanceKm >= 35 ? 300 : raceConfig.distanceKm >= 18 ? 180 : 90;
  const offsets = [stepSec * 2, stepSec, 0, -stepSec, -stepSec * 2];

  container.innerHTML = offsets
    .map((off) => {
      const sec = Math.max(300, baseSec + off);
      const formatted = formatDuration(sec).padStart(8, '0').length === 8 ? formatDuration(sec) : formatDuration(sec);
      const isBase = off === 0;
      const active = calcTargetTime === formatted;
      return `<button type="button" data-calc-time="${formatted}" class="filter-btn mono ${active ? 'active' : ''}" aria-pressed="${active}">${formatted}${isBase ? ' · Obj' : ''}</button>`;
    })
    .join('');
}

function updateCalculator() {
  const parsedSec = parseDurationToSeconds(calcTargetTime) || parseDurationToSeconds(raceConfig.targetTime) || 3120;
  const res = computeSplitsCheckpoints(raceConfig.distanceKm, parsedSec, calcPacingMode, generatedPlan.zonesMeta);

  document.getElementById('calcTotalTarget').textContent = formatDuration(parsedSec);
  document.getElementById('calcAvgPace').textContent = `${formatPace(res.avgPace)} /km`;
  document.getElementById('calcModeLabel').textContent =
    calcPacingMode === 'negative' ? 'Estrategia: Progresiva en negativo' : 'Estrategia: Ritmo uniforme';

  document.getElementById('calcFirstBlock').textContent = `${formatPace(res.pace1)} /km`;
  document.getElementById('calcFirstSplit').textContent = `Paso Km ${res.firstMarkKm}: ${formatDuration(res.firstMarkCumSec)}`;
  document.getElementById('calcLastBlock').textContent = `${formatPace(res.pace3)} /km`;
  document.getElementById('calcLastSplit').textContent = `Últimos ${res.lastSegKm} km: ${formatDuration(res.lastSegSec)}`;

  document.getElementById('splitsTableBody').innerHTML = res.checkpoints
    .map(
      (cp) => `
      <tr>
        <td class="primary-strong">${escapeHtml(cp.label)}</td>
        <td class="accent-text">${formatPace(cp.pace)} /km</td>
        <td class="success-text" style="font-weight:700;">${formatDuration(cp.cumSec)}</td>
        <td class="muted-copy" style="font-family:var(--font-sans);">${escapeHtml(cp.note)}</td>
      </tr>
    `
    )
    .join('');
}

// ==================== BUSCADOR Y CONFIGURADOR DE CARRERAS ====================
function renderCatalogResults() {
  const listEl = document.getElementById('raceCatalogList');
  const countEl = document.getElementById('raceResultsCount');
  if (!listEl) return;

  const results = searchRaces(raceCatalogQuery, raceCatalogDistFilter);
  if (countEl) countEl.textContent = `${results.length} carreras`;

  if (results.length === 0) {
    listEl.innerHTML = `<div class="muted-copy" style="padding: 8px 4px;">No hay coincidencias en el catálogo. Rellena el nombre, distancia y fecha abajo para crearla personalizada.</div>`;
    return;
  }

  listEl.innerHTML = results
    .map(
      (r) => `
      <button type="button" class="race-option-btn" data-pick-race="${r.id}">
        <div>
          <div class="race-option-name">${escapeHtml(r.name)}</div>
          <div class="race-option-meta">${escapeHtml(r.city)} · ${escapeHtml(r.note)}</div>
        </div>
        <div style="text-align:right; flex-shrink:0;">
          <div class="mono accent-text" style="font-weight:800;">${r.distanceKm} km</div>
          <div class="mono muted-copy">${escapeHtml(formatShortDateEs(r.nextDate))}</div>
        </div>
      </button>
    `
    )
    .join('');
}

function updateSetupPacePreview() {
  const dist = Number(document.getElementById('cfgDistanceKm')?.value);
  const timeSec = parseDurationToSeconds(document.getElementById('cfgTargetTime')?.value);
  const previewEl = document.getElementById('cfgPacePreview');
  if (!previewEl) return;
  previewEl.textContent = dist > 0 && timeSec > 0 ? `${formatPace(timeSec / dist)}/km` : '--:--/km';
}

function setCfgDays(days) {
  const clamped = Math.max(2, Math.min(5, Number(days) || 3));
  document.getElementById('cfgDaysValue').value = String(clamped);
  document.querySelectorAll('#cfgDaysGroup .filter-btn').forEach((btn) => {
    const active = Number(btn.getAttribute('data-days')) === clamped;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function setCfgApproach(approach) {
  const resolved = approach === 'balanced' ? 'balanced' : 'norwegian';
  document.getElementById('cfgApproachValue').value = resolved;
  document.querySelectorAll('#cfgApproachGroup .filter-btn').forEach((btn) => {
    const active = btn.getAttribute('data-approach') === resolved;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function openRaceSetupModal(triggerEl = null) {
  lastFocusedElement = triggerEl || document.activeElement;
  document.getElementById('cfgRaceName').value = raceConfig.raceName;
  document.getElementById('cfgDistanceKm').value = raceConfig.distanceKm;
  document.getElementById('cfgTargetTime').value = raceConfig.targetTime;
  document.getElementById('cfgRaceDate').value = raceConfig.raceDate;
  document.getElementById('cfgStartDate').value = raceConfig.startDate;
  document.getElementById('cfgMaxHr').value = raceConfig.maxHr;
  setCfgDays(raceConfig.daysPerWeek);
  setCfgApproach(raceConfig.approach);
  updateSetupPacePreview();
  renderCatalogResults();

  document.getElementById('raceSetupModal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  document.getElementById('raceSearchInput')?.focus();
}

function closeRaceSetupModal() {
  document.getElementById('raceSetupModal').classList.add('hidden');
  document.body.classList.remove('modal-open');
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
}

// ==================== MODAL ENTRENO / GPX ====================
function buildRpeSelector() {
  const container = document.getElementById('rpeSelector');
  if (!container) return;
  container.innerHTML = Array.from({ length: 10 }, (_, idx) => {
    const val = idx + 1;
    return `<button type="button" class="rpe-btn" data-rpe-val="${val}" aria-pressed="${val === 6}" aria-label="RPE ${val} de 10">${val}</button>`;
  }).join('');
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('.rpe-btn');
    if (btn) setSelectedRpe(Number(btn.getAttribute('data-rpe-val')));
  });
}

function setSelectedRpe(val) {
  const clamped = Math.max(1, Math.min(10, Number(val) || 6));
  document.getElementById('wfRpe').value = String(clamped);
  document.querySelectorAll('#rpeSelector .rpe-btn').forEach((btn) => {
    const active = Number(btn.getAttribute('data-rpe-val')) === clamped;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function autoComputePaceInput() {
  const dist = Number(document.getElementById('wfDistance').value);
  const durSec = parseDurationToSeconds(document.getElementById('wfDuration').value);
  if (dist > 0 && durSec > 0) {
    document.getElementById('wfPace').value = formatPace(durSec / dist);
  }
}

function openWorkoutModal(sessionId, triggerEl = null) {
  const meta = getSessionMeta(sessionId);
  if (!meta) return;

  lastFocusedElement = triggerEl || document.activeElement;
  activeSessionId = sessionId;
  const existing = workoutsMap[sessionId];
  currentGpxSource = existing?.source || 'manual';

  const zoneEl = document.getElementById('workoutModalZone');
  zoneEl.className = `badge-pill ${getZoneBadgeClass(meta.sessionObj.zoneColor)}`;
  zoneEl.textContent = meta.sessionObj.zone;

  document.getElementById('workoutModalTitle').textContent = `Semana ${meta.weekObj.week} · ${meta.sessionObj.type}`;
  document.getElementById('workoutModalTarget').textContent = meta.sessionObj.main;

  const gpxBanner = document.getElementById('gpxSummaryBanner');
  gpxBanner.classList.add('hidden');
  gpxBanner.textContent = '';
  document.getElementById('gpxFileInput').value = '';

  document.getElementById('wfDate').value = existing?.date || new Date().toISOString().slice(0, 10);
  document.getElementById('wfDistance').value = existing?.distanceKm ?? '';
  document.getElementById('wfDuration').value = existing?.durationSec ? formatDuration(existing.durationSec) : '';
  document.getElementById('wfPace').value = existing?.avgPaceSecPerKm ? formatPace(existing.avgPaceSecPerKm) : '';
  document.getElementById('wfAvgHr').value = existing?.avgHr ?? '';
  document.getElementById('wfMaxHr').value = existing?.maxHr ?? '';
  document.getElementById('wfNotes').value = existing?.notes ?? '';
  setSelectedRpe(existing?.rpe ?? 6);

  document.getElementById('deleteWorkoutBtn').classList.toggle('hidden', !existing);
  document.getElementById('workoutModal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  document.getElementById('closeWorkoutModalBtn')?.focus();
}

function closeWorkoutModal() {
  document.getElementById('workoutModal').classList.add('hidden');
  document.body.classList.remove('modal-open');
  activeSessionId = null;
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
}

async function handleGpxUpload(file) {
  if (!file) return;
  const banner = document.getElementById('gpxSummaryBanner');
  try {
    const parsed = await parseGpxFile(file);
    currentGpxSource = 'gpx';
    document.getElementById('wfDate').value = parsed.date;
    document.getElementById('wfDistance').value = parsed.distanceKm;
    document.getElementById('wfDuration').value = parsed.durationFormatted;
    document.getElementById('wfPace').value = parsed.avgPaceFormatted;
    if (parsed.avgHr) document.getElementById('wfAvgHr').value = parsed.avgHr;
    if (parsed.maxHr) document.getElementById('wfMaxHr').value = parsed.maxHr;

    const hrDetail = parsed.avgHr ? `♥ ${parsed.avgHr} lpm media (máx ${parsed.maxHr || '--'})` : 'sin pulso en GPX';
    banner.textContent = `GPX cargado (${file.name}): ${parsed.distanceKm} km · ${parsed.durationFormatted} · ${parsed.avgPaceFormatted}/km · ${hrDetail} · +${parsed.elevationGainM} m`;
    banner.classList.remove('hidden');
    showToast('Datos extraídos del archivo .gpx');
  } catch (err) {
    banner.classList.add('hidden');
    showToast(err.message || 'No se pudo leer el archivo .gpx');
  }
}

// ==================== AUTH & BACKUP JSON ====================
function openAuthModal(triggerEl = null) {
  lastFocusedElement = triggerEl || document.activeElement;
  renderAuthModalState();
  document.getElementById('authModal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  document.getElementById('closeAuthModalBtn')?.focus();
}

function closeAuthModal() {
  document.getElementById('authModal').classList.add('hidden');
  document.body.classList.remove('modal-open');
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
    lastFocusedElement = null;
  }
}

function renderAuthModalState() {
  const configured = isFirebaseConfigured();
  document.getElementById('firebaseNotConfiguredNotice').classList.toggle('hidden', configured);
  document.getElementById('authSignedOutView').classList.toggle('hidden', !!currentUser);
  document.getElementById('authSignedInView').classList.toggle('hidden', !currentUser);
  if (currentUser) {
    document.getElementById('authUserEmail').textContent = currentUser.email || currentUser.displayName || 'Usuario conectado';
    document.getElementById('authUserUid').textContent = `UID: ${currentUser.uid}`;
  }
}

function setAuthTab(mode) {
  authTabMode = mode;
  const isLogin = mode === 'login';
  document.getElementById('authTabLogin').classList.toggle('active', isLogin);
  document.getElementById('authTabRegister').classList.toggle('active', !isLogin);
  document.getElementById('emailAuthSubmitBtn').textContent = isLogin ? 'Entrar' : 'Crear cuenta y sincronizar';
  document.getElementById('authErrorMsg').classList.add('hidden');
}

function exportBackupJson() {
  const payload = {
    app: 'prepara-carrera',
    version: 1,
    exportedAt: new Date().toISOString(),
    config: raceConfig,
    workouts: workoutsMap,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `respaldo-carrera-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('Copia .json descargada');
}

async function importBackupJson(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const incomingWorkouts = parsed?.workouts && typeof parsed.workouts === 'object' ? parsed.workouts : parsed;
    if (!incomingWorkouts || typeof incomingWorkouts !== 'object' || Array.isArray(incomingWorkouts)) {
      throw new Error('Formato JSON inválido.');
    }

    if (parsed?.config && typeof parsed.config === 'object') {
      raceConfig = { ...DEFAULT_CONFIG, ...parsed.config, updatedAt: Date.now() };
    }

    let importedCount = 0;
    for (const [sessionId, data] of Object.entries(incomingWorkouts)) {
      if (!/^w\d+_(d[1-5])$/.test(sessionId) || !data || typeof data !== 'object') continue;
      workoutsMap[sessionId] = { ...data, sessionId, completed: true, updatedAt: Number(data.updatedAt) || Date.now() };
      importedCount += 1;
    }

    persistLocalState();
    rebuildPlanAndSyncUi();
    if (currentUser && navigator.onLine) {
      await syncLocalPlannerToCloud(currentUser.uid, raceConfig, workoutsMap);
    }
    showToast(`Respaldo importado (${importedCount} sesiones)`);
  } catch (err) {
    showToast(err.message || 'Error al importar JSON');
  }
}

// ==================== HEADER AUTO-HIDE & EVENTS ====================
function setupAutoHideHeader() {
  const header = document.getElementById('appHeader');
  if (!header) return;
  const root = document.documentElement;
  const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  let lastY = window.scrollY || 0;
  let ticking = false;
  const THRESHOLD = 10;

  const showHeader = () => root.classList.remove('header-hidden');

  const updateOnScroll = () => {
    ticking = false;
    const y = Math.max(0, window.scrollY || 0);
    const hasKeyboardFocus =
      header.contains(document.activeElement) &&
      Boolean(document.activeElement?.matches?.(':focus-visible'));

    if (reducedMotionMq.matches || document.body.classList.contains('modal-open') || hasKeyboardFocus || y <= 12) {
      showHeader();
      lastY = y;
      return;
    }
    const delta = y - lastY;
    if (Math.abs(delta) < THRESHOLD) return;
    root.classList.toggle('header-hidden', delta > 0);
    lastY = y;
  };

  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        window.requestAnimationFrame(updateOnScroll);
        ticking = true;
      }
    },
    { passive: true }
  );
  header.addEventListener('focusin', (e) => {
    if (e.target?.matches?.(':focus-visible')) showHeader();
  });
  reducedMotionMq.addEventListener?.('change', () => {
    if (reducedMotionMq.matches) showHeader();
  });
}

function setupEvents() {
  buildRpeSelector();
  applyAppearance(getPreferredTheme(), getPreferredStyle(), false);

  const toggleTheme = (e) => {
    const curTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const curStyle = document.documentElement.getAttribute('data-style') === 'anime' ? 'anime' : 'sport';
    applyAppearance(curTheme === 'light' ? 'dark' : 'light', curStyle, true);
    renderEvolutionChart();
    renderWeeklyVolumeChart();
    if (e?.detail > 0) e.currentTarget.blur();
  };

  const toggleStyle = (e) => {
    const curTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const curStyle = document.documentElement.getAttribute('data-style') === 'anime' ? 'anime' : 'sport';
    const nextStyle = curStyle === 'anime' ? 'sport' : 'anime';
    applyAppearance(curTheme, nextStyle, true);
    renderEvolutionChart();
    renderWeeklyVolumeChart();
    showToast(nextStyle === 'anime' ? 'Estilo Anime activado (Luffy / Killua)' : 'Estilo Deportivo activado');
    if (e?.detail > 0) e.currentTarget.blur();
  };

  document.getElementById('themeToggleBtn')?.addEventListener('click', toggleTheme);
  document.getElementById('styleToggleBtn')?.addEventListener('click', toggleStyle);
  document.getElementById('inlineStyleBtn')?.addEventListener('click', toggleStyle);

  // Abrir configurador de carreras
  document.getElementById('openSetupBtn')?.addEventListener('click', (e) => openRaceSetupModal(e.currentTarget));
  document.getElementById('inlineSetupBtn')?.addEventListener('click', (e) => openRaceSetupModal(e.currentTarget));
  document.getElementById('mobileSetupBtn')?.addEventListener('click', (e) => openRaceSetupModal(e.currentTarget));
  document.getElementById('closeSetupModalBtn')?.addEventListener('click', closeRaceSetupModal);
  document.getElementById('cancelSetupBtn')?.addEventListener('click', closeRaceSetupModal);
  document.getElementById('raceSetupModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'raceSetupModal') closeRaceSetupModal();
  });

  // Buscador catálogo carreras
  document.getElementById('raceSearchInput')?.addEventListener('input', (e) => {
    raceCatalogQuery = e.target.value;
    renderCatalogResults();
  });

  document.getElementById('raceDistFilters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rdist]');
    if (!btn) return;
    raceCatalogDistFilter = btn.getAttribute('data-rdist');
    document.querySelectorAll('#raceDistFilters .filter-btn').forEach((b) => {
      const sel = b === btn;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-pressed', String(sel));
    });
    renderCatalogResults();
  });

  document.getElementById('raceCatalogList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-race]');
    if (!btn) return;
    const id = btn.getAttribute('data-pick-race');
    const picked = searchRaces('', 'all').find((r) => r.id === id);
    if (!picked) return;
    document.getElementById('cfgRaceName').value = picked.name;
    document.getElementById('cfgDistanceKm').value = picked.distanceKm;
    document.getElementById('cfgRaceDate').value = picked.nextDate;
    document.getElementById('cfgTargetTime').value = picked.defaultTarget;
    updateSetupPacePreview();
    showToast(`Cargada: ${picked.name}`);
  });

  document.getElementById('cfgDistPresets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dist-preset]');
    if (!btn) return;
    const dist = Number(btn.getAttribute('data-dist-preset'));
    document.getElementById('cfgDistanceKm').value = dist;
    const defaultTimes = { 5: '00:25:00', 10: '00:52:00', 15: '01:22:30', 21.1: '01:55:00', 42.2: '03:58:00' };
    if (defaultTimes[dist]) document.getElementById('cfgTargetTime').value = defaultTimes[dist];
    updateSetupPacePreview();
  });

  document.getElementById('cfgDistanceKm')?.addEventListener('input', updateSetupPacePreview);
  document.getElementById('cfgTargetTime')?.addEventListener('input', updateSetupPacePreview);

  document.getElementById('cfgDaysGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-days]');
    if (btn) setCfgDays(Number(btn.getAttribute('data-days')));
  });

  document.getElementById('cfgApproachGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-approach]');
    if (btn) setCfgApproach(btn.getAttribute('data-approach'));
  });

  document.getElementById('raceSetupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raceName = document.getElementById('cfgRaceName').value.trim() || 'Mi Carrera';
    const distanceKm = Number(document.getElementById('cfgDistanceKm').value);
    const targetTimeRaw = document.getElementById('cfgTargetTime').value.trim();
    const targetSec = parseDurationToSeconds(targetTimeRaw);
    const raceDate = document.getElementById('cfgRaceDate').value;
    const startDate = document.getElementById('cfgStartDate').value;
    const maxHr = Number(document.getElementById('cfgMaxHr').value);
    const daysPerWeek = Number(document.getElementById('cfgDaysValue').value);
    const approach = document.getElementById('cfgApproachValue').value;

    if (!Number.isFinite(distanceKm) || distanceKm < 2 || distanceKm > 60) {
      showToast('Distancia entre 2 y 60 km');
      return;
    }
    if (!targetSec || targetSec < 300) {
      showToast('Tiempo objetivo válido (H:MM:SS)');
      return;
    }

    const nextConfig = {
      ...raceConfig,
      raceName,
      distanceKm: Number(distanceKm.toFixed(1)),
      targetTime: formatDuration(targetSec),
      raceDate,
      startDate,
      maxHr: Number.isFinite(maxHr) ? maxHr : 195,
      daysPerWeek,
      approach,
    };

    closeRaceSetupModal();
    await saveConfigHybrid(nextConfig);
  });

  // Hero y lista semanas
  document.getElementById('nextSessionCard')?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-open-workout]');
    if (openBtn) return openWorkoutModal(openBtn.getAttribute('data-open-workout'), openBtn);
    const jumpBtn = e.target.closest('[data-jump-week]');
    if (jumpBtn) document.getElementById(`week-${jumpBtn.getAttribute('data-jump-week')}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('weeksContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-workout]');
    if (btn) openWorkoutModal(btn.getAttribute('data-open-workout'), btn);
  });

  // Guía plegable
  document.getElementById('toggleGuideBtn')?.addEventListener('click', (e) => {
    const body = document.getElementById('recoveryGuideBody');
    const chevron = document.getElementById('guideChevron');
    const isHidden = body.classList.toggle('hidden');
    chevron.textContent = isHidden ? 'Mostrar' : 'Ocultar';
    e.currentTarget.setAttribute('aria-expanded', String(!isHidden));
  });

  // Filtros plan y gráfico
  document.getElementById('phaseFilterGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-phase]');
    if (!btn) return;
    currentPhaseFilter = btn.getAttribute('data-phase');
    renderPhaseFilters();
    renderWeeks();
  });

  document.getElementById('statusFilterGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    currentStatusFilter = btn.getAttribute('data-status');
    document.querySelectorAll('#statusFilterGroup .filter-btn').forEach((b) => {
      const sel = b === btn;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-pressed', String(sel));
    });
    renderWeeks();
  });

  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    renderWeeks();
  });

  document.getElementById('chartFilterGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-chart-filter]');
    if (!btn) return;
    currentChartFilter = btn.getAttribute('data-chart-filter');
    document.querySelectorAll('#chartFilterGroup .chart-tab-btn').forEach((b) => {
      const sel = b === btn;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-pressed', String(sel));
    });
    renderEvolutionChart();
  });

  // Calculadora
  document.getElementById('pacingModeGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pacing-mode]');
    if (!btn) return;
    calcPacingMode = btn.getAttribute('data-pacing-mode');
    document.querySelectorAll('#pacingModeGroup .filter-btn').forEach((b) => {
      const sel = b === btn;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-pressed', String(sel));
    });
    updateCalculator();
  });

  document.getElementById('calcTargetInput')?.addEventListener('input', (e) => {
    calcTargetTime = e.target.value.trim();
    if (parseDurationToSeconds(calcTargetTime)) {
      updateCalculator();
    }
  });

  document.getElementById('calcQuickButtons')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-calc-time]');
    if (!btn) return;
    calcTargetTime = btn.getAttribute('data-calc-time');
    renderCalculatorPresets();
    updateCalculator();
  });

  // Modal entreno + GPX
  document.getElementById('closeWorkoutModalBtn')?.addEventListener('click', closeWorkoutModal);
  document.getElementById('cancelWorkoutBtn')?.addEventListener('click', closeWorkoutModal);
  document.getElementById('workoutModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'workoutModal') closeWorkoutModal();
  });
  document.getElementById('wfDistance')?.addEventListener('input', autoComputePaceInput);
  document.getElementById('wfDuration')?.addEventListener('input', autoComputePaceInput);

  const gpxInput = document.getElementById('gpxFileInput');
  const gpxDropzone = document.getElementById('gpxDropzone');
  gpxInput?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) handleGpxUpload(e.target.files[0]);
  });
  gpxDropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    gpxDropzone.classList.add('dragover');
  });
  gpxDropzone?.addEventListener('dragleave', () => gpxDropzone.classList.remove('dragover'));
  gpxDropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    gpxDropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.[0]) handleGpxUpload(e.dataTransfer.files[0]);
  });

  document.getElementById('workoutForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeSessionId) return;
    const distanceKm = Number(document.getElementById('wfDistance').value);
    const durationSec = parseDurationToSeconds(document.getElementById('wfDuration').value);
    let avgPaceSecPerKm = parsePaceToSeconds(document.getElementById('wfPace').value);

    if (!Number.isFinite(distanceKm) || distanceKm <= 0) return showToast('Introduce una distancia válida');
    if (!Number.isFinite(durationSec) || durationSec <= 0) return showToast('Tiempo como MM:SS o H:MM:SS');
    if (!avgPaceSecPerKm) avgPaceSecPerKm = Math.round(durationSec / distanceKm);

    const avgHrVal = document.getElementById('wfAvgHr').value;
    const maxHrVal = document.getElementById('wfMaxHr').value;
    const payload = {
      sessionId: activeSessionId,
      completed: true,
      date: document.getElementById('wfDate').value || new Date().toISOString().slice(0, 10),
      distanceKm: Number(distanceKm.toFixed(2)),
      durationSec,
      avgPaceSecPerKm,
      avgHr: avgHrVal ? Number(avgHrVal) : null,
      maxHr: maxHrVal ? Number(maxHrVal) : null,
      rpe: Number(document.getElementById('wfRpe').value) || 6,
      notes: document.getElementById('wfNotes').value.trim(),
      source: currentGpxSource || 'manual',
      updatedAt: Date.now(),
    };

    const idToSave = activeSessionId;
    closeWorkoutModal();
    await saveWorkoutHybrid(idToSave, payload);
    const savedCard = document.getElementById(`session-${idToSave}`);
    if (savedCard) {
      savedCard.classList.add('just-saved');
      setTimeout(() => savedCard.classList.remove('just-saved'), 700);
    }
  });

  document.getElementById('deleteWorkoutBtn')?.addEventListener('click', async () => {
    if (!activeSessionId) return;
    const idToDelete = activeSessionId;
    closeWorkoutModal();
    await deleteWorkoutHybrid(idToDelete);
  });

  // Backup JSON & reset
  const triggerImport = () => document.getElementById('importJsonInput').click();
  document.getElementById('exportJsonBtn')?.addEventListener('click', exportBackupJson);
  document.getElementById('footerExportBtn')?.addEventListener('click', exportBackupJson);
  document.getElementById('mobileExportBtn')?.addEventListener('click', exportBackupJson);
  document.getElementById('importJsonBtn')?.addEventListener('click', triggerImport);
  document.getElementById('footerImportBtn')?.addEventListener('click', triggerImport);
  document.getElementById('importJsonInput')?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) {
      importBackupJson(e.target.files[0]);
      e.target.value = '';
    }
  });

  document.getElementById('resetProgressBtn')?.addEventListener('click', () => {
    if (!window.confirm('¿Seguro que quieres borrar los entrenos registrados en este navegador?')) return;
    workoutsMap = {};
    persistLocalState();
    renderAll();
    showToast('Entrenos locales reiniciados');
  });

  document.getElementById('mobileRegisterBtn')?.addEventListener('click', (e) => {
    const next = findNextPendingSession();
    if (next) openWorkoutModal(next.sessionId, e.currentTarget);
    else showToast('Todas las sesiones completadas');
  });

  // Modal Auth
  document.getElementById('authStatusBtn')?.addEventListener('click', (e) => openAuthModal(e.currentTarget));
  document.getElementById('mobileAuthBtn')?.addEventListener('click', (e) => openAuthModal(e.currentTarget));
  document.getElementById('closeAuthModalBtn')?.addEventListener('click', closeAuthModal);
  document.getElementById('authModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'authModal') closeAuthModal();
  });
  document.getElementById('authTabLogin')?.addEventListener('click', () => setAuthTab('login'));
  document.getElementById('authTabRegister')?.addEventListener('click', () => setAuthTab('register'));

  document.getElementById('googleSignInBtn')?.addEventListener('click', async () => {
    const errBox = document.getElementById('authErrorMsg');
    errBox.classList.add('hidden');
    try {
      await signInWithGoogle();
      closeAuthModal();
      showToast('Sesión iniciada con Google');
    } catch (err) {
      errBox.textContent = err.message || 'No se pudo iniciar sesión.';
      errBox.classList.remove('hidden');
    }
  });

  document.getElementById('emailAuthForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('authErrorMsg');
    errBox.classList.add('hidden');
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    try {
      if (authTabMode === 'login') {
        await signInWithEmail(email, password);
        showToast('Sesión iniciada');
      } else {
        await registerWithEmail(email, password);
        showToast('Cuenta creada y sincronizada');
      }
      closeAuthModal();
    } catch (err) {
      errBox.textContent = err.message || 'Error de autenticación.';
      errBox.classList.remove('hidden');
    }
  });

  document.getElementById('forceSyncBtn')?.addEventListener('click', async () => {
    if (!currentUser) return;
    try {
      const count = await syncLocalPlannerToCloud(currentUser.uid, raceConfig, workoutsMap);
      showToast(`Sincronizados ${count} elementos con Firestore`);
    } catch (err) {
      showToast(err.message || 'Error al sincronizar');
    }
  });

  document.getElementById('signOutBtn')?.addEventListener('click', async () => {
    await signOutUser();
    closeAuthModal();
    showToast('Sesión cerrada (modo local activo)');
  });

  // Escape para modales
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('raceSetupModal')?.classList.contains('hidden')) closeRaceSetupModal();
    else if (!document.getElementById('workoutModal')?.classList.contains('hidden')) closeWorkoutModal();
    else if (!document.getElementById('authModal')?.classList.contains('hidden')) closeAuthModal();
  });

  // Online / Offline & PWA install
  window.addEventListener('online', async () => {
    updateSyncBadge();
    if (currentUser) {
      try {
        await syncLocalPlannerToCloud(currentUser.uid, raceConfig, workoutsMap);
        showToast('Conexión recuperada: datos sincronizados');
      } catch {}
    }
  });
  window.addEventListener('offline', updateSyncBadge);

  const installBtn = document.getElementById('installPwaBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn?.classList.remove('hidden');
  });
  installBtn?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.classList.add('hidden');
  });

  setupAutoHideHeader();
}

async function initApp() {
  setupEvents();
  rebuildPlanAndSyncUi();
  updateSyncBadge();

  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch (err) {
      console.warn('No se pudo registrar el Service Worker:', err);
    }
  }

  const fbState = await initFirebase();
  if (fbState.ready) {
    subscribeAuthState((user) => handleCloudConnect(user));
  } else {
    updateSyncBadge();
  }
}

initApp();
