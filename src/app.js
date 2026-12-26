// OncoWarmth application controller. Zero backend, zero build step.
// All computation happens on-device; the only persistence is localStorage.

import {
  computeThermalRisk,
  build24HourCurve,
  windChillF,
  BOUNDARY_SHORT
} from './engine/thermal-risk.js';
import {
  ancTrajectory,
  buildAncTimeline,
  respiratoryExposureIndex,
  evaluateRedFlags,
  ANC_NOTICE,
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
import { buildLineChart } from './charts.js';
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
  demoStep: -1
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
  renderAll();
}

// ---------- Rendering ----------

function bandClass(band) {
  return 'band-' + String(band).toLowerCase();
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
        '<tr><td>' + escapeHtml(r[0]) + '</td><td>' + escapeHtml(r[1]) + ' / ' + escapeHtml(r[2]) + '</td></tr>'
    )
    .join('');
  const actions = risk.actions.map((a) => '<li>' + escapeHtml(a) + '</li>').join('');
  container.innerHTML =
    '<div class="risk-hero">' +
    '<span class="risk-score">' + escapeHtml(risk.score) + '</span>' +
    '<span class="risk-band ' + bandClass(risk.band) + '">' + escapeHtml(risk.band) + ' risk</span>' +
    '</div>' +
    '<p class="risk-meta">Air ' + escapeHtml(risk.input.tempF) + ' F (' + escapeHtml(risk.tempC) +
    ' C), wind ' + escapeHtml(risk.input.windMph) + ' mph (' + escapeHtml(risk.windKmh) +
    ' km/h). Wind chill ' + escapeHtml(risk.windChillF) + ' F (' + escapeHtml(risk.windChillC) +
    ' C). Cycle day ' + escapeHtml(risk.input.cycleDay) + ' of cycle ' + escapeHtml(risk.input.cycleCount) +
    '. Cold sensitivity ' + escapeHtml(Math.round(risk.sensitivity.value * 100)) + ' percent ' +
    '(acute ' + escapeHtml(Math.round(risk.sensitivity.acute * 100)) + ', baseline ' +
    escapeHtml(Math.round(risk.sensitivity.baseline * 100)) + ').</p>' +
    '<table class="component-table"><tr><th>Component</th><th>Points</th></tr>' + rows + '</table>' +
    '<h3>Tailored winter protection actions</h3>' +
    '<ul class="action-list">' + actions + '</ul>';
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
      '<p class="risk-meta">Winter respiratory exposure index: <strong>' +
      escapeHtml(exposure.index) +
      ' / 100</strong> (crowd ' +
      escapeHtml(comp.crowd) +
      ', ventilation ' +
      escapeHtml(comp.ventilation) +
      ', mask ' +
      escapeHtml(comp.mask) +
      ' with ' +
      escapeHtml(exposure.maskLabel) +
      ' tier, dry air ' +
      escapeHtml(comp.dryness) +
      ', humidity ' +
      escapeHtml(exposure.humidityPct) +
      ' percent).</p>' +
      '<p class="risk-meta">' +
      escapeHtml(redFlags.urgent ? redFlags.guidance : 'No urgent red flags from the entered values.') +
      '</p>';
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
    '<h3>Calibration: 10-bin Expected Calibration Error</h3>' +
    '<p class="risk-meta">ECE = <strong>' +
    escapeHtml(cal.ece.toFixed(4)) +
    '</strong> (lower is better; 0 is perfect calibration).</p>' +
    '<table class="metrics-table"><tr><th>Bin range</th><th>Count</th><th>Mean predicted</th><th>Observed rate</th></tr>' +
    binRows +
    '</table>' +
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

