import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VISIT_SUMMARY_CSV_HEADER,
  neutralizeCsvCell,
  buildVisitSummaryModel,
  buildVisitSummaryCsv,
  buildVisitSummaryJson
} from '../src/engine/visit-export.js';
import { DEMO_DATA_STAMP, BOUNDARY_SHORT } from '../src/engine/export.js';

const SAMPLE_CONFIG = {
  logEntries: [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'None', note: 'felt fine', triage: false },
    { timestamp: '2027-01-04T15:30:00.000Z', tempF: 100.6, symptom: 'Chills', note: 'cold grocery aisle', triage: true },
    { timestamp: '2027-01-05T08:00:00.000Z', tempF: 99.1, symptom: 'Pain on cold contact', note: '', triage: false }
  ],
  regimen: 'oxaliplatin',
  cycleDay: 3,
  checklistMask: 0b10110100,
  demoData: false,
  generatedAt: '2027-01-05T12:00:00.000Z'
};

// ---------- CSV header ----------

test('visit summary CSV header is exact and minimal', () => {
  assert.equal(VISIT_SUMMARY_CSV_HEADER, 'timestamp,temp_f,symptoms,cold_exposure_flag');
});

// ---------- Formula injection neutralization ----------

test('neutralizeCsvCell prefixes = with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('=cmd|\'/c calc\'!A1'), "'=cmd|'/c calc'!A1");
});

test('neutralizeCsvCell prefixes + with an apostrophe', () => {
  // +SUM(1,2) contains a comma, so RFC 4180 quoting wraps the result.
  assert.equal(neutralizeCsvCell('+SUM(1,2)'), '"\'+SUM(1,2)"');
});

test('neutralizeCsvCell prefixes - with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('-1+1'), "'-1+1");
});

test('neutralizeCsvCell prefixes @ with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('@eval(1+1)'), "'@eval(1+1)");
});

test('neutralizeCsvCell prefixes tab then = with an apostrophe', () => {
  // Tab triggers neutralization but not RFC 4180 quoting (only ", \n, \r do).
  assert.equal(neutralizeCsvCell('\t=1+1'), "'\t=1+1");
});

test('neutralizeCsvCell prefixes CR then = with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('\r=1+1'), '"\'\r=1+1"');
});

test('neutralizeCsvCell prefixes LF then = with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('\n=cmd'), '"\'\n=cmd"');
});

test('neutralizeCsvCell prefixes space then = with an apostrophe', () => {
  // Contains double quotes, so RFC 4180 quoting wraps and doubles them.
  const result = neutralizeCsvCell(' =HYPERLINK("http://evil.com")');
  assert.ok(result.startsWith('"\''));
  assert.ok(result.includes('=HYPERLINK'));
});

test('neutralizeCsvCell keeps numeric values untouched', () => {
  assert.equal(neutralizeCsvCell(98.6), '98.6');
  assert.equal(neutralizeCsvCell(-2.5), '-2.5');
  assert.equal(neutralizeCsvCell(0), '0');
  assert.equal(neutralizeCsvCell(100.4), '100.4');
});

test('neutralizeCsvCell keeps boolean values as true/false strings', () => {
  assert.equal(neutralizeCsvCell(true), 'true');
  assert.equal(neutralizeCsvCell(false), 'false');
});

test('neutralizeCsvCell does not prefix benign strings', () => {
  assert.equal(neutralizeCsvCell('feeling cold'), 'feeling cold');
  assert.equal(neutralizeCsvCell('a=b and c+d'), 'a=b and c+d');
  assert.equal(neutralizeCsvCell('None'), 'None');
});

test('neutralizeCsvCell handles null and undefined', () => {
  assert.equal(neutralizeCsvCell(null), '');
  assert.equal(neutralizeCsvCell(undefined), '');
});

test('neutralizeCsvCell applies RFC 4180 quoting after neutralization', () => {
  const result = neutralizeCsvCell('=cmd,"evil"');
  // Apostrophe prefix first, then RFC 4180 quoting wraps and doubles quotes.
  assert.ok(result.startsWith('"\''));
  assert.ok(result.includes('=cmd'));
  assert.ok(result.includes('""evil""'));
});

// ---------- CSV full-width formula trigger neutralization (P1, v19.5) ----------
// Spreadsheet apps normalize the full-width forms U+FF0B (+), U+FF0D (-),
// U+FF1D (=), and U+FF20 (@) to their ASCII equivalents before parsing, so
// they are formula triggers too and must earn the apostrophe prefix.

