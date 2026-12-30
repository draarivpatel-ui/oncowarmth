// v15 regression tests for the Astra High independent audit findings.
// Covers all 3 P0 clinical safety blockers and the P1 data/UI/print/chart
// fixes, exercising the pure engine functions end to end so the guarantees
// hold by construction.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  evaluateRedFlags,
  resolveActiveTriage,
  deriveUrgentState,
  classifyLogEntries,
  evaluationTier,
  entryTier,
  tierRank,
  logRowBanner,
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
  GUIDANCE_HYPOTHERMIA,
  GUIDANCE_NO_FLAGS,
  HYPOTHERMIA_THRESHOLD_F,
  HYPOTHERMIA_THRESHOLD_C
} from '../src/engine/neutropenia.js';
import { parseTemperature } from '../src/engine/temperature.js';
import {
  scenarioRiskText,
  ML_HIDDEN_NOTICE,
  ML_TEMP_MISSING_NOTICE,
  ML_TEMP_INVALID_NOTICE,
  ML_HYPOTHERMIA_NOTICE,
  runDemo
} from '../src/engine/ml-triage.js';
import { handoffMlNote, handoffRegimenInfo, handoffSafetyBanner, buildShiftHandoffHtml, buildShiftHandoffText } from '../src/engine/handoff.js';
import {
  buildCsv,
  buildHandoffHtml,
  entryTriageFlag,
  entryNoteAssessment,
  entryProvenance,
  CSV_HEADER
} from '../src/engine/export.js';
import { neutralizeCsvCell, buildVisitSummaryCsv } from '../src/engine/visit-export.js';
import { computeThermalRisk, clampCycleDay, MODERATE_FLOOR } from '../src/engine/thermal-risk.js';
import { buildQuickReferenceModel, buildQuickReferencePrintLine, buildQuickReferencePrintSegments, QUICK_REFERENCE_CONTENT } from '../src/engine/quick-reference.js';
import { CHECKLIST_ITEMS } from '../src/engine/readiness-checklist.js';
import { buildSevenDayModel, buildSevenDayStrip, localDayOffset } from '../src/engine/seven-day-strip.js';
import { buildLineChart } from '../src/charts.js';
import {
  loadLogWithReport,
  addEntryWithStatus,
  clearLogWithStatus,
  mergeEntries,
  isValidLogEntry,
  STORAGE_KEY
} from '../src/storage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readRoot = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const NOW = Date.parse('2027-01-04T12:00:00.000Z');
const T1 = '2027-01-04T09:00:00.000Z';
const T2 = '2027-01-04T10:00:00.000Z';

function logEntry(overrides = {}) {
  return Object.assign(
    { timestamp: T1, tempF: 98.6, symptom: 'None', note: '', triage: false },
    overrides
  );
}

// ---------- P0-1: severity-first triage across all inputs, time, surfaces ----------

test('P0-1: an unacknowledged logged 911 event is never displaced by a current fever', () => {
  const log = [logEntry({ timestamp: T1, tempF: 98.6, symptom: 'Chest pain or pressure', triage: true, banner: EMERGENCY_BANNER, tier: TIER_911 })];
  const currentFever = evaluateRedFlags({ tempF: 100.6 });
  const resolved = resolveActiveTriage({ current: currentFever, logEntries: log }, NOW);
  assert.equal(resolved.urgent, true);
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.banner, EMERGENCY_BANNER);
  assert.equal(resolved.source, 'log');
  assert.equal(resolved.winningEntry.symptom, 'Chest pain or pressure');
});

test('P0-1: an unacknowledged logged 911 event survives a preset switch (no current flags)', () => {
  const log = [logEntry({ timestamp: T1, symptom: 'Chest pain or pressure', triage: true, banner: EMERGENCY_BANNER, tier: TIER_911 })];
  const cleared = evaluateRedFlags({ tempF: 98.6 });
  const resolved = resolveActiveTriage({ current: cleared, logEntries: log }, NOW);
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.source, 'log');
});

test('P0-1: a current 911 event outranks a logged oncology-tier fever', () => {
  const log = [logEntry({ timestamp: T1, tempF: 100.6, symptom: 'Chills', triage: true, banner: TRIAGE_BANNER, tier: TIER_ONCOLOGY })];
  const current911 = evaluateRedFlags({ tempF: 98.6, shortnessOfBreath: true });
  const resolved = resolveActiveTriage({ current: current911, logEntries: log }, NOW);
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.source, 'current');
});

test('P0-1: a fever logged after chest pain never demotes the 911 tier', () => {
  const log = [
    logEntry({ timestamp: T1, symptom: 'Chest pain or pressure', triage: true, banner: EMERGENCY_BANNER, tier: TIER_911 }),
    logEntry({ timestamp: T2, tempF: 100.6, symptom: 'Chills', triage: true, banner: TRIAGE_BANNER, tier: TIER_ONCOLOGY })
  ];
  const resolved = resolveActiveTriage({ current: null, logEntries: log }, NOW);
  assert.equal(resolved.tier, TIER_911);
  assert.equal(resolved.winningEntry.timestamp, T1);
});

test('P0-1: same-tier events resolve by recency', () => {
  const log = [
    logEntry({ timestamp: T1, tempF: 100.6, symptom: 'Chills', triage: true, tier: TIER_ONCOLOGY }),
    logEntry({ timestamp: T2, tempF: 101.2, symptom: 'Vomiting', triage: true, tier: TIER_ONCOLOGY })
  ];
  const resolved = resolveActiveTriage({ current: null, logEntries: log }, NOW);
  assert.equal(resolved.tier, TIER_ONCOLOGY);
  assert.equal(resolved.winningEntry.timestamp, T2);
});

