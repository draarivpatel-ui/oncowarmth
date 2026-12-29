// OncoWarmth application controller. Zero backend, zero build step.
// All computation happens on-device; the only persistence is localStorage.

import {
  computeThermalRisk,
  build24HourCurve,
  windChillF,
  regimenLabel,
  clampCycleDay,
  BOUNDARY_SHORT,
  RISK_BANDS
} from './engine/thermal-risk.js';
import {
  ancTrajectory,
  buildAncTimeline,
  respiratoryExposureIndex,
  evaluateRedFlags,
  resolveActiveTriage,
  evaluationTier,
  tierBanner,
  tierGuidance,
  tierRank,
  logRowBanner,
  cycleLengthValue,
  ANC_NOTICE,
  ANC_BASELINE,
  TRIAGE_BANNER,
  UNREAD_NOTES_NOTICE,
  FEVER_THRESHOLD_F,
  TIER_NONE,
  TIER_HYPOTHERMIA,
  TIER_ONCOLOGY,
  TIER_911
} from './engine/neutropenia.js';
import { parseTemperature } from './engine/temperature.js';
import {
  runDemo,
  predictProbability,
  computeFeatures,
  scenarioRiskText,
  MODEL_NOTICE,
  ML_IGNORED_NOTICE,
  ML_INPUT_MISSING_NOTICE,
  PIPELINE_NOTICE,
  TRAINING_LIMITS_NOTICE
} from './engine/ml-triage.js';
import { PRESETS, getPreset, DEFAULT_PRESET_ID } from './engine/presets.js';
import {
  buildCsv,
  buildJsonReport,
  buildHandoffHtml,
  entryHasUnreadNote,
  entryTriageFlag,
  entryProvenance,
  escapeHtml,
  DEMO_DATA_STAMP
} from './engine/export.js';
import {
  buildShiftHandoffModel,
  buildShiftHandoffText,
  buildShiftHandoffHtml
} from './engine/handoff.js';
import {
  buildPlanUrl,
  extractPlanPayload,
  decodePlan
} from './engine/share-link.js';
import {
  buildSevenDayModel,
  buildSevenDayStrip,
  buildSevenDayCaption
} from './engine/seven-day-strip.js';
import {
  buildReadinessModel,
  checklistToBitmask,
  bitmaskToChecklist,
  CHECKLIST_ITEMS,
  CHECKLIST_NOTICE
} from './engine/readiness-checklist.js';
import {
  buildCycleTimelineModel,
  buildCycleTimelineSvg,
  buildCycleTimelineCaption,
  clampCycle,
  CYCLE_PHASES,
  CYCLE_MIN,
  CYCLE_MAX,
  TIMELINE_NOTICE
} from './engine/cycle-timeline.js';
import {
  buildTrendSparklineModel,
  renderTrendSparklineDom,
  buildTrendSparklineSummary,
  buildTrendPrintLine
} from './engine/trend-sparkline.js';
import {
  buildVisitSummaryCsv,
  buildVisitSummaryJson
} from './engine/visit-export.js';
import {
  buildQuickReferenceModel,
  renderQuickReferenceDom,
  buildQuickReferencePrintSegments,
  normalizeLang,
  quickRefToggleLabel,
  QUICK_REF_LANG_KEY
} from './engine/quick-reference.js';
import {
  TRAJECTORY_COPY,
  DRILL_SCENARIOS,
  DRILL_ACTIONS,
  buildTrajectoryModel,
  buildDrillModel,
  getScenario,
  normalizeDisplayUnit
} from './engine/trajectory-drill.js';
import { renderTrajectoryChart, renderLivePanel, renderDrillPanel } from './trajectory-view.js';
import { buildLineChart, buildRiskGauge, buildCycleRibbon } from './charts.js';
import {
  loadLogWithReport,
  addEntryWithStatus,
  clearLogWithStatus,
  mergeEntries,
  loadPreference,
  savePreference,
  STORAGE_KEY,
  STORAGE_GENERATION_KEY,
  THEME_KEY,
  LARGE_TEXT_KEY,
  URGENT_ACK_KEY,
  CHECKLIST_KEY,
  TIMELINE_CYCLE_KEY
} from './storage.js';

const state = {
  presetId: DEFAULT_PRESET_ID,
  customMode: false,
  inputs: null,
  thermalRisk: null,
  neutropenia: null,
  urgentState: null,
  urgentAckAt: null,
  mlDemo: null,
  log: [],
  checklistMask: 0,
  timelineCycle: 1,
  quickRefLang: 'en',
  // Practice drill position, in memory only: { id, step, action } or null.
  // It is never saved and never feeds the log or the triage resolver.
  drill: null,
  // Unit picked on the trajectory card; null follows the planner's selector.
  trajectoryUnit: null,
  demoStep: -1,
  freshPreset: false,
  // True when the caregiver has typed planner input that a pasted plan link
  // would wipe (F-9). Set on real form input events only; programmatic
  // setFormValue calls never fire those events.
  formDirty: false
};

const DEMO_STEPS = [
  {
    target: '#boundary-banner',
    title: 'Educational boundary first',
    body: 'OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is not a medical device and never replaces an oncology care team. This banner, the README, and every export repeat that boundary.'
  },
  {
    target: '#preset-section',
    title: 'Pick a curated winter persona',
    body: 'Four realistic scenarios cover oxaliplatin cold sensitivity, an R-CHOP nadir day, cumulative taxane neuropathy, and a low-risk recovery day. Selecting one fills every input instantly. Untouched persona exports are stamped DEMO DATA, NOT A PATIENT.'
  },
  {
    target: '#inputs-section',
    title: 'Tune conditions and cycle',
    body: 'Adjust temperature, wind, cycle day, current cycle number, regimen, contact exposures, crowd, ventilation, mask tier, humidity, and current symptoms. Every result recomputes on-device as you type. Any manual edit switches the persona label to Custom.'
  },
  {
    target: '#thermal-section',
    title: 'Read the Thermal Trigger Risk Index',
    body: 'A transparent 0 to 100 index with a severity band, a full component breakdown (wind chill, post-infusion sensitivity, contact shock, airway exposure), tailored protection actions, and a 24-hour illustrative daily pattern, not a forecast.'
  },
  {
    target: '#neutropenia-section',
    title: 'Watch the ANC nadir and red flags',
    body: 'An illustrative textbook ANC trajectory (never a lab measurement) pairs with a winter respiratory exposure index. A temperature of 100.4 F or 38.0 C, or any red flag such as bleeding or chest pain, raises the urgent triage banner with tiered 911 and oncology-line guidance.'
  },
  {
    target: '#ml-section',
    title: 'Inspect the on-device ML demo and exports',
    body: 'A genuine logistic regression trains in your browser on a seeded synthetic cohort and reports held-out ROC-AUC, Brier score, precision, recall, and F1 against majority, temperature-only, and generator-ceiling baselines. Red flags always hide the numeric score. Scroll down for the caregiver log and the print, CSV, and JSON exports.'
  }
];

function $(selector) {
  return document.querySelector(selector);
}

function num(selector, fallback) {
  const el = $(selector);
  const raw = el ? el.value : '';
  if (raw === '') {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function checked(selector) {
  const el = $(selector);
  return Boolean(el && el.checked);
}

function fieldValue(selector) {
  const el = $(selector);
  return el ? el.value : '';
}

// Raw presence and bounds of the planner number fields (P1 #6, v16). The ML
// estimate requires explicit valid inputs within the same ranges as the form
// controls, instead of silently inventing 40 F / 5 mph / day 1 or accepting
// an out-of-range value like 27 F air or cycle day 0. The thermal panel
// discloses any assumption it makes for blank fields.
// Each entry: [key, selector, label, min, max, integerOnly]
const PLANNER_NUMBER_FIELDS = [
  ['tempF', '#input-temp', 'air temperature', -40, 120, false],
  ['windMph', '#input-wind', 'wind speed', 0, 100, false],
  ['cycleDay', '#input-cycle-day', 'cycle day', 1, 28, true],
  ['cycleCount', '#input-cycle-count', 'cycle number', 1, 24, true],
  ['exposureMinutes', '#input-exposure', 'exposure minutes', 0, 600, false]
];

function readFieldStatus() {
  const status = {};
  for (const [key, selector, label, min, max, integerOnly] of PLANNER_NUMBER_FIELDS) {
    const raw = fieldValue(selector).trim();
    const value = Number(raw);
    const finite = raw !== '' && Number.isFinite(value);
    const inBounds = finite && value >= min && value <= max;
    const integerOk = !integerOnly || (finite && Number.isInteger(value));
    const valid = finite && inBounds && integerOk;
    status[key] = {
      label,
      present: valid,
      value: valid ? value : null,
      // Distinguish "blank" from "present but out of range" so the UI can
      // tell the caregiver the value was rejected, not ignored.
      outOfRange: finite && !valid
    };
  }
  return status;
}

// Surface an explicit warning when browser storage rejects a write or
// removal (P1 #24). Silent failures previously let the UI claim an entry was
// saved when it was not.
function showStorageWarning(message) {
  const el = $('#storage-warning');
  if (!el) {
    return;
  }
  el.textContent = message;
  el.hidden = false;
}

function clearStorageWarning() {
  const el = $('#storage-warning');
  if (el) {
    el.textContent = '';
    el.hidden = true;
  }
}

// Render batching (P1 #14): multi-step state applications (preset + checklist
// + timeline from a shared link, hash changes) apply ALL state before ONE
// render, so no surface ever shows a stale half-applied handoff.
let renderBatchDepth = 0;

function batchRender(fn) {
  renderBatchDepth++;
  try {
    fn();
  } finally {
    renderBatchDepth--;
  }
  if (renderBatchDepth === 0) {
    renderAll();
  }
}

function prefersReducedMotion() {
  return Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// ---------- Theme and large-text mode ----------

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = $('#theme-toggle');
  if (btn) {
    const dark = theme === 'dark';
    btn.textContent = dark ? 'Light theme' : 'Dark theme';
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#1b1a20' : '#f5f0ea');
  }
}

function initTheme() {
  const saved = loadPreference(THEME_KEY);
  const prefersDark =
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved === 'dark' || saved === 'light' ? saved : prefersDark ? 'dark' : 'light');
}

function applyLargeText(on) {
  document.documentElement.classList.toggle('large-text', on);
  const btn = $('#large-text-toggle');
  if (btn) {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function initLargeText() {
  applyLargeText(loadPreference(LARGE_TEXT_KEY) === 'on');
}

// ---------- Input reading ----------

function readInputs() {
  const oral = parseTemperature(fieldValue('#input-oral-temp'), fieldValue('#input-oral-temp-unit'));
  return {
    thermal: {
      tempF: num('#input-temp', 40),
      windMph: num('#input-wind', 5),
      cycleDay: num('#input-cycle-day', 1),
      cycleCount: num('#input-cycle-count', 1),
      exposureMinutes: num('#input-exposure', 30),
      regimen: fieldValue('#input-regimen') || 'other',
      contacts: {
        icedDrink: checked('#contact-iced'),
        refrigeratedItem: checked('#contact-refrigerated'),
        bareMetal: checked('#contact-baremetal'),
        coldAirInhalation: checked('#contact-coldair')
      }
    },
    neutropenia: {
      cycleLength: cycleLengthValue(num('#input-cycle-length', 21)),
      cycleCount: num('#input-cycle-count', 1),
      crowdDensity: num('#input-crowd', 40) / 100,
      ventilation: num('#input-ventilation', 50) / 100,
      maskTier: fieldValue('#input-mask') || 'none',
      humidityPct: num('#input-humidity', 40)
    },
    symptoms: {
      tempF: oral.status === 'valid' ? oral.tempF : null,
      tempC: oral.status === 'valid' ? oral.tempC : null,
      tempInvalid: oral.status === 'invalid',
      tempStatus: oral.status,
      tempHint: oral.hint,
      shakingChills: checked('#flag-chills'),
      shortnessOfBreath: checked('#flag-breath'),
      confusion: checked('#flag-confusion'),
      persistentVomiting: checked('#flag-vomiting'),
      chestPain: checked('#flag-chestpain'),
      bleeding: checked('#flag-bleeding')
    }
  };
}

// ---------- Persona (preset vs custom) ----------

function activePreset() {
  return state.customMode ? null : getPreset(state.presetId);
}

function personaName() {
  const preset = activePreset();
  return preset ? preset.name : 'Custom';
}

function personaRegimen() {
  const preset = activePreset();
  if (preset) {
    return preset.regimen;
  }
  return regimenLabel(fieldValue('#input-regimen') || 'other');
}

function isDemoData() {
  return Boolean(activePreset());
}

function updatePersonaUi() {
  for (const p of PRESETS) {
    const btn = $('#preset-' + p.id);
    if (btn) {
      btn.setAttribute('aria-pressed', !state.customMode && p.id === state.presetId ? 'true' : 'false');
    }
  }
  const summary = $('#preset-summary');
  if (summary) {
    const preset = activePreset();
    summary.textContent = preset
      ? preset.name + '. ' + preset.summary
      : 'Custom details. Any manual edit switches the persona label to Custom, and exports are stamped as your own entries rather than demo data.';
  }
}

// Any manual edit of the planner form switches the persona label to Custom.
function markCustom() {
  if (state.customMode) {
    return;
  }
  state.customMode = true;
  updatePersonaUi();
}

function renderPresetButtons() {
  const container = $('#preset-buttons');
  if (!container) {
    return;
  }
  container.innerHTML = '';
  for (const preset of PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.id = 'preset-' + preset.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = '<strong>' + escapeHtml(preset.name) + '</strong>' + escapeHtml(preset.regimen);
    btn.addEventListener('click', () => applyPreset(preset.id));
    container.appendChild(btn);
  }
}

function setFormValue(selector, value) {
  const el = $(selector);
  if (el) {
    el.value = String(value);
  }
}

function setFormChecked(selector, value) {
  const el = $(selector);
  if (el) {
    el.checked = Boolean(value);
  }
}

function applyPreset(id) {
  const preset = getPreset(id);
  if (!preset) {
    return;
  }
  state.presetId = id;
  state.customMode = false;
  const t = preset.thermal;
  setFormValue('#input-temp', t.tempF);
  setFormValue('#input-wind', t.windMph);
  setFormValue('#input-cycle-day', t.cycleDay);
  setFormValue('#input-cycle-count', t.cycleCount);
  setFormValue('#input-exposure', t.exposureMinutes);
  setFormValue('#input-regimen', t.regimen || preset.regimenId || 'other');
  setFormChecked('#contact-iced', t.contacts.icedDrink);
  setFormChecked('#contact-refrigerated', t.contacts.refrigeratedItem);
  setFormChecked('#contact-baremetal', t.contacts.bareMetal);
  setFormChecked('#contact-coldair', t.contacts.coldAirInhalation);
  const n = preset.neutropenia;
  setFormValue('#input-cycle-length', n.cycleLength);
  setFormValue('#input-crowd', Math.round(n.crowdDensity * 100));
  setFormValue('#input-ventilation', Math.round(n.ventilation * 100));
  setFormValue('#input-mask', n.maskTier);
  setFormValue('#input-humidity', n.humidityPct);
  const s = preset.symptoms;
  setFormValue('#input-oral-temp', s.tempF);
  setFormValue('#input-oral-temp-unit', 'F');
  setFormChecked('#flag-chills', s.shakingChills);
  setFormChecked('#flag-breath', s.shortnessOfBreath);
  setFormChecked('#flag-confusion', s.confusion);
  setFormChecked('#flag-vomiting', s.persistentVomiting);
  setFormChecked('#flag-chestpain', s.chestPain);
  setFormChecked('#flag-bleeding', s.bleeding);

  updatePersonaUi();
  state.freshPreset = true;
  state.formDirty = false;
  renderAll();
  state.freshPreset = false;
}

// "Start with my own details": clear every planner field to blank or
// neutral defaults and switch to Custom mode.
function startCustom() {
  state.customMode = true;
  state.presetId = null;
  for (const selector of [
    '#input-temp',
    '#input-wind',
    '#input-cycle-day',
    '#input-cycle-count',
    '#input-exposure',
    '#input-oral-temp',
    '#input-humidity'
  ]) {
    setFormValue(selector, '');
  }
  setFormValue('#input-crowd', 40);
  setFormValue('#input-ventilation', 50);
  setFormValue('#input-mask', 'none');
  setFormValue('#input-cycle-length', '21');
  setFormValue('#input-regimen', 'other');
  setFormValue('#input-oral-temp-unit', 'F');
  for (const selector of [
    '#contact-iced',
    '#contact-refrigerated',
    '#contact-baremetal',
    '#contact-coldair',
    '#flag-chills',
    '#flag-breath',
    '#flag-confusion',
    '#flag-vomiting',
    '#flag-chestpain',
    '#flag-bleeding'
  ]) {
    setFormChecked(selector, false);
  }
  updatePersonaUi();
  renderAll();
}

// ---------- Rendering ----------

function bandClass(band) {
  return 'band-' + String(band).toLowerCase();
}

// A row label with a proportional bar beneath it, for component tables.
function meterCell(label, points, max) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (points / max) * 100)) : 0;
  return (
    escapeHtml(label) +
    '<span class="meter" aria-hidden="true"><span style="width:' + pct.toFixed(1) + '%"></span></span>'
  );
}

