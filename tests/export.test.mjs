import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOUNDARY_STATEMENT,
  BOUNDARY_SHORT,
  CSV_HEADER,
  DEMO_DATA_STAMP,
  escapeHtml,
  formatLocalTime,
  entryHasUnreadNote,
  entryAssessment,
  loggedUrgentEntries,
  triageSummaryText,
  buildCsv,
  canonicalJson,
  buildJsonReport,
  buildHandoffHtml
} from '../src/engine/export.js';
import { computeThermalRisk } from '../src/engine/thermal-risk.js';
import {
  evaluateRedFlags,
  respiratoryExposureIndex,
  ANC_NOTICE,
  TRIAGE_BANNER,
  GUIDANCE_TEMP_MISSING
} from '../src/engine/neutropenia.js';
import { runDemo } from '../src/engine/ml-triage.js';
import { getPreset } from '../src/engine/presets.js';

const SAMPLE_ENTRIES = [
  { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'None', note: '', triage: false },
  { timestamp: '2027-01-04T15:30:00.000Z', tempF: 100.6, symptom: 'Chills', note: '', triage: true, banner: TRIAGE_BANNER }
];

// Data rows start after the boundary comment, the triage summary line, and
// the header row.
const FIRST_DATA_ROW = 3;

function sampleState(overrides = {}) {
  const preset = getPreset('folfox-cold-commute');
  const demo = runDemo();
  return Object.assign(
    {
      generatedAt: '2027-01-04T12:00:00.000Z',
      preset: { id: preset.id, name: preset.name, regimen: preset.regimen },
      thermalRisk: computeThermalRisk(preset.thermal),
      neutropenia: {
        notice: ANC_NOTICE,
        exposureIndex: respiratoryExposureIndex(preset.neutropenia),
        redFlags: evaluateRedFlags(preset.symptoms)
      },
      mlDemo: {
        notice: demo.notice,
        trainSize: demo.trainSize,
        testSize: demo.testSize,
        metrics: demo.metrics,
        baseline: demo.baseline,
        baselines: demo.baselines,
        calibration: demo.calibration,
        confidence: demo.confidence,
        pipelineNotice: demo.pipelineNotice,
        trainingLimitsNotice: demo.trainingLimitsNotice
      },
      logEntries: SAMPLE_ENTRIES
    },
    overrides
  );
}

// ---------- Boundary statements ----------

test('boundary statement names the educational purpose', () => {
  assert.ok(BOUNDARY_STATEMENT.includes('educational self-tracking and winter-comfort planning companion'));
});

test('boundary statement denies medical device status', () => {
  assert.ok(BOUNDARY_STATEMENT.includes('not a medical device'));
  assert.ok(BOUNDARY_STATEMENT.includes('not a diagnostic tool'));
});

test('boundary statement defers to the oncology care team', () => {
  assert.ok(BOUNDARY_STATEMENT.includes('never replaces your oncology care team'));
});

test('short boundary carries the same core disclaimers', () => {
  assert.ok(BOUNDARY_SHORT.includes('Not a medical device'));
  assert.ok(BOUNDARY_SHORT.includes('oncology care team'));
});

// ---------- HTML escaping ----------

test('escapeHtml neutralizes script tags', () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('escapeHtml escapes quotes and ampersands', () => {
  assert.equal(escapeHtml('a & b "c" \'d\''), 'a &amp; b &quot;c&quot; &#39;d&#39;');
});

test('escapeHtml handles null and numbers', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(42), '42');
});

// ---------- CSV export ----------

test('CSV header row is exact', () => {
  assert.equal(CSV_HEADER, 'timestamp,oral_temp_f,symptom,note,triage_flag,note_assessment,provenance');
});

test('CSV line 1 is the RFC-4180-quoted educational boundary comment', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  const firstLine = csv.split('\n')[0];
  assert.equal(firstLine, '"# ' + BOUNDARY_STATEMENT + '"');
});

test('CSV line 2 carries the triage summary so the CSV never contradicts the log', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  const lines = csv.split('\n');
  assert.ok(lines[1].startsWith('"# Triage summary:'));
  assert.ok(lines[1].includes('1 urgent log entry'));
});

