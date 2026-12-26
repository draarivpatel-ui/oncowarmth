// Export builders: printable one-page Oncology Clinic Handoff Summary,
// CSV symptom/timeline log, and a deterministic JSON report.
//
// Every export carries the educational boundary statement. OncoWarmth is not
// a medical device or diagnostic tool and never replaces an oncology care team.
//
// Contradiction prevention: exports compute loggedUrgent from the caregiver
// log, so a handoff can never say "No urgent red flags" while the log holds
// an urgent entry. Rows the app cannot read (Other symptom or any free-text
// note) export as "not assessed", never "none".

import { TRIAGE_BANNER } from './neutropenia.js';
import { PIPELINE_NOTICE } from './ml-triage.js';

export const BOUNDARY_STATEMENT =
  'OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is not a medical device, not a diagnostic tool, and never replaces your oncology care team.';

export const BOUNDARY_SHORT =
  'Educational use only. Not a medical device or diagnostic tool. Never replaces your oncology care team.';

export const DEMO_DATA_STAMP = 'DEMO DATA, NOT A PATIENT';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Human-readable local time for printouts and summaries.
export function formatLocalTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return String(timestamp ?? '');
  }
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

// Matches string cells whose first non-whitespace character is a spreadsheet
// formula trigger (=, +, -, @) or a tab/CR/LF that spreadsheet apps strip before
// parsing. Numeric JavaScript values bypass this check entirely so genuine
// numbers (including negative deltas and temperatures) stay numeric.
const CSV_FORMULA_TRIGGER = /^[\t\r\n ]*[=+\-@\t\r]/;

function csvEscape(value) {
  if (typeof value === 'number') {
    return String(value);
  }
  let s = String(value ?? '');
  if (CSV_FORMULA_TRIGGER.test(s)) {
    s = "'" + s;
  }
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export const CSV_HEADER = 'timestamp,oral_temp_f,symptom,note,triage_flag';

// Rows the app cannot read: the Other symptom or any non-empty free-text
// note. These export as "not assessed" so a handoff never implies the note
// content was reviewed.
export function entryHasUnreadNote(entry) {
  if (!entry) {
    return false;
  }
  if (entry.symptom === 'Other') {
    return true;
  }
  return typeof entry.note === 'string' && entry.note.trim() !== '';
}

export function entryAssessment(entry) {
  if (entryHasUnreadNote(entry)) {
    return 'not assessed';
  }
  return entry && entry.triage ? 'URGENT' : 'none';
}

// Urgent entries across the whole log (not just the last 24 hours), newest
// last. Used by every export so none can contradict the log.
export function loggedUrgentEntries(logEntries) {
  const list = Array.isArray(logEntries) ? logEntries : [];
  return list.filter((entry) => entry && entry.triage);
}

export function triageSummaryText(logEntries) {
  const urgent = loggedUrgentEntries(logEntries);
  if (urgent.length === 0) {
    return 'Triage summary: no urgent log entries.';
  }
  let latest = urgent[0];
  for (const entry of urgent) {
    if (Date.parse(entry.timestamp) > Date.parse(latest.timestamp)) {
      latest = entry;
    }
  }
  const tempText =
    latest.tempF === null || latest.tempF === undefined ? 'temperature not entered' : latest.tempF + ' F';
  return (
    'Triage summary: ' +
    urgent.length +
    ' urgent log ' +
    (urgent.length === 1 ? 'entry' : 'entries') +
    '; most recent ' +
    formatLocalTime(latest.timestamp) +
    ', ' +
    tempText +
    ', ' +
    (latest.symptom || 'symptom not recorded') +
    '.'
  );
}

// CSV symptom/timeline log. Line 1 is the educational boundary statement,
// RFC-4180 quoted so its commas never split columns. Line 2 carries the
// triage summary so the CSV never contradicts the log.
export function buildCsv(entries, options = {}) {
  const list = entries || [];
  const lines = [csvEscape('# ' + BOUNDARY_STATEMENT)];
  if (options.demoData) {
    lines.push(csvEscape('# ' + DEMO_DATA_STAMP));
  }
  lines.push(csvEscape('# ' + triageSummaryText(list)));
  lines.push(CSV_HEADER);
  for (const entry of list) {
    lines.push(
      [entry.timestamp, entry.tempF, entry.symptom, entry.note, entryAssessment(entry)]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n') + '\n';
}

// Deterministic canonical JSON: object keys sorted recursively, fixed indent.
// undefined coerces to null so an export never throws on a missing field.
export function canonicalJson(value) {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]));
  return '{' + parts.join(',') + '}';
}