test('neutralizeCsvCell prefixes full-width plus (U+FF0B) with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('\uFF0B1+1'), "'\uFF0B1+1");
});

test('neutralizeCsvCell prefixes full-width minus (U+FF0D) with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('\uFF0D1+1'), "'\uFF0D1+1");
});

test('neutralizeCsvCell prefixes full-width equals (U+FF1D) with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('\uFF1D1+1'), "'\uFF1D1+1");
});

test('neutralizeCsvCell prefixes full-width at (U+FF20) with an apostrophe', () => {
  assert.equal(neutralizeCsvCell('\uFF20cmd'), "'\uFF20cmd");
});

test('neutralizeCsvCell prefixes full-width triggers after leading whitespace', () => {
  assert.equal(neutralizeCsvCell('  \uFF0Bcmd'), "'  \uFF0Bcmd");
  assert.equal(neutralizeCsvCell('\t\uFF1D1+1'), "'\t\uFF1D1+1");
});

test('neutralizeCsvCell does not prefix full-width characters mid-string', () => {
  assert.equal(neutralizeCsvCell('a\uFF0Bb and c\uFF1Dd'), 'a\uFF0Bb and c\uFF1Dd');
});

test('visit summary CSV neutralizes full-width plus (U+FF0B) in symptoms and timestamp', () => {
  const csv = buildVisitSummaryCsv({
    ...SAMPLE_CONFIG,
    logEntries: [
      { timestamp: '\uFF0B1+1', tempF: 98.6, symptom: '\uFF0BSUM(1,2)', triage: false }
    ]
  });
  assert.ok(csv.includes("'\uFF0B1+1"), 'timestamp cell must be prefixed');
  assert.ok(csv.includes("'\uFF0BSUM(1,2)"), 'symptoms cell must be prefixed');
});

test('visit summary CSV neutralizes full-width minus (U+FF0D) in symptoms and timestamp', () => {
  const csv = buildVisitSummaryCsv({
    ...SAMPLE_CONFIG,
    logEntries: [
      { timestamp: '\uFF0D1+1', tempF: 98.6, symptom: '\uFF0D2+2', triage: false }
    ]
  });
  assert.ok(csv.includes("'\uFF0D1+1"), 'timestamp cell must be prefixed');
  assert.ok(csv.includes("'\uFF0D2+2"), 'symptoms cell must be prefixed');
});

test('visit summary CSV neutralizes full-width equals (U+FF1D) in symptoms and timestamp', () => {
  const csv = buildVisitSummaryCsv({
    ...SAMPLE_CONFIG,
    logEntries: [
      { timestamp: '\uFF1D1+1', tempF: 98.6, symptom: '\uFF1DCMD', triage: false }
    ]
  });
  assert.ok(csv.includes("'\uFF1D1+1"), 'timestamp cell must be prefixed');
  assert.ok(csv.includes("'\uFF1DCMD"), 'symptoms cell must be prefixed');
});

test('visit summary CSV neutralizes full-width at (U+FF20) in symptoms and timestamp', () => {
  const csv = buildVisitSummaryCsv({
    ...SAMPLE_CONFIG,
    logEntries: [
      { timestamp: '\uFF20cmd', tempF: 98.6, symptom: '\uFF20eval', triage: false }
    ]
  });
  assert.ok(csv.includes("'\uFF20cmd"), 'timestamp cell must be prefixed');
  assert.ok(csv.includes("'\uFF20eval"), 'symptoms cell must be prefixed');
});

test('visit summary CSV keeps numeric tempF untouched when symptoms carry full-width triggers', () => {
  const csv = buildVisitSummaryCsv({
    ...SAMPLE_CONFIG,
    logEntries: [
      { timestamp: '2027-01-04T09:00:00.000Z', tempF: -2.5, symptom: '\uFF0B1+1', triage: false }
    ]
  });
  assert.ok(csv.includes("'\uFF0B1+1"));
  assert.ok(csv.includes(',-2.5,'), 'numeric tempF must stay numeric and unprefixed');
});

// ---------- Model building ----------