test('CSV contains one row per entry plus boundary, summary, and header', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, FIRST_DATA_ROW + SAMPLE_ENTRIES.length);
  assert.equal(lines[2], CSV_HEADER);
});

test('CSV marks urgent entries', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  assert.ok(csv.includes('URGENT'));
  assert.ok(csv.includes('none'));
});

test('CSV triage summary reports no urgent entries when the log is clear', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '', triage: false }]);
  assert.ok(csv.includes('Triage summary: no urgent log entries.'));
});

test('CSV escapes commas in notes', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'a, b', triage: false }]);
  assert.ok(csv.includes('"a, b"'));
});

test('CSV escapes double quotes in notes', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'say "hi"', triage: false }]);
  assert.ok(csv.includes('"say ""hi"""'));
});

test('CSV escapes newlines in notes', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'line1\nline2', triage: false }]);
  assert.ok(csv.includes('"line1\nline2"'));
});

test('CSV with no entries still has boundary, summary, and header', () => {
  const csv = buildCsv([]);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, FIRST_DATA_ROW);
});

test('CSV ends with a trailing newline', () => {
  assert.ok(buildCsv(SAMPLE_ENTRIES).endsWith('\n'));
});

test('CSV export is deterministic', () => {
  assert.equal(buildCsv(SAMPLE_ENTRIES), buildCsv(SAMPLE_ENTRIES));
});

test('CSV contains no em or en dashes', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  assert.ok(!csv.includes('\u2014') && !csv.includes('\u2013'));
});

// ---------- CSV formula injection neutralization ----------

test('CSV neutralizes notes starting with =', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '=cmd|\'/c calc\'!A1', triage: false }]);
  assert.ok(csv.includes("'=cmd|'/c calc'!A1"));
  assert.ok(!csv.includes('\n=cmd'));
});

test('CSV neutralizes notes starting with +', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '+SUM(1,2)', triage: false }]);
  assert.ok(csv.includes("'+SUM(1,2)"));
});

test('CSV neutralizes notes starting with -', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '-1+1', triage: false }]);
  assert.ok(csv.includes("'-1+1"));
});

test('CSV neutralizes notes starting with @', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '@eval(1+1)', triage: false }]);
  assert.ok(csv.includes("'@eval(1+1)"));
});

test('CSV neutralizes notes starting with tab then =', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\t=1+1', triage: false }]);
  assert.ok(csv.includes("'\t=1+1"));
});

test('CSV neutralizes notes starting with CR then =', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\r=1+1', triage: false }]);
  assert.ok(csv.includes("'\r=1+1"));
});

test('CSV neutralizes notes starting with LF then =', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\n=cmd', triage: false }]);
  assert.ok(csv.includes("'\n=cmd"));
});

test('CSV neutralizes notes starting with CRLF then +', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\r\n+1', triage: false }]);
  assert.ok(csv.includes("'\r\n+1"));
});

test('CSV neutralizes notes starting with tab then @', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\t@SUM', triage: false }]);
  assert.ok(csv.includes("'\t@SUM"));
});

test('CSV keeps numeric -2.5 untouched (no apostrophe prefix)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: -2.5, symptom: 'None', note: 'ok', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[FIRST_DATA_ROW];
  assert.ok(row.includes(',-2.5,'));
  assert.ok(!row.includes("'-2.5"));
});

test('CSV neutralizes notes starting with space then =', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: ' =HYPERLINK("http://evil.com")', triage: false }]);
  assert.ok(csv.includes("' =HYPERLINK("));
});

test('CSV neutralizes notes starting with multiple spaces then +', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '   +cmd', triage: false }]);
  assert.ok(csv.includes("'   +cmd"));
});

test('CSV keeps numeric tempF values untouched (no apostrophe prefix)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'ok', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[FIRST_DATA_ROW];
  assert.ok(row.includes(',98.6,'));
  assert.ok(!row.includes("'98.6"));
});

test('CSV keeps negative numeric values untouched', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: -5.2, symptom: 'None', note: 'ok', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[FIRST_DATA_ROW];
  assert.ok(row.includes(',-5.2,'));
  assert.ok(!row.includes("'-5.2"));
});

