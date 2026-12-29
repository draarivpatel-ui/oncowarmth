// Shift Handoff Card tests. Every clinical-safety invariant is verified by
// exercising the pure engine functions end to end, so the guarantees hold by
// construction, not by string matching.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShiftHandoffModel,
  buildShiftHandoffText,
  buildShiftHandoffHtml,
  handoffSafetyBanner,
  handoffRegimenInfo,
  handoffTemperatureLog,
  handoffMlNote,
  HANDOFF_TITLE,
  HANDOFF_QUESTIONS,
  HANDOFF_WRITE_IN_LINES
} from '../src/engine/handoff.js';
import {
  evaluateRedFlags,
  deriveUrgentState,
  EMERGENCY_BANNER,
  TRIAGE_BANNER,
  GUIDANCE_911,
  GUIDANCE_FEVER,
  GUIDANCE_TEMP_MISSING,
  GUIDANCE_TEMP_INVALID,
  GUIDANCE_NO_FLAGS,
  FEVER_THRESHOLD_F,
  FEVER_THRESHOLD_C
} from '../src/engine/neutropenia.js';
import { computeThermalRisk, MODERATE_FLOOR } from '../src/engine/thermal-risk.js';
import { ML_HIDDEN_NOTICE, ML_TEMP_MISSING_NOTICE } from '../src/engine/ml-triage.js';
import { BOUNDARY_SHORT, DEMO_DATA_STAMP, escapeHtml, buildHandoffHtml, capPrintLogEntries, truncatePrintNote, PRINT_MAX_LOG_ROWS, PRINT_MAX_NOTE_CHARS } from '../src/engine/export.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve, dirname } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- Test fixtures ----------

const NOW = Date.parse('2027-01-04T12:00:00.000Z');

function baseThermalRisk(overrides = {}) {
  return computeThermalRisk({
    tempF: 40,
    windMph: 5,
    cycleDay: 10,
    cycleCount: 2,
    exposureMinutes: 30,
    regimen: 'other',
    contacts: {},
    ...overrides
  });
}

function baseState(overrides = {}) {
  return {
    generatedAt: '2027-01-04T12:00:00.000Z',
    demoData: false,
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW),
    thermalRisk: baseThermalRisk(),
    logEntries: [],
    mlProbability: 0.05,
    now: NOW,
    ...overrides
  };
}

// ---------- Safety banner: 911 tier beats fever tier ----------

test('handoff safety banner: 911 tier for shortness of breath beats fever', () => {
  const redFlags = evaluateRedFlags({ tempF: 100.6, shortnessOfBreath: true });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, '911');
  assert.equal(banner.urgent, true);
  assert.equal(banner.banner, EMERGENCY_BANNER);
  assert.equal(banner.guidance, GUIDANCE_911);
});

test('handoff safety banner: 911 tier for chest pain', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, '911');
  assert.equal(banner.banner, EMERGENCY_BANNER);
});

test('handoff safety banner: 911 tier for bleeding', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6, bleeding: true });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, '911');
  assert.equal(banner.banner, EMERGENCY_BANNER);
});

test('handoff safety banner: 911 tier for confusion', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6, confusion: true });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, '911');
  assert.equal(banner.banner, EMERGENCY_BANNER);
});

test('handoff safety banner: oncology tier for fever without 911 flags', () => {
  const redFlags = evaluateRedFlags({ tempF: 100.6 });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, 'oncology');
  assert.equal(banner.urgent, true);
  assert.equal(banner.banner, TRIAGE_BANNER);
  assert.equal(banner.guidance, GUIDANCE_FEVER);
});

test('handoff safety banner: oncology tier for shaking chills without fever', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6, shakingChills: true });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, 'oncology');
  assert.equal(banner.urgent, true);
  assert.equal(banner.banner, TRIAGE_BANNER);
});

// ---------- Safety banner: 24h-persisted urgent ----------

test('handoff safety banner: unacknowledged 24h logged emergency stays visible', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: TRIAGE_BANNER,
      reasonLabels: ['Oral temperature of 100.4 F (38.0 C) or higher', 'Shaking chills or rigors']
    },
    {
      timestamp: '2027-01-04T10:00:00.000Z',
      tempF: 98.6,
      symptom: 'None',
      note: '',
      triage: false
    }
  ];
  const urgentState = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const banner = handoffSafetyBanner({ redFlags, urgentState });
  assert.equal(banner.urgent, true);
  assert.equal(banner.source, 'log');
  assert.equal(banner.tier, 'oncology');
  assert.ok(banner.latestEntry);
  assert.equal(banner.latestEntry.tempF, 102.5);
});