function factItem(term, detail) {
  return '<div><dt>' + escapeHtml(term) + '</dt><dd>' + escapeHtml(detail) + '</dd></div>';
}

// Linear 0 to 100 scale with the four severity bands and a position marker.
function bandScale(score, activeBand) {
  const cells = RISK_BANDS.map(
    (b) =>
      '<span class="scale-band tone-' + b.band.toLowerCase() + (b.band === activeBand ? ' is-active' : '') + '">' +
      escapeHtml(b.band) + '</span>'
  ).join('');
  return (
    '<div class="band-scale" aria-hidden="true"><span class="scale-marker" style="left:' +
    Math.min(100, Math.max(0, score)) + '%"></span>' + cells + '</div>'
  );
}

function renderThermal(inputs) {
  const risk = computeThermalRisk(inputs.thermal);
  state.thermalRisk = risk;
  const container = $('#thermal-result');
  if (!container) {
    return;
  }
  const c = risk.components;
  const rows = [
    ['Wind chill severity', c.windChill.points, c.windChill.max],
    ['Post-infusion cold sensitivity', c.sensitivity.points, c.sensitivity.max],
    ['Contact-surface thermal shock', c.contact.points, c.contact.max],
    ['Cold air inhalation (airway)', c.airway.points, c.airway.max]
  ]
    .map(
      (r) =>
        '<tr><td>' + meterCell(r[0], r[1], r[2]) + '</td><td>' + escapeHtml(r[1]) + ' / ' + escapeHtml(r[2]) + '</td></tr>'
    )
    .join('');
  const actions = risk.actions.map((a) => '<li>' + escapeHtml(a) + '</li>').join('');
  // Blank planner fields fall back to neutral defaults for the comfort index;
  // the assumption is disclosed explicitly (P1 #7) instead of silently
  // inventing 40 F / 5 mph / day 1.
  const fieldStatus = readFieldStatus();
  const assumed = PLANNER_NUMBER_FIELDS.filter(([key]) => !fieldStatus[key].present);
  const assumptionNote =
    assumed.length > 0
      ? '<p class="risk-meta">Blank fields are treated as neutral defaults for this comfort index: ' +
        escapeHtml(assumed.map(([, , label]) => label).join(', ')) +
        '. Enter real values for a personal estimate.</p>'
      : '';
  container.innerHTML =
    '<div class="split"><div>' +
    '<div class="risk-hero">' +
    '<span class="risk-score">' + escapeHtml(risk.score) + '</span>' +
    '<span class="risk-band ' + bandClass(risk.band) + '">' + escapeHtml(risk.band) + ' risk</span>' +
    '</div>' +
    bandScale(risk.score, risk.band) +
    (risk.floor.applied ? '<p class="risk-meta">' + escapeHtml(risk.floor.reason) + '</p>' : '') +
    '<table class="component-table"><tr><th>Component</th><th>Points</th></tr>' + rows + '</table>' +
    '</div><div>' +
    '<h3>Tailored winter protection actions</h3>' +
    '<ul class="action-list">' + actions + '</ul>' +
    '</div></div>' +
    '<dl class="fact-list">' +
    factItem('Air temperature', risk.input.tempF + ' F (' + risk.tempC + ' C)') +
    factItem('Wind', risk.input.windMph + ' mph (' + risk.windKmh + ' km/h)') +
    factItem('Wind chill', risk.windChillF + ' F (' + risk.windChillC + ' C)') +
    factItem('Regimen', regimenLabel(risk.input.regimen)) +
    factItem('Treatment cycle', 'Day ' + risk.input.cycleDay + ' of cycle ' + risk.input.cycleCount) +
    factItem(
      'Cold sensitivity',
      Math.round(risk.sensitivity.value * 100) + ' percent (acute ' + Math.round(risk.sensitivity.acute * 100) +
        ', baseline ' + Math.round(risk.sensitivity.baseline * 100) + ')'
    ) +
    factItem(
      'Outdoor exposure',
      risk.input.exposureMinutes +
        ' minutes. Exposure minutes drive the pre-warm-car and exposure-limiting guidance and the daily pattern chart; the 0 to 100 index itself rates conditions, not duration.'
    ) +
    '</dl>' +
    assumptionNote;
}

function renderNeutropenia(inputs) {
  const n = inputs.neutropenia;
  const exposure = respiratoryExposureIndex(n);
  const redFlags = evaluateRedFlags(inputs.symptoms);
  state.neutropenia = {
    notice: ANC_NOTICE,
    exposureIndex: exposure,
    redFlags,
    timeline: buildAncTimeline(n.cycleLength, { cycleCount: n.cycleCount, regimen: inputs.thermal.regimen })
  };

  const notice = $('#anc-notice');
  if (notice) {
    notice.textContent = ANC_NOTICE;
  }

  const banner = $('#redflag-banner');
  if (banner) {
    // v15.1 P0: the red-flag banner consumes the same severity-first resolver
    // result as the hero and the live status, so a current oncology-tier
    // input never shows "Call Oncology Triage Line Now" while an
    // unacknowledged logged 911 emergency is active.
    const resolved = resolveActiveTriage({
      current: evaluationTier(redFlags) !== TIER_NONE ? redFlags : null,
      logEntries: state.log,
      acknowledgedAt: state.urgentAckAt
    });
    if (resolved.urgent) {
      banner.hidden = false;
      const reasons = (resolved.reasons || []).join('; ');
      banner.innerHTML =
        escapeHtml(resolved.banner || tierBanner(resolved.tier) || TRIAGE_BANNER) +
        '<span class="redflag-reasons">' +
        (reasons ? 'Reasons: ' + escapeHtml(reasons) + '. ' : '') +
        escapeHtml(resolved.guidance || '') +
        '</span>';
    } else {
      banner.hidden = true;
      banner.innerHTML = '';
    }
  }

  const container = $('#exposure-result');
  if (container) {
    const comp = exposure.components;
    // P0-1 (v16): the exposure paragraph consumes the SAME severity-first
    // resolver result as every other surface. Raw planner guidance must never
    // appear here while an unacknowledged higher-severity logged event (for
    // example a 911 chest-pain entry) is active, because that would place a
    // lower-tier call instruction beside the 911 banner.
    const exposureResolved = resolveActiveTriage({
      current: evaluationTier(redFlags) !== TIER_NONE ? redFlags : null,
      logEntries: state.log,
      acknowledgedAt: state.urgentAckAt
    });
    const exposureGuidance = exposureResolved.urgent
      ? exposureResolved.guidance || tierGuidance(exposureResolved.tier)
      : redFlags.guidance;
    container.innerHTML =
      '<p class="exposure-line"><span class="exposure-score">' + escapeHtml(exposure.index) +
      '</span> out of 100 on the winter respiratory exposure index</p>' +
      '<span class="meter meter-wide" aria-hidden="true"><span style="width:' + escapeHtml(exposure.index) + '%"></span></span>' +
      '<dl class="fact-list">' +
      factItem('Crowd', comp.crowd + ' points') +
      factItem('Ventilation', comp.ventilation + ' points') +
      factItem('Mask, ' + exposure.maskLabel + ' tier', comp.mask + ' points') +
      factItem('Dry air, ' + exposure.humidityPct + ' percent humidity', comp.dryness + ' points') +
      '</dl>' +
      '<p class="risk-meta">' + escapeHtml(exposureGuidance) + '</p>';
  }
}

function renderTempHint(inputs) {
  const el = $('#temp-hint');
  if (!el) {
    return;
  }
  const s = inputs.symptoms;
  let text = '';
  if (s.tempStatus === 'invalid') {
    text = s.tempHint || 'Temperature outside the valid range for the selected unit. Fever not assessed.';
  } else if (s.tempStatus === 'empty') {
    text = 'Temperature not entered, fever not assessed.';
  }
  el.textContent = text;
  el.hidden = text === '';
}

