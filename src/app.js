// OncoWarmth application controller. Zero backend, zero build step.
// All computation happens on-device; the only persistence is localStorage.

import {
  computeThermalRisk,
  build24HourCurve,
  windChillF,
  BOUNDARY_SHORT,
  RISK_BANDS
} from './engine/thermal-risk.js';
import {
  ancTrajectory,
  buildAncTimeline,
  respiratoryExposureIndex,
  evaluateRedFlags,
  ANC_NOTICE,
  ANC_BASELINE,
  TRIAGE_BANNER,
  FEVER_THRESHOLD_F
} from './engine/neutropenia.js';
import {
  runDemo,
  predictProbability,
  computeFeatures,
  MODEL_NOTICE
} from './engine/ml-triage.js';
import { PRESETS, getPreset, DEFAULT_PRESET_ID } from './engine/presets.js';
import {
  buildCsv,
  buildJsonReport,
  buildHandoffHtml,
  escapeHtml
} from './engine/export.js';
import { buildLineChart, buildRiskGauge, buildCycleRibbon } from './charts.js';
import {
  loadLog,
  addEntry,
  clearLog,
  loadPreference,
  savePreference,
  THEME_KEY,
  LARGE_TEXT_KEY
} from './storage.js';

const state = {
  presetId: DEFAULT_PRESET_ID,
  inputs: null,
  thermalRisk: null,
  neutropenia: null,
  mlDemo: null,
  log: [],
  demoStep: -1,
  freshPreset: false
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
    body: 'Four realistic scenarios cover oxaliplatin cold sensitivity, an R-CHOP nadir day, cumulative taxane neuropathy, and a low-risk recovery day. Selecting one fills every input instantly.'
  },
  {
    target: '#inputs-section',
    title: 'Tune conditions and cycle',
    body: 'Adjust temperature, wind, cycle day, cycle count, contact exposures, crowd, ventilation, mask tier, humidity, and current symptoms. Every result recomputes on-device as you type.'
  },
  {
    target: '#thermal-section',
    title: 'Read the Thermal Trigger Risk Index',
    body: 'A transparent 0 to 100 index with a severity band, a full component breakdown (wind chill, post-infusion sensitivity, contact shock, airway exposure), tailored protection actions, and a 24-hour risk curve.'
  },
  {
    target: '#neutropenia-section',
    title: 'Watch the ANC nadir and red flags',
    body: 'An illustrative textbook ANC trajectory (never a lab measurement) pairs with a winter respiratory exposure index. Entering a temperature of 100.4 F or any red flag raises the urgent triage banner.'
  },
  {
    target: '#ml-section',
    title: 'Inspect the on-device ML demo and exports',
    body: 'A genuine logistic regression trains in your browser on a seeded synthetic cohort and reports held-out ROC-AUC, Brier score, precision, recall, and F1 against a majority baseline. Scroll down for the caregiver log and the print, CSV, and JSON exports.'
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
  return {
    thermal: {
      tempF: num('#input-temp', 40),
      windMph: num('#input-wind', 5),
      cycleDay: num('#input-cycle-day', 1),
      cycleCount: num('#input-cycle-count', 1),
      exposureMinutes: num('#input-exposure', 30),
      contacts: {
        icedDrink: checked('#contact-iced'),
        refrigeratedItem: checked('#contact-refrigerated'),
        bareMetal: checked('#contact-baremetal'),
        coldAirInhalation: checked('#contact-coldair')
      }
    },
    neutropenia: {
      cycleLength: num('#input-cycle-length', 21) === 14 ? 14 : 21,
      cycleCount: num('#input-cycle-count', 1),
      crowdDensity: num('#input-crowd', 40) / 100,
      ventilation: num('#input-ventilation', 50) / 100,
      maskTier: fieldValue('#input-mask') || 'none',
      humidityPct: num('#input-humidity', 40)
    },
    symptoms: {
      tempF: num('#input-oral-temp', 98.6),
      shakingChills: checked('#flag-chills'),
      shortnessOfBreath: checked('#flag-breath'),
      confusion: checked('#flag-confusion'),
      persistentVomiting: checked('#flag-vomiting')
    }
  };
}