test('P0-1: an acknowledged 911 event no longer competes with an active fever', () => {
  const log = [
    logEntry({ timestamp: T1, symptom: 'Chest pain or pressure', triage: true, banner: EMERGENCY_BANNER, tier: TIER_911 }),
    logEntry({ timestamp: T2, tempF: 100.6, symptom: 'Chills', triage: true, banner: TRIAGE_BANNER, tier: TIER_ONCOLOGY })
  ];
  const resolved = resolveActiveTriage(
    { current: null, logEntries: log, acknowledgedAt: '2027-01-04T09:30:00.000Z' },
    NOW
  );
  // The 911 entry (09:00) is acknowledged; the fever (10:00) is still active.
  assert.equal(resolved.tier, TIER_ONCOLOGY);
  assert.equal(resolved.winningEntry.timestamp, T2);
});

test('P0-1: tier ordering is emergency_911 > oncology_call > hypothermia_urgent > none', () => {
  assert.ok(tierRank(TIER_911) > tierRank(TIER_ONCOLOGY));
  assert.ok(tierRank(TIER_ONCOLOGY) > tierRank(TIER_HYPOTHERMIA));
  assert.ok(tierRank(TIER_HYPOTHERMIA) > tierRank(TIER_NONE));
});

test('P0-1: deriveUrgentState keeps its backwards-compatible fields', () => {
  const log = [logEntry({ timestamp: T1, tempF: 102.5, symptom: 'Chills', triage: true })];
  const s = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  assert.equal(s.urgent, true);
  assert.equal(s.currentUrgent, false);
  assert.equal(s.logUrgent, true);
  assert.equal(s.latestEntry.tempF, 102.5);
  assert.equal(s.tier, TIER_ONCOLOGY);
});

// ---------- P0-2: independent symptom evaluation + high-precision input ----------

test('P0-2: emergency symptoms are evaluated even when the temperature is invalid', () => {
  // Mirrors the v15 log handler: an invalid or unit-mismatched temperature
  // never returns early before structured symptoms are checked.
  const parsed = parseTemperature('38', 'F'); // Celsius-like value in an F field
  assert.equal(parsed.status, 'invalid');
  const evaluation = evaluateRedFlags({
    tempF: null,
    tempC: null,
    tempInvalid: true,
    chestPain: true
  });
  assert.equal(evaluation.urgent, true);
  assert.equal(evaluation.tier, TIER_911);
  assert.equal(evaluation.banner, EMERGENCY_BANNER);
  assert.equal(evaluation.guidance, GUIDANCE_911);
});

test('P0-2: hundredth-precision temperatures parse as valid (100.41 F)', () => {
  const parsed = parseTemperature('100.41', 'F');
  assert.equal(parsed.status, 'valid');
  assert.equal(parsed.tempF, 100.41);
  const evaluation = evaluateRedFlags({ tempF: parsed.tempF, tempC: parsed.tempC });
  assert.equal(evaluation.urgent, true);
  assert.ok(evaluation.reasons.includes('fever'));
});

test('P0-2: index.html temperature inputs use step="any" so native validation never rejects hundredths', () => {
  const index = readRoot('index.html');
  const oral = index.match(/<input[^>]*id="input-oral-temp"[^>]*>/)[0];
  const log = index.match(/<input[^>]*id="log-temp"[^>]*>/)[0];
  assert.ok(oral.includes('step="any"'));
  assert.ok(log.includes('step="any"'));
});

test('P0-2: the log temperature input starts blank, never prefilled with 98.6', () => {
  const index = readRoot('index.html');
  const log = index.match(/<input[^>]*id="log-temp"[^>]*>/)[0];
  assert.ok(!log.includes('value='), 'log temperature must start blank');
});

// ---------- P0-3: hypothermia safety guard below 95 F / 35 C ----------

test('P0-3: 94 F triggers the urgent hypothermia warning and suppresses reassurance', () => {
  const r = evaluateRedFlags({ tempF: 94 });
  assert.equal(r.hypothermia, true);
  assert.equal(r.urgent, false, 'hypothermia sits outside the seven oncology flags');
  assert.equal(r.tier, TIER_HYPOTHERMIA);
  assert.equal(r.banner, HYPOTHERMIA_BANNER);
  assert.equal(r.guidance, GUIDANCE_HYPOTHERMIA);
  assert.ok(r.guidance.includes('95 F'));
  assert.notEqual(r.guidance, GUIDANCE_NO_FLAGS);
});

test('P0-3: 32 C triggers the hypothermia guard in Celsius', () => {
  const r = evaluateRedFlags({ tempC: 32 });
  assert.equal(r.hypothermia, true);
  assert.equal(r.tier, TIER_HYPOTHERMIA);
  assert.equal(r.guidance, GUIDANCE_HYPOTHERMIA);
});

test('P0-3: the guard boundary is exact at 95.0 F and 35.0 C', () => {
  assert.equal(HYPOTHERMIA_THRESHOLD_F, 95.0);
  assert.equal(HYPOTHERMIA_THRESHOLD_C, 35.0);
  assert.equal(evaluateRedFlags({ tempF: 95.0 }).hypothermia, false);
  assert.equal(evaluateRedFlags({ tempF: 94.9 }).hypothermia, true);
  assert.equal(evaluateRedFlags({ tempC: 35.0 }).hypothermia, false);
  assert.equal(evaluateRedFlags({ tempC: 34.9 }).hypothermia, true);
});

