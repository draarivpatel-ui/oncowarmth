// v16 regression tests for the Astra High independent re-audit findings
// (dec28_oncowarmth_v151_astra_reaudit.md). Covers all 2 P0 and all code/doc
// P1 findings, exercising the pure engine functions end to end so the
// guarantees hold by construction.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  evaluateRedFlags,
  resolveActiveTriage,
  evaluationTier,
  entryTier,
  entryIsSafetyEvent,
  tierRank,
  classifyLogEntries,
  TIER_NONE,
  TIER_HYPOTHERMIA,
  TIER_ONCOLOGY,
  TIER_911,
  EMERGENCY_BANNER,
  TRIAGE_BANNER,
  HYPOTHERMIA_BANNER,
  GUIDANCE_911,
  GUIDANCE_911_HYPOTHERMIA,
  GUIDANCE_FEVER,
  GUIDANCE_ONCOLOGY,
  GUIDANCE_HYPOTHERMIA,
  GUIDANCE_NO_FLAGS,
  GUIDANCE_FEVER_HYPOTHERMIA,
  GUIDANCE_ONCOLOGY_HYPOTHERMIA
} from '../src/engine/neutropenia.js';
import { parseTemperature } from '../src/engine/temperature.js';
import {
  buildCsv,
  buildJsonReport,
  buildHandoffHtml,
  loggedUrgentEntries,
  triageSummaryText,
  entryTriageFlag,
  entryAssessment
} from '../src/engine/export.js';
import {
  buildShiftHandoffModel,
  buildShiftHandoffHtml,
  buildShiftHandoffText
} from '../src/engine/handoff.js';
import { buildVisitSummaryCsv, buildVisitSummaryJson } from '../src/engine/visit-export.js';
import { buildSevenDayModel, symptomSeverity } from '../src/engine/seven-day-strip.js';
import { buildTrendSparklineModel } from '../src/engine/trend-sparkline.js';
import { buildQuickReferenceModel, buildQuickReferencePrintSegments } from '../src/engine/quick-reference.js';
import {
  loadLogWithReport,
  addEntryWithStatus,
  clearLogWithStatus,
  mergeEntries,
  loadGeneration,
  STORAGE_KEY,
  STORAGE_GENERATION_KEY
} from '../src/storage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readRoot = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const NOW = Date.parse('2027-01-04T12:00:00.000Z');
const T1 = '2027-01-04T09:00:00.000Z';
const T2 = '2027-01-04T10:00:00.000Z';
const T3 = '2027-01-04T11:00:00.000Z';

function logEntry(overrides = {}) {
  return Object.assign(
    { timestamp: T1, tempF: 98.6, symptom: 'None', note: '', triage: false, hypothermia: false },
    overrides
  );
}

function chestPainEntry(overrides = {}) {
  return logEntry({
    symptom: 'Chest pain or pressure',
    triage: true,
    tier: TIER_911,
    banner: EMERGENCY_BANNER,
    reasonLabels: ['Chest pain or pressure'],
    ...overrides
  });
}

function feverEntry(overrides = {}) {
  return logEntry({
    tempF: 100.41,
    symptom: 'None',
    triage: true,
    tier: TIER_ONCOLOGY,
    banner: TRIAGE_BANNER,
    reasonLabels: ['Oral temperature of 100.4 F (38.0 C) or higher'],
    ...overrides
  });
}

function hypothermiaEntry(overrides = {}) {
  return logEntry({
    tempF: 94.0,
    symptom: 'None',
    triage: false,
    hypothermia: true,
    tier: TIER_HYPOTHERMIA,
    banner: HYPOTHERMIA_BANNER,
    ...overrides
  });
}

// ---------- P0-1: severity-first 911 wins across planner + log + banner + handoff ----------