test('CSV keeps zero numeric value untouched', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 0, symptom: 'None', note: 'ok', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[FIRST_DATA_ROW];
  assert.ok(row.includes(',0,'));
  assert.ok(!row.includes("'0"));
});

test('CSV does not neutralize benign notes', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'feeling cold, shaky', triage: false }]);
  assert.ok(csv.includes('feeling cold, shaky'));
  assert.ok(!csv.includes("'feeling"));
});

test('CSV does not neutralize notes with formula chars not at start', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'a=b and c+d', triage: false }]);
  assert.ok(csv.includes('a=b and c+d'));
  assert.ok(!csv.includes("'a=b"));
});

test('CSV neutralizes hostile symptom values too', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: '=1+1', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'=1+1"));
});

test('CSV neutralizes hostile timestamp values too', () => {
  const csv = buildCsv([{ timestamp: '@SUM(1)', tempF: 98.6, symptom: 'None', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'@SUM(1)"));
});

test('CSV formula neutralization survives RFC 4180 quoting', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '=cmd,"evil"', triage: false }]);
  // After apostrophe prefix: '=cmd,"evil" then RFC 4180 quoting wraps and doubles quotes
  assert.ok(csv.includes("'=cmd,"));
  assert.ok(csv.includes('""evil""'));
});

test('CSV numeric tempF stays numeric even when note is hostile', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 100.4, symptom: 'Chills', note: '=eval(x)', triage: true }]);
  const lines = csv.trim().split('\n');
  const row = lines[FIRST_DATA_ROW];
  assert.ok(row.includes(',100.4,'));
  assert.ok(row.includes("'=eval(x)"));
  assert.ok(!row.includes("'100.4"));
});

// ---------- CSV full-width formula trigger neutralization (P1, v19.5) ----------
// Spreadsheet apps normalize the full-width forms U+FF0B (+), U+FF0D (-),
// U+FF1D (=), and U+FF20 (@) into ASCII formula triggers before parsing, so
// each one must earn the apostrophe prefix in every free-text CSV field.

test('CSV neutralizes notes starting with full-width plus (U+FF0B)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\uFF0BSUM(1,2)', triage: false }]);
  assert.ok(csv.includes("'\uFF0BSUM(1,2)"));
});

test('CSV neutralizes notes starting with full-width minus (U+FF0D)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\uFF0D1+1', triage: false }]);
  assert.ok(csv.includes("'\uFF0D1+1"));
});

test('CSV neutralizes notes starting with full-width equals (U+FF1D)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\uFF1DCMD|\'/c calc\'!A1', triage: false }]);
  assert.ok(csv.includes("'\uFF1DCMD"));
});

test('CSV neutralizes notes starting with full-width at (U+FF20)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '\uFF20SUM(1)', triage: false }]);
  assert.ok(csv.includes("'\uFF20SUM(1)"));
});

test('CSV neutralizes symptom values starting with full-width plus (U+FF0B)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: '\uFF0B1+1', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF0B1+1"));
});

test('CSV neutralizes symptom values starting with full-width minus (U+FF0D)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: '\uFF0D2+3', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF0D2+3"));
});

test('CSV neutralizes symptom values starting with full-width equals (U+FF1D)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: '\uFF1D1+1', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF1D1+1"));
});

test('CSV neutralizes symptom values starting with full-width at (U+FF20)', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: '\uFF20eval(1)', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF20eval(1)"));
});