test('handoff safety banner: acknowledged 24h emergency clears the banner', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: TRIAGE_BANNER
    }
  ];
  const urgentState = deriveUrgentState(
    { currentUrgent: false, logEntries: log, acknowledgedAt: '2027-01-04T11:00:00.000Z' },
    NOW
  );
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const banner = handoffSafetyBanner({ redFlags, urgentState });
  assert.equal(banner.urgent, false);
  assert.equal(banner.tier, 'clear');
});

test('handoff safety banner: 911-tier logged emergency shows 911 tier', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 98.6,
      symptom: 'Chest pain or pressure',
      note: '',
      triage: true,
      banner: EMERGENCY_BANNER,
      reasonLabels: ['Chest pain or pressure']
    }
  ];
  const urgentState = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const banner = handoffSafetyBanner({ redFlags, urgentState });
  assert.equal(banner.urgent, true);
  assert.equal(banner.tier, '911');
  assert.equal(banner.banner, EMERGENCY_BANNER);
});

test('handoff safety banner: current urgency overrides acknowledged log', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: TRIAGE_BANNER
    }
  ];
  const urgentState = deriveUrgentState(
    { currentUrgent: true, logEntries: log, acknowledgedAt: '2027-01-04T11:00:00.000Z' },
    NOW
  );
  const redFlags = evaluateRedFlags({ tempF: 100.6 });
  const banner = handoffSafetyBanner({ redFlags, urgentState });
  assert.equal(banner.urgent, true);
  assert.equal(banner.source, 'current');
});

// ---------- Safety banner: blank/unassessed temp ----------

test('handoff safety banner: blank temperature shows monitor tier, never reassurance', () => {
  const redFlags = evaluateRedFlags({ tempF: null });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, 'monitor');
  assert.equal(banner.urgent, false);
  assert.equal(banner.guidance, GUIDANCE_TEMP_MISSING);
  assert.ok(!banner.banner.includes('No urgent red flags'));
});

test('handoff safety banner: invalid temperature shows monitor tier with invalid guidance', () => {
  const redFlags = evaluateRedFlags({ tempF: null, tempInvalid: true });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, 'monitor');
  assert.equal(banner.urgent, false);
  assert.equal(banner.guidance, GUIDANCE_TEMP_INVALID);
});

test('handoff safety banner: clear only when temp assessed and no flags', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const banner = handoffSafetyBanner({ redFlags, urgentState: null });
  assert.equal(banner.tier, 'clear');
  assert.equal(banner.urgent, false);
  assert.ok(banner.banner.includes('No urgent red flags'));
  assert.equal(banner.guidance, GUIDANCE_NO_FLAGS);
});

// ---------- Temperature log: zero fake 98.6 ----------

test('handoff temperature log: blank temp renders as No temperature recorded, never 98.6', () => {
  const log = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: null, tempC: null, symptom: 'None', note: '', triage: false }
  ];
  const result = handoffTemperatureLog({ logEntries: log, now: NOW });
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].hasTemp, false);
  assert.equal(result.entries[0].tempText, 'No temperature recorded');
  assert.equal(result.entries[0].tempF, null);
  assert.ok(!result.entries[0].tempText.includes('98.6'));
  assert.equal(result.hasRecordedTemp, false);
});

test('handoff temperature log: valid temp shows both F and C', () => {
  const log = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 100.4, tempC: 38.0, symptom: 'Chills', note: '', triage: true }
  ];
  const result = handoffTemperatureLog({ logEntries: log, now: NOW });
  assert.equal(result.entries[0].hasTemp, true);
  assert.ok(result.entries[0].tempText.includes('100.4 F'));
  assert.ok(result.entries[0].tempText.includes('C'));
  assert.equal(result.entries[0].fever, true);
  assert.equal(result.entries[0].flagged, true);
});

test('handoff temperature log: entries older than 24h are excluded', () => {
  const log = [
    { timestamp: '2027-01-02T09:00:00.000Z', tempF: 98.6, symptom: 'None', note: '', triage: false },
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'None', note: '', triage: false }
  ];
  const result = handoffTemperatureLog({ logEntries: log, now: NOW });
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].timestamp, '2027-01-04T09:00:00.000Z');
});