function renderMlMetrics() {
  const container = $('#ml-metrics');
  const notice = $('#ml-notice');
  if (notice) {
    notice.textContent = MODEL_NOTICE;
  }
  if (!container || !state.mlDemo) {
    return;
  }
  const m = state.mlDemo.metrics;
  const b = state.mlDemo.baseline;
  const baselines = state.mlDemo.baselines;
  const cal = state.mlDemo.calibration;
  const conf = state.mlDemo.confidence;
  const rows = [
    ['ROC-AUC (held-out)', m.auc, b.auc],
    ['Brier score (held-out)', m.brier, b.brier],
    ['Precision', m.precision, b.precision],
    ['Recall', m.recall, b.recall],
    ['F1', m.f1, b.f1],
    ['Accuracy', m.accuracy, b.accuracy]
  ]
    .map(
      (r) =>
        '<tr><td>' + escapeHtml(r[0]) + '</td><td>' + escapeHtml(r[1]) + '</td><td>' + escapeHtml(r[2]) + '</td></tr>'
    )
    .join('');
  const baselineRows = baselines
    ? [
        ['Full logistic model (6 features)', m.auc, m.brier],
        ['Temperature only (1 feature)', baselines.temperatureOnly.auc, baselines.temperatureOnly.brier],
        ['True generator ceiling', baselines.generatorCeiling.auc, baselines.generatorCeiling.brier],
        ['Majority baseline', b.auc, b.brier]
      ]
        .map(
          (r) =>
            '<tr><td>' + escapeHtml(r[0]) + '</td><td>' + escapeHtml(r[1]) + '</td><td>' + escapeHtml(r[2]) + '</td></tr>'
        )
        .join('')
    : '';
  const binRows = cal.bins
    .map(
      (bin) =>
        '<tr><td>' +
        escapeHtml(bin.lo.toFixed(1) + ' to ' + bin.hi.toFixed(1)) +
        '</td><td>' +
        escapeHtml(bin.count) +
        '</td><td>' +
        escapeHtml(bin.meanPred.toFixed(4)) +
        '</td><td>' +
        escapeHtml(bin.observedRate.toFixed(4)) +
        '</td></tr>'
    )
    .join('');
  container.innerHTML =
    '<p class="risk-meta">Logistic regression trained on-device with fixed-step gradient descent on a seeded ' +
    escapeHtml(state.mlDemo.cohortSize) +
    '-patient-day synthetic cohort (' +
    escapeHtml(state.mlDemo.trainSize) +
    ' train / ' +
    escapeHtml(state.mlDemo.testSize) +
    ' held-out test, zero target leakage).</p>' +
    '<div class="split"><div>' +
    '<h3>Held-out performance</h3>' +
    '<table class="metrics-table"><tr><th>Metric</th><th>This model</th><th>Majority baseline</th></tr>' +
    rows +
    '</table>' +
    (baselines
      ? '<h3>Honest comparison baselines (held-out ROC-AUC and Brier)</h3>' +
        '<table class="metrics-table"><tr><th>Model</th><th>ROC-AUC</th><th>Brier</th></tr>' +
        baselineRows +
        '</table>' +
        '<p class="risk-meta">' + escapeHtml(PIPELINE_NOTICE) + '</p>' +
        '<p class="risk-meta">' + escapeHtml(TRAINING_LIMITS_NOTICE) + '</p>'
      : '') +
    '<p class="risk-meta">95% bootstrap confidence intervals (' +
    escapeHtml(conf.auc.iterations) +
    ' seeded resamples): ROC-AUC ' +
    escapeHtml(conf.auc.low.toFixed(4)) +
    ' to ' +
    escapeHtml(conf.auc.high.toFixed(4)) +
    ', Brier score ' +
    escapeHtml(conf.brier.low.toFixed(4)) +
    ' to ' +
    escapeHtml(conf.brier.high.toFixed(4)) +
    '.</p>' +
    '</div><div>' +
    '<h3>Calibration: 10-bin Expected Calibration Error</h3>' +
    '<p class="risk-meta">ECE = <strong>' +
    escapeHtml(cal.ece.toFixed(4)) +
    '</strong> (lower is better; 0 is perfect calibration).</p>' +
    '<table class="metrics-table"><tr><th>Bin range</th><th>Count</th><th>Mean predicted</th><th>Observed rate</th></tr>' +
    binRows +
    '</table>' +
    '</div></div>' +
    '<p class="notice">' +
    escapeHtml(state.mlDemo.calibrationNotice) +
    '</p>';
}

function renderMlScenario(inputs) {
  const el = $('#ml-scenario-risk');
  if (!el || !state.mlDemo) {
    return;
  }
  const redFlags = state.neutropenia ? state.neutropenia.redFlags : null;
  // The shared resolver decides urgency (P0-1), so a logged 911 event or the
  // hypothermia guard (P0-3) hides the percentage on every surface.
  const urgent = Boolean(state.urgentState && state.urgentState.urgent);
  const hypothermia = Boolean(redFlags && redFlags.hypothermia);
  const tempInvalid = Boolean(redFlags && redFlags.tempInvalid);
  const tempAssessed = Boolean(redFlags && redFlags.tempAssessed);
  // P1 #7: explicit valid inputs are required for an estimate; blank weather
  // or cycle fields never silently become 40 F / 5 mph / day 1.
  const fieldStatus = readFieldStatus();
  const missing = PLANNER_NUMBER_FIELDS.filter(([key]) => !fieldStatus[key].present);
  const mlRequiredMissing = missing.filter(([key]) => key === 'tempF' || key === 'windMph' || key === 'cycleDay');

  if (urgent || hypothermia || tempInvalid || !tempAssessed || mlRequiredMissing.length > 0) {
    let text;
    if (!urgent && !hypothermia && !tempInvalid && tempAssessed && mlRequiredMissing.length > 0) {
      text =
        ML_INPUT_MISSING_NOTICE +
        ' Missing: ' +
        mlRequiredMissing.map(([, , label]) => label).join(', ') +
        '.';
    } else {
      text = scenarioRiskText({
        probability: NaN,
        urgent,
        tempAssessed,
        tempInvalid,
        hypothermia
      }).text;
    }
    el.innerHTML =
      '<strong>' + escapeHtml(text) + '</strong> ' +
      escapeHtml(ML_IGNORED_NOTICE) + ' ' +
      escapeHtml(BOUNDARY_SHORT);
    return;
  }
  const t = inputs.thermal;
  const n = inputs.neutropenia;
  const wcF = windChillF(t.tempF, t.windMph);
  const anc = ancTrajectory(t.cycleDay, n.cycleLength);
  const features = computeFeatures({
    tempF: inputs.symptoms.tempF,
    cycleDay: t.cycleDay,
    windChillF: wcF,
    crowdDensity: n.crowdDensity,
    maskTier: n.maskTier,
    anc
  });
  const p = predictProbability(state.mlDemo.model, features);
  const info = scenarioRiskText({ probability: p, urgent: false, tempAssessed: true });
  el.innerHTML =
    'Current inputs score <strong>' +
    escapeHtml(info.text) +
    '</strong> symptom-escalation risk under the synthetic demonstration model. ' +
    escapeHtml(ML_IGNORED_NOTICE) +
    ' Illustrative ANC used for this estimate: ' +
    escapeHtml(anc) +
    ' cells/uL. ' +
    escapeHtml(BOUNDARY_SHORT);
}

// Charts are drawn at the width of their container so labels stay at a readable
// size on phones and grow with large-text mode.
function chartSize(container, heightEm) {
  const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
  const fontSize = rootPx * 0.78;
  return {
    width: Math.max(280, Math.round(container.clientWidth || 680)),
    height: Math.round(fontSize * heightEm),
    fontSize
  };
}

const BAND_FILLS = RISK_BANDS.map((b) => ({
  from: b.min,
  to: Math.min(b.max, 100),
  label: b.band,
  fill: 'var(--tint-' + b.band.toLowerCase() + ')'
}));

function renderCharts(inputs) {
  // Chart (a): 24-hour winter comfort and wind-chill risk curve.
  const curve = build24HourCurve(inputs.thermal);
  const chart24 = $('#chart-24h');
  if (chart24) {
    const temps = curve.map((h) => h.windChillF);
    chart24.innerHTML = buildLineChart({
      ...chartSize(chart24, 34),
      stacked: true,
      title: '24-hour wind chill and thermal risk curve (illustrative daily pattern, not a forecast)',
      xLabel: 'Hour of day',
      yLabel: 'Thermal risk index (0 to 100)',
      y2Label: 'Wind chill (F)',
      xDomain: [0, 23],
      yDomain: [0, 100],
      y2Domain: [Math.min.apply(null, temps) - 3, Math.max.apply(null, temps) + 3],
      xTicks: [0, 4, 8, 12, 16, 20, 23],
      yTicks: [0, 25, 50, 75, 100],
      bands: BAND_FILLS,
      series: [
        {
          name: 'Thermal risk index',
          color: 'var(--series-cold)',
          points: curve.map((h) => ({ x: h.hour, y: h.riskScore }))
        },
        {
          name: 'Wind chill (F)',
          color: 'var(--series-air)',
          axis: 'right',
          points: curve.map((h) => ({ x: h.hour, y: h.windChillF }))
        }
      ]
    });
  }

  // Chart (b): cycle ANC nadir and cold-sensitivity dual timeline.
  const n = inputs.neutropenia;
  const timeline = buildAncTimeline(n.cycleLength, { cycleCount: n.cycleCount, regimen: inputs.thermal.regimen });
  const today = inputs.thermal.cycleDay;
  const chartAnc = $('#chart-anc');
  if (chartAnc) {
    const nadirBand =
      n.cycleLength <= 7
        ? { from: 4, to: 7, label: 'Expected nadir window', fill: 'var(--tint-window)' }
        : { from: 7, to: 14, label: 'Expected nadir window', fill: 'var(--tint-window)' };
    chartAnc.innerHTML = buildLineChart({
      ...chartSize(chartAnc, 34),
      stacked: true,
      title: 'Illustrative ANC nadir (dashed line) and cold sensitivity (solid line) dual timeline',
      xLabel: 'Cycle day',
      yLabel: 'ANC (cells/uL, illustrative, dashed)',
      y2Label: 'Cold sensitivity (0 to 1, solid)',
      xDomain: [1, n.cycleLength],
      yDomain: [0, 3200],
      y2Domain: [0, 1],
      yTicks: [0, 1000, 2000, 3000],
      y2Ticks: [0, 0.5, 1],
      xTicks: timeline.filter((d) => d.day % Math.ceil(n.cycleLength / 7) === 0 || d.day === 1).map((d) => d.day),
      xBands: [nadirBand],
      marker: timeline.some((d) => d.day === today) ? { x: today } : null,
      series: [
        {
          name: 'ANC (illustrative)',
          color: 'var(--series-blood)',
          area: true,
          dashed: true,
          points: timeline.map((d) => ({ x: d.day, y: d.anc }))
        },
        {
          name: 'Cold sensitivity',
          color: 'var(--series-cold)',
          axis: 'right',
          area: true,
          points: timeline.map((d) => ({ x: d.day, y: d.sensitivity }))
        }
      ]
    });
  }

  renderLogChart();
}

// ---------- 72-hour trend sparkline ----------

// Renders the 72-Hour Symptom & Cold-Exposure Trend Sparkline into its
// container using safe createElementNS DOM construction (zero innerHTML).
// The container is fully replaced on each render: the old SVG is removed
// and the new one appended, so no stale nodes accumulate.
function renderTrendSparkline() {
  const container = $('#trend-sparkline');
  if (!container) {
    return;
  }
  const model = buildTrendSparklineModel({
    logEntries: state.log,
    now: Date.now(),
    demoData: isDemoData()
  });
  const size = chartSize(container, 22);
  const node = renderTrendSparklineDom(model, {
    width: size.width,
    fontSize: size.fontSize,
    title: '72-hour symptom and cold-exposure trend sparkline (logged oral temperatures against the 100.4 F oncology call threshold)'
  });
  container.textContent = '';
  container.appendChild(node);
  const caption = $('#trend-sparkline-caption');
  if (caption) {
    caption.textContent = buildTrendSparklineSummary(model);
  }
}

// P1 #5: only typed numeric temperatures are charted. A missing temperature
// stays a GAP (null y) that breaks the line, never a coerced 0 F reading.
function logTempValue(entry) {
  return entry && typeof entry.tempF === 'number' && Number.isFinite(entry.tempF) ? entry.tempF : null;
}

function renderLogChart() {
  const container = $('#chart-log');
  if (!container) {
    return;
  }
  if (state.log.length === 0) {
    container.innerHTML = '<p class="log-empty">No log entries yet. Add an oral temperature above to see the chart.</p>';
    return;
  }
  const temps = state.log.map(logTempValue).filter((v) => v !== null);
  if (temps.length === 0) {
    container.innerHTML = '<p class="log-empty">No temperature readings yet. Entries without a temperature are not charted.</p>';
    return;
  }
  const min = Math.min.apply(null, temps.concat([FEVER_THRESHOLD_F])) - 0.5;
  const max = Math.max.apply(null, temps.concat([FEVER_THRESHOLD_F])) + 0.5;
  const points = state.log.map((e, i) => ({ x: i + 1, y: logTempValue(e) }));
  const threshold = state.log.map((e, i) => ({ x: i + 1, y: FEVER_THRESHOLD_F }));
  container.innerHTML = buildLineChart({
    ...chartSize(container, 22),
    title: 'Logged oral temperatures with fever threshold',
    xLabel: 'Log entry',
    yLabel: 'Oral temperature (F)',
    xDomain: [1, Math.max(state.log.length, 2)],
    yDomain: [min, max],
    xTicks: state.log.map((e, i) => i + 1).filter((v) => v % Math.ceil(state.log.length / 8) === 0),
    bands: [{ from: FEVER_THRESHOLD_F, to: max, fill: 'var(--tint-high)' }],
    series: [
      { name: 'Oral temp (F)', color: 'var(--series-air)', points },
      { name: 'Fever threshold 100.4 F', color: 'var(--tone-high)', dashed: true, points: threshold }
    ]
  });
}

