// Behavioral clinical-safety tests for the v7 audit findings. These exercise
// the pure engine functions end to end (parse, evaluate, derive, export) so
// the guarantees hold by construction, not by string matching.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTemperature } from '../src/engine/temperature.js';
import {
  evaluateRedFlags,
  deriveUrgentState,
  EMERGENCY_BANNER,
  TRIAGE_BANNER,
  GUIDANCE_911,
  GUIDANCE_FEVER,
  GUIDANCE_NO_FLAGS,
  GUIDANCE_TEMP_MISSING,
  GUIDANCE_TEMP_INVALID,
  UNREAD_NOTES_NOTICE
} from '../src/engine/neutropenia.js';
import {
  scenarioRiskText,
  formatProbability,
  ML_HIDDEN_NOTICE,
  ML_TEMP_MISSING_NOTICE
} from '../src/engine/ml-triage.js';
import { computeThermalRisk, coldSensitivity, MODERATE_FLOOR } from '../src/engine/thermal-risk.js';
import {
  buildCsv,
  buildJsonReport,
  buildHandoffHtml,
  entryAssessment,
  entryHasUnreadNote,
  DEMO_DATA_STAMP
} from '../src/engine/export.js';

// ---------- P0-2: blank temperature is null, never 98.6 F ----------

test('P0-2: a blank temperature parses to null and fever is not assessed', () => {
  const parsed = parseTemperature('', 'F');
  assert.equal(parsed.status, 'empty');
  assert.equal(parsed.tempF, null);
  const flags = evaluateRedFlags({ tempF: parsed.tempF, tempC: parsed.tempC });
  assert.equal(flags.urgent, false);
  assert.equal(flags.tempF, null);
  assert.equal(flags.tempAssessed, false);
  assert.equal(flags.guidance, GUIDANCE_TEMP_MISSING);
  assert.notEqual(flags.tempF, 98.6);
});

test('P0-2: the ML estimate is hidden when the temperature is null', () => {
  const info = scenarioRiskText({ probability: 0.5, urgent: false, tempAssessed: false });
  assert.equal(info.hidden, true);
  assert.equal(info.text, ML_TEMP_MISSING_NOTICE);
});

test('P0-2: a blank temperature exports as null in JSON', () => {
  const report = JSON.parse(
    buildJsonReport({
      generatedAt: '2027-01-04T12:00:00.000Z',
      neutropenia: { notice: 'n', exposureIndex: { index: 1 }, redFlags: evaluateRedFlags({ tempF: null }) },
      logEntries: [{ timestamp: '2027-01-04T09:00:00.000Z', tempF: null, symptom: 'None', note: '', triage: false }]
    })
  );
  assert.equal(report.caregiverLog[0].tempF, null);
  assert.equal(report.neutropenia.redFlags.tempF, null);
});

// ---------- P0-3: unit guard and Celsius hint ----------

test('P0-3: 38.9 entered in F is invalid and offers the Celsius hint', () => {
  const parsed = parseTemperature('38.9', 'F');
  assert.equal(parsed.status, 'invalid');
  assert.equal(parsed.hint, 'Did you mean 38.9 C (102.0 F)?');
  const flags = evaluateRedFlags({ tempF: parsed.tempF, tempInvalid: true });
  assert.equal(flags.urgent, false);
  assert.equal(flags.guidance, GUIDANCE_TEMP_INVALID);
  assert.ok(!flags.guidance.includes('does not rule out'));
  assert.ok(!flags.guidance.toLowerCase().includes('no urgent red flags'));
});

test('P0-3: 38.9 entered in C is valid and raises the urgent fever banner', () => {
  const parsed = parseTemperature('38.9', 'C');
  assert.equal(parsed.status, 'valid');
  const flags = evaluateRedFlags({ tempF: parsed.tempF, tempC: parsed.tempC });
  assert.equal(flags.urgent, true);
  assert.deepEqual(flags.reasons, ['fever']);
  assert.equal(flags.banner, TRIAGE_BANNER);
  assert.equal(flags.guidance, GUIDANCE_FEVER);
});