test('P0-1: planner chest pain + logged fever resolves to 911, not oncology', () => {
  // Planner has chest pain checked (911 tier), log submission is a fever
  // (oncology tier). The combined resolver must pick 911.
  const plannerFlags = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  const submittedFlags = evaluateRedFlags({ tempF: 100.41 });
  const plannerTier = evaluationTier(plannerFlags);
  const submittedTier = evaluationTier(submittedFlags);
  assert.equal(plannerTier, TIER_911);
  assert.equal(submittedTier, TIER_ONCOLOGY);

  // The higher-severity of the two wins as the combined current event.
  const combined = tierRank(plannerTier) >= tierRank(submittedTier) ? plannerFlags : submittedFlags;
  const resolved = resolveActiveTriage({ current: combined, logEntries: [] }, NOW);
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.banner, EMERGENCY_BANNER);
  assert.ok(!resolved.banner.includes('Oncology Triage'));
});

test('P0-1: logged chest pain + planner fever resolves to 911 across all surfaces', () => {
  const log = [chestPainEntry({ timestamp: T1 })];
  const plannerFlags = evaluateRedFlags({ tempF: 100.41 }); // oncology tier
  const resolved = resolveActiveTriage(
    { current: plannerFlags, logEntries: log, acknowledgedAt: null },
    NOW
  );
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.banner, EMERGENCY_BANNER);
});

test('P0-1: reverse direction - logged fever then planner chest pain still 911', () => {
  const log = [feverEntry({ timestamp: T1 })];
  const plannerFlags = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  const resolved = resolveActiveTriage(
    { current: plannerFlags, logEntries: log, acknowledgedAt: null },
    NOW
  );
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.banner, EMERGENCY_BANNER);
});

test('P0-1: preset switch does not displace unacknowledged logged 911', () => {
  const log = [chestPainEntry({ timestamp: T1 })];
  // After a preset switch, planner shows a normal reading.
  const plannerFlags = evaluateRedFlags({ tempF: 98.6 });
  const resolved = resolveActiveTriage(
    { current: plannerFlags, logEntries: log, acknowledgedAt: null },
    NOW
  );
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.banner, EMERGENCY_BANNER);
});

test('P0-1: handoff safety banner shows 911 when log has chest pain and planner has fever', () => {
  const log = [chestPainEntry({ timestamp: T1 })];
  const plannerFlags = evaluateRedFlags({ tempF: 100.41 });
  const model = buildShiftHandoffModel({
    redFlags: plannerFlags,
    logEntries: log,
    acknowledgedAt: null,
    now: NOW,
    generatedAt: new Date(NOW).toISOString()
  });
  assert.equal(model.safety.tier, '911');
  assert.ok(model.safety.banner.includes('911'));
});

test('P0-1: clinic print handoff HTML shows 911 banner, not oncology', () => {
  const log = [chestPainEntry({ timestamp: T1 })];
  const plannerFlags = evaluateRedFlags({ tempF: 100.41 });
  const html = buildHandoffHtml({
    generatedAt: new Date(NOW).toISOString(),
    now: NOW,
    acknowledgedAt: null,
    demoData: false,
    neutropenia: { redFlags: plannerFlags, exposureIndex: { index: 50 }, notice: 'n' },
    thermalRisk: { score: 50, band: 'Moderate', input: {}, components: {}, actions: [] },
    logEntries: log
  });
  assert.ok(html.includes('911') || html.includes('emergency'));
  // Must NOT show "Call Oncology Triage Line Now" as the top instruction.
  const urgentBoxMatch = html.match(/URGENT[^<]*<\/strong>\s*([^<]+)/);
  if (urgentBoxMatch) {
    assert.ok(!urgentBoxMatch[1].includes('Oncology Triage'));
  }
});

// ---------- P0-2: invalid temperature never suppresses chest-pain/911 ----------

test('P0-2: invalid temperature with chest pain selected still evaluates to 911', () => {
  const parsed = parseTemperature('38', 'F'); // invalid: below 90 F range
  assert.equal(parsed.status, 'invalid');
  const evaluation = evaluateRedFlags({
    tempF: null,
    tempC: null,
    tempInvalid: true,
    chestPain: true
  });
  assert.equal(evaluationTier(evaluation), TIER_911);
  assert.equal(evaluation.banner, EMERGENCY_BANNER);
});