test('handoff temperature log: empty log reports no entries', () => {
  const result = handoffTemperatureLog({ logEntries: [], now: NOW });
  assert.equal(result.hasEntries, false);
  assert.equal(result.entries.length, 0);
});

test('handoff temperature log: fever threshold uses float epsilon', () => {
  const justBelow = handoffTemperatureLog({
    logEntries: [{ timestamp: '2027-01-04T09:00:00.000Z', tempF: 100.3, symptom: 'None', note: '', triage: false }],
    now: NOW
  });
  assert.equal(justBelow.entries[0].fever, false);

  const atThreshold = handoffTemperatureLog({
    logEntries: [{ timestamp: '2027-01-04T09:00:00.000Z', tempF: 100.4, symptom: 'None', note: '', triage: false }],
    now: NOW
  });
  assert.equal(atThreshold.entries[0].fever, true);
});

test('handoff temperature log: unread notes are marked', () => {
  const log = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: 'Other', note: '', triage: false },
    { timestamp: '2027-01-04T10:00:00.000Z', tempF: 98.6, symptom: 'None', note: 'felt warm', triage: false }
  ];
  const result = handoffTemperatureLog({ logEntries: log, now: NOW });
  assert.equal(result.entries[0].unreadNote, true);
  assert.equal(result.entries[1].unreadNote, true);
  assert.equal(result.entries[0].assessment, 'not assessed');
  assert.equal(result.entries[1].assessment, 'not assessed');
});

// ---------- Oxaliplatin days 1-5 cold guidance ----------

test('handoff regimen: oxaliplatin day 3 shows cold-avoidance callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'oxaliplatin', cycleDay: 3 });
  const info = handoffRegimenInfo({ thermalRisk });
  assert.equal(info.oxaliplatinAcute, true);
  assert.equal(info.coldGuidance.length, 3);
  const guidance = info.coldGuidance.join(' ').toLowerCase();
  assert.ok(guidance.includes('cold drinks'));
  assert.ok(guidance.includes('perishable food'));
  assert.ok(guidance.includes('bare metal'));
});

test('handoff regimen: oxaliplatin day 5 still shows cold-avoidance callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'oxaliplatin', cycleDay: 5 });
  const info = handoffRegimenInfo({ thermalRisk });
  assert.equal(info.oxaliplatinAcute, true);
  assert.equal(info.coldGuidance.length, 3);
});

test('handoff regimen: oxaliplatin day 6 does not show cold-avoidance callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'oxaliplatin', cycleDay: 6 });
  const info = handoffRegimenInfo({ thermalRisk });
  assert.equal(info.oxaliplatinAcute, false);
  assert.equal(info.coldGuidance.length, 0);
});

test('handoff regimen: taxane day 3 does not show oxaliplatin callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'taxane', cycleDay: 3 });
  const info = handoffRegimenInfo({ thermalRisk });
  assert.equal(info.oxaliplatinAcute, false);
  assert.equal(info.coldGuidance.length, 0);
});

test('handoff regimen: other regimen day 3 does not show oxaliplatin callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'other', cycleDay: 3 });
  const info = handoffRegimenInfo({ thermalRisk });
  assert.equal(info.oxaliplatinAcute, false);
  assert.equal(info.coldGuidance.length, 0);
});

test('handoff regimen: oxaliplatin days 1-5 floor is reflected', () => {
  const thermalRisk = baseThermalRisk({
    regimen: 'oxaliplatin',
    cycleDay: 3,
    tempF: 70,
    windMph: 0
  });
  const info = handoffRegimenInfo({ thermalRisk });
  assert.equal(info.floorApplied, true);
  assert.ok(thermalRisk.score >= MODERATE_FLOOR);
});

// ---------- ML hiding when urgent ----------

test('handoff ML note: hidden when urgent', () => {
  const redFlags = evaluateRedFlags({ tempF: 100.6 });
  const note = handoffMlNote({ redFlags, mlProbability: 0.05 });
  assert.equal(note.hidden, true);
  assert.equal(note.text, ML_HIDDEN_NOTICE);
});

test('handoff ML note: hidden when temperature not assessed', () => {
  const redFlags = evaluateRedFlags({ tempF: null });
  const note = handoffMlNote({ redFlags, mlProbability: 0.05 });
  assert.equal(note.hidden, true);
  assert.equal(note.text, ML_TEMP_MISSING_NOTICE);
});