// Deterministic JSON report. Same input state always produces the same
// string. `state.generatedAt` is supplied by the caller.
export function buildJsonReport(state) {
  const logEntries = state.logEntries || [];
  const loggedUrgent = loggedUrgentEntries(logEntries);
  const currentUrgent = Boolean(
    state.neutropenia && state.neutropenia.redFlags && state.neutropenia.redFlags.urgent
  );
  const thermalInput = (state.thermalRisk && state.thermalRisk.input) || null;
  const report = {
    app: 'OncoWarmth',
    version: 2,
    generatedAt: state.generatedAt || null,
    boundary: BOUNDARY_STATEMENT,
    demoData: Boolean(state.demoData),
    demoDataStamp: state.demoData ? DEMO_DATA_STAMP : null,
    preset: state.preset
      ? {
          id: state.preset.id ?? null,
          name: state.preset.name ?? null,
          regimen: state.preset.regimen ?? null,
          demoData: Boolean(state.preset.demoData)
        }
      : null,
    thermalRisk: state.thermalRisk
      ? {
          score: state.thermalRisk.score,
          band: state.thermalRisk.band,
          windChillF: state.thermalRisk.windChillF,
          windChillC: state.thermalRisk.windChillC,
          input: thermalInput
            ? {
                tempF: thermalInput.tempF ?? null,
                windMph: thermalInput.windMph ?? null,
                cycleDay: thermalInput.cycleDay ?? null,
                cycleCount: thermalInput.cycleCount ?? null,
                exposureMinutes: thermalInput.exposureMinutes ?? null,
                regimen: thermalInput.regimen ?? null
              }
            : null,
          floor: state.thermalRisk.floor ?? null,
          components: state.thermalRisk.components,
          actions: state.thermalRisk.actions
        }
      : null,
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
          baselines: state.mlDemo.baselines ?? null,
          calibration: state.mlDemo.calibration ?? null,
          confidence: state.mlDemo.confidence ?? null,
          pipelineNotice: state.mlDemo.pipelineNotice ?? null,
          trainingLimitsNotice: state.mlDemo.trainingLimitsNotice ?? null
        }
      : null,
    triageSummary: {
      currentUrgent,
      loggedUrgentCount: loggedUrgent.length,
      loggedUrgent: loggedUrgent.map((entry) => ({
        timestamp: entry.timestamp ?? null,
        tempF: entry.tempF ?? null,
        symptom: entry.symptom ?? null
      })),
      anyUrgent: currentUrgent || loggedUrgent.length > 0
    },
    caregiverLog: logEntries.map((entry) => ({
      timestamp: entry.timestamp ?? null,
      tempF: entry.tempF ?? null,
      symptom: entry.symptom ?? null,
      note: entry.note ?? null,
      triage: Boolean(entry.triage),
      assessment: entryAssessment(entry)
    }))
  };
  return JSON.stringify(JSON.parse(canonicalJson(report)), null, 2) + '\n';
}