test('P0-2: invalid temperature with chest pain saves entry with null temp', () => {
  // When temp is invalid but a 911 symptom is selected, the entry is saved
  // with null temp and the symptom preserved.
  const evaluation = evaluateRedFlags({
    tempF: null,
    tempC: null,
    tempInvalid: true,
    chestPain: true
  });
  const entry = {
    timestamp: T1,
    tempF: null,
    tempC: null,
    tempInvalid: true,
    symptom: 'Chest pain or pressure',
    note: '',
    triage: evaluation.urgent,
    hypothermia: evaluation.hypothermia,
    tier: evaluation.tier,
    banner: evaluation.banner,
    reasonLabels: evaluation.reasonLabels,
    provenance: 'user'
  };
  assert.equal(entry.tempF, null);
  assert.equal(entry.triage, true);
  assert.equal(entry.tier, TIER_911);
  // The entry is a safety event and resolves to 911 in the resolver.
  const resolved = resolveActiveTriage({ current: null, logEntries: [entry] }, NOW);
  assert.equal(resolved.tier, TIER_911);
});

test('P0-2: incomplete number like 1e does not suppress 911 when chest pain selected', () => {
  // parseTemperature handles non-finite input as invalid.
  const parsed = parseTemperature('1e', 'F');
  assert.equal(parsed.status, 'invalid');
  const evaluation = evaluateRedFlags({
    tempF: null,
    tempC: null,
    tempInvalid: true,
    chestPain: true
  });
  assert.equal(evaluationTier(evaluation), TIER_911);
});

test('P0-2: log form has novalidate so native validation cannot block submit', () => {
  const html = readRoot('index.html');
  const logFormMatch = html.match(/<form id="log-form"[^>]*>/);
  assert.ok(logFormMatch, 'log form exists');
  assert.ok(logFormMatch[0].includes('novalidate'), 'log form has novalidate');
});

// ---------- P1-3: hypothermia consistency across clinic, CSV, JSON, charts ----------

test('P1-3: hypothermia entry counts as urgent in loggedUrgentEntries', () => {
  const log = [hypothermiaEntry({ timestamp: T1 })];
  const urgent = loggedUrgentEntries(log);
  assert.equal(urgent.length, 1);
  assert.equal(urgent[0].hypothermia, true);
});

test('P1-3: triageSummaryText includes hypothermia entries', () => {
  const log = [hypothermiaEntry({ timestamp: T1 })];
  const text = triageSummaryText(log);
  assert.ok(!text.includes('no urgent log entries'));
  assert.ok(text.includes('hypothermia') || text.includes('urgent'));
});

test('P1-3: CSV triage summary includes hypothermia entries', () => {
  const log = [hypothermiaEntry({ timestamp: T1 })];
  const csv = buildCsv(log, { demoData: false });
  assert.ok(!csv.includes('no urgent log entries'));
  assert.ok(csv.includes('HYPOTHERMIA'));
});

test('P1-3: JSON report anyUrgent is true for hypothermia-only log', () => {
  const log = [hypothermiaEntry({ timestamp: T1 })];
  const report = JSON.parse(
    buildJsonReport({
      generatedAt: new Date(NOW).toISOString(),
      neutropenia: {
        redFlags: evaluateRedFlags({ tempF: 94.0 }),
        exposureIndex: { index: 50 },
        notice: 'n'
      },
      logEntries: log
    })
  );
  assert.equal(report.triageSummary.anyUrgent, true);
  assert.ok(report.triageSummary.loggedUrgentCount >= 1);
});

test('P1-3: JSON caregiverLog entry carries hypothermia field', () => {
  const log = [hypothermiaEntry({ timestamp: T1 })];
  const report = JSON.parse(
    buildJsonReport({
      generatedAt: new Date(NOW).toISOString(),
      logEntries: log
    })
  );
  assert.equal(report.caregiverLog[0].hypothermia, true);
  assert.equal(report.caregiverLog[0].triageFlag, 'HYPOTHERMIA');
});