test('handoff ML note: hidden when probability is not finite', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const note = handoffMlNote({ redFlags, mlProbability: null });
  assert.equal(note.hidden, true);
});

test('handoff ML note: shown with capped probability when clear', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const note = handoffMlNote({ redFlags, mlProbability: 0.05 });
  assert.equal(note.hidden, false);
  assert.equal(note.text, '5 percent');
});

test('handoff ML note: probability caps at over 99 percent', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const note = handoffMlNote({ redFlags, mlProbability: 0.9999 });
  assert.equal(note.hidden, false);
  assert.equal(note.text, 'over 99 percent');
  assert.notEqual(note.text, '100 percent');
});

// ---------- Full model: urgent-911 scenario ----------

test('handoff model: urgent-911 scenario produces correct banner and hides ML', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  const model = buildShiftHandoffModel(
    baseState({
      redFlags,
      urgentState: deriveUrgentState({ currentUrgent: true, logEntries: [] }, NOW)
    })
  );
  assert.equal(model.safety.tier, '911');
  assert.equal(model.safety.urgent, true);
  assert.equal(model.safety.banner, EMERGENCY_BANNER);
  assert.equal(model.mlNote.hidden, true);
  assert.equal(model.mlNote.text, ML_HIDDEN_NOTICE);
});

// ---------- Full model: urgent-fever scenario ----------

test('handoff model: urgent-fever scenario produces oncology banner', () => {
  const redFlags = evaluateRedFlags({ tempF: 100.6, shakingChills: true });
  const model = buildShiftHandoffModel(
    baseState({
      redFlags,
      urgentState: deriveUrgentState({ currentUrgent: true, logEntries: [] }, NOW)
    })
  );
  assert.equal(model.safety.tier, 'oncology');
  assert.equal(model.safety.urgent, true);
  assert.equal(model.safety.banner, TRIAGE_BANNER);
  assert.equal(model.mlNote.hidden, true);
});

// ---------- Full model: 24h-persisted urgent ----------

test('handoff model: 24h-persisted urgent event appears in banner and log', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: TRIAGE_BANNER,
      reasonLabels: ['Oral temperature of 100.4 F (38.0 C) or higher']
    }
  ];
  const urgentState = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  const redFlags = evaluateRedFlags({ tempF: 98.6 });
  const state = baseState({ redFlags, urgentState, logEntries: log, mlProbability: 0.05 });
  const model = buildShiftHandoffModel(state);
  const text = buildShiftHandoffText(state);
  const html = buildShiftHandoffHtml(state);
  assert.equal(model.safety.urgent, true);
  assert.equal(model.safety.source, 'log');
  assert.equal(model.tempLog.urgentCount, 1);
  assert.equal(model.allLoggedUrgentCount, 1);
  assert.equal(model.mlNote.hidden, true);
  assert.ok(!text.includes('5 percent'));
  assert.ok(!html.includes('5 percent'));
});

// ---------- Full model: blank/unassessed temp (zero fake 98.6) ----------

test('handoff model: blank temp never invents 98.6 anywhere in text export', () => {
  const redFlags = evaluateRedFlags({ tempF: null });
  const log = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: null, tempC: null, symptom: 'None', note: '', triage: false }
  ];
  const model = buildShiftHandoffModel(baseState({ redFlags, logEntries: log }));
  const text = buildShiftHandoffText(baseState({ redFlags, logEntries: log }));
  const html = buildShiftHandoffHtml(baseState({ redFlags, logEntries: log }));

  assert.equal(model.safety.tier, 'monitor');
  assert.ok(text.includes('No temperature recorded'));
  assert.ok(!text.includes('98.6'));
  assert.ok(html.includes('No temperature recorded'));
  assert.ok(!html.includes('98.6'));
});

test('handoff model: blank temp with empty log shows no temperature recorded', () => {
  const redFlags = evaluateRedFlags({ tempF: null });
  const text = buildShiftHandoffText(baseState({ redFlags, logEntries: [] }));
  assert.ok(text.includes('No log entries in the last 24 hours'));
  assert.ok(!text.includes('98.6'));
});

// ---------- Full model: oxaliplatin days 1-5 cold guidance in output ----------