test('CSV neutralizes timestamp values starting with full-width plus (U+FF0B)', () => {
  const csv = buildCsv([{ timestamp: '\uFF0B1+1', tempF: 98.6, symptom: 'None', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF0B1+1"));
});

test('CSV neutralizes timestamp values starting with full-width minus (U+FF0D)', () => {
  const csv = buildCsv([{ timestamp: '\uFF0D1+1', tempF: 98.6, symptom: 'None', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF0D1+1"));
});

test('CSV neutralizes timestamp values starting with full-width equals (U+FF1D)', () => {
  const csv = buildCsv([{ timestamp: '\uFF1D1+1', tempF: 98.6, symptom: 'None', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF1D1+1"));
});

test('CSV neutralizes timestamp values starting with full-width at (U+FF20)', () => {
  const csv = buildCsv([{ timestamp: '\uFF20SUM(1)', tempF: 98.6, symptom: 'None', note: 'ok', triage: false }]);
  assert.ok(csv.includes("'\uFF20SUM(1)"));
});

test('CSV neutralizes full-width triggers after leading whitespace', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '  \uFF0Bcmd', triage: false }]);
  assert.ok(csv.includes("'  \uFF0Bcmd"));
});

test('CSV does not neutralize full-width characters that are not at the start', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'None', note: 'a\uFF0Bb and c\uFF1Dd', triage: false }]);
  assert.ok(csv.includes('a\uFF0Bb and c\uFF1Dd'));
  assert.ok(!csv.includes("'a\uFF0Bb"));
});

test('CSV keeps numeric tempF values untouched when notes carry full-width triggers', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: -2.5, symptom: 'None', note: '\uFF1D1+1', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[FIRST_DATA_ROW];
  assert.ok(row.includes(',-2.5,'));
  assert.ok(!row.includes("'-2.5"));
  assert.ok(row.includes("'\uFF1D1+1"));
});

// ---------- Canonical JSON ----------

test('canonicalJson sorts object keys', () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('canonicalJson sorts nested keys recursively', () => {
  assert.equal(canonicalJson({ z: { y: 1, x: 2 }, a: 0 }), '{"a":0,"z":{"x":2,"y":1}}');
});

test('canonicalJson handles arrays and primitives', () => {
  assert.equal(canonicalJson([3, 1, 2]), '[3,1,2]');
  assert.equal(canonicalJson('x'), '"x"');
  assert.equal(canonicalJson(null), 'null');
  assert.equal(canonicalJson(42), '42');
});

// ---------- JSON report ----------

test('JSON report parses as valid JSON', () => {
  const report = buildJsonReport(sampleState());
  assert.doesNotThrow(() => JSON.parse(report));
});

test('JSON report is deterministic for identical input', () => {
  assert.equal(buildJsonReport(sampleState()), buildJsonReport(sampleState()));
});

test('JSON report differs for different input', () => {
  const a = buildJsonReport(sampleState());
  const b = buildJsonReport(sampleState({ generatedAt: '2027-01-05T00:00:00.000Z' }));
  assert.notEqual(a, b);
});

test('JSON report carries the boundary statement', () => {
  const report = JSON.parse(buildJsonReport(sampleState()));
  assert.equal(report.boundary, BOUNDARY_STATEMENT);
});

test('JSON report includes thermal risk, neutropenia, ML metrics, and log', () => {
  const report = JSON.parse(buildJsonReport(sampleState()));
  assert.ok(report.thermalRisk && typeof report.thermalRisk.score === 'number');
  assert.ok(report.neutropenia && report.neutropenia.redFlags);
  assert.ok(report.mlDemo && typeof report.mlDemo.metrics.auc === 'number');
  assert.equal(report.caregiverLog.length, SAMPLE_ENTRIES.length);
});

test('JSON report has sorted top-level keys', () => {
  const report = buildJsonReport(sampleState());
  const parsed = JSON.parse(report);
  const keys = Object.keys(parsed);
  const sorted = keys.slice().sort();
  assert.deepEqual(keys, sorted);
});

test('JSON report ends with a trailing newline', () => {
  assert.ok(buildJsonReport(sampleState()).endsWith('\n'));
});

test('JSON report contains no em or en dashes', () => {
  const report = buildJsonReport(sampleState());
  assert.ok(!report.includes('\u2014') && !report.includes('\u2013'));
});

test('JSON report handles an empty state', () => {
  const report = JSON.parse(buildJsonReport({}));
  assert.equal(report.app, 'OncoWarmth');
  assert.equal(report.preset, null);
  assert.deepEqual(report.caregiverLog, []);
});

// ---------- Printable handoff ----------

test('handoff HTML carries the full boundary statement', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(html.includes(BOUNDARY_STATEMENT));
});