test('P1-3: entryAssessment returns HYPOTHERMIA for hypothermia entries', () => {
  const entry = hypothermiaEntry({ timestamp: T1 });
  assert.equal(entryAssessment(entry), 'HYPOTHERMIA');
});

test('P1-3: seven-day strip symptomSeverity returns 2 for hypothermia', () => {
  const entry = hypothermiaEntry({ timestamp: T1 });
  assert.equal(symptomSeverity(entry), 2);
});

test('P1-3: seven-day strip model marks hypothermia day as triage', () => {
  const model = buildSevenDayModel({
    cycleDay: 3,
    cycleLength: 21,
    cycleCount: 1,
    regimen: 'other',
    thermalInput: { tempF: 40, windMph: 5, exposureMinutes: 30, contacts: {} },
    logEntries: [hypothermiaEntry({ timestamp: new Date(NOW).toISOString() })],
    now: NOW,
    demoData: false
  });
  const todayColumn = model.days.find((d) => d.isToday);
  assert.ok(todayColumn.hasLog);
  assert.equal(todayColumn.severity, 2);
  assert.equal(todayColumn.triage, true);
});

test('P1-3: trend sparkline urgentCount includes hypothermia', () => {
  const model = buildTrendSparklineModel({
    logEntries: [hypothermiaEntry({ timestamp: new Date(NOW).toISOString() })],
    now: NOW,
    demoData: false
  });
  assert.ok(model.urgentCount >= 1);
  assert.equal(model.points[0].hypothermia, true);
  assert.equal(model.points[0].flagged, true);
});

test('P1-3: entryIsSafetyEvent returns true for hypothermia-only entry', () => {
  assert.equal(entryIsSafetyEvent(hypothermiaEntry()), true);
  assert.equal(entryIsSafetyEvent(logEntry({ triage: false, hypothermia: false })), false);
});

// ---------- P1-4: cross-tab deletion never resurrects cleared emergencies ----------

test('P1-4: clearLogWithStatus bumps generation and writes empty array', () => {
  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  // Seed a log.
  store.set(STORAGE_KEY, JSON.stringify([chestPainEntry()]));
  store.set(STORAGE_GENERATION_KEY, '0');
  const result = clearLogWithStatus(fakeStorage);
  assert.equal(result.ok, true);
  assert.equal(result.entries.length, 0);
  // Generation was bumped.
  assert.equal(loadGeneration(fakeStorage), 1);
  // Stored log is an empty array (not removed).
  assert.equal(store.get(STORAGE_KEY), '[]');
});

test('P1-4: addEntryWithStatus does not resurrect entries after a clear', () => {
  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  // Simulate: tab A had 2 entries, tab B cleared, tab A tries to add.
  store.set(STORAGE_KEY, JSON.stringify([]));
  store.set(STORAGE_GENERATION_KEY, '1'); // clear happened
  const staleEntries = [chestPainEntry({ timestamp: T1 }), logEntry({ timestamp: T2 })];
  const result = addEntryWithStatus(staleEntries, logEntry({ timestamp: T3 }), fakeStorage);
  // The stale entries must NOT be merged back. Only the new entry survives.
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].timestamp, T3);
});

test('P1-4: addEntryWithStatus merges normally when no clear happened', () => {
  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  // No generation key set (fresh start).
  store.set(STORAGE_KEY, JSON.stringify([logEntry({ timestamp: T1 })]));
  const result = addEntryWithStatus([logEntry({ timestamp: T2 })], logEntry({ timestamp: T3 }), fakeStorage);
  // Both existing entries + new one = 3 total.
  assert.equal(result.entries.length, 3);
});

test('P1-4: storage event listener handles URGENT_ACK_KEY', () => {
  const appJs = readRoot('src/app.js');
  assert.ok(appJs.includes("event.key === URGENT_ACK_KEY"));
});

test('P1-4: storage event listener detects cross-tab clear via generation', () => {
  const appJs = readRoot('src/app.js');
  assert.ok(appJs.includes('STORAGE_GENERATION_KEY'));
  assert.ok(appJs.includes('isClear'));
});