test('handoff text: oxaliplatin day 3 includes cold-avoidance guidance', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'oxaliplatin', cycleDay: 3 });
  const text = buildShiftHandoffText(baseState({ thermalRisk }));
  assert.ok(text.includes('OXALIPLATIN ACUTE WINDOW'));
  assert.ok(text.toLowerCase().includes('cold drinks'));
  assert.ok(text.toLowerCase().includes('bare metal'));
});

test('handoff html: oxaliplatin day 3 includes cold-avoidance callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'oxaliplatin', cycleDay: 3 });
  const html = buildShiftHandoffHtml(baseState({ thermalRisk }));
  assert.ok(html.includes('handoff-cold-callout'));
  assert.ok(html.includes('Oxaliplatin acute window'));
});

test('handoff text: non-oxaliplatin regimen omits cold-avoidance callout', () => {
  const thermalRisk = baseThermalRisk({ regimen: 'taxane', cycleDay: 3 });
  const text = buildShiftHandoffText(baseState({ thermalRisk }));
  assert.ok(!text.includes('OXALIPLATIN ACUTE WINDOW'));
});

// ---------- Safe text escaping ----------

test('handoff html: escapes hostile note content', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 98.6,
      symptom: 'None',
      note: '<img src=x onerror=alert(1)>',
      triage: false
    }
  ];
  const html = buildShiftHandoffHtml(baseState({ logEntries: log }));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
});

test('handoff html: escapes hostile symptom values', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 98.6,
      symptom: '<script>alert(1)</script>',
      note: '',
      triage: false
    }
  ];
  const html = buildShiftHandoffHtml(baseState({ logEntries: log }));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('handoff text: builder generates no HTML markup of its own', () => {
  const text = buildShiftHandoffText(baseState());
  assert.ok(!text.includes('<div'));
  assert.ok(!text.includes('<span'));
  assert.ok(!text.includes('<table'));
  assert.ok(!text.includes('<tr'));
  assert.ok(!text.includes('<td'));
  assert.ok(!text.includes('<h2'));
  assert.ok(!text.includes('<h3'));
  assert.ok(!text.includes('<p '));
  assert.ok(!text.includes('<ul'));
  assert.ok(!text.includes('<li'));
});

test('handoff text: user note content passes through as plain text', () => {
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 98.6,
      symptom: 'None',
      note: 'felt warm after the cold commute',
      triage: false
    }
  ];
  const text = buildShiftHandoffText(baseState({ logEntries: log }));
  assert.ok(text.includes('felt warm after the cold commute'));
  assert.ok(text.includes('(not read by this app)'));
});

test('handoff text: contains no em or en dashes', () => {
  const text = buildShiftHandoffText(baseState());
  assert.ok(!text.includes('\u2014'));
  assert.ok(!text.includes('\u2013'));
});

test('handoff html: contains no em or en dashes', () => {
  const html = buildShiftHandoffHtml(baseState());
  assert.ok(!html.includes('\u2014'));
  assert.ok(!html.includes('\u2013'));
});

// ---------- Write-in lines are blank (zero personal data prefilled) ----------

test('handoff model: write-in lines are blank labels only', () => {
  const model = buildShiftHandoffModel(baseState());
  assert.deepEqual(model.writeInLines, ['Clinic phone', 'Pharmacist', 'Caregiver shift notes']);
  for (const line of model.writeInLines) {
    assert.equal(typeof line, 'string');
    assert.ok(line.length > 0);
  }
});

test('handoff text: write-in lines have blank underscores, no prefilled data', () => {
  const text = buildShiftHandoffText(baseState());
  assert.ok(text.includes('Clinic phone: ____'));
  assert.ok(text.includes('Pharmacist: ____'));
  assert.ok(text.includes('Caregiver shift notes: ____'));
});

test('handoff html: write-in lines render as empty fill-in areas', () => {
  const html = buildShiftHandoffHtml(baseState());
  assert.ok(html.includes('handoff-writein-line'));
  assert.ok(html.includes('Clinic phone'));
  assert.ok(html.includes('Pharmacist'));
  assert.ok(html.includes('Caregiver shift notes'));
});

// ---------- Questions checklist ----------

test('handoff model: questions checklist is present and non-empty', () => {
  const model = buildShiftHandoffModel(baseState());
  assert.ok(model.questions.length >= 3);
  assert.ok(model.questions.some((q) => q.includes('100.4')));
});