// ---------- Presets ----------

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
  const t = preset.thermal;
  setFormValue('#input-temp', t.tempF);
  setFormValue('#input-wind', t.windMph);
  setFormValue('#input-cycle-day', t.cycleDay);
  setFormValue('#input-cycle-count', t.cycleCount);
  setFormValue('#input-exposure', t.exposureMinutes);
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
  setFormChecked('#flag-chills', s.shakingChills);
  setFormChecked('#flag-breath', s.shortnessOfBreath);
  setFormChecked('#flag-confusion', s.confusion);
  setFormChecked('#flag-vomiting', s.persistentVomiting);

  for (const p of PRESETS) {
    const btn = $('#preset-' + p.id);
    if (btn) {
      btn.setAttribute('aria-pressed', p.id === id ? 'true' : 'false');
    }
  }
  const summary = $('#preset-summary');
  if (summary) {
    summary.textContent = preset.name + '. ' + preset.summary;
  }
  state.freshPreset = true;
  renderAll();
  state.freshPreset = false;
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
  container.innerHTML =
    '<div class="split"><div>' +
    '<div class="risk-hero">' +
    '<span class="risk-score">' + escapeHtml(risk.score) + '</span>' +
    '<span class="risk-band ' + bandClass(risk.band) + '">' + escapeHtml(risk.band) + ' risk</span>' +
    '</div>' +
    bandScale(risk.score, risk.band) +
    '<table class="component-table"><tr><th>Component</th><th>Points</th></tr>' + rows + '</table>' +
    '</div><div>' +
    '<h3>Tailored winter protection actions</h3>' +
    '<ul class="action-list">' + actions + '</ul>' +
    '</div></div>' +
    '<dl class="fact-list">' +
    factItem('Air temperature', risk.input.tempF + ' F (' + risk.tempC + ' C)') +
    factItem('Wind', risk.input.windMph + ' mph (' + risk.windKmh + ' km/h)') +
    factItem('Wind chill', risk.windChillF + ' F (' + risk.windChillC + ' C)') +
    factItem('Treatment cycle', 'Day ' + risk.input.cycleDay + ' of cycle ' + risk.input.cycleCount) +
    factItem(
      'Cold sensitivity',
      Math.round(risk.sensitivity.value * 100) + ' percent (acute ' + Math.round(risk.sensitivity.acute * 100) +
        ', baseline ' + Math.round(risk.sensitivity.baseline * 100) + ')'
    ) +
    '</dl>';
}