test('P0-3: Fahrenheit and Celsius inputs agree at the fever threshold', () => {
  const f = evaluateRedFlags({ tempF: parseTemperature('100.4', 'F').tempF });
  const c = evaluateRedFlags({ tempC: parseTemperature('38', 'C').tempC });
  assert.equal(f.urgent, true);
  assert.equal(c.urgent, true);
  const belowF = evaluateRedFlags({ tempF: parseTemperature('100.3', 'F').tempF });
  const belowC = evaluateRedFlags({ tempC: parseTemperature('37.9', 'C').tempC });
  assert.equal(belowF.urgent, false);
  assert.equal(belowC.urgent, false);
});

// ---------- P0-1/P0-7: bleeding and chest pain are 911 emergencies ----------

test('P0-7: bleeding alone means call 911 first, then the oncology team', () => {
  const flags = evaluateRedFlags({ tempF: 98.6, bleeding: true });
  assert.equal(flags.urgent, true);
  assert.equal(flags.banner, EMERGENCY_BANNER);
  assert.equal(flags.guidance, GUIDANCE_911);
  assert.deepEqual(flags.reasonLabels, ['Bleeding that will not stop, or black or bloody stool']);
});

test('P0-7: chest pain alone means call 911 first, then the oncology team', () => {
  const flags = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  assert.equal(flags.urgent, true);
  assert.equal(flags.banner, EMERGENCY_BANNER);
  assert.equal(flags.guidance, GUIDANCE_911);
  assert.deepEqual(flags.reasonLabels, ['Chest pain or pressure']);
});

test('P0-7: fever guidance warns against fever reducers before calling', () => {
  const flags = evaluateRedFlags({ tempF: 100.4 });
  assert.equal(flags.guidance, GUIDANCE_FEVER);
  assert.ok(flags.guidance.includes('Do not take acetaminophen, ibuprofen or aspirin'));
});

test('P0-7: no flags with a valid temperature still does not rule out infection', () => {
  const flags = evaluateRedFlags({ tempF: 98.6 });
  assert.equal(flags.guidance, GUIDANCE_NO_FLAGS);
  assert.ok(flags.guidance.includes('Steroids and fever reducers can hide a fever'));
});

// ---------- P0-1: unread notes are never assessed ----------

test('P0-1: the Other symptom and any note export as not assessed, never none', () => {
  assert.equal(UNREAD_NOTES_NOTICE, 'This app does not read notes. If you are worried, call your care team.');
  assert.equal(entryHasUnreadNote({ symptom: 'Other', note: '' }), true);
  assert.equal(entryHasUnreadNote({ symptom: 'None', note: 'felt warm' }), true);
  assert.equal(entryAssessment({ symptom: 'Other', note: '', triage: false }), 'not assessed');
  assert.equal(entryAssessment({ symptom: 'None', note: 'felt warm', triage: false }), 'not assessed');
  assert.equal(entryAssessment({ symptom: 'None', note: '', triage: false }), 'none');

  const csv = buildCsv([
    { timestamp: 't1', tempF: 98.6, symptom: 'Other', note: '', triage: false },
    { timestamp: 't2', tempF: 98.6, symptom: 'None', note: '', triage: false }
  ]);
  const rows = csv.trim().split('\n').slice(3);
  // Columns: timestamp, temp, symptom, note, triage_flag, note_assessment, provenance
  assert.ok(rows[0].includes(',none,not assessed,'));
  assert.ok(rows[1].endsWith(',none,none,unknown'));
});

// ---------- P0-5: 24-hour logged emergency persistence ----------