test('model carries only allowlisted session fields', () => {
  const model = buildVisitSummaryModel(SAMPLE_CONFIG);
  assert.equal(model.regimen, 'oxaliplatin');
  assert.equal(model.cycleDay, 3);
  assert.equal(model.checklistReadyCount, 4);
  assert.equal(model.checklistTotalCount, 8);
  assert.equal(model.entryCount, 3);
});

test('model entries carry only timestamp, tempF, symptoms, coldExposureFlag', () => {
  const model = buildVisitSummaryModel(SAMPLE_CONFIG);
  for (const entry of model.entries) {
    const keys = Object.keys(entry).sort();
    assert.deepEqual(keys, ['coldExposureFlag', 'symptoms', 'tempF', 'timestamp']);
  }
});

test('model never includes a note field on any entry', () => {
  const model = buildVisitSummaryModel(SAMPLE_CONFIG);
  for (const entry of model.entries) {
    assert.ok(!('note' in entry));
    assert.ok(!('name' in entry));
    assert.ok(!('patientName' in entry));
    assert.ok(!('triage' in entry));
    assert.ok(!('banner' in entry));
    assert.ok(!('reasonLabels' in entry));
  }
});

test('coldExposureFlag is derived from cold-related symptoms', () => {
  const model = buildVisitSummaryModel(SAMPLE_CONFIG);
  assert.equal(model.entries[0].coldExposureFlag, false);
  assert.equal(model.entries[1].coldExposureFlag, true);
  assert.equal(model.entries[2].coldExposureFlag, true);
});

test('checklistReadyCount counts set bits in the mask', () => {
  assert.equal(buildVisitSummaryModel({ checklistMask: 0 }).checklistReadyCount, 0);
  assert.equal(buildVisitSummaryModel({ checklistMask: 255 }).checklistReadyCount, 8);
  assert.equal(buildVisitSummaryModel({ checklistMask: 0b10110100 }).checklistReadyCount, 4);
  assert.equal(buildVisitSummaryModel({ checklistMask: 1 }).checklistReadyCount, 1);
});

test('model handles empty log entries', () => {
  const model = buildVisitSummaryModel({ logEntries: [], regimen: 'taxane', cycleDay: 1, checklistMask: 0 });
  assert.equal(model.entryCount, 0);
  assert.deepEqual(model.entries, []);
});

test('model handles null and missing fields gracefully', () => {
  const model = buildVisitSummaryModel({
    logEntries: [null, { timestamp: null, tempF: null, symptom: null }],
    regimen: 'nonexistent',
    cycleDay: NaN,
    checklistMask: 'not-a-number'
  });
  assert.equal(model.entryCount, 2);
  assert.equal(model.regimen, 'oxaliplatin');
  assert.equal(model.cycleDay, 1);
  assert.equal(model.checklistReadyCount, 0);
});

test('demo data stamp is carried only in demo mode', () => {
  const demo = buildVisitSummaryModel({ ...SAMPLE_CONFIG, demoData: true });
  assert.equal(demo.demoDataStamp, DEMO_DATA_STAMP);
  const custom = buildVisitSummaryModel({ ...SAMPLE_CONFIG, demoData: false });
  assert.equal(custom.demoDataStamp, null);
});

// ---------- CSV output ----------

test('CSV starts with the boundary comment line', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  const firstLine = csv.split('\n')[0];
  assert.ok(firstLine.includes('Educational use only'));
  assert.ok(firstLine.includes('Not a medical device'));
});

test('CSV includes regimen, cycle day, and checklist context as comment lines', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  assert.ok(csv.includes('# regimen: oxaliplatin'));
  assert.ok(csv.includes('# cycle_day: 3'));
  assert.ok(csv.includes('# checklist_ready: 4 of 8'));
});

test('CSV includes the field-limited declaration comment with sharing warning', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  assert.ok(csv.includes('field-limited export: no names, no free-text notes, no direct identifiers'));
  assert.ok(csv.includes('review before sharing'));
});

test('CSV includes the demo stamp only in demo mode', () => {
  const demo = buildVisitSummaryCsv({ ...SAMPLE_CONFIG, demoData: true });
  assert.ok(demo.includes(DEMO_DATA_STAMP));
  const custom = buildVisitSummaryCsv({ ...SAMPLE_CONFIG, demoData: false });
  assert.ok(!custom.includes(DEMO_DATA_STAMP));
});