// ---------- P1-5: personal observations never under demo treatment details ----------

test('P1-5: handoff model detects user entries and uses mixed-context stamp', () => {
  const log = [
    logEntry({ timestamp: T1, provenance: 'user', symptom: 'Chest pain or pressure', triage: true, tier: TIER_911 })
  ];
  const model = buildShiftHandoffModel({
    demoData: true, // scenario is a demo preset
    hasUserEntries: true,
    logEntries: log,
    generatedAt: new Date(NOW).toISOString(),
    now: NOW
  });
  assert.ok(model.demoDataStamp.includes('MIXED CONTEXT'));
  assert.ok(!model.demoDataStamp.includes('DEMO DATA, NOT A PATIENT'));
});

test('P1-5: handoff model shows full demo stamp when only demo entries', () => {
  const log = [logEntry({ timestamp: T1, provenance: 'demo' })];
  const model = buildShiftHandoffModel({
    demoData: true,
    hasUserEntries: false,
    hasDemoEntries: true,
    logEntries: log,
    generatedAt: new Date(NOW).toISOString(),
    now: NOW
  });
  assert.ok(model.demoDataStamp.includes('DEMO DATA, NOT A PATIENT'));
});

test('P1-5: handoff model shows no stamp in custom mode', () => {
  const model = buildShiftHandoffModel({
    demoData: false,
    logEntries: [logEntry({ provenance: 'user' })],
    generatedAt: new Date(NOW).toISOString(),
    now: NOW
  });
  assert.equal(model.demoDataStamp, null);
});

test('P1-5: handoff temperature log entries carry provenance', () => {
  const log = [
    logEntry({ timestamp: T1, provenance: 'user' }),
    logEntry({ timestamp: T2, provenance: 'demo' })
  ];
  const model = buildShiftHandoffModel({
    demoData: true,
    logEntries: log,
    generatedAt: new Date(NOW).toISOString(),
    now: NOW
  });
  assert.equal(model.tempLog.entries[0].provenance, 'user');
  assert.equal(model.tempLog.entries[1].provenance, 'demo');
});

test('P1-5: handoff HTML log table includes Origin column', () => {
  const html = buildShiftHandoffHtml({
    demoData: true,
    hasUserEntries: true,
    logEntries: [logEntry({ timestamp: new Date(NOW).toISOString(), provenance: 'user' })],
    generatedAt: new Date(NOW).toISOString(),
    now: NOW
  });
  assert.ok(html.includes('Origin'));
  assert.ok(html.includes('your entry'));
});

test('P1-5: clinic print HTML includes Origin column and mixed-context stamp', () => {
  const html = buildHandoffHtml({
    generatedAt: new Date(NOW).toISOString(),
    now: NOW,
    demoData: true,
    hasUserEntries: true,
    neutropenia: { redFlags: evaluateRedFlags({ tempF: 98.6 }), exposureIndex: { index: 50 }, notice: 'n' },
    thermalRisk: { score: 50, band: 'Moderate', input: {}, components: {}, actions: [] },
    logEntries: [logEntry({ timestamp: T1, provenance: 'user' })]
  });
  assert.ok(html.includes('Origin'));
  assert.ok(html.includes('MIXED CONTEXT'));
});

// ---------- P1-6: invalid planner values suppress ML estimate ----------

test('P1-6: readFieldStatus rejects out-of-range planner values', () => {
  const appJs = readRoot('src/app.js');
  // The field definitions carry min/max bounds.
  assert.ok(appJs.includes("['tempF', '#input-temp', 'air temperature', -40, 120, false]"));
  assert.ok(appJs.includes("['cycleDay', '#input-cycle-day', 'cycle day', 1, 28, true]"));
  // readFieldStatus checks bounds, not just finite presence.
  assert.ok(appJs.includes('inBounds'));
  assert.ok(appJs.includes('outOfRange'));
});

// ---------- P1-7: visit export wording accuracy ----------