test('P0-3: the ML percentage is suppressed for hypothermia in both units', () => {
  const infoF = scenarioRiskText({ probability: 0.03, urgent: false, tempAssessed: true, hypothermia: true });
  assert.equal(infoF.hidden, true);
  assert.equal(infoF.text, ML_HYPOTHERMIA_NOTICE);
  const note = handoffMlNote({
    redFlags: evaluateRedFlags({ tempF: 94 }),
    urgentState: null,
    mlProbability: 0.03
  });
  assert.equal(note.hidden, true);
  assert.equal(note.text, ML_HYPOTHERMIA_NOTICE);
});

test('P0-3: the resolver surfaces hypothermia as an urgent tier below oncology', () => {
  const hypo = evaluateRedFlags({ tempF: 94 });
  const resolved = resolveActiveTriage({ current: hypo, logEntries: [] }, NOW);
  assert.equal(resolved.urgent, true);
  assert.equal(resolved.tier, TIER_HYPOTHERMIA);
  assert.equal(resolved.banner, HYPOTHERMIA_BANNER);
  // A logged oncology-tier fever outranks a current hypothermia reading.
  const log = [logEntry({ timestamp: T1, tempF: 100.6, symptom: 'Chills', triage: true, tier: TIER_ONCOLOGY })];
  const resolved2 = resolveActiveTriage({ current: hypo, logEntries: log }, NOW);
  assert.equal(resolved2.tier, TIER_ONCOLOGY);
});

test('P0-3: red flags still outrank the hypothermia guard', () => {
  const r = evaluateRedFlags({ tempF: 94, chestPain: true });
  assert.equal(r.hypothermia, true);
  assert.equal(r.tier, TIER_911);
  // F-4: the 911 tier is preserved and the sub-95 F reading is co-mentioned
  // alongside the 911 guidance instead of being silently masked.
  assert.equal(r.guidance, GUIDANCE_911_HYPOTHERMIA);
});

// ---------- P1 #5: missing temperature never plots as 0 F ----------

test('P1-5: the line chart breaks at missing temperatures instead of coercing null to 0', () => {
  const svg = buildLineChart({
    width: 400,
    height: 200,
    fontSize: 10,
    title: 'gap test',
    xLabel: 'x',
    yLabel: 'y',
    xDomain: [1, 3],
    yDomain: [90, 110],
    series: [
      {
        name: 'temp',
        color: '#000000',
        points: [
          { x: 1, y: null },
          { x: 2, y: 98.6 },
          { x: 3, y: null }
        ]
      }
    ]
  });
  // One finite point: a single M command, no line to a phantom zero.
  const pathMatch = svg.match(/<path d="([^"]*)"/);
  assert.ok(pathMatch);
  const d = pathMatch[1];
  assert.equal((d.match(/M/g) || []).length, 1);
  assert.ok(!d.includes('L'));
  // No circle is drawn for the null points.
  assert.equal((svg.match(/<circle/g) || []).length, 1);
});

test('P1-5: a gap between two readings splits the path into two segments', () => {
  const svg = buildLineChart({
    width: 400,
    height: 200,
    fontSize: 10,
    title: 'gap test',
    xLabel: 'x',
    yLabel: 'y',
    xDomain: [1, 3],
    yDomain: [90, 110],
    series: [
      {
        name: 'temp',
        color: '#000000',
        points: [
          { x: 1, y: 98.6 },
          { x: 2, y: null },
          { x: 3, y: 99.1 }
        ]
      }
    ]
  });
  const d = svg.match(/<path d="([^"]*)"/)[1];
  assert.equal((d.match(/M/g) || []).length, 2);
});

// ---------- P1 #6: provenance and blank custom inputs ----------

test('P1-6: entry provenance separates demo presets from personal observations', () => {
  assert.equal(entryProvenance({ provenance: 'demo' }), 'demo');
  assert.equal(entryProvenance({ provenance: 'user' }), 'user');
  assert.equal(entryProvenance({}), 'unknown');
  const csv = buildCsv([logEntry({ provenance: 'demo' })]);
  assert.ok(csv.includes(',demo'));
  assert.ok(CSV_HEADER.endsWith(',provenance'));
});

// ---------- P1 #7: explicit inputs and consistent cycle-day clamping ----------

test('P1-7: an invalid cycle day 0 clamps to day 1 consistently everywhere', () => {
  assert.equal(clampCycleDay(0), 1);
  assert.equal(clampCycleDay(-3), 1);
  assert.equal(clampCycleDay(5), 5);
  const risk = computeThermalRisk({
    tempF: 70,
    windMph: 0,
    cycleDay: 0,
    cycleCount: 1,
    exposureMinutes: 10,
    regimen: 'oxaliplatin',
    contacts: {}
  });
  assert.equal(risk.input.cycleDay, 1);
  assert.equal(risk.floor.applied, true, 'day 0 clamps into the days 1-5 floor window');
  const regimen = handoffRegimenInfo({ thermalRisk: risk });
  assert.equal(regimen.cycleDay, 1);
  assert.equal(regimen.oxaliplatinAcute, true);
  const quickRef = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 0 });
  assert.equal(quickRef.cycleDay, 1);
});