function renderNeutropenia(inputs) {
  const n = inputs.neutropenia;
  const exposure = respiratoryExposureIndex(n);
  const redFlags = evaluateRedFlags(inputs.symptoms);
  state.neutropenia = {
    notice: ANC_NOTICE,
    exposureIndex: exposure,
    redFlags,
    timeline: buildAncTimeline(n.cycleLength, { cycleCount: n.cycleCount })
  };

  const notice = $('#anc-notice');
  if (notice) {
    notice.textContent = ANC_NOTICE;
  }

  const banner = $('#redflag-banner');
  if (banner) {
    if (redFlags.urgent) {
      banner.hidden = false;
      banner.innerHTML =
        escapeHtml(TRIAGE_BANNER) +
        '<span class="redflag-reasons">Reasons: ' +
        escapeHtml(redFlags.reasonLabels.join('; ')) +
        '. ' +
        escapeHtml(redFlags.guidance) +
        '</span>';
    } else {
      banner.hidden = true;
      banner.innerHTML = '';
    }
  }

  const container = $('#exposure-result');
  if (container) {
    const comp = exposure.components;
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
      (redFlags.urgent ? '' : '<p class="risk-meta">No urgent red flags from the entered values.</p>');
  }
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
  el.innerHTML =
    'Current inputs score <strong>' +
    escapeHtml(Math.round(p * 100)) +
    ' percent</strong> symptom-escalation risk under the synthetic demonstration model. ' +
    'Illustrative ANC used for this estimate: ' +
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
      title: '24-hour wind chill and thermal risk curve',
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
  const timeline = buildAncTimeline(n.cycleLength, { cycleCount: n.cycleCount });
  const today = inputs.thermal.cycleDay;
  const chartAnc = $('#chart-anc');
  if (chartAnc) {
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
      xBands: [{ from: 7, to: 14, label: 'Expected nadir window', fill: 'var(--tint-window)' }],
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

function renderLogChart() {
  const container = $('#chart-log');
  if (!container) {
    return;
  }
  if (state.log.length === 0) {
    container.innerHTML = '<p class="log-empty">No log entries yet. Add an oral temperature above to see the chart.</p>';
    return;
  }
  const temps = state.log.map((e) => Number(e.tempF)).filter((v) => Number.isFinite(v));
  const min = Math.min.apply(null, temps.concat([FEVER_THRESHOLD_F])) - 0.5;
  const max = Math.max.apply(null, temps.concat([FEVER_THRESHOLD_F])) + 0.5;
  const points = state.log.map((e, i) => ({ x: i + 1, y: Number(e.tempF) }));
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

function renderLog() {
  const list = $('#log-list');
  if (!list) {
    return;
  }
  if (state.log.length === 0) {
    list.innerHTML = '<li class="log-empty">No entries yet. This log is stored only in this browser.</li>';
  } else {
    list.innerHTML = state.log
      .map((entry) => {
        const when = escapeHtml(displayTime(entry.timestamp));
        return (
          '<li><span class="log-time">' + when + '</span><strong>' + escapeHtml(entry.tempF) + ' F</strong><span>' +
          escapeHtml(entry.symptom === 'None' ? 'No symptom' : entry.symptom) + '</span>' +
          (entry.note ? '<span class="log-note">' + escapeHtml(entry.note) + '</span>' : '') +
          (entry.triage ? '<span class="log-urgent">URGENT: call oncology triage line</span>' : '') +
          '</li>'
        );
      })
      .join('');
  }
  renderLogChart();
}

function renderImpactHero(inputs) {
  const container = $('#impact-summary');
  if (!container) {
    return;
  }
  const preset = getPreset(state.presetId);
  const risk = state.thermalRisk;
  const neutro = state.neutropenia;
  if (!preset || !risk || !neutro) {
    return;
  }
  const flags = neutro.redFlags;
  const topAction = risk.actions.length > 0 ? risk.actions[0] : '';

  // The heading states the finding itself. An urgent red flag always outranks
  // the cold-comfort score, so the triage call leads whenever one is present.
  const heading = $('#impact-heading');
  if (heading) {
    heading.innerHTML = flags.urgent
      ? escapeHtml(TRIAGE_BANNER)
      : '<span class="ink-' + risk.band.toLowerCase() + '">' + escapeHtml(risk.band) +
        ' risk</span> of cold-triggered nerve pain right now';
  }
  const hero = $('#impact-hero');
  if (hero) {
    hero.classList.toggle('is-urgent', flags.urgent);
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
  const cycleText =
    'Cold sensitivity peaks near day ' + peak.day + '. The illustrative ANC low falls near day ' + nadir.day +
    ', when infection precautions matter most.';
  const cycleNote = 'Textbook pattern, not a lab result.';

  const symptomText = flags.urgent
    ? flags.reasonLabels.join('; ')
    : 'No urgent red flags from the entered symptoms.';
  const oral = flags.tempF === null ? 'Not entered' : flags.tempF + ' F';

  container.innerHTML =
    '<p class="impact-profile">Active profile: <strong>' + escapeHtml(preset.name) + '</strong>, ' +
    escapeHtml(preset.regimen) + '</p>' +
    '<div class="impact-layout">' +
    '<div class="impact-gauge">' +
    buildRiskGauge({ score: risk.score, band: risk.band, bands: RISK_BANDS, title: 'Thermal Trigger Risk Index' }) +
    '<p><span class="risk-band ' + bandClass(risk.band) + '">' + escapeHtml(risk.band) + ' cold risk</span></p>' +
    '</div>' +
    '<div class="impact-detail">' +
    '<div class="impact-action"><p><strong>Do this now:</strong> ' +
    escapeHtml(flags.urgent ? flags.guidance : topAction) + '</p>' +
    (flags.urgent ? '<p class="impact-secondary">' + escapeHtml(topAction) + '</p>' : '') +
    '</div>' +
    '<dl class="impact-figures">' +
    '<div><dt>Wind chill</dt><dd><span class="figure">' + escapeHtml(risk.windChillF) + ' F</span>' +
    '<span class="figure-note">Air ' + escapeHtml(risk.input.tempF) + ' F, wind ' + escapeHtml(risk.input.windMph) + ' mph</span></dd></div>' +
    '<div><dt>Winter infection exposure</dt><dd><span class="figure">' + escapeHtml(neutro.exposureIndex.index) +
    '<small> / 100</small></span><span class="meter" aria-hidden="true"><span style="width:' +
    escapeHtml(neutro.exposureIndex.index) + '%"></span></span></dd></div>' +
    '<div class="' + (flags.urgent ? 'impact-urgent' : '') + '"><dt>Oral temperature</dt><dd><span class="figure">' +
    escapeHtml(oral) + '</span><span class="figure-note">' + escapeHtml(symptomText) + '</span></dd></div>' +
    '</dl>' +
    '</div>' +
    '</div>' +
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

function renderAll() {
  const inputs = readInputs();
  state.inputs = inputs;
  for (const out of document.querySelectorAll('output[for]')) {
    out.textContent = fieldValue('#' + out.getAttribute('for'));
  }
  renderThermal(inputs);
  renderNeutropenia(inputs);
  renderImpactHero(inputs);
  renderMlScenario(inputs);
  renderCharts(inputs);
  renderRiskStatus();
}

// The single polite live region. It is rewritten only when the concise
// summary string actually changes (urgent triage state or thermal risk
// band), so screen readers are never spammed on every keystroke.
function renderRiskStatus() {
  const statusEl = $('#risk-status');
  if (!statusEl) {
    return;
  }
  const urgent = Boolean(state.neutropenia && state.neutropenia.redFlags && state.neutropenia.redFlags.urgent);
  const band = state.thermalRisk ? state.thermalRisk.band : '';
  const newStatus = urgent
    ? 'Urgent: call oncology triage line now'
    : band
      ? 'Risk level: ' + band
      : '';
  if (statusEl.textContent !== newStatus) {
    statusEl.textContent = newStatus;
  }
}

// ---------- Caregiver log ----------

function symptomFlags(symptom) {
  return {
    shakingChills: symptom === 'Chills',
    shortnessOfBreath: symptom === 'Shortness of breath',
    persistentVomiting: symptom === 'Vomiting',
    confusion: symptom === 'Confusion'
  };
}

function handleLogSubmit(event) {
  event.preventDefault();
  const tempF = num('#log-temp', NaN);
  if (!Number.isFinite(tempF)) {
    return;
  }
  const symptom = fieldValue('#log-symptom') || 'None';
  const note = fieldValue('#log-note');
  const flags = symptomFlags(symptom);
  const evaluation = evaluateRedFlags({ tempF, ...flags });
  const entry = {
    timestamp: new Date().toISOString(),
    tempF,
    symptom,
    note,
    triage: evaluation.urgent
  };
  state.log = addEntry(state.log, entry);
  const triage = $('#log-triage');
  if (triage) {
    if (evaluation.urgent) {
      triage.hidden = false;
      triage.innerHTML =
        escapeHtml(TRIAGE_BANNER) +
        '<span class="redflag-reasons">Reasons: ' +
        escapeHtml(evaluation.reasonLabels.join('; ')) +
        '. ' +
        escapeHtml(evaluation.guidance) +
        '</span>';
    } else {
      triage.hidden = true;
      triage.innerHTML = '';
    }
  }
  const noteInput = $('#log-note');
  if (noteInput) {
    noteInput.value = '';
  }
  renderLog();
}

// ---------- Exports ----------

function currentExportState() {
  const preset = getPreset(state.presetId);
  return {
    generatedAt: new Date().toISOString(),
    preset: preset ? { id: preset.id, name: preset.name, regimen: preset.regimen } : null,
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
          baseline: state.mlDemo.baseline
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
  area.innerHTML = buildHandoffHtml(currentExportState());
  for (const el of area.querySelectorAll('style, title, meta')) {
    el.remove();
  }
}

function handleExportPrint() {
  fillPrintArea();
  window.print();
}

function handleExportCsv() {
  downloadText('oncowarmth-caregiver-log.csv', buildCsv(state.log), 'text/csv;charset=utf-8');
}

function handleExportJson() {
  downloadText('oncowarmth-report.json', buildJsonReport(currentExportState()), 'application/json;charset=utf-8');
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
    form.addEventListener('input', renderAll);
    form.addEventListener('change', renderAll);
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
      savePreference(LARGE_TEXT_KEY, on ? 'on' : 'off');
    });
  }
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderCharts(state.inputs), 120);
  });
  // Printing from the browser menu gets the same handoff summary as the button.
  window.addEventListener('beforeprint', fillPrintArea);
  const logForm = $('#log-form');
  if (logForm) {
    logForm.addEventListener('submit', handleLogSubmit);
  }
  const clearBtn = $('#log-clear');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.log = clearLog();
      const triage = $('#log-triage');
      if (triage) {
        triage.hidden = true;
        triage.innerHTML = '';
      }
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
  state.log = loadLog();
  applyPreset(DEFAULT_PRESET_ID);
  renderLog();
  registerServiceWorker();
}

init();