test('CSV data rows carry only the four allowlisted columns', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  const lines = csv.trim().split('\n');
  const headerIdx = lines.indexOf(VISIT_SUMMARY_CSV_HEADER);
  assert.ok(headerIdx !== -1);
  const dataRows = lines.slice(headerIdx + 1);
  assert.equal(dataRows.length, 3);
  for (const row of dataRows) {
    const cols = row.split(',');
    assert.equal(cols.length, 4);
  }
});

test('CSV never contains free-text note content', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  assert.ok(!csv.includes('felt fine'));
  assert.ok(!csv.includes('cold grocery aisle'));
});

test('CSV header row contains no note column', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  const lines = csv.trim().split('\n');
  const headerIdx = lines.indexOf(VISIT_SUMMARY_CSV_HEADER);
  assert.ok(headerIdx !== -1);
  const header = lines[headerIdx].toLowerCase();
  assert.ok(!header.includes('note'));
  assert.ok(!header.includes('name'));
});

test('CSV ends with a trailing newline', () => {
  assert.ok(buildVisitSummaryCsv(SAMPLE_CONFIG).endsWith('\n'));
});

test('CSV is deterministic', () => {
  assert.equal(buildVisitSummaryCsv(SAMPLE_CONFIG), buildVisitSummaryCsv(SAMPLE_CONFIG));
});

test('CSV contains no em or en dashes', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  assert.ok(!csv.includes('\u2014') && !csv.includes('\u2013'));
});

// ---------- Hostile CSV injection through the full builder ----------

test('hostile symptom value starting with = is neutralized in CSV output', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [{ timestamp: 't', tempF: 98.6, symptom: '=cmd|\'/c calc\'!A1', note: '', triage: false }],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(csv.includes("'=cmd|'/c calc'!A1"));
  assert.ok(!csv.includes('\n=cmd'));
});

test('hostile symptom value starting with @ is neutralized in CSV output', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [{ timestamp: 't', tempF: 98.6, symptom: '@SUM(1,2)', note: '', triage: false }],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(csv.includes("'@SUM(1,2)"));
});

test('hostile timestamp starting with + is neutralized in CSV output', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [{ timestamp: '+cmd', tempF: 98.6, symptom: 'None', note: '', triage: false }],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(csv.includes("'+cmd"));
});

test('hostile timestamp starting with tab then = is neutralized', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [{ timestamp: '\t=1+1', tempF: 98.6, symptom: 'None', note: '', triage: false }],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(csv.includes("'\t=1+1"));
});

test('hostile regimen value is neutralized in the comment line', () => {
  // normalizeRegimen falls back to oxaliplatin for unknown values, so the
  // regimen comment line can never carry a hostile string. Verify the
  // fallback and that the output is safe.
  const csv = buildVisitSummaryCsv({
    logEntries: [],
    regimen: '=evil',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(csv.includes('# regimen: oxaliplatin'));
  assert.ok(!csv.includes('=evil'));
});

test('numeric tempF stays numeric even when symptom is hostile', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [{ timestamp: 't', tempF: 100.4, symptom: '=eval(x)', note: '', triage: false }],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  const lines = csv.trim().split('\n');
  const headerIdx = lines.indexOf(VISIT_SUMMARY_CSV_HEADER);
  const row = lines[headerIdx + 1];
  assert.ok(row.includes(',100.4,'));
  assert.ok(!row.includes("'100.4"));
  assert.ok(row.includes("'=eval(x)"));
});

test('negative numeric tempF stays numeric (no apostrophe prefix)', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [{ timestamp: 't', tempF: -5.2, symptom: 'None', note: '', triage: false }],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  const lines = csv.trim().split('\n');
  const headerIdx = lines.indexOf(VISIT_SUMMARY_CSV_HEADER);
  const row = lines[headerIdx + 1];
  assert.ok(row.includes(',-5.2,'));
  assert.ok(!row.includes("'-5.2"));
});

// ---------- Zero-PHI verification ----------

test('CSV output contains no note field value from any entry', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [
      { timestamp: 't1', tempF: 98.6, symptom: 'None', note: 'SECRET_PATIENT_NAME', triage: false },
      { timestamp: 't2', tempF: 99.0, symptom: 'Other', note: 'SSN: 123-45-6789', triage: false }
    ],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(!csv.includes('SECRET_PATIENT_NAME'));
  assert.ok(!csv.includes('SSN'));
  assert.ok(!csv.includes('123-45-6789'));
});