// ---------- P1 #8: seven-day strip groups by actual local date ----------

test('P1-8: a lone week-old entry never appears as today on the strip', () => {
  const now = Date.parse('2027-01-04T12:00:00.000Z');
  const sixDaysAgo = new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString();
  const model = buildSevenDayModel({
    cycleDay: 7,
    cycleLength: 21,
    cycleCount: 1,
    regimen: 'oxaliplatin',
    thermalInput: { tempF: 70, windMph: 0, exposureMinutes: 10, contacts: {} },
    logEntries: [logEntry({ timestamp: sixDaysAgo, symptom: 'Chills' })],
    now,
    demoData: false
  });
  const today = model.days.find((d) => d.isToday);
  assert.equal(today.hasLog, false, 'a six-day-old entry is never relabeled as today');
  assert.equal(model.hasAnyLog, true);
  // It lands on the column for its actual local date, six columns back.
  const logged = model.days.filter((d) => d.hasLog);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].cycleDay, 1);
});

test('P1-8: localDayOffset computes whole local calendar days', () => {
  const noon = Date.parse('2027-01-04T12:00:00.000Z');
  assert.equal(localDayOffset(noon, noon), 0);
  assert.equal(localDayOffset(noon - 60000, noon), 0);
});

// ---------- P1 #9: active, acknowledged, and historical statuses ----------

test('P1-9: classifyLogEntries separates active, acknowledged, and historical', () => {
  const log = [
    logEntry({ timestamp: T1, triage: true }),
    logEntry({ timestamp: T2, triage: true }),
    logEntry({ timestamp: '2027-01-02T09:00:00.000Z', triage: true })
  ];
  const classified = classifyLogEntries(log, '2027-01-04T09:30:00.000Z', NOW);
  assert.equal(classified.active.length, 1);
  assert.equal(classified.active[0].timestamp, T2);
  assert.equal(classified.acknowledged.length, 1);
  assert.equal(classified.acknowledged[0].timestamp, T1);
  assert.equal(classified.historical.length, 1);
});

test('P1-9: the clinic print recalculates status and labels acknowledged and historical entries', () => {
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    acknowledgedAt: '2027-01-04T11:00:00.000Z',
    neutropenia: { redFlags: evaluateRedFlags({ tempF: 98.6 }), exposureIndex: { index: 1 } },
    thermalRisk: computeThermalRisk({ tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10, regimen: 'other', contacts: {} }),
    logEntries: [
      logEntry({ timestamp: T1, tempF: 102.5, symptom: 'Chills', triage: true, banner: TRIAGE_BANNER }),
      logEntry({ timestamp: '2027-01-02T09:00:00.000Z', tempF: 101.1, symptom: 'Vomiting', triage: true, banner: TRIAGE_BANNER })
    ]
  };
  const html = buildHandoffHtml(state);
  assert.ok(!html.includes('URGENT logged red flags'), 'acknowledged and historical entries raise no current urgent box');
  assert.ok(html.includes('Acknowledged (care team already contacted)'));
  assert.ok(html.includes('Historical urgent entries (older than 24 hours, no current call instruction)'));
});

test('P1-9: an active unacknowledged entry still raises the urgent box at print time', () => {
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    neutropenia: { redFlags: evaluateRedFlags({ tempF: 98.6 }), exposureIndex: { index: 1 } },
    thermalRisk: computeThermalRisk({ tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10, regimen: 'other', contacts: {} }),
    logEntries: [logEntry({ timestamp: T1, tempF: 102.5, symptom: 'Chills', triage: true, banner: TRIAGE_BANNER })]
  };
  const html = buildHandoffHtml(state);
  assert.ok(html.includes('URGENT logged red flags (1 active)'));
});

// ---------- P1 #10: triage flag and note assessment are separate fields ----------

test('P1-10: adding a note never overwrites a structured urgent flag', () => {
  const entry = logEntry({ symptom: 'Chest pain or pressure', note: 'context', triage: true });
  assert.equal(entryTriageFlag(entry), 'URGENT');
  assert.equal(entryNoteAssessment(entry), 'not assessed');
  const csv = buildCsv([entry]);
  const row = csv.trim().split('\n')[3];
  const cells = row.split(',');
  assert.equal(cells[4], 'URGENT');
  assert.equal(cells[5], 'not assessed');
});

// ---------- P1 #11: safe kitchen wording in English and Spanish ----------

test('P1-11: no module encourages thawing or warming perishable food to room temperature', () => {
  const files = [
    'src/engine/readiness-checklist.js',
    'src/engine/quick-reference.js',
    'src/engine/thermal-risk.js',
    'src/engine/handoff.js'
  ];
  for (const rel of files) {
    const content = readRoot(rel).toLowerCase();
    assert.ok(!content.includes('warm toward room temperature'), rel + ' still tells caregivers to warm food to room temperature');
    assert.ok(!content.includes('set out to warm'), rel + ' still tells caregivers to set food out');
    assert.ok(!content.includes('se caliente a temperatura ambiente'), rel + ' still has the unsafe Spanish line');
  }
});

test('P1-11: English and Spanish quick-reference keys keep parity', () => {
  const enKeys = Object.keys(QUICK_REFERENCE_CONTENT.en).sort();
  const esKeys = Object.keys(QUICK_REFERENCE_CONTENT.es).sort();
  assert.deepEqual(esKeys, enKeys);
  assert.equal(QUICK_REFERENCE_CONTENT.en.oxaliplatinAcuteItems.length, QUICK_REFERENCE_CONTENT.es.oxaliplatinAcuteItems.length);
});