// Printable one-page Oncology Clinic Handoff Summary (HTML string).
export function buildHandoffHtml(state) {
  const preset = state.preset || {};
  const thermal = state.thermalRisk || {};
  const redFlags = (state.neutropenia && state.neutropenia.redFlags) || {
    urgent: false,
    reasonLabels: [],
    tempAssessed: false,
    guidance: ''
  };
  const exposure = (state.neutropenia && state.neutropenia.exposureIndex) || {};
  const logEntries = state.logEntries || [];
  const loggedUrgent = loggedUrgentEntries(logEntries);
  const currentUrgent = Boolean(redFlags.urgent);
  const tempAssessed = Boolean(redFlags.tempAssessed);
  // "No urgent red flags" is allowed only when current inputs AND the log
  // are both clear AND a valid temperature was entered.
  const allClear = !currentUrgent && loggedUrgent.length === 0 && tempAssessed;

  // URGENT box at the very top whenever the log holds an urgent entry.
  let urgentBox = '';
  if (loggedUrgent.length > 0) {
    const items = loggedUrgent
      .map((entry) => {
        const tempText =
          entry.tempF === null || entry.tempF === undefined ? 'temperature not entered' : entry.tempF + ' F';
        return (
          '<li>' +
          escapeHtml(formatLocalTime(entry.timestamp)) +
          ' - ' +
          escapeHtml(tempText) +
          ' - ' +
          escapeHtml(entry.symptom || 'symptom not recorded') +
          (entryHasUnreadNote(entry) ? ' - note not read by this app' : '') +
          '</li>'
        );
      })
      .join('');
    const latest = loggedUrgent[loggedUrgent.length - 1];
    const banner = latest.banner || TRIAGE_BANNER;
    urgentBox =
      '<div class="urgent"><p><strong>URGENT logged red flags (' +
      loggedUrgent.length +
      '):</strong> ' +
      escapeHtml(banner) +
      ' and share this handoff.</p><ul>' +
      items +
      '</ul></div>';
  }

  const demoStamp = state.demoData
    ? '<p class="urgent"><strong>' + escapeHtml(DEMO_DATA_STAMP) + '</strong></p>'
    : '';

  const logRows = logEntries
    .map(
      (entry) =>
        '<tr><td>' +
        escapeHtml(formatLocalTime(entry.timestamp)) +
        '</td><td>' +
        escapeHtml(entry.tempF ?? 'not entered') +
        '</td><td>' +
        escapeHtml(entry.symptom) +
        '</td><td>' +
        escapeHtml(entry.note) +
        '</td><td>' +
        escapeHtml(entryAssessment(entry)) +
        '</td></tr>'
    )
    .join('');

  const components = thermal.components || {};
  const componentRows = Object.keys(components)
    .map(
      (key) =>
        '<tr><td>' +
        escapeHtml(key) +
        '</td><td>' +
        escapeHtml(components[key].points) +
        ' / ' +
        escapeHtml(components[key].max) +
        '</td></tr>'
    )
    .join('');

  const actionItems = (thermal.actions || []).map((a) => '<li>' + escapeHtml(a) + '</li>').join('');

  let redFlagParagraph;
  if (currentUrgent) {
    redFlagParagraph =
      '<p class="urgent">' +
      escapeHtml(redFlags.banner || TRIAGE_BANNER) +
      '<br>Reasons: ' +
      escapeHtml((redFlags.reasonLabels || []).join('; ')) +
      '<br>' +
      escapeHtml(redFlags.guidance || '') +
      '</p>';
  } else if (loggedUrgent.length > 0) {
    redFlagParagraph =
      '<p><strong>Urgent log entries exist.</strong> See the urgent box at the top of this handoff. ' +
      escapeHtml(redFlags.guidance || '') +
      '</p>';
  } else if (!tempAssessed) {
    redFlagParagraph = '<p>' + escapeHtml(redFlags.guidance || '') + '</p>';
  } else {
    redFlagParagraph = '<p>No urgent red flags from the entered values or the caregiver log.</p>';
  }

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>OncoWarmth Clinic Handoff Summary</title>',
    '<style>',
    'body{font-family:Georgia,serif;color:#3a2e28;max-width:720px;margin:24px auto;padding:0 16px;line-height:1.5;}',
    'h1{font-size:22px;} h2{font-size:16px;margin-top:20px;border-bottom:1px solid #d8c7b8;padding-bottom:4px;}',
    'table{border-collapse:collapse;width:100%;font-size:13px;} td,th{border:1px solid #d8c7b8;padding:4px 8px;text-align:left;}',
    '.boundary{border:2px solid #9c4423;background:#fdf1e7;padding:10px 14px;font-size:13px;}',
    '.urgent{border:2px solid #b3261e;background:#fdeceb;padding:10px 14px;font-weight:bold;}',
    '@media print{body{margin:0;}}',
    '</style>',
    '</head>',
    '<body>',
    '<h1>OncoWarmth Oncology Clinic Handoff Summary</h1>',
    urgentBox,
    demoStamp,
    '<p class="boundary"><strong>Educational boundary:</strong> ' + escapeHtml(BOUNDARY_STATEMENT) + '</p>',
    '<h2>Scenario</h2>',
    '<p><strong>Persona:</strong> ' + escapeHtml(preset.name || 'Custom') + '<br>',
    '<strong>Regimen:</strong> ' + escapeHtml(preset.regimen || 'Not specified') + '<br>',
    '<strong>Generated:</strong> ' + escapeHtml(formatLocalTime(state.generatedAt)) + '</p>',
    '<h2>Thermal Trigger Risk Index</h2>',
    '<p><strong>Score:</strong> ' + escapeHtml(thermal.score) + ' / 100 (' + escapeHtml(thermal.band) + ')<br>',
    '<strong>Air temperature:</strong> ' + escapeHtml(thermal.input ? thermal.input.tempF : '') + ' F<br>',
    '<strong>Wind chill:</strong> ' + escapeHtml(thermal.windChillF) + ' F (' + escapeHtml(thermal.windChillC) + ' C)<br>',
    '<strong>Cycle day:</strong> ' + escapeHtml(thermal.input ? thermal.input.cycleDay : '') +
    ', <strong>Current cycle number:</strong> ' + escapeHtml(thermal.input ? thermal.input.cycleCount : '') + '<br>',
    '<strong>Regimen:</strong> ' + escapeHtml(thermal.input ? thermal.input.regimen : '') + '</p>',
    thermal.floor && thermal.floor.applied
      ? '<p><strong>Floor applied:</strong> ' + escapeHtml(thermal.floor.reason) + '</p>'
      : '',
    '<table><tr><th>Component</th><th>Points</th></tr>' + componentRows + '</table>',
    '<h2>Winter Protection Actions</h2>',
    '<ul>' + actionItems + '</ul>',
    '<h2>Neutropenia and Exposure</h2>',
    '<p><strong>Winter respiratory exposure index:</strong> ' + escapeHtml(exposure.index) + ' / 100<br>',
    '<strong>ANC timeline:</strong> illustrative textbook trajectory only, not a lab measurement.</p>',
    redFlagParagraph,
    '<h2>Caregiver Symptom and Oral Temperature Log</h2>',
    '<p>' + escapeHtml(triageSummaryText(logEntries)) + '</p>',
    '<table><tr><th>Time</th><th>Temp F</th><th>Symptom</th><th>Note</th><th>Assessment</th></tr>' +
      logRows +
      '</table>',
    '<h2>Machine Learning Demo Note</h2>',
    '<p>' +
    escapeHtml(
      'The symptom-escalation model in this app is a synthetic educational demonstration trained on-device on seeded fake data. It is not trained on real patients and must not be used for clinical decisions.'
    ) +
    '</p>',
    '<p>' + escapeHtml(PIPELINE_NOTICE) + '</p>',
    '<p class="boundary">' + escapeHtml(BOUNDARY_SHORT) + '</p>',
    '</body>',
    '</html>'
  ].join('\n');
}