function renderCharts(inputs) {
  // Chart (a): 24-hour winter comfort and wind-chill risk curve.
  const curve = build24HourCurve(inputs.thermal);
  const chart24 = $('#chart-24h');
  if (chart24) {
    const temps = curve.map((h) => h.windChillF);
    chart24.innerHTML = buildLineChart({
      width: 680,
      height: 300,
      title: '24-hour wind chill and thermal risk curve',
      xLabel: 'Hour of day',
      yLabel: 'Wind chill (F)',
      y2Label: 'Risk index (0-100)',
      xDomain: [0, 23],
      yDomain: [Math.min.apply(null, temps) - 5, Math.max.apply(null, temps) + 5],
      y2Domain: [0, 100],
      xTicks: [0, 4, 8, 12, 16, 20, 23],
      series: [
        {
          name: 'Wind chill (F)',
          color: '#2f6f8f',
          points: curve.map((h) => ({ x: h.hour, y: h.windChillF }))
        },
        {
          name: 'Thermal risk index',
          color: '#9c4423',
          axis: 'right',
          points: curve.map((h) => ({ x: h.hour, y: h.riskScore }))
        }
      ]
    });
  }

  // Chart (b): cycle ANC nadir and cold-sensitivity dual timeline.
  const n = inputs.neutropenia;
  const timeline = buildAncTimeline(n.cycleLength, { cycleCount: n.cycleCount });
  const chartAnc = $('#chart-anc');
  if (chartAnc) {
    chartAnc.innerHTML = buildLineChart({
      width: 680,
      height: 300,
      title: 'Illustrative ANC nadir and cold-sensitivity dual timeline',
      xLabel: 'Cycle day',
      yLabel: 'ANC (cells/uL, illustrative)',
      y2Label: 'Cold sensitivity (0-1)',
      xDomain: [1, n.cycleLength],
      yDomain: [0, 3200],
      y2Domain: [0, 1],
      xTicks: timeline.filter((d) => d.day % Math.ceil(n.cycleLength / 7) === 0 || d.day === 1).map((d) => d.day),
      series: [
        {
          name: 'ANC (illustrative)',
          color: '#5f7a61',
          points: timeline.map((d) => ({ x: d.day, y: d.anc }))
        },
        {
          name: 'Cold sensitivity',
          color: '#9c4423',
          axis: 'right',
          dashed: true,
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
    width: 680,
    height: 260,
    title: 'Logged oral temperatures with fever threshold',
    xLabel: 'Log entry',
    yLabel: 'Oral temperature (F)',
    xDomain: [1, Math.max(state.log.length, 2)],
    yDomain: [min, max],
    xTicks: state.log.map((e, i) => i + 1),
    series: [
      { name: 'Oral temp (F)', color: '#2f6f8f', points },
      { name: 'Fever threshold 100.4 F', color: '#b3261e', dashed: true, points: threshold }
    ]
  });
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
        const when = escapeHtml(entry.timestamp);
        return (
          '<li><span>' + when + '</span><span>' + escapeHtml(entry.tempF) + ' F</span><span>' +
          escapeHtml(entry.symptom) + '</span><span>' + escapeHtml(entry.note || '') + '</span>' +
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
  const topAction = risk.actions.length > 0 ? risk.actions[0] : '';
  const redFlagText = neutro.redFlags.urgent
    ? '<strong class="impact-urgent">Urgent: ' + escapeHtml(neutro.redFlags.reasonLabels.join('; ')) +
      '. ' + escapeHtml(neutro.redFlags.guidance) + '</strong>'
    : 'No urgent red flags from the entered symptoms.';
  container.innerHTML =
    '<p class="impact-profile">Active profile: <strong>' + escapeHtml(preset.name) + '</strong> (' +
    escapeHtml(preset.regimen) + ')</p>' +
    '<div class="impact-grid">' +
    '<div class="impact-cell">' +
    '<span class="impact-label">Cold-triggered nerve pain risk</span>' +
    '<span class="impact-value"><span class="risk-score impact-score">' + escapeHtml(risk.score) + '</span>' +
    ' <span class="risk-band ' + bandClass(risk.band) + '">' + escapeHtml(risk.band) + '</span></span>' +
    '</div>' +
    '<div class="impact-cell">' +
    '<span class="impact-label">Winter infection exposure</span>' +
    '<span class="impact-value"><strong>' + escapeHtml(neutro.exposureIndex.index) + ' / 100</strong></span>' +
    '</div>' +
    '<div class="impact-cell">' +
    '<span class="impact-label">Symptom check</span>' +
    '<span class="impact-value">' + redFlagText + '</span>' +
    '</div>' +
    '</div>' +
    '<p class="impact-action"><strong>Do this now:</strong> ' + escapeHtml(topAction) + '</p>';
}

function renderAll() {
  const inputs = readInputs();
  state.inputs = inputs;
  renderThermal(inputs);
  renderNeutropenia(inputs);
  renderImpactHero(inputs);
  renderMlScenario(inputs);
  renderCharts(inputs);
}

// ---------- Caregiver log ----------

function symptomFlags(symptom) {
  return {
    shakingChills: symptom === 'Chills',
    shortnessOfBreath: symptom === 'Shortness of breath',
    persistentVomiting: symptom === 'Vomiting',
    confusion: false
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

function handleExportPrint() {
  const area = $('#print-area');
  if (!area) {
    return;
  }
  area.innerHTML = buildHandoffHtml(currentExportState());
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
      block: 'center'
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
      savePreference(LARGE_TEXT_KEY, on ? 'on' : 'off');
    });
  }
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