test('handoff HTML includes the scenario and regimen', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(html.includes('FOLFOX Cycle 4 Cold Commute'));
  assert.ok(html.includes('oxaliplatin'));
});

test('handoff HTML includes the thermal risk score and band', () => {
  const state = sampleState();
  const html = buildHandoffHtml(state);
  assert.ok(html.includes(String(state.thermalRisk.score)));
  assert.ok(html.includes(state.thermalRisk.band));
});

test('handoff HTML omits the triage banner when not urgent and the log is clear', () => {
  const state = sampleState();
  state.logEntries = [];
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 98.6 });
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('Call Oncology Triage Line Now'));
  assert.ok(!html.includes('Call 911'));
  assert.ok(html.includes('No urgent red flags'));
});

test('handoff HTML shows the triage banner when red flags are urgent', () => {
  const state = sampleState();
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 100.6, shakingChills: true });
  const html = buildHandoffHtml(state);
  assert.ok(html.includes('Call Oncology Triage Line Now'));
});

test('handoff HTML never says no urgent red flags while the log holds an urgent entry', () => {
  const state = sampleState();
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 98.6 });
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('No urgent red flags'));
  assert.ok(html.includes('URGENT logged red flags'));
});

test('handoff HTML prints the URGENT box at the top with time, temperature, and symptom', () => {
  const state = sampleState();
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 98.6 });
  const html = buildHandoffHtml(state);
  const urgentIdx = html.indexOf('URGENT logged red flags');
  const scenarioIdx = html.indexOf('<h2>Scenario</h2>');
  assert.ok(urgentIdx !== -1, 'urgent box missing');
  assert.ok(urgentIdx < scenarioIdx, 'urgent box must sit above the scenario section');
  assert.ok(html.includes('100.6 F'));
  assert.ok(html.includes('Chills'));
  assert.ok(html.includes(formatLocalTime('2027-01-04T15:30:00.000Z')));
});

test('handoff HTML never shows reassurance for an unassessed temperature', () => {
  const state = sampleState();
  state.logEntries = [];
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: null });
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('No urgent red flags'));
  assert.ok(html.includes(GUIDANCE_TEMP_MISSING));
});

test('handoff HTML exports unread note rows as not assessed, never none', () => {
  const state = sampleState();
  state.logEntries = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'Other', note: '', triage: false },
    { timestamp: '2027-01-04T10:00:00.000Z', tempF: 98.6, symptom: 'None', note: 'felt warm', triage: false },
    { timestamp: '2027-01-04T11:00:00.000Z', tempF: 98.6, symptom: 'None', note: '', triage: false }
  ];
  const html = buildHandoffHtml(state);
  const logTable = html.slice(html.indexOf('<th>Note assessment</th>'));
  const rows = logTable.split('<tr><td>').slice(1);
  assert.equal(rows.length, 3);
  // Note assessment column (last cell) reads not assessed for unread rows.
  assert.ok(rows[0].includes('not assessed'));
  assert.ok(rows[1].includes('not assessed'));
  assert.ok(rows[2].includes('<td>none</td>'));
  // The triage flag column is independent of the note (P1 #10).
  assert.ok(rows[0].includes('<td>none</td><td>not assessed</td>'));
  assert.ok(!rows[0].includes('<td>not assessed</td><td>not assessed</td>'));
});

test('handoff HTML stamps untouched persona exports as demo data', () => {
  const state = sampleState({ demoData: true });
  const html = buildHandoffHtml(state);
  assert.ok(html.includes(DEMO_DATA_STAMP));
});

test('handoff HTML omits the demo stamp for custom entries', () => {
  const html = buildHandoffHtml(sampleState({ demoData: false }));
  assert.ok(!html.includes(DEMO_DATA_STAMP));
});

test('handoff HTML uses human-readable local times instead of raw ISO strings', () => {
  const state = sampleState();
  state.logEntries = [{ timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'None', note: '', triage: false }];
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('2027-01-04T09:00:00.000Z'));
  assert.ok(html.includes(formatLocalTime('2027-01-04T09:00:00.000Z')));
});