test('handoff text: questions render as checkbox items', () => {
  const text = buildShiftHandoffText(baseState());
  assert.ok(text.includes('[ ]'));
  assert.ok(text.includes('QUESTIONS FOR THE ONCOLOGY TEAM'));
});

// ---------- Educational disclaimer at footer ----------

test('handoff text: educational disclaimer appears at footer', () => {
  const text = buildShiftHandoffText(baseState());
  assert.ok(text.includes('EDUCATIONAL PLANNING DISCLAIMER'));
  assert.ok(text.includes(BOUNDARY_SHORT));
  const disclaimerIdx = text.indexOf('EDUCATIONAL PLANNING DISCLAIMER');
  const questionsIdx = text.indexOf('QUESTIONS FOR THE ONCOLOGY TEAM');
  assert.ok(disclaimerIdx > questionsIdx, 'disclaimer must come after questions');
});

test('handoff html: educational disclaimer appears at footer', () => {
  const html = buildShiftHandoffHtml(baseState());
  assert.ok(html.includes('handoff-footer'));
  assert.ok(html.includes('Educational planning disclaimer'));
  assert.ok(html.includes(escapeHtml(BOUNDARY_SHORT)));
});

test('handoff text: fever threshold is stated', () => {
  const text = buildShiftHandoffText(baseState());
  assert.ok(text.includes('100.4 F'));
  assert.ok(text.includes('38.0 C'));
});

// ---------- Demo data stamp ----------

test('handoff model: demo data stamp appears only in demo mode', () => {
  const demo = buildShiftHandoffModel(baseState({ demoData: true }));
  assert.equal(demo.demoDataStamp, DEMO_DATA_STAMP);
  const custom = buildShiftHandoffModel(baseState({ demoData: false }));
  assert.equal(custom.demoDataStamp, null);
});

test('handoff text: demo stamp appears only in demo mode', () => {
  const demoText = buildShiftHandoffText(baseState({ demoData: true }));
  assert.ok(demoText.includes(DEMO_DATA_STAMP));
  const customText = buildShiftHandoffText(baseState({ demoData: false }));
  assert.ok(!customText.includes(DEMO_DATA_STAMP));
});

// ---------- Determinism ----------

