// Export builders: printable one-page Oncology Clinic Handoff Summary,
// CSV symptom/timeline log, and a deterministic JSON report.
//
// Every export carries the educational boundary statement. OncoWarmth is not
// a medical device or diagnostic tool and never replaces an oncology care team.

export const BOUNDARY_STATEMENT =
  'OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is not a medical device, not a diagnostic tool, and never replaces your oncology care team.';

export const BOUNDARY_SHORT =
  'Educational use only. Not a medical device or diagnostic tool. Never replaces your oncology care team.';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Matches string cells whose first non-whitespace character is a spreadsheet
// formula trigger (=, +, -, @) or a tab/CR that spreadsheet apps strip before
// parsing. Numeric JavaScript values bypass this check entirely so genuine
// numbers (including negative deltas and temperatures) stay numeric.
const CSV_FORMULA_TRIGGER = /^[\t\r ]*[=+\-@\t\r]/;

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

// CSV symptom/timeline log. The first line is a comment carrying the
// educational boundary statement.
export function buildCsv(entries) {
  const lines = ['# ' + BOUNDARY_STATEMENT, CSV_HEADER];
  for (const entry of entries || []) {
    lines.push(
      [entry.timestamp, entry.tempF, entry.symptom, entry.note, entry.triage ? 'URGENT' : 'none']
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n') + '\n';
}

// Deterministic canonical JSON: object keys sorted recursively, fixed indent.
export function canonicalJson(value) {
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
  const report = {
    app: 'OncoWarmth',
    version: 1,
    generatedAt: state.generatedAt || null,
    boundary: BOUNDARY_STATEMENT,
    preset: state.preset
      ? { id: state.preset.id, name: state.preset.name, regimen: state.preset.regimen }
      : null,
    thermalRisk: state.thermalRisk
      ? {
          score: state.thermalRisk.score,
          band: state.thermalRisk.band,
          windChillF: state.thermalRisk.windChillF,
          windChillC: state.thermalRisk.windChillC,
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
          baseline: state.mlDemo.baseline
        }
      : null,
    caregiverLog: (state.logEntries || []).map((entry) => ({
      timestamp: entry.timestamp,
      tempF: entry.tempF,
      symptom: entry.symptom,
      note: entry.note,
      triage: Boolean(entry.triage)
    }))
  };
  return JSON.stringify(JSON.parse(canonicalJson(report)), null, 2) + '\n';
}

// Printable one-page Oncology Clinic Handoff Summary (HTML string).
export function buildHandoffHtml(state) {
  const preset = state.preset || {};
  const thermal = state.thermalRisk || {};
  const redFlags = (state.neutropenia && state.neutropenia.redFlags) || { urgent: false, reasonLabels: [] };
  const exposure = (state.neutropenia && state.neutropenia.exposureIndex) || {};
  const logRows = (state.logEntries || [])
    .map(
      (entry) =>
        '<tr><td>' +
        escapeHtml(entry.timestamp) +
        '</td><td>' +
        escapeHtml(entry.tempF) +
        '</td><td>' +
        escapeHtml(entry.symptom) +
        '</td><td>' +
        escapeHtml(entry.note) +
        '</td><td>' +
        (entry.triage ? 'URGENT' : 'none') +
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
    '<p class="boundary"><strong>Educational boundary:</strong> ' + escapeHtml(BOUNDARY_STATEMENT) + '</p>',
    '<h2>Scenario</h2>',
    '<p><strong>Persona:</strong> ' + escapeHtml(preset.name || 'Custom') + '<br>',
    '<strong>Regimen:</strong> ' + escapeHtml(preset.regimen || 'Not specified') + '<br>',
    '<strong>Generated:</strong> ' + escapeHtml(state.generatedAt || 'unknown') + '</p>',
    '<h2>Thermal Trigger Risk Index</h2>',
    '<p><strong>Score:</strong> ' + escapeHtml(thermal.score) + ' / 100 (' + escapeHtml(thermal.band) + ')<br>',
    '<strong>Air temperature:</strong> ' + escapeHtml(thermal.input ? thermal.input.tempF : '') + ' F<br>',
    '<strong>Wind chill:</strong> ' + escapeHtml(thermal.windChillF) + ' F (' + escapeHtml(thermal.windChillC) + ' C)<br>',
    '<strong>Cycle day:</strong> ' + escapeHtml(thermal.input ? thermal.input.cycleDay : '') +
    ', <strong>Cycle count:</strong> ' + escapeHtml(thermal.input ? thermal.input.cycleCount : '') + '</p>',
    '<table><tr><th>Component</th><th>Points</th></tr>' + componentRows + '</table>',
    '<h2>Winter Protection Actions</h2>',
    '<ul>' + actionItems + '</ul>',
    '<h2>Neutropenia and Exposure</h2>',
    '<p><strong>Winter respiratory exposure index:</strong> ' + escapeHtml(exposure.index) + ' / 100<br>',
    '<strong>ANC timeline:</strong> illustrative textbook trajectory only, not a lab measurement.</p>',
    redFlags.urgent
      ? '<p class="urgent">' + escapeHtml(redFlags.banner || 'Call Oncology Triage Line Now') +
        '<br>Reasons: ' + escapeHtml((redFlags.reasonLabels || []).join('; ')) + '</p>'
      : '<p>No urgent red flags from entered values.</p>',
    '<h2>Caregiver Symptom and Oral Temperature Log</h2>',
    '<table><tr><th>Timestamp</th><th>Temp F</th><th>Symptom</th><th>Note</th><th>Triage</th></tr>' +
      logRows +
      '</table>',
    '<h2>Machine Learning Demo Note</h2>',
    '<p>' +
    escapeHtml(
      'The symptom-escalation model in this app is a synthetic educational demonstration trained on-device on seeded fake data. It is not trained on real patients and must not be used for clinical decisions.'
    ) +
    '</p>',
    '<p class="boundary">' + escapeHtml(BOUNDARY_SHORT) + '</p>',
    '</body>',
    '</html>'
  ].join('\n');
}