test('P1-11: the readiness checklist kitchen item uses safe food-handling wording', () => {
  const kitchenFood = CHECKLIST_ITEMS.find((i) => i.id === 'kitchen_food');
  assert.ok(kitchenFood.label.toLowerCase().includes('refrigerated until preparation'));
});

// ---------- P1 #12: plan links strip unrelated query params ----------

test('P1-12: buildPlanUrl strips query parameters (covered in share-link tests)', () => {
  const share = readRoot('src/engine/share-link.js');
  assert.ok(share.includes("withoutHash.indexOf('?')"));
});

// ---------- P1 #15: ML limitations travel with any percentage ----------

test('P1-15: the handoff ML note carries concise synthetic-model limitations', () => {
  const note = handoffMlNote({
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: null,
    mlProbability: 0.05
  });
  assert.equal(note.hidden, false);
  assert.ok(note.context.includes('Synthetic demo model'));
  assert.ok(note.context.includes('ignores breathing'));
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW),
    thermalRisk: computeThermalRisk({ tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10, regimen: 'other', contacts: {} }),
    logEntries: [],
    mlProbability: 0.05
  };
  const html = buildShiftHandoffHtml(state);
  assert.ok(html.includes('Model limitations:'));
  const text = buildShiftHandoffText(state);
  assert.ok(text.includes('Model limitations:'));
});

test('P1-15: an invalid temperature is distinguished from an omitted one', () => {
  const invalid = scenarioRiskText({ probability: NaN, urgent: false, tempAssessed: false, tempInvalid: true });
  const missing = scenarioRiskText({ probability: NaN, urgent: false, tempAssessed: false, tempInvalid: false });
  assert.equal(invalid.text, ML_TEMP_INVALID_NOTICE);
  assert.equal(missing.text, ML_TEMP_MISSING_NOTICE);
  assert.notEqual(invalid.text, missing.text);
});

// ---------- P1 #17, #23, #24: storage reliability ----------

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
    _data: data
  };
}

test('P1-23: a corrupt [null] row is skipped without crashing init', () => {
  const storage = fakeStorage({ [STORAGE_KEY]: '[null]' });
  const report = loadLogWithReport(storage);
  assert.deepEqual(report.entries, []);
  assert.equal(report.dropped, 1);
});

test('P1-23: valid rows survive alongside corrupt rows', () => {
  const good = logEntry({ timestamp: T1 });
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify([null, good, 42, 'x']) });
  const report = loadLogWithReport(storage);
  assert.equal(report.entries.length, 1);
  assert.equal(report.entries[0].timestamp, T1);
  assert.equal(report.dropped, 3);
});

test('P1-23: isValidLogEntry rejects wrong-typed fields', () => {
  assert.equal(isValidLogEntry(null), false);
  assert.equal(isValidLogEntry([]), false);
  assert.equal(isValidLogEntry({ timestamp: 5 }), false);
  assert.equal(isValidLogEntry({ timestamp: 't', tempF: 'hot' }), false);
  assert.equal(isValidLogEntry({ timestamp: 't', tempF: 98.6 }), true);
});

test('P1-17: two tabs merging by stable ID never drop a 911 row', () => {
  // Tab A saved a chest-pain entry; tab B (stale in-memory empty log) adds a
  // normal row. B's write must merge with the stored log, not replace it.
  const storage = fakeStorage();
  const chestPain = logEntry({ timestamp: T1, symptom: 'Chest pain or pressure', triage: true, banner: EMERGENCY_BANNER, tier: TIER_911 });
  const first = addEntryWithStatus([], chestPain, storage);
  assert.equal(first.ok, true);
  const second = addEntryWithStatus([], logEntry({ timestamp: T2, tempF: 98.6 }), storage);
  assert.equal(second.ok, true);
  assert.equal(second.entries.length, 2);
  assert.ok(second.entries.some((e) => e.symptom === 'Chest pain or pressure'));
  const report = loadLogWithReport(storage);
  assert.equal(report.entries.length, 2);
});

test('P1-17: mergeEntries dedupes by stable ID and keeps both tabs rows', () => {
  const a = logEntry({ id: 'e1', timestamp: T1 });
  const b = logEntry({ id: 'e2', timestamp: T2 });
  const merged = mergeEntries([a], [a, b]);
  assert.equal(merged.length, 2);
});

test('P1-24: a rejected write surfaces an explicit failure status', () => {
  const broken = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {
      throw new Error('denied');
    }
  };
  const result = addEntryWithStatus([], logEntry({}), broken);
  assert.equal(result.ok, false);
  const cleared = clearLogWithStatus(broken);
  assert.equal(cleared.ok, false);
});

// ---------- P1 #19-#21: chart layout guards ----------

test('P1-20: the strip draws ONE shared floor marker and no per-column floor text', () => {
  const model = buildSevenDayModel({
    cycleDay: 3,
    cycleLength: 21,
    cycleCount: 1,
    regimen: 'oxaliplatin',
    thermalInput: { tempF: 60, windMph: 0, exposureMinutes: 10, contacts: {} },
    logEntries: [],
    now: NOW,
    demoData: false
  });
  const svg = buildSevenDayStrip(model, { width: 320, fontSize: 12 });
  assert.ok(svg.includes('Dashed line = Moderate floor'));
  // No per-column "floor" text elements overprinting scores.
  assert.ok(!svg.includes('>floor<'));
  // Exactly one shared dashed floor line.
  assert.equal((svg.match(/stroke-dasharray="4 3"/g) || []).length, 1);
});