// Log times are stored as ISO strings and shown in the reader's local format.
function displayTime(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? String(timestamp)
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// Format a logged entry's temperature in the log form's active C/F unit
// (P2 F-7). A blank temperature reads "Temp not entered", never an invented
// value. When the active unit is Celsius the stored tempC is shown (converted
// from tempF only as a fallback for legacy rows that lack tempC).
function logRowTempText(entry) {
  if (entry.tempF === null || entry.tempF === undefined) {
    return 'Temp not entered';
  }
  const unit = normalizeDisplayUnit(fieldValue('#log-temp-unit'));
  if (unit === 'C') {
    const c = Number.isFinite(entry.tempC)
      ? entry.tempC
      : Math.round((entry.tempF - 32) * (5 / 9) * 10) / 10;
    return escapeHtml(c) + ' C';
  }
  return escapeHtml(entry.tempF) + ' F';
}

function renderLog() {
  const list = $('#log-list');
  if (!list) {
    return;
  }
  // v15.1 P0: every log row consumes the SAME severity-first resolver result
  // as the hero, live status, call card, handoff, and clinic print. An active
  // row renders the resolved winning banner, never its own lower tier, so
  // "Call Oncology Triage Line Now" can never appear on any visible banner
  // while an unacknowledged 911 emergency is active.
  const resolved = resolveActiveTriage({
    current: state.neutropenia ? state.neutropenia.redFlags : null,
    logEntries: state.log,
    acknowledgedAt: state.urgentAckAt
  });
  if (state.log.length === 0) {
    list.innerHTML = '<li class="log-empty">No entries yet. This log is stored only in this browser.</li>';
  } else {
    list.innerHTML = state.log
      .map((entry) => {
        const when = escapeHtml(displayTime(entry.timestamp));
        // P2 F-7: render the logged temperature in the log form's active C/F
        // unit instead of always Fahrenheit, so a Celsius-working caregiver
        // sees Celsius in the log list. Falls back to F when no C value exists.
        const tempText = logRowTempText(entry);
        const unread = entryHasUnreadNote(entry);
        // Independent provenance tag (P1 #6): demo preset examples and
        // personal observations are labeled per entry, never stamped by
        // whatever persona happens to be active now.
        const provenance = entryProvenance(entry);
        const provenanceText =
          provenance === 'demo' ? 'demo preset example' : provenance === 'user' ? 'your entry' : 'entry';
        const rowBanner = logRowBanner(entry, resolved);
        const urgentHtml = rowBanner
          ? rowBanner.status === 'active'
            ? '<span class="log-urgent">URGENT: ' + escapeHtml(rowBanner.banner) + '</span>'
            : rowBanner.status === 'acknowledged'
              ? '<span class="log-urgent log-urgent-status">URGENT (acknowledged: care team contacted)</span>'
              : '<span class="log-urgent log-urgent-status">URGENT (older than 24 hours: no current call instruction)</span>'
          : '';
        return (
          '<li><span class="log-time">' + when + '</span><strong>' + tempText + '</strong><span>' +
          escapeHtml(entry.symptom === 'None' ? 'No symptom' : entry.symptom) + '</span>' +
          (entry.note ? '<span class="log-note">' + escapeHtml(entry.note) + '</span>' : '') +
          (unread ? '<span class="log-note">not assessed: this app does not read notes</span>' : '') +
          urgentHtml +
          '<span class="log-provenance">' + escapeHtml(provenanceText) + '</span>' +
          '</li>'
        );
      })
      .join('');
  }
  renderLogChart();
  renderTrendSparkline();
}

function renderImpactHero(inputs) {
  const container = $('#impact-summary');
  if (!container) {
    return;
  }
  const risk = state.thermalRisk;
  const neutro = state.neutropenia;
  const urgentState = state.urgentState;
  if (!risk || !neutro || !urgentState) {
    return;
  }
  const flags = neutro.redFlags;
  // The shared severity-first resolver (P0-1) decides the hero banner and
  // action: an unacknowledged 911 event is never displaced by a later
  // oncology-tier fever or preset switch.
  const resolved = urgentState;
  const urgent = Boolean(resolved && resolved.urgent);
  const topAction = risk.actions.length > 0 ? risk.actions[0] : '';
  const demoData = isDemoData();

  // The heading states the finding itself. An urgent event (current or
  // logged within 24 hours) always outranks the cold-comfort score.
  const displayBanner = urgent ? resolved.banner || TRIAGE_BANNER : null;
  const heading = $('#impact-heading');
  if (heading) {
    heading.innerHTML = urgent
      ? escapeHtml(displayBanner)
      : '<span class="ink-' + risk.band.toLowerCase() + '">' + escapeHtml(risk.band) +
        ' risk</span> of cold-triggered nerve pain right now';
  }
  const hero = $('#impact-hero');
  if (hero) {
    hero.classList.toggle('is-urgent', urgent);
    hero.classList.toggle('is-fresh', state.freshPreset);
  }

  const timeline = neutro.timeline;
  const today = risk.input.cycleDay;
  const peak = timeline.reduce((a, d) => (d.sensitivity > a.sensitivity ? d : a));
  const nadir = timeline.reduce((a, d) => (d.anc < a.anc ? d : a));
  const cycleTitle =
    today <= timeline.length
      ? 'Day ' + today + ' of this ' + timeline.length + '-day cycle'
      : 'Day ' + today + ' is past the end of this ' + timeline.length + '-day cycle';
  // P2: a flat curve has no peak. Paclitaxel and warm-recovery regimens carry
  // no day-specific acute curve, so say so instead of claiming "peaks near
  // day 1" (the first maximum of a constant series).
  const sensValues = timeline.map((d) => d.sensitivity);
  const flatCurve = sensValues.every((v) => Math.abs(v - sensValues[0]) < 1e-9);
  const cycleText = flatCurve
    ? 'This regimen has no day-specific cold-sensitivity peak in the model; sensitivity stays flat across the cycle. The illustrative ANC low falls near day ' +
      nadir.day +
      ', when infection precautions matter most.'
    : 'Cold sensitivity peaks near day ' +
      peak.day +
      '. The illustrative ANC low falls near day ' +
      nadir.day +
      ', when infection precautions matter most.';
  const cycleNote = 'Textbook pattern, not a lab result.';

  // "Do this now" follows the highest-severity active state from the shared
  // resolver.
  let actionText = topAction;
  let secondaryText = '';
  if (urgent && resolved.source === 'current') {
    actionText = resolved.guidance || flags.guidance;
    secondaryText = topAction;
  } else if (urgent && resolved.source === 'log' && resolved.winningEntry) {
    const latest = resolved.winningEntry;
    const tempText =
      latest.tempF === null || latest.tempF === undefined ? 'temperature not entered' : latest.tempF + ' F';
    actionText =
      'Logged emergency within the last 24 hours: ' + tempText + ', ' + (latest.symptom || 'symptom not recorded') +
      ' at ' + displayTime(latest.timestamp) + '. If you have not spoken to the care team yet, call now.';
    secondaryText = topAction;
  }

  const symptomText = urgent ? actionText : flags.guidance;
  const oral = flags.tempF === null ? 'Not entered' : flags.tempF + ' F';

  const profileLine = demoData
    ? 'Active profile: <strong>' + escapeHtml(personaName()) + '</strong>, ' + escapeHtml(personaRegimen()) +
      ' <span class="demo-stamp">' + escapeHtml(DEMO_DATA_STAMP) + '</span>'
    : 'Active profile: <strong>Custom</strong> details (your own entries, not a saved persona)';

  container.innerHTML =
    '<p class="impact-profile">' + profileLine + '</p>' +
    '<div class="impact-layout">' +
    '<div class="impact-gauge">' +
    buildRiskGauge({ score: risk.score, band: risk.band, bands: RISK_BANDS, title: 'Thermal Trigger Risk Index' }) +
    '<p><span class="risk-band ' + bandClass(risk.band) + '">' + escapeHtml(risk.band) + ' cold risk</span></p>' +
    '</div>' +
    '<div class="impact-detail">' +
    '<div class="impact-action"><p><strong>Do this now:</strong> ' +
    escapeHtml(actionText) + '</p>' +
    (secondaryText ? '<p class="impact-secondary">' + escapeHtml(secondaryText) + '</p>' : '') +
    (urgent
      ? '<button type="button" id="urgent-ack" class="btn urgent-ack">I have spoken to the care team</button>'
      : '') +
    '</div>' +
    '<dl class="impact-figures">' +
    '<div><dt>Wind chill</dt><dd><span class="figure">' + escapeHtml(risk.windChillF) + ' F</span>' +
    '<span class="figure-note">Air ' + escapeHtml(risk.input.tempF) + ' F, wind ' + escapeHtml(risk.input.windMph) + ' mph</span></dd></div>' +
    '<div><dt>Winter infection exposure</dt><dd><span class="figure">' + escapeHtml(neutro.exposureIndex.index) +
    '<small> / 100</small></span><span class="meter" aria-hidden="true"><span style="width:' +
    escapeHtml(neutro.exposureIndex.index) + '%"></span></span></dd></div>' +
    '<div class="' + (urgent ? 'impact-urgent' : '') + '"><dt>Oral temperature</dt><dd><span class="figure">' +
    escapeHtml(oral) + '</span><span class="figure-note">' + escapeHtml(symptomText) + '</span></dd></div>' +
    '</dl>' +
    '</div>' +
    '</div>' +
    '<p class="hero-actions"><a class="btn btn-primary" href="#log-section" id="log-jump">Log a symptom</a>' +
    // Offered only when nothing is urgent, so it never competes with a call.
    (urgent ? '' : ' <a class="btn" href="#trajectory-section" id="practice-jump">Practice an escalation</a>') +
    '</p>' +
    '<div class="impact-cycle">' +
    '<div class="cycle-text"><h3>' + escapeHtml(cycleTitle) + '</h3><p>' + escapeHtml(cycleText) + '</p>' +
    '<p class="cycle-note">' + escapeHtml(cycleNote) + '</p></div>' +
    '<div class="cycle-plot">' +
    '<p class="ribbon-key ribbon-key-cold">Cold sensitivity (solid bars)</p>' +
    buildCycleRibbon({ timeline, today, baseline: ANC_BASELINE, label: cycleTitle + '. ' + cycleText + ' ' + cycleNote }) +
    '<p class="ribbon-key ribbon-key-blood">Drop in ANC (infection-fighting cells, striped bars)</p>' +
    '</div>' +
    '</div>';
}

// ---------- Home Cold-Safety Readiness Checklist ----------

function renderReadiness() {
  const inputs = state.inputs || readInputs();
  const model = buildReadinessModel(state.checklistMask, {
    tempF: inputs.thermal.tempF,
    windMph: inputs.thermal.windMph,
    regimen: inputs.thermal.regimen,
    cycleDay: inputs.thermal.cycleDay,
    contacts: inputs.thermal.contacts
  });

  const notice = $('#readiness-notice');
  if (notice) {
    notice.textContent = CHECKLIST_NOTICE;
  }

  const badge = $('#readiness-badge');
  if (badge) {
    badge.textContent = model.badge;
    badge.classList.toggle('is-all-ready', model.allReady);
    badge.classList.toggle('is-partial', !model.allReady && !model.noneReady);
    badge.classList.toggle('is-none', model.noneReady);
  }

  const zonesContainer = $('#readiness-zones');
  if (zonesContainer) {
    zonesContainer.innerHTML = model.zones
      .map((zone) => {
        const items = zone.items
          .map(
            (item) =>
              '<label class="readiness-item" for="ready-' + escapeHtml(item.id) + '">' +
              '<input type="checkbox" id="ready-' + escapeHtml(item.id) + '" data-checklist-bit="' + item.bit + '"' +
              (item.checked ? ' checked' : '') + '> ' +
              escapeHtml(item.label) +
              '</label>'
          )
          .join('');
        return (
          '<div class="readiness-zone">' +
          '<p class="readiness-zone-label">' + escapeHtml(zone.label) +
          ' <span class="readiness-zone-count">' + zone.checkedCount + '/' + zone.totalCount + '</span></p>' +
          '<div class="readiness-items">' + items + '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  const swapsContainer = $('#readiness-swaps');
  if (swapsContainer) {
    if (model.topSwaps.length > 0) {
      const items = model.topSwaps
        .map((swap) => '<li><strong>' + escapeHtml(swap.zoneLabel) + ':</strong> ' + escapeHtml(swap.label) + '</li>')
        .join('');
      swapsContainer.innerHTML =
        '<h3>Top unaddressed swaps for today</h3><ul>' + items + '</ul>';
    } else {
      swapsContainer.innerHTML =
        '<p class="readiness-swaps-empty">All readiness items checked. Keep up the warm habits and check in with your care team regularly.</p>';
    }
  }
}

function handleChecklistChange(event) {
  const target = event.target;
  if (!target || !target.matches || !target.matches('input[data-checklist-bit]')) {
    return;
  }
  const bit = Number(target.getAttribute('data-checklist-bit'));
  if (!Number.isInteger(bit) || bit < 0 || bit > 7) {
    return;
  }
  if (target.checked) {
    state.checklistMask |= 1 << bit;
  } else {
    state.checklistMask &= ~(1 << bit);
  }
  savePreference(CHECKLIST_KEY, String(state.checklistMask));
  renderReadiness();
  renderHandoff();
}

// ---------- Cumulative Neuropathy Timeline (Cycles 1-12) ----------

function renderCycleTimeline() {
  const inputs = state.inputs || readInputs();
  const model = buildCycleTimelineModel({
    activeCycle: state.timelineCycle,
    regimen: inputs.thermal.regimen,
    demoData: isDemoData()
  });

  const notice = $('#cycle-timeline-notice');
  if (notice) {
    notice.textContent = TIMELINE_NOTICE;
  }

  const disclosure = $('#cycle-timeline-disclosure');
  if (disclosure) {
    if (model.nonOxaliplatinDisclosure) {
      disclosure.textContent = model.nonOxaliplatinDisclosure;
      disclosure.hidden = false;
    } else {
      disclosure.textContent = '';
      disclosure.hidden = true;
    }
  }

  // Phase buttons (Cycle 1-3 Early, 4-6 Mid, 7-9 Cumulative Watch, 10-12 Late).
  const phaseContainer = $('#cycle-phase-buttons');
  if (phaseContainer) {
    phaseContainer.innerHTML = '';
    for (const phase of CYCLE_PHASES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cycle-phase-btn';
      btn.id = 'cycle-phase-' + phase.id;
      btn.textContent = phase.label;
      const isActive = state.timelineCycle >= phase.min && state.timelineCycle <= phase.max;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.addEventListener('click', () => {
        state.timelineCycle = phase.min;
        savePreference(TIMELINE_CYCLE_KEY, String(state.timelineCycle));
        renderCycleTimeline();
        renderHandoff();
      });
      phaseContainer.appendChild(btn);
    }
  }

  // Exact cycle stepper (1..12).
  const stepperContainer = $('#cycle-stepper');
  if (stepperContainer) {
    stepperContainer.innerHTML = '';
    for (let c = CYCLE_MIN; c <= CYCLE_MAX; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cycle-step-btn';
      btn.id = 'cycle-step-' + c;
      btn.textContent = String(c);
      btn.setAttribute('aria-pressed', c === state.timelineCycle ? 'true' : 'false');
      btn.setAttribute('aria-label', 'Cycle ' + c);
      btn.addEventListener('click', () => {
        state.timelineCycle = c;
        savePreference(TIMELINE_CYCLE_KEY, String(state.timelineCycle));
        renderCycleTimeline();
        renderHandoff();
      });
      stepperContainer.appendChild(btn);
    }
  }

  // SVG curve.
  const chartContainer = $('#cycle-timeline-chart');
  if (chartContainer) {
    const size = chartSize(chartContainer, 26);
    chartContainer.innerHTML = buildCycleTimelineSvg(model, {
      width: size.width,
      fontSize: size.fontSize,
      title: 'Cycle 1-12 cumulative neuropathy and acute cold-window curve (educational reference, not a personal clinical prediction)'
    });
  }

  const caption = $('#cycle-timeline-caption');
  if (caption) {
    caption.textContent = buildCycleTimelineCaption(model);
  }

  // Visit question prompts.
  const questionsContainer = $('#cycle-timeline-questions');
  if (questionsContainer) {
    const items = model.questions.map((q) => '<li>' + escapeHtml(q) + '</li>').join('');
    questionsContainer.innerHTML =
      '<h3>Questions to ask at your next oncology visit (Cycle ' + escapeHtml(model.activeCycle) + ')</h3>' +
      '<ul>' + items + '</ul>';
  }
}

function applyTimelineCycle(cycle) {
  state.timelineCycle = clampCycle(cycle);
  savePreference(TIMELINE_CYCLE_KEY, String(state.timelineCycle));
  renderCycleTimeline();
}

function applyChecklistMask(mask) {
  state.checklistMask = Number.isInteger(mask) ? Math.min(255, Math.max(0, mask)) : 0;
  savePreference(CHECKLIST_KEY, String(state.checklistMask));
  renderReadiness();
}

function renderAll() {
  if (renderBatchDepth > 0) {
    return;
  }
  const inputs = readInputs();
  state.inputs = inputs;
  for (const out of document.querySelectorAll('output[for]')) {
    out.textContent = fieldValue('#' + out.getAttribute('for'));
  }
  renderThermal(inputs);
  renderNeutropenia(inputs);
  // Derive the active urgent state from current inputs AND the caregiver log
  // with the single shared severity-first resolver (P0-1): all
  // unacknowledged current and logged events resolve by severity tier first
  // (emergency_911 > oncology_call > hypothermia_urgent > none), then
  // recency. Every surface reuses this exact result.
  state.urgentState = resolveActiveTriage({
    current: state.neutropenia.redFlags,
    logEntries: state.log,
    acknowledgedAt: state.urgentAckAt
  });
  renderImpactHero(inputs);
  renderMlScenario(inputs);
  renderCharts(inputs);
  renderSevenDayStrip();
  renderTrendSparkline();
  renderReadiness();
  renderCycleTimeline();
  renderRiskStatus();
  renderTempHint(inputs);
  renderSymptomLocalAlert(inputs);
  // P0 F-1: re-derive the #log-triage banner from the shared resolver on every
  // render so it can never go stale against the hero, #redflag-banner, and
  // #symptom-local-alert when a red-flag selection changes back to "None".
  renderLogTriage(resolveLogFormTriage());
  renderHandoff();
  renderQuickReference();
  refreshTrajectory();
}

// The single polite live region. It is rewritten only when the concise
// summary string actually changes (urgent triage tier or thermal risk
// band), so screen readers are never spammed on every keystroke. The message
// is 100 percent tier-consistent (P1 #4): 911 flags always say call 911,
// never "call your oncology care team".
function renderRiskStatus() {
  const statusEl = $('#risk-status');
  if (!statusEl) {
    return;
  }
  const tier = state.urgentState ? state.urgentState.tier : TIER_NONE;
  const band = state.thermalRisk ? state.thermalRisk.band : '';
  let newStatus = '';
  if (tier === TIER_911) {
    newStatus = 'Urgent: call 911 or your local emergency number now';
  } else if (tier === TIER_ONCOLOGY) {
    newStatus = 'Urgent: call your oncology care team now';
  } else if (tier === TIER_HYPOTHERMIA) {
    newStatus = 'Urgent: body temperature below 95 F (35 C), seek medical care now';
  } else if (band) {
    newStatus = 'Risk level: ' + band;
  }
  if (statusEl.textContent !== newStatus) {
    statusEl.textContent = newStatus;
  }
}

// A visible local alert right beside the symptom checkboxes (P1 #4), so the
// action sits next to the input that triggered it instead of only in a distant
// banner. Mirrors the same shared resolver result as the live status (v15.1
// P0), so it never contradicts an active higher-severity event.
function renderSymptomLocalAlert(inputs) {
  const el = $('#symptom-local-alert');
  if (!el) {
    return;
  }
  const resolved = state.urgentState;
  if (!resolved || !resolved.urgent) {
    el.textContent = '';
    el.hidden = true;
    return;
  }
  const reasons = (resolved.reasons || []).join('; ');
  el.textContent =
    (resolved.banner || tierBanner(resolved.tier) || TRIAGE_BANNER) +
    (reasons ? '. Reasons: ' + reasons : '') +
    '. ' +
    (resolved.guidance || '');
  el.hidden = false;
}

// ---------- Caregiver log ----------

function symptomFlags(symptom) {
  return {
    shakingChills: symptom === 'Chills',
    shortnessOfBreath: symptom === 'Shortness of breath',
    persistentVomiting: symptom === 'Vomiting',
    confusion: symptom === 'Confusion',
    chestPain: symptom === 'Chest pain or pressure',
    bleeding: symptom === 'Bleeding that will not stop, or black or bloody stool'
  };
}

// The app never reads free-text notes or the Other symptom, so the notice is
// shown whenever either is present.
function updateNotesNotice() {
  const el = $('#log-notes-notice');
  if (!el) {
    return;
  }
  const unread = fieldValue('#log-symptom') === 'Other' || fieldValue('#log-note').trim() !== '';
  el.hidden = !unread;
  el.textContent = unread ? UNREAD_NOTES_NOTICE : '';
}

function updateLogTempHint() {
  const el = $('#log-temp-hint');
  if (!el) {
    return;
  }
  const parsed = parseTemperature(fieldValue('#log-temp'), fieldValue('#log-temp-unit'));
  let text = '';
  if (parsed.status === 'invalid') {
    text = parsed.hint || 'Temperature outside the valid range for the selected unit. Fever not assessed.';
  } else if (parsed.status === 'empty') {
    text = 'Temperature not entered, fever not assessed.';
  }
  el.textContent = text;
  el.hidden = text === '';
}

// P0-2 (v16): evaluate structured log-form symptoms on change, independently
// of numeric temperature validity. Selecting chest pain in the log form must
// raise the 911 alert immediately, even before Add is pressed and even when
// the temperature field holds an invalid or incomplete value.
//
// Resolve the #log-triage banner from the log form's CURRENT symptom and
// temperature together with the planner and the saved log, through the single
// severity-first resolver (P0-1). Extracted so renderAll can re-derive the
// same banner and it can never go stale against the shared resolver (P0 F-1).
function resolveLogFormTriage() {
  const symptom = fieldValue('#log-symptom') || 'None';
  const flags = symptomFlags(symptom);
  const parsed = parseTemperature(fieldValue('#log-temp'), fieldValue('#log-temp-unit'));
  const evaluation = evaluateRedFlags({
    tempF: parsed.status === 'valid' ? parsed.tempF : null,
    tempC: parsed.status === 'valid' ? parsed.tempC : null,
    tempInvalid: parsed.status === 'invalid',
    ...flags
  });
  const tier = evaluationTier(evaluation);
  const plannerInputs = readInputs();
  const plannerRedFlags = evaluateRedFlags(plannerInputs.symptoms);
  const plannerTier = evaluationTier(plannerRedFlags);
  let combinedCurrent = null;
  if (tier !== TIER_NONE && plannerTier !== TIER_NONE) {
    combinedCurrent = tierRank(tier) >= tierRank(plannerTier) ? evaluation : plannerRedFlags;
  } else if (tier !== TIER_NONE) {
    combinedCurrent = evaluation;
  } else if (plannerTier !== TIER_NONE) {
    combinedCurrent = plannerRedFlags;
  }
  return resolveActiveTriage({
    current: combinedCurrent,
    logEntries: state.log,
    acknowledgedAt: state.urgentAckAt
  });
}

// Show or hide the #log-triage banner from a resolver result. When nothing is
// urgent the banner is hidden AND cleared, so deselecting a red-flag symptom
// (for example "Chest pain or pressure" back to "None") can never leave a
// stale 911 instruction on screen while every other surface has cleared (P0
// F-1). Writes are skipped when the rendered state is unchanged so the
// role="alert" region is not rewritten on every keystroke.
function renderLogTriage(resolved) {
  const triage = $('#log-triage');
  if (!triage) {
    return;
  }
  if (resolved && resolved.urgent) {
    const reasons = (resolved.reasons || []).join('; ');
    const html =
      escapeHtml(resolved.banner || tierBanner(resolved.tier) || TRIAGE_BANNER) +
      '<span class="redflag-reasons">' +
      (reasons ? 'Reasons: ' + escapeHtml(reasons) + '. ' : '') +
      escapeHtml(resolved.guidance || '') +
      '</span>';
    if (triage.hidden || triage.innerHTML !== html) {
      triage.innerHTML = html;
      triage.hidden = false;
    }
  } else if (!triage.hidden || triage.innerHTML !== '') {
    triage.hidden = true;
    triage.innerHTML = '';
  }
}

function handleLogFormSymptomChange() {
  updateNotesNotice();
  updateLogTempHint();
  renderLogTriage(resolveLogFormTriage());
}

function handleLogSubmit(event) {
  event.preventDefault();
  const parsed = parseTemperature(fieldValue('#log-temp'), fieldValue('#log-temp-unit'));
  const symptom = fieldValue('#log-symptom') || 'None';
  const note = fieldValue('#log-note');
  const flags = symptomFlags(symptom);
  // P0-2 (v16): structured emergency symptoms are evaluated INDEPENDENTLY and
  // IMMEDIATELY. An invalid or unit-mismatched temperature never returns
  // early before chest pain, breathing difficulty, confusion, or bleeding
  // are checked, and presenting urgent instructions is separate from saving
  // a reading. When the temperature is invalid but a structured emergency
  // symptom is selected, the symptom is preserved with no measurement and an
  // explicit error, never the malformed number.
  const tempF = parsed.status === 'valid' ? parsed.tempF : null;
  const tempC = parsed.status === 'valid' ? parsed.tempC : null;
  const evaluation = evaluateRedFlags({
    tempF,
    tempC,
    tempInvalid: parsed.status === 'invalid',
    ...flags
  });
  const tier = evaluationTier(evaluation);

  // P0-1 (v16): the log triage banner resolves the PLANNER's current
  // symptoms, the just-submitted evaluation, and the saved log TOGETHER
  // through the single severity-first resolver. A planner chest-pain
  // checkbox followed by a logged fever must still show 911, never
  // "Call Oncology Triage Line Now".
  const plannerInputs = readInputs();
  const plannerEvaluation = plannerInputs.symptoms;
  const plannerRedFlags = evaluateRedFlags(plannerEvaluation);
  const plannerTier = evaluationTier(plannerRedFlags);

  // Build the combined current event: the higher-severity of the planner and
  // the submission wins as the "current" input to the resolver.
  let combinedCurrent = null;
  if (tier !== TIER_NONE && plannerTier !== TIER_NONE) {
    combinedCurrent = tierRank(tier) >= tierRank(plannerTier) ? evaluation : plannerRedFlags;
  } else if (tier !== TIER_NONE) {
    combinedCurrent = evaluation;
  } else if (plannerTier !== TIER_NONE) {
    combinedCurrent = plannerRedFlags;
  }

  const submittedResolved = resolveActiveTriage({
    current: combinedCurrent,
    logEntries: state.log,
    acknowledgedAt: state.urgentAckAt
  });
  const triage = $('#log-triage');
  if (triage) {
    if (submittedResolved.urgent) {
      triage.hidden = false;
      const reasons = (submittedResolved.reasons || []).join('; ');
      triage.innerHTML =
        escapeHtml(submittedResolved.banner || tierBanner(submittedResolved.tier) || TRIAGE_BANNER) +
        '<span class="redflag-reasons">' +
        (reasons ? 'Reasons: ' + escapeHtml(reasons) + '. ' : '') +
        escapeHtml(submittedResolved.guidance || '') +
        '</span>';
    } else {
      triage.hidden = true;
      triage.innerHTML = '';
    }
  }

  // P0-2 (v16): an invalid temperature never suppresses a structured
  // emergency symptom. When a 911-tier or oncology-tier symptom is selected,
  // the entry is saved with no measurement (tempF/tempC null) and the
  // explicit invalid-temperature flag, so the emergency survives in the log,
  // the handoff, and every export. Only a submission with NO safety-relevant
  // symptom and an invalid temperature is rejected as a pure entry error.
  const hasStructuredSymptom = tier !== TIER_NONE;
  if (parsed.status === 'invalid' && !hasStructuredSymptom) {
    // Pure entry error with no safety-relevant symptom: show the hint and do
    // not save. The urgent instructions above still stand.
    updateLogTempHint();
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    tempF,
    tempC,
    tempInvalid: parsed.status === 'invalid',
    symptom,
    note,
    triage: evaluation.urgent,
    hypothermia: evaluation.hypothermia,
    tier: evaluation.tier,
    banner: evaluation.banner,
    reasonLabels: evaluation.reasonLabels,
    // Independent provenance (P1 #6): demo preset examples stay separate
    // from personal observations in the log and in every export.
    provenance: state.customMode ? 'user' : 'demo',
    personaName: personaName()
  };
  const result = addEntryWithStatus(state.log, entry);
  state.log = result.entries;
  if (!result.ok) {
    showStorageWarning(
      'Warning: browser storage rejected the write. This entry is kept for this session only and may disappear on reload.'
    );
  } else {
    clearStorageWarning();
  }
  const noteInput = $('#log-note');
  if (noteInput) {
    noteInput.value = '';
  }
  updateNotesNotice();
  updateLogTempHint();
  // Re-derive the urgent state so a new entry (urgent or normal) updates the
  // hero immediately; a normal reading never hides a recent logged emergency.
  renderAll();
  renderLog();
}

// ---------- Exports ----------

function currentExportState() {
  const preset = activePreset();
  const demoData = isDemoData();
  // P1 #5 (v16): per-entry provenance for the clinic print.
  const hasUserEntries = state.log.some((entry) => entry && entry.provenance === 'user');
  const hasDemoEntries = state.log.some((entry) => entry && entry.provenance === 'demo');
  return {
    generatedAt: new Date().toISOString(),
    now: Date.now(),
    acknowledgedAt: state.urgentAckAt,
    demoData,
    hasUserEntries,
    hasDemoEntries,
    preset: preset
      ? { id: preset.id, name: preset.name, regimen: preset.regimen, demoData }
      : null,
    thermalRisk: state.thermalRisk,
    neutropenia: state.neutropenia
      ? {
          notice: state.neutropenia.notice,
          exposureIndex: state.neutropenia.exposureIndex,
          redFlags: state.neutropenia.redFlags
        }
      : null,
    mlDemo: state.mlDemo
      ? {
          notice: state.mlDemo.notice,
          trainSize: state.mlDemo.trainSize,
          testSize: state.mlDemo.testSize,
          metrics: state.mlDemo.metrics,
          baseline: state.mlDemo.baseline,
          baselines: state.mlDemo.baselines,
          calibration: state.mlDemo.calibration,
          confidence: state.mlDemo.confidence,
          pipelineNotice: state.mlDemo.pipelineNotice,
          trainingLimitsNotice: state.mlDemo.trainingLimitsNotice
        }
      : null,
    logEntries: state.log
  };
}

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The handoff document carries its own page styles for standalone use. Inside
// the app they would restyle the live page, so styles.css handles print instead.
function fillPrintArea() {
  const area = $('#print-area');
  if (!area) {
    return;
  }
  // P1 F-3: compact print mode caps the log table and truncates notes so a
  // heavy shift still fits one page; the live preview and exports stay full.
  area.innerHTML = buildHandoffHtml({ ...currentExportState(), printCompact: true });
  for (const el of area.querySelectorAll('style, title, meta')) {
    el.remove();
  }
}

function handleExportPrint() {
  printMode = 'clinic';
  fillPrintArea();
  window.print();
}

function handleExportCsv() {
  downloadText('oncowarmth-caregiver-log.csv', buildCsv(state.log, { demoData: isDemoData() }), 'text/csv;charset=utf-8');
}

function handleExportJson() {
  downloadText('oncowarmth-report.json', buildJsonReport(currentExportState()), 'application/json;charset=utf-8');
}

// ---------- Field-Limited Visit Summary exports ----------

// Compile the field-limited visit summary context from live session state.
// Only the allowlisted fields are included: regimen, cycleDay, checklist
// readiness count, and per-entry timestamp/tempF/symptoms/coldExposureFlag.
// Names, free-text notes, and all other direct identifiers are never read or
// exported. Timestamps and health observations can still be sensitive; the
// export says so and tells the caregiver to review before sharing (P1 #7).
function currentVisitSummaryConfig() {
  const inputs = state.inputs || readInputs();
  return {
    logEntries: state.log,
    regimen: inputs.thermal.regimen,
    cycleDay: inputs.thermal.cycleDay,
    checklistMask: state.checklistMask,
    demoData: isDemoData(),
    generatedAt: new Date().toISOString()
  };
}

function handleVisitSummaryCsv() {
  downloadText(
    'oncowarmth-visit-summary.csv',
    buildVisitSummaryCsv(currentVisitSummaryConfig()),
    'text/csv;charset=utf-8'
  );
}

function handleVisitSummaryJson() {
  downloadText(
    'oncowarmth-visit-summary.json',
    buildVisitSummaryJson(currentVisitSummaryConfig()),
    'application/json;charset=utf-8'
  );
}

// ---------- Shift Handoff Card ----------

// Tracks which document the next print should produce: the clinic handoff
// summary or the Shift Handoff Card. The beforeprint listener respects it.
let printMode = 'clinic';

// Compute the current ML escalation probability for the handoff, or null
// when the score must stay hidden (urgent, hypothermia guard, invalid or
// unassessed temperature, or missing required planner inputs).
function currentMlProbability(inputs) {
  if (!state.mlDemo || !state.neutropenia) {
    return null;
  }
  const redFlags = state.neutropenia.redFlags;
  const urgent = Boolean(state.urgentState && state.urgentState.urgent);
  if (urgent || redFlags.hypothermia || redFlags.tempInvalid || !redFlags.tempAssessed) {
    return null;
  }
  const fieldStatus = readFieldStatus();
  for (const key of ['tempF', 'windMph', 'cycleDay']) {
    if (!fieldStatus[key].present) {
      return null;
    }
  }
  const t = inputs.thermal;
  const n = inputs.neutropenia;
  const wcF = windChillF(t.tempF, t.windMph);
  const anc = ancTrajectory(t.cycleDay, n.cycleLength);
  const features = computeFeatures({
    tempF: inputs.symptoms.tempF,
    cycleDay: t.cycleDay,
    windChillF: wcF,
    crowdDensity: n.crowdDensity,
    maskTier: n.maskTier,
    anc
  });
  return predictProbability(state.mlDemo.model, features);
}

function currentHandoffState() {
  const inputs = state.inputs || readInputs();
  // P1 #5 (v16): detect whether any log entry is a personal observation
  // (provenance 'user') so the handoff never stamps a personal emergency
  // under a scenario-wide "DEMO DATA, NOT A PATIENT" banner.
  const hasUserEntries = state.log.some(
    (entry) => entry && entry.provenance === 'user'
  );
  const hasDemoEntries = state.log.some(
    (entry) => entry && entry.provenance === 'demo'
  );
  return {
    generatedAt: new Date().toISOString(),
    now: Date.now(),
    acknowledgedAt: state.urgentAckAt,
    demoData: isDemoData(),
    hasUserEntries,
    hasDemoEntries,
    redFlags: state.neutropenia ? state.neutropenia.redFlags : null,
    urgentState: state.urgentState,
    thermalRisk: state.thermalRisk,
    logEntries: state.log,
    checklistMask: state.checklistMask,
    timelineCycle: state.timelineCycle,
    mlProbability: currentMlProbability(inputs)
  };
}

function renderHandoff() {
  const container = $('#handoff-preview');
  if (!container) {
    return;
  }
  container.innerHTML = buildShiftHandoffHtml(currentHandoffState());
}

// ---------- Bilingual Caregiver Quick Reference ----------

function currentQuickReferenceConfig() {
  const inputs = state.inputs || readInputs();
  return {
    lang: state.quickRefLang,
    regimen: inputs.thermal.regimen,
    cycleDay: inputs.thermal.cycleDay,
    demoData: isDemoData()
  };
}

function renderQuickReference() {
  const container = $('#quick-ref-card');
  if (!container) {
    return;
  }
  const model = buildQuickReferenceModel(currentQuickReferenceConfig());
  // Clear previous content safely, then append the freshly rendered card.
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
  container.appendChild(renderQuickReferenceDom(model, document));

  // Update the language toggle button label and pressed state. The button
  // displays the label of the language it switches TO: "Ver en español"
  // while the card shows English, "View in English" while it shows Spanish.
  // The button also declares the language of its own label (P2 language of
  // parts).
  const toggle = $('#quick-ref-lang-toggle');
  if (toggle) {
    toggle.textContent = quickRefToggleLabel(model.lang);
    toggle.setAttribute('aria-pressed', model.lang === 'es' ? 'true' : 'false');
    toggle.setAttribute('lang', model.lang === 'es' ? 'en' : 'es');
  }
}

function handleQuickRefLangToggle() {
  state.quickRefLang = state.quickRefLang === 'en' ? 'es' : 'en';
  savePreference(QUICK_REF_LANG_KEY, state.quickRefLang);
  renderQuickReference();
  renderTrajectory();
}

// ---------- 12-Hour Trajectory and Caregiver Escalation Drill ----------

// Read-only view of the log plus an in-memory practice sandbox. Nothing here
// saves, adds, or edits a log entry, and practice never calls renderAll.

let trajectoryChart = null;

function trajectoryUnit() {
  return normalizeDisplayUnit(state.trajectoryUnit || fieldValue('#input-oral-temp-unit'));
}

// A live urgent alert pauses practice, so a practice instruction can never
// sit beside a real one. This pauses on ANY active urgent state (current
// planner symptoms OR a logged event), including an untouched demo preset
// whose built-in symptoms raise a live banner such as the R-CHOP preset's
// "Call Oncology Triage Line Now" (P2 F-5): the drill must not stay open
// beside a visible call instruction, demo or not.
function realAlertActive() {
  const urgent = state.urgentState;
  return Boolean(urgent && urgent.urgent);
}

function drawTrajectoryChart() {
  const holder = $('#traj-chart');
  if (!holder || !trajectoryChart) {
    return;
  }
  const size = chartSize(holder, 24);
  holder.textContent = '';
  holder.appendChild(
    renderTrajectoryChart(document, trajectoryChart.model, {
      width: size.width,
      fontSize: size.fontSize,
      lang: state.quickRefLang,
      unit: trajectoryUnit(),
      reveal: trajectoryChart.reveal,
      emergencyActive: Boolean(state.urgentState && state.urgentState.tier === TIER_911)
    })
  );
}

function renderTrajectory() {
  const container = $('#traj-panel');
  if (!container) {
    return;
  }
  const lang = state.quickRefLang;
  const unit = trajectoryUnit();
  const copy = TRAJECTORY_COPY[lang];
  const paused = realAlertActive();
  if (paused) {
    state.drill = null;
  }

  const section = $('#trajectory-section');
  section.setAttribute('lang', lang);
  $('#trajectory-heading-text').textContent = copy.heading;
  $('#traj-practice-label').textContent = copy.practiceHeading;
  const langToggle = $('#traj-lang-toggle');
  langToggle.textContent = copy.langToggle;
  langToggle.setAttribute('lang', lang === 'es' ? 'en' : 'es');
  $('#traj-unit-toggle').textContent = copy.unitToggle[unit];
  for (const scenario of DRILL_SCENARIOS) {
    const btn = $('#traj-case-' + scenario.id);
    btn.textContent = copy.scenarios[scenario.id].button;
    btn.setAttribute('aria-pressed', state.drill && state.drill.id === scenario.id ? 'true' : 'false');
    btn.disabled = paused;
  }

  let panel;
  if (state.drill) {
    const rendered = renderDrillPanel(document, { drill: state.drill, lang, unit });
    panel = rendered.panel;
    trajectoryChart = { model: rendered.model, reveal: rendered.reveal };
  } else {
    const oral = (state.inputs || readInputs()).symptoms;
    const model = buildTrajectoryModel({
      logEntries: state.log,
      now: Date.now(),
      planner: { tempF: oral.tempF, demo: isDemoData() }
    });
    panel = renderLivePanel(document, {
      model,
      resolved: state.urgentState,
      lang,
      unit,
      paused,
      formatTime: (ms) =>
        new Date(ms).toLocaleTimeString(lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' })
    });
    trajectoryChart = { model, reveal: true };
  }
  container.textContent = '';
  container.appendChild(panel);
  drawTrajectoryChart();
}

// Called after every app-wide render. An open practice case is left alone, so
// planner edits never move focus, unless a real alert has just become active.
function refreshTrajectory() {
  if (state.drill && !realAlertActive()) {
    return;
  }
  renderTrajectory();
}

function focusById(id) {
  const target = document.getElementById(id);
  if (target) {
    target.focus();
  }
}

function startDrill(id) {
  if (!getScenario(id) || realAlertActive()) {
    return;
  }
  state.drill = { id, step: 1, action: null };
  renderTrajectory();
  focusById('traj-step');
}

function handleDrillClick(event) {
  const btn = event.target && event.target.closest ? event.target.closest('button') : null;
  if (!btn || !state.drill) {
    return;
  }
  const action = btn.getAttribute('data-drill-action');
  const command = btn.getAttribute('data-drill');
  if (DRILL_ACTIONS.includes(action) && buildDrillModel(state.drill.id, state.drill.step).isLastStep) {
    state.drill = { ...state.drill, action };
    renderTrajectory();
    focusById('traj-feedback-title');
  } else if (command === 'next') {
    state.drill = { ...state.drill, step: state.drill.step + 1 };
    renderTrajectory();
    focusById('traj-step');
  } else if (command === 'restart') {
    startDrill(state.drill.id);
  } else if (command === 'exit') {
    const id = state.drill.id;
    state.drill = null;
    renderTrajectory();
    focusById('traj-case-' + id);
  }
}

function fillHandoffPrintArea() {
  const area = $('#print-area');
  if (!area) {
    return;
  }
  // P1 F-3: compact print mode caps the log table and truncates notes so a
  // heavy shift still fits one page; the live preview and exports stay full.
  area.innerHTML = buildShiftHandoffHtml({ ...currentHandoffState(), printCompact: true });
  for (const el of area.querySelectorAll('style, title, meta')) {
    el.remove();
  }
  // Compact one-line 72-hour trend summary appended to the print sheet.
  // Styled to stay on a single printed line so the call sheet remains one
  // page on US Letter and A4.
  const trendModel = buildTrendSparklineModel({
    logEntries: state.log,
    now: Date.now(),
    demoData: isDemoData()
  });
  const trendLine = document.createElement('p');
  trendLine.className = 'handoff-trend-print-line';
  trendLine.textContent = buildTrendPrintLine(trendModel);
  // Compact one-line bilingual quick-reference summary, so the Caregiver
  // Call Sheet print DOM genuinely includes the quick reference exactly as
  // the README and Devpost pack describe. v15.1 P1: one complete instruction
  // segment per printed line, so the Spanish emergency instructions wrap as
  // whole sentences and are never cut mid-instruction on US Letter or A4.
  const quickRefSegments = buildQuickReferencePrintSegments(
    buildQuickReferenceModel(currentQuickReferenceConfig())
  );
  const card = area.querySelector('.handoff-card');
  const target = card || area;
  target.appendChild(trendLine);
  for (const segment of quickRefSegments) {
    const quickRefLine = document.createElement('p');
    quickRefLine.className = 'handoff-quickref-print-line';
    quickRefLine.textContent = segment;
    target.appendChild(quickRefLine);
  }
}

function handleHandoffPrint() {
  printMode = 'handoff';
  fillHandoffPrintArea();
  window.print();
}

function handleHandoffCopy() {
  const text = buildShiftHandoffText(currentHandoffState());
  const status = $('#handoff-copy-status');
  const done = () => {
    if (status) {
      status.textContent = 'Handoff text copied to the clipboard.';
      status.hidden = false;
    }
  };
  const fallback = () => {
    // Clipboard API unavailable: select the preview text so the caregiver
    // can copy manually. Never injects HTML.
    const preview = $('#handoff-preview');
    if (preview) {
      const range = document.createRange();
      range.selectNodeContents(preview);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
    if (status) {
      status.textContent = 'Clipboard unavailable. The handoff text is selected; press Ctrl+C or Cmd+C to copy.';
      status.hidden = false;
    }
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(done).catch(fallback);
  } else {
    fallback();
  }
}

function handleHandoffDownload() {
  downloadText(
    'oncowarmth-shift-handoff.txt',
    buildShiftHandoffText(currentHandoffState()),
    'text/plain;charset=utf-8'
  );
}

// ---------- Shareable caregiver plan links (#plan=) ----------

// Build the non-identifying plan object for the current session. Only
// scenario settings and view preferences are included; never names, notes,
// log entries, oral temperature readings, symptoms, or ML scores.
function currentPlan() {
  const inputs = state.inputs || readInputs();
  const preset = activePreset();
  const t = inputs.thermal;
  const n = inputs.neutropenia;
  return {
    presetId: preset ? preset.id : null,
    regimen: t.regimen,
    tempF: t.tempF,
    windMph: t.windMph,
    cycleDay: t.cycleDay,
    cycleCount: t.cycleCount,
    cycleLength: n.cycleLength,
    exposureMinutes: t.exposureMinutes,
    contacts: t.contacts,
    // v5 respiratory exposure inputs (non-PHI) so a shared custom plan
    // reproduces the sender's exact exposure index (P1 F-2).
    crowdDensity: n.crowdDensity,
    ventilation: n.ventilation,
    maskTier: n.maskTier,
    humidityPct: n.humidityPct,
    checklistMask: state.checklistMask,
    timelineCycle: state.timelineCycle,
    largeText: document.documentElement.classList.contains('large-text'),
    theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
    // v5 view preferences so the recipient sees the sender's unit and language.
    oralTempUnit: normalizeDisplayUnit(fieldValue('#input-oral-temp-unit')),
    lang: state.quickRefLang
  };
}

let planCopiedTimer = null;

function handlePlanCopy() {
  const btn = $('#plan-copy');
  const status = $('#plan-copy-status');
  const url = buildPlanUrl(currentPlan(), window.location.href);
  const reflect = () => {
    try {
      window.history.replaceState(null, '', url);
    } catch (err) {
      // replaceState can fail on some origins; the copy already succeeded.
    }
  };
  const showCopied = () => {
    reflect();
    if (btn) {
      btn.classList.add('copied');
      btn.textContent = 'Copied!';
      clearTimeout(planCopiedTimer);
      planCopiedTimer = setTimeout(() => {
        btn.classList.remove('copied');
        btn.textContent = 'Copy Plan Link';
      }, 2000);
    }
    if (status) {
      status.textContent = 'Plan link copied. It contains only non-identifying scenario settings.';
      status.hidden = false;
    }
  };
  const fallback = () => {
    reflect();
    if (status) {
      status.textContent = 'Clipboard unavailable. The plan link is now in the address bar; copy it from there.';
      status.hidden = false;
    }
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(url).then(showCopied).catch(fallback);
  } else {
    fallback();
  }
}

// Apply a custom (non-preset) plan onto the form. Non-encoded fields reset to
// the neutral custom defaults via startCustom, so a loaded link never inherits
// stale symptom or temperature values. v5 restores the respiratory exposure
// inputs (crowd, ventilation, mask, humidity) so the recipient's exposure
// index matches the sender's exactly (P1 F-2).
function applyCustomPlan(plan) {
  startCustom();
  setFormValue('#input-temp', plan.tempF);
  setFormValue('#input-wind', plan.windMph);
  setFormValue('#input-cycle-day', plan.cycleDay);
  setFormValue('#input-cycle-count', plan.cycleCount);
  setFormValue('#input-cycle-length', plan.cycleLength || 21);
  setFormValue('#input-exposure', plan.exposureMinutes);
  setFormValue('#input-regimen', plan.regimen);
  setFormChecked('#contact-iced', plan.contacts.icedDrink);
  setFormChecked('#contact-refrigerated', plan.contacts.refrigeratedItem);
  setFormChecked('#contact-baremetal', plan.contacts.bareMetal);
  setFormChecked('#contact-coldair', plan.contacts.coldAirInhalation);
  setFormValue('#input-crowd', Math.round((plan.crowdDensity ?? 0.4) * 100));
  setFormValue('#input-ventilation', Math.round((plan.ventilation ?? 0.5) * 100));
  setFormValue('#input-mask', plan.maskTier || 'none');
  setFormValue('#input-humidity', plan.humidityPct ?? 40);
  applyChecklistMask(plan.checklistMask);
  applyTimelineCycle(plan.timelineCycle);
  updatePersonaUi();
  renderAll();
}

// Read a #plan= hash on load. Returns true when a valid plan was applied.
// Hostile or malformed payloads fall back silently to the default scenario
// with zero console errors. ALL hash/preset state is applied inside one
// batch before a single render (P1 #14), including on hashchange, so no
// surface ever previews a stale half-applied handoff.
function applyPlanFromHash() {
  const payload = extractPlanPayload(window.location.hash);
  if (payload === null) {
    return false;
  }
  const result = decodePlan(payload);
  if (!result.ok) {
    return false;
  }
  const plan = result.plan;
  // F-9: warn before a pasted plan link wipes unsaved typed planner input.
  // On a fresh load the form is not dirty, so this only fires on hashchange
  // in an already-edited tab.
  if (state.formDirty) {
    const ok = window.confirm(
      'Applying this plan link will replace the details currently typed in the planner. Continue?'
    );
    if (!ok) {
      return false;
    }
  }
  batchRender(() => {
    // F-9: a shared plan link never overwrites the recipient's own saved
    // theme or large-text preference. The link's theme/large-text keys are
    // still decoded for backwards compatibility but are NOT applied over the
    // recipient's view, so opening a link leaves their personal light/dark
    // theme and large-text settings untouched.
    if (plan.presetId) {
      applyPreset(plan.presetId);
      applyChecklistMask(plan.checklistMask);
      applyTimelineCycle(plan.timelineCycle);
    } else {
      applyCustomPlan(plan);
    }
    // v5: reproduce the sender's oral-temp unit and quick-ref language on both
    // branches so the exposure index, unit, and language match exactly (F-2).
    if (plan.oralTempUnit) {
      setFormValue('#input-oral-temp-unit', normalizeDisplayUnit(plan.oralTempUnit));
    }
    if (plan.lang) {
      state.quickRefLang = normalizeLang(plan.lang);
      savePreference(QUICK_REF_LANG_KEY, state.quickRefLang);
    }
  });
  state.formDirty = false;
  return true;
}

// ---------- 7-day cold-sensitivity and symptom pattern strip ----------

function renderSevenDayStrip() {
  const container = $('#strip-7day');
  if (!container) {
    return;
  }
  const inputs = state.inputs || readInputs();
  const model = buildSevenDayModel({
    cycleDay: inputs.thermal.cycleDay,
    cycleLength: inputs.neutropenia.cycleLength,
    cycleCount: inputs.thermal.cycleCount,
    regimen: inputs.thermal.regimen,
    thermalInput: inputs.thermal,
    logEntries: state.log,
    now: Date.now(),
    demoData: isDemoData()
  });
  const size = chartSize(container, 30);
  container.innerHTML = buildSevenDayStrip(model, {
    width: size.width,
    fontSize: size.fontSize,
    title: '7-day cold-sensitivity and symptom pattern strip (illustrative educational pattern, not a forecast)'
  });
  const caption = $('#strip-7day-caption');
  if (caption) {
    caption.textContent = buildSevenDayCaption(model);
  }
}

// ---------- Show me tour ----------

function clearDemoFocus() {
  const focused = document.querySelectorAll('.demo-focus');
  for (const el of focused) {
    el.classList.remove('demo-focus');
  }
}

function showDemoStep(index) {
  const dock = $('#demo-dock');
  if (!dock) {
    return;
  }
  if (index < 0 || index >= DEMO_STEPS.length) {
    resetDemo();
    return;
  }
  state.demoStep = index;
  const step = DEMO_STEPS[index];
  dock.hidden = false;
  const count = $('#demo-step-count');
  if (count) {
    count.textContent = 'Step ' + (index + 1) + ' of ' + DEMO_STEPS.length;
  }
  const title = $('#demo-title');
  if (title) {
    title.textContent = step.title;
  }
  const body = $('#demo-body');
  if (body) {
    body.textContent = step.body;
  }
  const prev = $('#demo-prev');
  if (prev) {
    prev.disabled = index === 0;
  }
  const next = $('#demo-next');
  if (next) {
    next.textContent = index === DEMO_STEPS.length - 1 ? 'Finish' : 'Next';
  }
  clearDemoFocus();
  const target = document.querySelector(step.target);
  if (target) {
    target.classList.add('demo-focus');
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start'
    });
  }
}

function startDemo() {
  showDemoStep(0);
}

function nextDemoStep() {
  if (state.demoStep >= DEMO_STEPS.length - 1) {
    resetDemo();
    return;
  }
  showDemoStep(state.demoStep + 1);
}

function prevDemoStep() {
  if (state.demoStep <= 0) {
    return;
  }
  showDemoStep(state.demoStep - 1);
}

function resetDemo() {
  state.demoStep = -1;
  clearDemoFocus();
  const dock = $('#demo-dock');
  if (dock) {
    dock.hidden = true;
  }
}

// ---------- Service worker ----------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  const protocol = window.location.protocol;
  if (protocol !== 'http:' && protocol !== 'https:') {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline caching is a progressive enhancement; ignore failures.
    });
  });
}

// ---------- Wiring ----------

function bindEvents() {
  const form = $('#inputs-form');
  if (form) {
    // Any manual edit switches the persona label to Custom, then rerenders.
    // Real user input also marks the form dirty so a pasted plan link warns
    // before wiping unsaved typed values (F-9).
    form.addEventListener('input', () => {
      state.formDirty = true;
      markCustom();
      renderAll();
    });
    form.addEventListener('change', () => {
      state.formDirty = true;
      markCustom();
      renderAll();
    });
  }
  const customBtn = $('#custom-start');
  if (customBtn) {
    customBtn.addEventListener('click', () => {
      startCustom();
      state.formDirty = false;
    });
  }
  const themeBtn = $('#theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      savePreference(THEME_KEY, next);
    });
  }
  const largeBtn = $('#large-text-toggle');
  if (largeBtn) {
    largeBtn.addEventListener('click', () => {
      const on = !document.documentElement.classList.contains('large-text');
      applyLargeText(on);
      renderCharts(state.inputs);
      renderSevenDayStrip();
      renderCycleTimeline();
      renderTrendSparkline();
      drawTrajectoryChart();
      savePreference(LARGE_TEXT_KEY, on ? 'on' : 'off');
    });
  }
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      renderCharts(state.inputs);
      renderSevenDayStrip();
      renderCycleTimeline();
      renderTrendSparkline();
      drawTrajectoryChart();
    }, 120);
  });
  // Printing from the browser menu gets the same document as the last
  // print button pressed: the clinic handoff or the Shift Handoff Card.
  window.addEventListener('beforeprint', () => {
    if (printMode === 'handoff') {
      fillHandoffPrintArea();
    } else {
      fillPrintArea();
    }
  });
  const logForm = $('#log-form');
  if (logForm) {
    logForm.addEventListener('submit', handleLogSubmit);
    logForm.addEventListener('input', () => {
      handleLogFormSymptomChange();
    });
    logForm.addEventListener('change', () => {
      handleLogFormSymptomChange();
    });
  }
  // P2 F-7: re-render the log list when the log form's C/F unit selector
  // changes so every row immediately reflects the active display unit.
  const logUnit = $('#log-temp-unit');
  if (logUnit) {
    logUnit.addEventListener('change', () => {
      renderLog();
    });
  }
  // The urgent acknowledgment button lives inside the re-rendered hero, so it
  // is bound by delegation on the stable container.
  const summary = $('#impact-summary');
  if (summary) {
    summary.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target.closest('#urgent-ack') : null;
      if (!target) {
        return;
      }
      state.urgentAckAt = new Date().toISOString();
      savePreference(URGENT_ACK_KEY, state.urgentAckAt);
      // P1 #4 (v16): re-render EVERY surface after acknowledgment, not just
      // the hero. The log rows, banners, handoff, and prints all consume the
      // same resolver and must all reflect the acknowledged state.
      renderAll();
      renderLog();
    });
  }
  const clearBtn = $('#log-clear');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      // Deletion is confirmed first (P2): clearing removes active warnings
      // too, so it must never happen silently.
      if (state.log.length > 0) {
        const ok = window.confirm(
          'Clear the entire caregiver log? This deletes all ' + state.log.length +
          ' entries, including any active warnings. This cannot be undone.'
        );
        if (!ok) {
          return;
        }
      }
      const result = clearLogWithStatus();
      state.log = result.entries;
      if (!result.ok) {
        showStorageWarning(
          'Warning: browser storage rejected the deletion. The cleared log may reappear on reload.'
        );
      } else {
        clearStorageWarning();
      }
      const triage = $('#log-triage');
      if (triage) {
        triage.hidden = true;
        triage.innerHTML = '';
      }
      renderAll();
      renderLog();
    });
  }
  const printBtn = $('#export-print');
  if (printBtn) {
    printBtn.addEventListener('click', handleExportPrint);
  }
  const csvBtn = $('#export-csv');
  if (csvBtn) {
    csvBtn.addEventListener('click', handleExportCsv);
  }
  const jsonBtn = $('#export-json');
  if (jsonBtn) {
    jsonBtn.addEventListener('click', handleExportJson);
  }
  const visitCsvBtn = $('#visit-summary-csv');
  if (visitCsvBtn) {
    visitCsvBtn.addEventListener('click', handleVisitSummaryCsv);
  }
  const visitJsonBtn = $('#visit-summary-json');
  if (visitJsonBtn) {
    visitJsonBtn.addEventListener('click', handleVisitSummaryJson);
  }
  const handoffPrintBtn = $('#handoff-print');
  if (handoffPrintBtn) {
    handoffPrintBtn.addEventListener('click', handleHandoffPrint);
  }
  const handoffCopyBtn = $('#handoff-copy');
  if (handoffCopyBtn) {
    handoffCopyBtn.addEventListener('click', handleHandoffCopy);
  }
  const handoffDownloadBtn = $('#handoff-download');
  if (handoffDownloadBtn) {
    handoffDownloadBtn.addEventListener('click', handleHandoffDownload);
  }
  const planCopyBtn = $('#plan-copy');
  if (planCopyBtn) {
    planCopyBtn.addEventListener('click', handlePlanCopy);
  }
  const quickRefToggleBtn = $('#quick-ref-lang-toggle');
  if (quickRefToggleBtn) {
    quickRefToggleBtn.addEventListener('click', handleQuickRefLangToggle);
  }
  const trajLangBtn = $('#traj-lang-toggle');
  if (trajLangBtn) {
    trajLangBtn.addEventListener('click', handleQuickRefLangToggle);
  }
  const trajUnitBtn = $('#traj-unit-toggle');
  if (trajUnitBtn) {
    trajUnitBtn.addEventListener('click', () => {
      state.trajectoryUnit = trajectoryUnit() === 'F' ? 'C' : 'F';
      renderTrajectory();
    });
  }
  for (const scenario of DRILL_SCENARIOS) {
    const btn = $('#traj-case-' + scenario.id);
    if (btn) {
      btn.addEventListener('click', () => startDrill(scenario.id));
    }
  }
  const trajPanel = $('#traj-panel');
  if (trajPanel) {
    trajPanel.addEventListener('click', handleDrillClick);
  }
  // Readiness checklist checkboxes are re-rendered on every state change, so
  // bind by delegation on the stable zones container.
  const readinessZones = $('#readiness-zones');
  if (readinessZones) {
    readinessZones.addEventListener('change', handleChecklistChange);
  }
  // Apply a shared plan link pasted into an already-open tab. A hashchange to
  // a valid #plan= applies it; an invalid or absent plan leaves the current
  // session untouched (applyPlanFromHash is a no-op then). In-page anchors
  // such as #log-section never match the plan prefix, so they are unaffected.
  window.addEventListener('hashchange', () => {
    applyPlanFromHash();
  });
  // Cross-tab synchronization (P1 #4, v16): when another tab writes the log,
  // merge by stable entry ID so two tabs never drop each other's rows (a 911
  // event is never lost to a stale in-memory array). When another tab CLEARS
  // the log (stored empty + generation > 0), the local copy is REPLACED, not
  // merged, so a cleared emergency is never resurrected. Acknowledgment
  // changes on URGENT_ACK_KEY also propagate across tabs.
  window.addEventListener('storage', (event) => {
    if (event.key === URGENT_ACK_KEY) {
      state.urgentAckAt = loadPreference(URGENT_ACK_KEY);
      renderAll();
      renderLog();
      return;
    }
    if (event.key !== STORAGE_KEY && event.key !== STORAGE_GENERATION_KEY) {
      return;
    }
    const report = loadLogWithReport();
    // P1 #4 (v16): detect a cross-tab clear. When the stored log is empty and
    // the generation counter is above zero, another tab cleared the log;
    // replace the local copy instead of merging stale entries back.
    let isClear = false;
    if (report.entries.length === 0 && state.log.length > 0) {
      try {
        const genRaw = window.localStorage.getItem(STORAGE_GENERATION_KEY);
        const gen = genRaw === null ? 0 : Number(genRaw);
        if (Number.isFinite(gen) && gen > 0) {
          isClear = true;
        }
      } catch (err) {
        isClear = false;
      }
    }
    if (isClear) {
      state.log = [];
    } else {
      state.log = mergeEntries(state.log, report.entries);
    }
    if (report.dropped > 0) {
      showStorageWarning(
        'Warning: ' + report.dropped + ' corrupt log ' +
        (report.dropped === 1 ? 'row was' : 'rows were') +
        ' skipped while reading browser storage. Valid entries were preserved.'
      );
    }
    renderAll();
    renderLog();
  });
  const demoStart = $('#demo-start');
  if (demoStart) {
    demoStart.addEventListener('click', startDemo);
  }
  const demoNext = $('#demo-next');
  if (demoNext) {
    demoNext.addEventListener('click', nextDemoStep);
  }
  const demoPrev = $('#demo-prev');
  if (demoPrev) {
    demoPrev.addEventListener('click', prevDemoStep);
  }
  const demoSkip = $('#demo-skip');
  if (demoSkip) {
    demoSkip.addEventListener('click', resetDemo);
  }
  const demoReset = $('#demo-reset');
  if (demoReset) {
    demoReset.addEventListener('click', resetDemo);
  }
}