test('handoff model: deterministic for identical input', () => {
  const a = buildShiftHandoffModel(baseState());
  const b = buildShiftHandoffModel(baseState());
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('handoff text: deterministic for identical input', () => {
  const a = buildShiftHandoffText(baseState());
  const b = buildShiftHandoffText(baseState());
  assert.equal(a, b);
});

test('handoff html: deterministic for identical input', () => {
  const a = buildShiftHandoffHtml(baseState());
  const b = buildShiftHandoffHtml(baseState());
  assert.equal(a, b);
});

// ---------- Empty state handling ----------

test('handoff model: handles empty state without throwing', () => {
  assert.doesNotThrow(() => buildShiftHandoffModel({}));
  assert.doesNotThrow(() => buildShiftHandoffText({}));
  assert.doesNotThrow(() => buildShiftHandoffHtml({}));
});

test('handoff model: empty state produces valid structure', () => {
  const model = buildShiftHandoffModel({});
  assert.ok(model.title);
  assert.ok(model.safety);
  assert.ok(model.regimen);
  assert.ok(model.tempLog);
  assert.ok(model.mlNote);
  assert.ok(model.boundary);
});

// ---------- Abstract word count <= 300 ----------

test('abstract word count stays within the 300-word limit', () => {
  const content = readFileSync(join(ROOT, 'DEVPOST_SUBMISSION_PACK.md'), 'utf8');
  // The abstract section runs from its heading to the next ## heading.
  const match = content.match(
    /## Project Description Abstract \(limit 300 words\)\n\n([\s\S]*?)\n## /
  );
  assert.ok(match, 'abstract section not found');
  const words = match[1].trim().split(/\s+/).filter((w) => w.length > 0);
  assert.ok(words.length <= 300, 'abstract is ' + words.length + ' words, exceeds 300');
  assert.equal(words.length, 297, 'abstract is exactly 297 words');
  // v18 F3: the word-count annotation lives OUTSIDE the abstract section
  // (above the abstract heading), so copy-pasting the entire abstract section
  // is strictly 297 words with no accidental over-limit paste.
  assert.ok(!match[1].includes('Word count verified'), 'annotation must not sit inside the abstract section');
  const annotationIdx = content.indexOf('(Word count verified by whitespace tokenization: 297 words');
  const abstractHeadingIdx = content.indexOf('## Project Description Abstract');
  assert.ok(annotationIdx !== -1, 'word-count annotation missing');
  assert.ok(annotationIdx < abstractHeadingIdx, 'annotation must sit above the abstract heading');
});

// ---------- Handoff title and constants ----------

test('handoff title is exact', () => {
  assert.equal(HANDOFF_TITLE, 'OncoWarmth Shift Handoff Card');
});

test('handoff questions include fever threshold question', () => {
  assert.ok(HANDOFF_QUESTIONS.some((q) => q.includes('100.4 F')));
});

test('handoff write-in lines cover clinic, pharmacist, and shift notes', () => {
  assert.ok(HANDOFF_WRITE_IN_LINES.includes('Clinic phone'));
  assert.ok(HANDOFF_WRITE_IN_LINES.includes('Pharmacist'));
  assert.ok(HANDOFF_WRITE_IN_LINES.includes('Caregiver shift notes'));
});

// ---------- HTML structure ----------

test('handoff html: contains safety banner with correct tier class', () => {
  const redFlags = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  const html = buildShiftHandoffHtml(baseState({ redFlags }));
  assert.ok(html.includes('handoff-safety-911'));
});

test('handoff html: clear state uses clear tier class', () => {
  const html = buildShiftHandoffHtml(baseState());
  assert.ok(html.includes('handoff-safety-clear'));
});

test('handoff html: monitor state uses monitor tier class', () => {
  const redFlags = evaluateRedFlags({ tempF: null });
  const html = buildShiftHandoffHtml(baseState({ redFlags }));
  assert.ok(html.includes('handoff-safety-monitor'));
});

test('handoff html: urgent banner uses role=alert', () => {
  const redFlags = evaluateRedFlags({ tempF: 100.6 });
  const html = buildShiftHandoffHtml(baseState({ redFlags }));
  assert.ok(html.includes('role="alert"'));
});

test('handoff html: non-urgent banner uses role=status', () => {
  const html = buildShiftHandoffHtml(baseState());
  assert.ok(html.includes('role="status"'));
});

// ---------- Logged urgent across full log (not just 24h) ----------

test('handoff model: counts urgent entries across the full log, not just 24h', () => {
  const log = [
    {
      timestamp: '2020-01-01T00:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: TRIAGE_BANNER
    },
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 98.6,
      symptom: 'None',
      note: '',
      triage: false
    }
  ];
  const model = buildShiftHandoffModel(baseState({ logEntries: log }));
  assert.equal(model.allLoggedUrgentCount, 1);
});

test('handoff text: historical urgent entries are listed for reference without a current call instruction', () => {
  const log = [
    {
      timestamp: '2020-01-01T00:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: TRIAGE_BANNER
    }
  ];
  const text = buildShiftHandoffText(baseState({ logEntries: log }));
  assert.ok(text.includes('1 historical (older than 24h) urgent entry'));
  assert.ok(text.includes('no current call instruction'));
});

// ---------- P1 F-3: one-page print fit under heavy shift load ----------

function heavyShiftEntries(count, noteLen) {
  const note = 'x'.repeat(noteLen);
  const entries = [];
  for (let i = 0; i < count; i++) {
    entries.push({
      timestamp: new Date(NOW - (count - i) * 30 * 60 * 1000).toISOString(),
      tempF: 98.6 + (i % 3) * 0.4,
      tempC: 37 + (i % 3) * 0.2,
      symptom: i === 4 ? 'Chest pain or pressure' : 'None',
      note: i % 2 === 0 ? note : '',
      triage: i === 4,
      hypothermia: false,
      banner: i === 4 ? EMERGENCY_BANNER : null,
      provenance: 'user'
    });
  }
  return entries;
}

test('F-3: capPrintLogEntries keeps the most recent rows and counts omitted older checks', () => {
  const entries = heavyShiftEntries(12, 0);
  const capped = capPrintLogEntries(entries, NOW);
  assert.equal(capped.shown.length, PRINT_MAX_LOG_ROWS);
  assert.equal(capped.omittedCount, 12 - PRINT_MAX_LOG_ROWS);
  // The kept rows are the most recent ones (latest timestamps).
  const keptTimes = capped.shown.map((e) => Date.parse(e.timestamp));
  const allTimes = entries.map((e) => Date.parse(e.timestamp)).sort((a, b) => a - b);
  const newestKept = Math.max(...keptTimes);
  assert.equal(newestKept, allTimes[allTimes.length - 1]);
});

test('F-3: capPrintLogEntries leaves a short log untouched', () => {
  const entries = heavyShiftEntries(3, 0);
  const capped = capPrintLogEntries(entries, NOW);
  assert.equal(capped.shown.length, 3);
  assert.equal(capped.omittedCount, 0);
});

test('F-3: truncatePrintNote clamps a 140-char note with a visible ellipsis', () => {
  const long = 'y'.repeat(140);
  const truncated = truncatePrintNote(long);
  assert.ok(truncated.length <= PRINT_MAX_NOTE_CHARS + 3);
  assert.ok(truncated.endsWith('...'));
  assert.equal(truncatePrintNote('short'), 'short');
  assert.equal(truncatePrintNote(''), '');
  assert.equal(truncatePrintNote(null), '');
});

test('F-3: compact handoffTemperatureLog caps rows, truncates notes, and reports omittedCount', () => {
  const log = heavyShiftEntries(12, 140);
  const full = handoffTemperatureLog({ logEntries: log, now: NOW });
  assert.equal(full.entries.length, 12);
  assert.equal(full.omittedCount, 0);
  const compact = handoffTemperatureLog({ logEntries: log, now: NOW, compact: true });
  assert.equal(compact.entries.length, PRINT_MAX_LOG_ROWS);
  assert.equal(compact.omittedCount, 12 - PRINT_MAX_LOG_ROWS);
  // Notes are truncated in compact mode.
  const withNote = compact.entries.find((e) => e.note.length > 0);
  assert.ok(withNote.note.length <= PRINT_MAX_NOTE_CHARS + 3);
});

test('F-3: compact Shift Handoff Card HTML shows a truthful omitted-checks indicator', () => {
  const log = heavyShiftEntries(12, 140);
  const html = buildShiftHandoffHtml(baseState({ logEntries: log, printCompact: true }));
  assert.ok(html.includes('earlier'));
  assert.ok(html.includes('in the CSV/JSON export'));
  assert.ok(html.includes(String(12 - PRINT_MAX_LOG_ROWS)));
});

test('F-3: non-compact Shift Handoff Card HTML (live preview) keeps every row and no indicator', () => {
  const log = heavyShiftEntries(12, 140);
  const html = buildShiftHandoffHtml(baseState({ logEntries: log }));
  assert.ok(!html.includes('in the CSV/JSON export'));
  // All 12 rows render in the full preview.
  const rowCount = (html.match(/<tr/g) || []).length;
  assert.ok(rowCount >= 12, 'expected all rows in the full preview, got ' + rowCount);
});

test('F-3: compact Clinic Handoff Summary caps rows and shows the indicator', () => {
  const log = heavyShiftEntries(12, 140);
  const html = buildHandoffHtml({ ...baseState({ logEntries: log }), printCompact: true });
  assert.ok(html.includes('in the CSV/JSON export'));
  const full = buildHandoffHtml(baseState({ logEntries: log }));
  assert.ok(!full.includes('in the CSV/JSON export'));
});

test('F-3: safety banner still reflects the FULL log in compact mode (latest urgent check kept)', () => {
  const log = heavyShiftEntries(12, 140);
  // The chest-pain 911 entry is at index 4 (older than the newest 8), so a
  // naive cap could drop it; the safety banner must still surface it via the
  // resolver, and the indicator must disclose the omission.
  const model = buildShiftHandoffModel(baseState({ logEntries: log, printCompact: true }));
  assert.equal(model.safety.urgent, true);
  assert.equal(model.safety.tier, '911');
  assert.ok(model.tempLog.omittedCount > 0);
});

// ---------- P2 F-6: future-dated entries handled consistently ----------

test('F-6: handoff 24h table includes a future-dated entry clamped to now', () => {
  const future = new Date(NOW + 30 * 60 * 1000).toISOString();
  const log = [
    { timestamp: future, tempF: 101.2, symptom: 'Chills', note: '', triage: true, banner: TRIAGE_BANNER }
  ];
  const result = handoffTemperatureLog({ logEntries: log, now: NOW });
  assert.equal(result.entries.length, 1, 'future-dated entry is included, not dropped');
  assert.equal(result.entries[0].status, 'active');
});