test('JSON output contains no note field value from any entry', () => {
  const json = buildVisitSummaryJson({
    logEntries: [
      { timestamp: 't1', tempF: 98.6, symptom: 'None', note: 'SECRET_PATIENT_NAME', triage: false }
    ],
    regimen: 'oxaliplatin',
    cycleDay: 1,
    checklistMask: 0
  });
  assert.ok(!json.includes('SECRET_PATIENT_NAME'));
  assert.ok(!json.includes('"note"'));
});

test('JSON entry keys are exactly the four allowlisted fields', () => {
  const report = JSON.parse(buildVisitSummaryJson(SAMPLE_CONFIG));
  for (const entry of report.entries) {
    const keys = Object.keys(entry).sort();
    assert.deepEqual(keys, ['coldExposureFlag', 'symptoms', 'tempF', 'timestamp']);
  }
});

test('JSON top-level keys are the allowlisted set', () => {
  const report = JSON.parse(buildVisitSummaryJson(SAMPLE_CONFIG));
  const keys = Object.keys(report).sort();
  assert.deepEqual(keys, [
    'app',
    'boundary',
    'checklistReadyCount',
    'checklistTotalCount',
    'cycleDay',
    'demoData',
    'demoDataStamp',
    'entries',
    'entryCount',
    'generatedAt',
    'regimen',
    'reportType',
    'schemaVersion',
    'sharingWarning'
  ]);
});

// ---------- JSON output ----------

test('JSON report parses as valid JSON', () => {
  assert.doesNotThrow(() => JSON.parse(buildVisitSummaryJson(SAMPLE_CONFIG)));
});

test('JSON report is deterministic', () => {
  assert.equal(buildVisitSummaryJson(SAMPLE_CONFIG), buildVisitSummaryJson(SAMPLE_CONFIG));
});

test('JSON report carries the boundary statement', () => {
  const report = JSON.parse(buildVisitSummaryJson(SAMPLE_CONFIG));
  assert.equal(report.boundary, BOUNDARY_SHORT);
});

test('JSON report carries regimen, cycleDay, and checklistReadyCount', () => {
  const report = JSON.parse(buildVisitSummaryJson(SAMPLE_CONFIG));
  assert.equal(report.regimen, 'oxaliplatin');
  assert.equal(report.cycleDay, 3);
  assert.equal(report.checklistReadyCount, 4);
  assert.equal(report.checklistTotalCount, 8);
});

test('JSON report carries the demo stamp only in demo mode', () => {
  const demo = JSON.parse(buildVisitSummaryJson({ ...SAMPLE_CONFIG, demoData: true }));
  assert.equal(demo.demoDataStamp, DEMO_DATA_STAMP);
  const custom = JSON.parse(buildVisitSummaryJson({ ...SAMPLE_CONFIG, demoData: false }));
  assert.equal(custom.demoDataStamp, null);
});

test('JSON report ends with a trailing newline', () => {
  assert.ok(buildVisitSummaryJson(SAMPLE_CONFIG).endsWith('\n'));
});

test('JSON report contains no em or en dashes', () => {
  const json = buildVisitSummaryJson(SAMPLE_CONFIG);
  assert.ok(!json.includes('\u2014') && !json.includes('\u2013'));
});

test('JSON report has sorted top-level keys', () => {
  const json = buildVisitSummaryJson(SAMPLE_CONFIG);
  const parsed = JSON.parse(json);
  const keys = Object.keys(parsed);
  const sorted = keys.slice().sort();
  assert.deepEqual(keys, sorted);
});

test('JSON report handles an empty config without throwing', () => {
  let report = null;
  assert.doesNotThrow(() => {
    report = JSON.parse(buildVisitSummaryJson({}));
  });
  assert.equal(report.app, 'OncoWarmth');
  assert.equal(report.reportType, 'field-limited-visit-summary');
  assert.deepEqual(report.entries, []);
});

// ---------- Boundary presence ----------

test('CSV and JSON both carry the educational boundary', () => {
  const csv = buildVisitSummaryCsv(SAMPLE_CONFIG);
  const report = JSON.parse(buildVisitSummaryJson(SAMPLE_CONFIG));
  assert.ok(csv.includes('Not a medical device'));
  assert.ok(report.boundary.includes('Not a medical device'));
  assert.ok(report.boundary.includes('oncology care team'));
});