test('P1-19: the cycle timeline emits the rotated axis label transform and an HTML legend', () => {
  const src = readRoot('src/engine/cycle-timeline.js');
  assert.ok(src.includes("transform: 'rotate(-90 "));
  assert.ok(src.includes('chart-legend'));
});

test('P1-21: the trend sparkline uses the high-contrast alert-ring token', () => {
  const src = readRoot('src/engine/trend-sparkline.js');
  assert.ok(src.includes('var(--alert-ring'));
  const css = readRoot('styles.css');
  assert.ok(css.includes('--alert-ring: #ff8fa3'), 'dark theme ring color meets 3:1 non-text contrast');
});

// ---------- P1 #22: narrow tables wrap long content ----------

test('P1-22: styles wrap long unbroken notes and stack narrow tables', () => {
  const css = readRoot('styles.css');
  assert.ok(css.includes('overflow-wrap: anywhere'));
  assert.ok(/@media \(max-width: 460px\)[\s\S]*\.handoff-log-table[\s\S]*display: block/.test(css));
});

// ---------- P1 #25-#27: print and call card structure ----------

test('P1-25: the call card keeps the boundary under the safety banner for page 1', () => {
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW),
    thermalRisk: computeThermalRisk({ tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10, regimen: 'other', contacts: {} }),
    logEntries: [],
    mlProbability: null
  };
  const html = buildShiftHandoffHtml(state);
  const bannerIdx = html.indexOf('handoff-safety');
  const boundaryIdx = html.indexOf('handoff-boundary-top');
  assert.ok(bannerIdx !== -1 && boundaryIdx !== -1);
  assert.ok(boundaryIdx > bannerIdx, 'boundary sits directly under the safety banner');
});

test('P1-27: checked and unchecked items render visible [x] and [ ] indicators', () => {
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW),
    thermalRisk: computeThermalRisk({ tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10, regimen: 'other', contacts: {} }),
    logEntries: [],
    checklistMask: 1,
    mlProbability: null
  };
  const html = buildShiftHandoffHtml(state);
  assert.ok(html.includes('[x]'));
  assert.ok(html.includes('[ ]'));
  assert.ok(html.includes('aria-label="checked"'));
  assert.ok(html.includes('aria-label="not checked"'));
});

test('P2: the call card markup carries no duplicate handoff-card-content id', () => {
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW),
    thermalRisk: computeThermalRisk({ tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10, regimen: 'other', contacts: {} }),
    logEntries: [],
    mlProbability: null
  };
  const html = buildShiftHandoffHtml(state);
  assert.ok(!html.includes('id="handoff-card-content"'));
  assert.ok(html.includes('class="handoff-card"'));
});

// ---------- P2: CSV LF neutralization in both export paths ----------

test('P2: a leading LF earns the apostrophe prefix in both CSV builders', () => {
  // The cell is RFC-4180 quoted because of the LF, so the apostrophe sits
  // immediately before the line feed inside the quotes.
  assert.ok(neutralizeCsvCell('\ndemo').includes("'\n"));
  assert.ok(neutralizeCsvCell('\n=cmd').includes("'\n"));
  assert.ok(neutralizeCsvCell('\tdemo').includes("'\t"));
  const csv = buildCsv([logEntry({ note: '\ndemo' })]);
  assert.ok(csv.includes("'\n"), 'buildCsv neutralizes a leading LF');
  const visit = buildVisitSummaryCsv({ logEntries: [logEntry({ symptom: '\n=cmd' })] });
  assert.ok(visit.includes("'\n"), 'visit export neutralizes a leading LF');
});

// ---------- P2: Spanish card language and real print instructions ----------

test('P2: the Spanish print line carries real Spanish emergency instructions', () => {
  const model = buildQuickReferenceModel({ lang: 'es', regimen: 'oxaliplatin', cycleDay: 3 });
  const line = buildQuickReferencePrintLine(model);
  assert.ok(line.includes('ES'));
  assert.ok(line.includes('Llame al 911'));
  assert.ok(line.includes('línea de oncología'));
  assert.ok(line.endsWith('.'));
});

test('P2: the quick-reference DOM renderer declares the card language', () => {
  const src = readRoot('src/engine/quick-reference.js');
  assert.ok(src.includes("root.setAttribute('lang', model.lang)"));
});

// ---------- ML benchmark reproducibility ----------

test('the synthetic ML benchmark numbers stay reproducible', () => {
  const demo = runDemo();
  assert.equal(demo.metrics.auc, 0.9149);
  assert.equal(demo.metrics.brier, 0.115);
  assert.equal(demo.calibration.ece, 0.0934);
});

// ---------- Entry tier derivation for legacy entries ----------

test('entryTier derives 911 from the emergency banner on legacy entries', () => {
  assert.equal(entryTier(logEntry({ triage: true, banner: EMERGENCY_BANNER })), TIER_911);
  assert.equal(entryTier(logEntry({ triage: true, banner: TRIAGE_BANNER })), TIER_ONCOLOGY);
  assert.equal(entryTier(logEntry({ triage: false })), TIER_NONE);
  assert.equal(entryTier(logEntry({ hypothermia: true, triage: false })), TIER_HYPOTHERMIA);
});