test('P0-5: a logged 102.5 F followed by 98.6 F stays urgent until acknowledged', () => {
  const log = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 102.5, symptom: 'Chills', note: '', triage: true },
    { timestamp: '2027-01-04T10:00:00.000Z', tempF: 98.6, symptom: 'None', note: '', triage: false }
  ];
  const now = Date.parse('2027-01-04T12:00:00.000Z');

  // Adding the normal reading does not hide the emergency.
  const afterNormal = deriveUrgentState({ currentUrgent: false, logEntries: log }, now);
  assert.equal(afterNormal.urgent, true);
  assert.equal(afterNormal.logUrgent, true);

  // Reloading (same persisted log, same acknowledgment state) keeps it.
  const afterReload = deriveUrgentState({ currentUrgent: false, logEntries: log }, now);
  assert.equal(afterReload.urgent, true);

  // Only the explicit acknowledgment clears it.
  const acked = deriveUrgentState(
    { currentUrgent: false, logEntries: log, acknowledgedAt: '2027-01-04T11:00:00.000Z' },
    now
  );
  assert.equal(acked.urgent, false);

  // And it expires on its own after 24 hours.
  const expired = deriveUrgentState(
    { currentUrgent: false, logEntries: log },
    Date.parse('2027-01-05T09:00:00.001Z')
  );
  assert.equal(expired.urgent, false);
});

// ---------- P0-4: exports never contradict the log ----------

function exportState(overrides = {}) {
  return Object.assign(
    {
      generatedAt: '2027-01-04T12:00:00.000Z',
      demoData: false,
      preset: null,
      thermalRisk: computeThermalRisk({
        tempF: 40,
        windMph: 5,
        cycleDay: 10,
        cycleCount: 2,
        exposureMinutes: 30,
        regimen: 'other',
        contacts: {}
      }),
      neutropenia: {
        notice: 'illustrative',
        exposureIndex: { index: 10 },
        redFlags: evaluateRedFlags({ tempF: 98.6 })
      },
      mlDemo: null,
      logEntries: []
    },
    overrides
  );
}

test('P0-4: the handoff prints the URGENT box at the top when the log holds an emergency', () => {
  const state = exportState({
    logEntries: [
      { timestamp: '2027-01-04T09:00:00.000Z', tempF: 102.5, symptom: 'Chills', note: '', triage: true, banner: TRIAGE_BANNER }
    ]
  });
  const html = buildHandoffHtml(state);
  const urgentIdx = html.indexOf('URGENT logged red flags');
  assert.ok(urgentIdx !== -1);
  assert.ok(urgentIdx < html.indexOf('<h2>Scenario</h2>'), 'urgent box must be at the top');
  assert.ok(html.includes('102.5 F'));
  assert.ok(html.includes('Chills'));
  assert.ok(!html.includes('No urgent red flags'));
});

test('P0-4: the JSON report carries the same urgent summary', () => {
  const state = exportState({
    logEntries: [
      { timestamp: '2027-01-04T09:00:00.000Z', tempF: 102.5, symptom: 'Chills', note: '', triage: true }
    ]
  });
  const report = JSON.parse(buildJsonReport(state));
  assert.equal(report.triageSummary.loggedUrgentCount, 1);
  assert.equal(report.triageSummary.anyUrgent, true);
  assert.equal(report.triageSummary.loggedUrgent[0].tempF, 102.5);
});

test('P0-4: the CSV carries a triage summary line', () => {
  const csv = buildCsv([
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 102.5, symptom: 'Chills', note: '', triage: true }
  ]);
  const summaryLine = csv.split('\n')[1];
  assert.ok(summaryLine.includes('Triage summary: 1 urgent log entry'));
  assert.ok(summaryLine.includes('102.5 F'));
});