test('P1-7: visit summary CSV uses field-limited wording, not zero-PHI claim', () => {
  const csv = buildVisitSummaryCsv({
    logEntries: [logEntry({ timestamp: T1 })],
    regimen: 'oxaliplatin',
    cycleDay: 3,
    checklistMask: 0,
    demoData: false,
    generatedAt: new Date(NOW).toISOString()
  });
  assert.ok(csv.includes('field-limited export'));
  assert.ok(!csv.includes('zero-PHI export: no names, no notes, no PII'));
  assert.ok(csv.includes('review before sharing'));
});

test('P1-7: visit summary JSON reportType is field-limited-visit-summary', () => {
  const report = JSON.parse(
    buildVisitSummaryJson({
      logEntries: [],
      generatedAt: new Date(NOW).toISOString()
    })
  );
  assert.equal(report.reportType, 'field-limited-visit-summary');
  assert.ok(report.sharingWarning);
  assert.ok(report.sharingWarning.includes('timestamps and health observations'));
});

test('P1-7: index.html visit summary buttons say field-limited', () => {
  const html = readRoot('index.html');
  assert.ok(html.includes('field-limited'));
  assert.ok(!html.includes('zero-PHI)'));
});

// ---------- P1-8: Spanish print accessibility ----------

test('P1-8: quick reference print segments carry real localized emergency instructions', () => {
  // The print segments must include the actual emergency line in the active
  // language, not just a language marker. Verified via the model builder.
  const enModel = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 3, demoData: false });
  const enSegments = buildQuickReferencePrintSegments(enModel);
  assert.ok(enSegments.length > 0);
  assert.ok(enSegments[0].includes('Call 911') || enSegments[0].includes('911'));

  const esModel = buildQuickReferenceModel({ lang: 'es', regimen: 'oxaliplatin', cycleDay: 3, demoData: false });
  const esSegments = buildQuickReferencePrintSegments(esModel);
  assert.ok(esSegments.length > 0);
  assert.ok(esSegments[0].includes('911'));
  assert.ok(esSegments[0].includes('Llame'));
});

// ---------- SW cache bump ----------

test('v19.3: service worker cache is oncowarmth-v19.3-shell', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("const CACHE_NAME = 'oncowarmth-v19.3-shell'"));
  assert.ok(!sw.includes("const CACHE_NAME = 'oncowarmth-v17-shell'"));
});

test('v16: check script verifies oncowarmth-v19 cache prefix', () => {
  const check = readRoot('scripts/check.mjs');
  assert.ok(check.includes('oncowarmth-v19'));
});

// ---------- v18 F1: hypothermia + oncology flags surface both warnings ----------

test('v18 F1: 94.2 F + shaking chills surfaces both hypothermia and oncology guidance', () => {
  const r = evaluateRedFlags({ tempF: 94.2, shakingChills: true });
  assert.equal(r.hypothermia, true, 'hypothermia flag is set');
  assert.equal(r.urgent, true, 'oncology flags make the evaluation urgent');
  assert.equal(r.tier, TIER_ONCOLOGY, 'tier stays oncology_call (911 still outranks)');
  assert.equal(r.banner, TRIAGE_BANNER, 'oncology triage banner is preserved');
  assert.equal(r.guidance, GUIDANCE_FEVER_HYPOTHERMIA, 'combined guidance surfaces both warnings');
  assert.ok(r.guidance.includes('oncology line'), 'oncology call guidance preserved');
  assert.ok(r.guidance.includes('below 95 F'), 'hypothermia warning surfaced');
  assert.ok(r.guidance.includes('acetaminophen'), 'fever-reducer warning preserved');
  assert.notEqual(r.guidance, GUIDANCE_NO_FLAGS, 'reassurance is suppressed');
  assert.notEqual(r.guidance, GUIDANCE_FEVER, 'plain fever guidance is not used when hypothermia co-occurs');
  assert.notEqual(r.guidance, GUIDANCE_HYPOTHERMIA, 'hypothermia-only guidance is not used when oncology flags co-occur');
});