test('evaluationTier reads the tier field from fresh evaluations', () => {
  assert.equal(evaluationTier(evaluateRedFlags({ tempF: 98.6, confusion: true })), TIER_911);
  assert.equal(evaluationTier(evaluateRedFlags({ tempF: 100.6 })), TIER_ONCOLOGY);
  assert.equal(evaluationTier(evaluateRedFlags({ tempF: 94 })), TIER_HYPOTHERMIA);
  assert.equal(evaluationTier(evaluateRedFlags({ tempF: 98.6 })), TIER_NONE);
});

// ---------- v15.1 P0: every banner surface consumes the shared resolver ----------

function chestPainThenFeverLog() {
  return [
    logEntry({
      timestamp: T1,
      symptom: 'Chest pain or pressure',
      triage: true,
      banner: EMERGENCY_BANNER,
      tier: TIER_911,
      reasonLabels: ['Chest pain or pressure']
    }),
    logEntry({
      timestamp: T2,
      tempF: 100.4,
      symptom: 'None',
      triage: true,
      banner: TRIAGE_BANNER,
      tier: TIER_ONCOLOGY,
      reasonLabels: ['Oral temperature of 100.4 F (38.0 C) or higher']
    })
  ];
}

test('v15.1 P0: log rows render the resolved 911 banner after chest pain then fever', () => {
  const log = chestPainThenFeverLog();
  const resolved = resolveActiveTriage({ current: null, logEntries: log }, NOW);
  const row1 = logRowBanner(log[0], resolved);
  const row2 = logRowBanner(log[1], resolved);
  assert.equal(row1.status, 'active');
  assert.equal(row2.status, 'active');
  assert.equal(row1.banner, EMERGENCY_BANNER);
  assert.equal(
    row2.banner,
    EMERGENCY_BANNER,
    'the newer fever row must not show the oncology banner while the 911 is active'
  );
  assert.notEqual(row1.banner, TRIAGE_BANNER);
  assert.notEqual(row2.banner, TRIAGE_BANNER);
});

test('v15.1 P0: an active oncology-tier row still shows the triage banner when nothing higher is active', () => {
  const log = [
    logEntry({ timestamp: T1, tempF: 100.4, triage: true, banner: TRIAGE_BANNER, tier: TIER_ONCOLOGY })
  ];
  const resolved = resolveActiveTriage({ current: null, logEntries: log }, NOW);
  const row = logRowBanner(log[0], resolved);
  assert.equal(row.status, 'active');
  assert.equal(row.banner, TRIAGE_BANNER);
});

test('v15.1 P0: acknowledged and historical rows carry no current call instruction', () => {
  const log = [
    logEntry({
      timestamp: T1,
      symptom: 'Chest pain or pressure',
      triage: true,
      banner: EMERGENCY_BANNER,
      tier: TIER_911
    }),
    logEntry({ timestamp: T2, tempF: 100.4, triage: true, banner: TRIAGE_BANNER, tier: TIER_ONCOLOGY }),
    logEntry({
      timestamp: '2027-01-02T09:00:00.000Z',
      tempF: 101.2,
      triage: true,
      banner: TRIAGE_BANNER,
      tier: TIER_ONCOLOGY
    })
  ];
  const resolved = resolveActiveTriage(
    { current: null, logEntries: log, acknowledgedAt: '2027-01-04T09:30:00.000Z' },
    NOW
  );
  const ackRow = logRowBanner(log[0], resolved);
  const activeRow = logRowBanner(log[1], resolved);
  const histRow = logRowBanner(log[2], resolved);
  assert.equal(ackRow.status, 'acknowledged');
  assert.equal(ackRow.banner, null, 'acknowledged rows show no call instruction');
  assert.equal(activeRow.status, 'active');
  assert.equal(activeRow.banner, TRIAGE_BANNER);
  assert.equal(histRow.status, 'historical');
  assert.equal(histRow.banner, null, 'historical rows show no call instruction');
});

test('v15.1 P0: non-safety log rows render no banner', () => {
  const resolved = resolveActiveTriage({ current: null, logEntries: [] }, NOW);
  assert.equal(logRowBanner(logEntry({ triage: false }), resolved), null);
});

test('v15.1 P0: the handoff safety banner consumes the shared resolver after chest pain then fever', () => {
  const log = chestPainThenFeverLog();
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const urgentState = resolveActiveTriage({ current: redFlags, logEntries: log }, NOW);
  const banner = handoffSafetyBanner({ redFlags, urgentState });
  assert.equal(banner.urgent, true);
  assert.equal(banner.tier, '911');
  assert.equal(banner.banner, EMERGENCY_BANNER);
  assert.equal(banner.source, 'log');
});

test('v15.1 P0: an acknowledged 911 entry never lends its banner to an active fever', () => {
  // Regression: the old handoff banner derivation read urgent.latestEntry
  // (which includes acknowledged entries) and could show the 911 banner for
  // an acknowledged event while only an oncology-tier fever was active.
  const log = chestPainThenFeverLog();
  const acknowledgedAt = '2027-01-04T09:30:00.000Z';
  const redFlags = evaluateRedFlags({ tempF: 100.4 });
  const urgentState = resolveActiveTriage({ current: redFlags, logEntries: log, acknowledgedAt }, NOW);
  const banner = handoffSafetyBanner({ redFlags, urgentState });
  assert.equal(banner.urgent, true);
  assert.equal(banner.tier, 'oncology');
  assert.equal(banner.banner, TRIAGE_BANNER);
  assert.notEqual(banner.banner, EMERGENCY_BANNER);
});