test('P0-4: no urgent text appears only when inputs, log, and temperature are all clear', () => {
  const clear = buildHandoffHtml(exportState());
  assert.ok(clear.includes('No urgent red flags'));

  const noTemp = buildHandoffHtml(
    exportState({ neutropenia: { notice: 'n', exposureIndex: { index: 1 }, redFlags: evaluateRedFlags({ tempF: null }) } })
  );
  assert.ok(!noTemp.includes('No urgent red flags'));

  const invalidTemp = buildHandoffHtml(
    exportState({
      neutropenia: { notice: 'n', exposureIndex: { index: 1 }, redFlags: evaluateRedFlags({ tempF: null, tempInvalid: true }) }
    })
  );
  assert.ok(!invalidTemp.includes('No urgent red flags'));
});

// ---------- P0-6: the ML score never contradicts the triage banner ----------

test('P0-6: the numeric ML score is hidden whenever red flags are active', () => {
  const info = scenarioRiskText({ probability: 0.03, urgent: true, tempAssessed: true });
  assert.equal(info.hidden, true);
  assert.equal(info.text, ML_HIDDEN_NOTICE);
  assert.equal(info.text, 'Model output hidden: red flags always override this demo.');
});

test('P0-6: displayed probabilities cap at over 99 percent, never 100 percent', () => {
  assert.equal(formatProbability(0.999), 'over 99 percent');
  assert.equal(formatProbability(0.9999), 'over 99 percent');
  assert.equal(formatProbability(1), 'over 99 percent');
  assert.notEqual(formatProbability(0.9999), '100 percent');
});

// ---------- P1-2/P1-3: regimen gating ----------

test('P1-2: the day-3 acute curve applies to oxaliplatin but not to R-CHOP', () => {
  const ox = coldSensitivity(3, 1, 'oxaliplatin');
  const rchop = coldSensitivity(3, 1, 'other');
  assert.ok(ox > 0.6, 'oxaliplatin day 3 should be near the acute peak');
  assert.ok(rchop < 0.2, 'R-CHOP should carry only general cold comfort');
  assert.ok(ox > rchop * 3);
});

test('P1-3: oxaliplatin days 1 to 5 floor at Moderate while R-CHOP stays low in mild weather', () => {
  const base = {
    tempF: 70,
    windMph: 0,
    cycleDay: 3,
    cycleCount: 1,
    exposureMinutes: 10,
    contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: false }
  };
  const ox = computeThermalRisk({ ...base, regimen: 'oxaliplatin' });
  assert.equal(ox.floor.applied, true);
  assert.ok(ox.score >= MODERATE_FLOOR);
  assert.equal(ox.band, 'Moderate');
  const guidance = ox.actions.join(' ').toLowerCase();
  assert.ok(guidance.includes('cold drinks'));
  assert.ok(guidance.includes('perishable food'));
  assert.ok(guidance.includes('bare metal'));

  const rchop = computeThermalRisk({ ...base, regimen: 'other' });
  assert.equal(rchop.floor.applied, false);
  assert.ok(rchop.score < MODERATE_FLOOR);
  assert.equal(rchop.band, 'Low');
});

// ---------- P1-5: demo data stamp ----------

test('P1-5: untouched persona exports carry the demo stamp, custom exports do not', () => {
  const demo = JSON.parse(buildJsonReport(exportState({ demoData: true })));
  assert.equal(demo.demoDataStamp, DEMO_DATA_STAMP);
  const custom = JSON.parse(buildJsonReport(exportState({ demoData: false })));
  assert.equal(custom.demoDataStamp, null);

  const demoCsv = buildCsv([], { demoData: true });
  assert.ok(demoCsv.includes(DEMO_DATA_STAMP));
  const customCsv = buildCsv([], { demoData: false });
  assert.ok(!customCsv.includes(DEMO_DATA_STAMP));

  const demoHtml = buildHandoffHtml(exportState({ demoData: true }));
  assert.ok(demoHtml.includes(DEMO_DATA_STAMP));
  const customHtml = buildHandoffHtml(exportState({ demoData: false }));
  assert.ok(!customHtml.includes(DEMO_DATA_STAMP));
});