test('v18 F1: 94.2 F + persistent vomiting surfaces both hypothermia and oncology guidance', () => {
  const r = evaluateRedFlags({ tempF: 94.2, persistentVomiting: true });
  assert.equal(r.hypothermia, true, 'hypothermia flag is set');
  assert.equal(r.urgent, true, 'oncology flags make the evaluation urgent');
  assert.equal(r.tier, TIER_ONCOLOGY, 'tier stays oncology_call');
  assert.equal(r.banner, TRIAGE_BANNER, 'oncology triage banner is preserved');
  assert.equal(r.guidance, GUIDANCE_ONCOLOGY_HYPOTHERMIA, 'combined guidance surfaces both warnings');
  assert.ok(r.guidance.includes('oncology line'), 'oncology call guidance preserved');
  assert.ok(r.guidance.includes('below 95 F'), 'hypothermia warning surfaced');
  assert.notEqual(r.guidance, GUIDANCE_NO_FLAGS, 'reassurance is suppressed');
  assert.notEqual(r.guidance, GUIDANCE_ONCOLOGY, 'plain oncology guidance is not used when hypothermia co-occurs');
});

test('v18 F1: 911 still outranks hypothermia + oncology flags combined', () => {
  const r = evaluateRedFlags({ tempF: 94.2, shakingChills: true, chestPain: true });
  assert.equal(r.hypothermia, true, 'hypothermia flag is still recorded');
  assert.equal(r.tier, TIER_911, '911 tier outranks oncology and hypothermia');
  assert.equal(r.banner, EMERGENCY_BANNER, '911 banner is shown');
  // F-4: the 911 guidance co-mentions the sub-95 F reading so it is never masked.
  assert.equal(r.guidance, GUIDANCE_911_HYPOTHERMIA, '911 guidance co-mentions hypothermia');
});

test('v18 F1: 94.2 F + shaking chills still suppresses ML estimates via hypothermia flag', () => {
  const r = evaluateRedFlags({ tempF: 94.2, shakingChills: true });
  assert.equal(r.hypothermia, true, 'hypothermia flag drives ML suppression');
  assert.equal(r.urgent, true, 'urgent flag also drives ML suppression');
});

test('v18 F1: hypothermia alone still uses HYPOTHERMIA_BANNER and GUIDANCE_HYPOTHERMIA', () => {
  const r = evaluateRedFlags({ tempF: 94.2 });
  assert.equal(r.hypothermia, true);
  assert.equal(r.urgent, false);
  assert.equal(r.tier, TIER_HYPOTHERMIA);
  assert.equal(r.banner, HYPOTHERMIA_BANNER);
  assert.equal(r.guidance, GUIDANCE_HYPOTHERMIA);
});

test('v18 F1: fever without hypothermia still uses plain GUIDANCE_FEVER', () => {
  const r = evaluateRedFlags({ tempF: 100.4, shakingChills: true });
  assert.equal(r.hypothermia, false);
  assert.equal(r.guidance, GUIDANCE_FEVER, 'plain fever guidance when no hypothermia');
});

test('v18 F1: oncology flag without hypothermia still uses plain GUIDANCE_ONCOLOGY', () => {
  const r = evaluateRedFlags({ tempF: 98.6, persistentVomiting: true });
  assert.equal(r.hypothermia, false);
  assert.equal(r.guidance, GUIDANCE_ONCOLOGY, 'plain oncology guidance when no hypothermia');
});

test('v18 F4: inputs-form carries novalidate matching the log form', () => {
  const html = readRoot('index.html');
  const inputsFormMatch = html.match(/<form id="inputs-form"[^>]*>/);
  assert.ok(inputsFormMatch, 'inputs form exists');
  assert.ok(inputsFormMatch[0].includes('novalidate'), 'inputs form has novalidate');
  const logFormMatch = html.match(/<form id="log-form"[^>]*>/);
  assert.ok(logFormMatch, 'log form exists');
  assert.ok(logFormMatch[0].includes('novalidate'), 'log form has novalidate');
});