test('v15.1 P0: handoff HTML and text show only the 911 banner after chest pain then fever', () => {
  const log = chestPainThenFeverLog();
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: resolveActiveTriage({ current: null, logEntries: log }, NOW),
    thermalRisk: computeThermalRisk({
      tempF: 70,
      windMph: 0,
      cycleDay: 3,
      cycleCount: 1,
      exposureMinutes: 10,
      regimen: 'other',
      contacts: {}
    }),
    logEntries: log,
    mlProbability: null
  };
  const html = buildShiftHandoffHtml(state);
  const text = buildShiftHandoffText(state);
  assert.ok(html.includes(EMERGENCY_BANNER));
  assert.ok(!html.includes(TRIAGE_BANNER), 'no oncology banner anywhere in the handoff HTML');
  assert.ok(text.includes(EMERGENCY_BANNER));
  assert.ok(!text.includes(TRIAGE_BANNER), 'no oncology banner anywhere in the handoff text');
});

test('v15.1 P0: the clinic print urgent box shows only the resolved 911 banner', () => {
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    now: NOW,
    neutropenia: { redFlags: evaluateRedFlags({ tempF: 98.6 }), exposureIndex: { index: 1 } },
    thermalRisk: computeThermalRisk({
      tempF: 70,
      windMph: 0,
      cycleDay: 3,
      cycleCount: 1,
      exposureMinutes: 10,
      regimen: 'other',
      contacts: {}
    }),
    logEntries: chestPainThenFeverLog()
  };
  const html = buildHandoffHtml(state);
  assert.ok(html.includes(EMERGENCY_BANNER));
  assert.ok(!html.includes(TRIAGE_BANNER), 'no oncology banner anywhere in the clinic print');
  assert.ok(html.includes('URGENT logged red flags (2 active)'));
});

test('v15.1 P0: app.js renders log rows through the shared logRowBanner resolver helper', () => {
  const src = readRoot('src/app.js');
  assert.ok(src.includes('logRowBanner(entry, resolved)'));
  assert.ok(
    !src.includes('entry.banner || tierBanner(entryTier(entry))'),
    'renderLog must not render the raw per-entry banner'
  );
});

// ---------- v15.1 P1: Spanish print instructions never truncate ----------

test('v15.1 P1: Spanish print segments carry the complete emergency instructions with zero truncation', () => {
  const model = buildQuickReferenceModel({ lang: 'es', regimen: 'oxaliplatin', cycleDay: 3, demoData: true });
  const segments = buildQuickReferencePrintSegments(model);
  const joined = segments.join(' ');
  // The complete Spanish emergency instruction appears verbatim.
  assert.ok(joined.includes(QUICK_REFERENCE_CONTENT.es.printEmergencyLine));
  assert.ok(joined.includes(QUICK_REFERENCE_CONTENT.es.printAcuteLine));
  assert.ok(
    joined.includes('No tome reductores de fiebre antes de llamar'),
    'the final instruction clause is complete, not cut mid-sentence'
  );
  // Zero mid-sentence truncation markers.
  assert.ok(!joined.includes('...'));
  assert.ok(!joined.includes('\u2026'));
  // Every segment is a complete sentence or the demo stamp.
  for (const segment of segments) {
    const isStamp = segment.includes('DEMO DATA');
    assert.ok(isStamp || /[.!?]$/.test(segment), 'segment is cut mid-sentence: ' + segment);
  }
});

test('v15.1 P1: English print segments stay complete and match the single-string form', () => {
  const model = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 3 });
  const segments = buildQuickReferencePrintSegments(model);
  const joined = segments.join(' ');
  assert.ok(joined.includes(QUICK_REFERENCE_CONTENT.en.printEmergencyLine));
  assert.ok(!joined.includes('...'));
  assert.equal(buildQuickReferencePrintLine(model), joined);
});

test('v15.1 P1: print CSS wraps the quick-reference line instead of clipping it', () => {
  const css = readRoot('styles.css');
  const rule = css.match(/#print-area \.handoff-quickref-print-line \{[\s\S]*?\}/);
  assert.ok(rule, 'quickref print rule not found');
  assert.ok(!/nowrap/.test(rule[0]), 'print line must not force nowrap');
  assert.ok(!/text-overflow/.test(rule[0]), 'print line must not ellipsize');
  assert.ok(!/overflow:\s*hidden/.test(rule[0]), 'print line must not clip overflow');
  // v19.2: the blocks after the log share two columns so a shift of logged
  // checks stays on one page, and the write-in lines keep the full width.
  assert.match(css, /#print-area \.handoff-section-log ~ \.handoff-section \{\s*float: right;\s*clear: right;\s*width: 49%;/);
  assert.match(css, /\.handoff-section:last-of-type \{\s*float: none;\s*clear: both;\s*width: auto;/);
});

// ---------- v15.1 P2: service worker cache bump ----------

test('v19.6: the service worker cache is oncowarmth-v19.6-shell', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("const CACHE_NAME = 'oncowarmth-v19.6-shell'"));
  assert.ok(!sw.includes('oncowarmth-v17-shell'));
});