function init() {
  initTheme();
  initLargeText();
  renderPresetButtons();
  bindEvents();
  state.mlDemo = runDemo();
  renderMlMetrics();
  // Validated load (P1 #23): corrupt rows such as [null] are skipped without
  // crashing initialization, valid records are preserved, and recovery is
  // explained to the caregiver.
  const logReport = loadLogWithReport();
  state.log = logReport.entries;
  if (logReport.dropped > 0) {
    showStorageWarning(
      'Warning: ' + logReport.dropped + ' corrupt log ' +
      (logReport.dropped === 1 ? 'row was' : 'rows were') +
      ' skipped while reading browser storage. Valid entries were preserved.'
    );
  }
  state.urgentAckAt = loadPreference(URGENT_ACK_KEY);
  const savedChecklist = loadPreference(CHECKLIST_KEY);
  state.checklistMask = savedChecklist !== null ? Number(savedChecklist) || 0 : 0;
  const savedTimelineCycle = loadPreference(TIMELINE_CYCLE_KEY);
  state.timelineCycle = savedTimelineCycle !== null ? clampCycle(Number(savedTimelineCycle)) : 1;
  const savedQuickRefLang = loadPreference(QUICK_REF_LANG_KEY);
  state.quickRefLang = normalizeLang(savedQuickRefLang);
  applyPreset(DEFAULT_PRESET_ID);
  // A valid #plan= link overrides the default scenario and view preferences;
  // hostile or malformed links fall back to the default silently.
  applyPlanFromHash();
  renderLog();
  updateNotesNotice();
  updateLogTempHint();
  registerServiceWorker();
}

init();
