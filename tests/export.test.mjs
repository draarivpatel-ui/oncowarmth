import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOUNDARY_STATEMENT,
  BOUNDARY_SHORT,
  CSV_HEADER,
  escapeHtml,
  buildCsv,
  canonicalJson,
  buildJsonReport,
  buildHandoffHtml
} from '../src/engine/export.js';
import { computeThermalRisk } from '../src/engine/thermal-risk.js';
import { evaluateRedFlags, respiratoryExposureIndex, ANC_NOTICE } from '../src/engine/neutropenia.js';
import { runDemo } from '../src/engine/ml-triage.js';
import { getPreset } from '../src/engine/presets.js';

const SAMPLE_ENTRIES = [
  { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'None', note: 'morning', triage: false },
  { timestamp: '2027-01-04T15:30:00.000Z', tempF: 100.6, symptom: 'Chills', note: 'feeling cold, shaky', triage: true }
];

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
        baseline: demo.baseline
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
  assert.equal(CSV_HEADER, 'timestamp,oral_temp_f,symptom,note,triage_flag');
});

test('CSV starts with the educational boundary comment', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  assert.ok(csv.startsWith('# ' + BOUNDARY_STATEMENT));
});

test('CSV contains one row per entry plus comment and header', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 2 + SAMPLE_ENTRIES.length);
  assert.equal(lines[1], CSV_HEADER);
});

test('CSV marks urgent entries', () => {
  const csv = buildCsv(SAMPLE_ENTRIES);
  assert.ok(csv.includes('URGENT'));
  assert.ok(csv.includes('none'));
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

test('CSV with no entries still has comment and header', () => {
  const csv = buildCsv([]);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 2);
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
  const row = lines[2];
  assert.ok(row.includes(',98.6,'));
  assert.ok(!row.includes("'98.6"));
});

test('CSV keeps negative numeric values untouched', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: -5.2, symptom: 'None', note: 'ok', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[2];
  assert.ok(row.includes(',-5.2,'));
  assert.ok(!row.includes("'-5.2"));
});

test('CSV keeps zero numeric value untouched', () => {
  const csv = buildCsv([{ timestamp: 't', tempF: 0, symptom: 'None', note: 'ok', triage: false }]);
  const lines = csv.trim().split('\n');
  const row = lines[2];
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
  const row = lines[2];
  assert.ok(row.includes(',100.4,'));
  assert.ok(row.includes("'=eval(x)"));
  assert.ok(!row.includes("'100.4"));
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

test('handoff HTML shows the triage banner when red flags are urgent', () => {
  const state = sampleState();
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 100.6, shakingChills: true });
  const html = buildHandoffHtml(state);
  assert.ok(html.includes('Call Oncology Triage Line Now'));
});

test('handoff HTML omits the triage banner when not urgent', () => {
  const state = sampleState();
  state.neutropenia.redFlags = evaluateRedFlags({ tempF: 98.6 });
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('Call Oncology Triage Line Now'));
  assert.ok(html.includes('No urgent red flags'));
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
  assert.ok(html.includes('2027-01-04T09:00:00.000Z'));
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