test('handoff HTML escapes user notes', () => {
  const state = sampleState();
  state.logEntries = [{ timestamp: 't', tempF: 98.6, symptom: 'None', note: '<img src=x onerror=alert(1)>', triage: false }];
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
});

test('handoff HTML includes the caregiver log rows', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(html.includes(formatLocalTime('2027-01-04T09:00:00.000Z')));
  assert.ok(html.includes('URGENT'));
});

test('handoff HTML includes the ML demo disclaimer', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(html.toLowerCase().includes('synthetic educational demonstration'));
});

test('handoff HTML labels the ANC timeline as illustrative', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(html.includes('not a lab measurement'));
});

test('handoff HTML is deterministic', () => {
  assert.equal(buildHandoffHtml(sampleState()), buildHandoffHtml(sampleState()));
});

test('handoff HTML contains no em or en dashes', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(!html.includes('\u2014') && !html.includes('\u2013'));
});

test('handoff HTML is a complete document', () => {
  const html = buildHandoffHtml(sampleState());
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('</html>'));
});

// ---------- Unread notes and assessment ----------

test('entryHasUnreadNote flags the Other symptom and any non-empty note', () => {
  assert.equal(entryHasUnreadNote({ symptom: 'Other', note: '' }), true);
  assert.equal(entryHasUnreadNote({ symptom: 'None', note: 'felt warm' }), true);
  assert.equal(entryHasUnreadNote({ symptom: 'None', note: '   ' }), false);
  assert.equal(entryHasUnreadNote({ symptom: 'None', note: '' }), false);
  assert.equal(entryHasUnreadNote(null), false);
});

test('entryAssessment never returns none for unread rows', () => {
  assert.equal(entryAssessment({ symptom: 'Other', note: '', triage: false }), 'not assessed');
  assert.equal(entryAssessment({ symptom: 'None', note: 'x', triage: false }), 'not assessed');
  assert.equal(entryAssessment({ symptom: 'None', note: 'x', triage: true }), 'not assessed');
  assert.equal(entryAssessment({ symptom: 'None', note: '', triage: true }), 'URGENT');
  assert.equal(entryAssessment({ symptom: 'None', note: '', triage: false }), 'none');
});

test('CSV keeps triage flag and note assessment as separate fields', () => {
  // P1 #10: adding a note NEVER overwrites a structured urgent flag.
  const csv = buildCsv([
    { timestamp: 't', tempF: 98.6, symptom: 'Chest pain or pressure', note: 'context', triage: true }
  ]);
  const row = csv.trim().split('\n')[FIRST_DATA_ROW];
  const cells = row.split(',');
  // timestamp, temp, symptom, note, triage_flag, note_assessment, provenance
  assert.equal(cells[4], 'URGENT');
  assert.equal(cells[5], 'not assessed');
  const unread = buildCsv([{ timestamp: 't', tempF: 98.6, symptom: 'Other', note: '', triage: false }]);
  const unreadRow = unread.trim().split('\n')[FIRST_DATA_ROW];
  assert.ok(unreadRow.includes(',none,not assessed,'));
});

test('CSV demo stamp line appears only in demo mode', () => {
  const demo = buildCsv([], { demoData: true });
  assert.ok(demo.split('\n')[1].includes(DEMO_DATA_STAMP));
  const custom = buildCsv([], { demoData: false });
  assert.ok(!custom.includes(DEMO_DATA_STAMP));
});

test('loggedUrgentEntries collects every triage entry regardless of age', () => {
  const entries = [
    { timestamp: '2020-01-01T00:00:00.000Z', triage: true },
    { timestamp: '2027-01-04T09:00:00.000Z', triage: false },
    { timestamp: '2027-01-04T10:00:00.000Z', triage: true }
  ];
  assert.equal(loggedUrgentEntries(entries).length, 2);
  assert.deepEqual(loggedUrgentEntries(null), []);
});

test('triageSummaryText names the most recent urgent entry', () => {
  const text = triageSummaryText(SAMPLE_ENTRIES);
  assert.ok(text.includes('1 urgent log entry'));
  assert.ok(text.includes('100.6 F'));
  assert.ok(text.includes('Chills'));
  assert.equal(triageSummaryText([]), 'Triage summary: no urgent log entries.');
});

test('formatLocalTime renders a human-readable string and tolerates bad input', () => {
  const formatted = formatLocalTime('2027-01-04T09:00:00.000Z');
  assert.ok(formatted.includes('2027'));
  assert.ok(!formatted.includes('T'));
  assert.equal(formatLocalTime('not-a-date'), 'not-a-date');
});

// ---------- JSON report additions ----------

test('JSON report coerces undefined to null and never throws', () => {
  const state = sampleState();
  state.preset = { id: undefined, name: undefined, regimen: undefined };
  state.thermalRisk = { score: 10, band: 'Low', input: { tempF: undefined, cycleDay: undefined } };
  state.mlDemo = { notice: 'x', metrics: undefined, baseline: undefined };
  state.logEntries = [{ timestamp: undefined, tempF: undefined, symptom: undefined, note: undefined }];
  let report = null;
  assert.doesNotThrow(() => {
    report = JSON.parse(buildJsonReport(state));
  });
  assert.equal(report.preset.id, null);
  assert.equal(report.thermalRisk.input.tempF, null);
  assert.equal(report.thermalRisk.input.cycleDay, null);
  assert.equal(report.caregiverLog[0].tempF, null);
  assert.equal(report.mlDemo.metrics, null);
});

test('canonicalJson coerces undefined values to null', () => {
  assert.equal(canonicalJson({ a: undefined, b: 1 }), '{"a":null,"b":1}');
  assert.equal(canonicalJson([undefined]), '[null]');
  assert.equal(canonicalJson(undefined), 'null');
});

test('JSON report includes cycle day, cycle count, air temperature, calibration, and CIs', () => {
  const report = JSON.parse(buildJsonReport(sampleState()));
  assert.equal(report.thermalRisk.input.cycleDay, 3);
  assert.equal(report.thermalRisk.input.cycleCount, 4);
  assert.equal(report.thermalRisk.input.tempF, 28);
  assert.ok(report.mlDemo.calibration && typeof report.mlDemo.calibration.ece === 'number');
  assert.ok(report.mlDemo.confidence && typeof report.mlDemo.confidence.auc.low === 'number');
  assert.ok(report.mlDemo.baselines && typeof report.mlDemo.baselines.temperatureOnly.auc === 'number');
});

test('JSON report triage summary reflects current inputs and the log', () => {
  const clear = JSON.parse(buildJsonReport(sampleState({ logEntries: [] })));
  assert.equal(clear.triageSummary.loggedUrgentCount, 0);
  assert.equal(clear.triageSummary.anyUrgent, false);

  const withLog = JSON.parse(buildJsonReport(sampleState()));
  assert.equal(withLog.triageSummary.loggedUrgentCount, 1);
  assert.equal(withLog.triageSummary.anyUrgent, true);
  assert.equal(withLog.triageSummary.loggedUrgent[0].tempF, 100.6);

  const state = sampleState({ logEntries: [] });
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 100.6 });
  const current = JSON.parse(buildJsonReport(state));
  assert.equal(current.triageSummary.currentUrgent, true);
  assert.equal(current.triageSummary.anyUrgent, true);
});

test('JSON report caregiver log carries the assessment field', () => {
  const state = sampleState();
  state.logEntries = [{ timestamp: 't', tempF: 98.6, symptom: 'Other', note: '', triage: false }];
  const report = JSON.parse(buildJsonReport(state));
  assert.equal(report.caregiverLog[0].assessment, 'not assessed');
});

test('JSON report carries the demo data stamp only in demo mode', () => {
  const demo = JSON.parse(buildJsonReport(sampleState({ demoData: true })));
  assert.equal(demo.demoData, true);
  assert.equal(demo.demoDataStamp, DEMO_DATA_STAMP);
  const custom = JSON.parse(buildJsonReport(sampleState({ demoData: false })));
  assert.equal(custom.demoData, false);
  assert.equal(custom.demoDataStamp, null);
});
