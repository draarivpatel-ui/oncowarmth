import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SPARKLINE_WINDOW_MS,
  SPARKLINE_WINDOW_HOURS,
  COLD_EXPOSURE_SYMPTOMS,
  isColdExposureSymptom,
  isFeverSpike,
  buildTrendSparklineModel,
  buildTrendSparklineSummary,
  buildTrendPrintLine
} from '../src/engine/trend-sparkline.js';
import { FEVER_THRESHOLD_F } from '../src/engine/neutropenia.js';
import { DEMO_DATA_STAMP } from '../src/engine/export.js';

const NOW = Date.parse('2027-01-05T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

function entryAt(hoursAgo, tempF, symptom = 'None', triage = false) {
  return {
    timestamp: new Date(NOW - hoursAgo * HOUR_MS).toISOString(),
    tempF,
    symptom,
    note: '',
    triage
  };
}

// ---------- Constants ----------

test('sparkline window is exactly 72 hours', () => {
  assert.equal(SPARKLINE_WINDOW_HOURS, 72);
  assert.equal(SPARKLINE_WINDOW_MS, 72 * 60 * 60 * 1000);
});

test('cold exposure symptoms are the three cold-related dropdown values', () => {
  assert.deepEqual(COLD_EXPOSURE_SYMPTOMS, ['Chills', 'Numbness or tingling', 'Pain on cold contact']);
});

// ---------- Cold-exposure and fever-spike helpers ----------

test('isColdExposureSymptom flags chills, numbness, and cold-contact pain', () => {
  assert.equal(isColdExposureSymptom('Chills'), true);
  assert.equal(isColdExposureSymptom('Numbness or tingling'), true);
  assert.equal(isColdExposureSymptom('Pain on cold contact'), true);
});

test('isColdExposureSymptom returns false for non-cold symptoms', () => {
  assert.equal(isColdExposureSymptom('None'), false);
  assert.equal(isColdExposureSymptom('Shortness of breath'), false);
  assert.equal(isColdExposureSymptom('Vomiting'), false);
  assert.equal(isColdExposureSymptom('Other'), false);
  assert.equal(isColdExposureSymptom(''), false);
  assert.equal(isColdExposureSymptom(null), false);
  assert.equal(isColdExposureSymptom(undefined), false);
});

test('isFeverSpike detects temperatures at or above 100.4 F', () => {
  assert.equal(isFeverSpike(100.4), true);
  assert.equal(isFeverSpike(100.5), true);
  assert.equal(isFeverSpike(102.0), true);
  assert.equal(isFeverSpike(100.3), false);
  assert.equal(isFeverSpike(98.6), false);
  assert.equal(isFeverSpike(null), false);
  assert.equal(isFeverSpike(undefined), false);
  assert.equal(isFeverSpike(NaN), false);
});

// ---------- Empty state ----------

test('empty log produces an empty model with hasPoints false', () => {
  const model = buildTrendSparklineModel({ logEntries: [], now: NOW });
  assert.equal(model.hasPoints, false);
  assert.equal(model.pointCount, 0);
  assert.equal(model.hasTemps, false);
  assert.deepEqual(model.points, []);
});

test('null and undefined logEntries produce an empty model', () => {
  assert.equal(buildTrendSparklineModel({ logEntries: null, now: NOW }).hasPoints, false);
  assert.equal(buildTrendSparklineModel({ logEntries: undefined, now: NOW }).hasPoints, false);
  assert.equal(buildTrendSparklineModel({ now: NOW }).hasPoints, false);
});

test('empty summary text explains the empty state', () => {
  const model = buildTrendSparklineModel({ logEntries: [], now: NOW });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('No symptom or temperature entries'));
  assert.ok(summary.includes('72'));
});

test('empty print line is compact and honest', () => {
  const model = buildTrendSparklineModel({ logEntries: [], now: NOW });
  const line = buildTrendPrintLine(model);
  assert.ok(line.includes('no entries'));
  assert.ok(line.includes('72'));
});

// ---------- 72-hour window filtering ----------

test('entries older than 72 hours are excluded', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(73, 98.6),
      entryAt(72, 98.6),
      entryAt(1, 99.0)
    ],
    now: NOW
  });
  assert.equal(model.pointCount, 2);
});

test('entries exactly at the 72-hour boundary are included', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(72, 98.6)],
    now: NOW
  });
  assert.equal(model.pointCount, 1);
});

test('F-6: future-dated entries are clamped to now and included, matching the resolver and trajectory', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      {
        timestamp: new Date(NOW + HOUR_MS).toISOString(),
        tempF: 98.6,
        symptom: 'None',
        triage: false
      }
    ],
    now: NOW
  });
  // A clock-skew future entry is no longer dropped: it counts as now so every
  // surface (resolver, handoff, sparkline, trajectory) agrees it is present.
  assert.equal(model.pointCount, 1);
  assert.equal(model.points[0].timeMs, NOW, 'future timestamp is clamped to now');
  assert.equal(model.points[0].hoursAgo, 0);
});

test('entries with invalid timestamps are excluded', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      { timestamp: 'not-a-date', tempF: 98.6, symptom: 'None', triage: false },
      { timestamp: null, tempF: 98.6, symptom: 'None', triage: false },
      entryAt(1, 99.0)
    ],
    now: NOW
  });
  assert.equal(model.pointCount, 1);
});

test('null entries in the log are skipped', () => {
  const model = buildTrendSparklineModel({
    logEntries: [null, undefined, entryAt(1, 99.0)],
    now: NOW
  });
  assert.equal(model.pointCount, 1);
});

// ---------- One-point sparkline ----------

test('single entry produces a one-point model', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6, 'None')],
    now: NOW
  });
  assert.equal(model.hasPoints, true);
  assert.equal(model.pointCount, 1);
  assert.equal(model.hasTemps, true);
  assert.equal(model.tempCount, 1);
  assert.equal(model.points[0].tempF, 98.6);
  assert.equal(model.points[0].hasTemp, true);
});

test('single entry without a temperature has hasTemp false', () => {
  const model = buildTrendSparklineModel({
    logEntries: [{ timestamp: new Date(NOW - HOUR_MS).toISOString(), tempF: null, symptom: 'None', triage: false }],
    now: NOW
  });
  assert.equal(model.pointCount, 1);
  assert.equal(model.hasTemps, false);
  assert.equal(model.points[0].hasTemp, false);
  assert.equal(model.points[0].tempF, null);
});

// ---------- Multi-point sparkline ----------

test('multiple entries are sorted oldest to newest', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(1, 99.0),
      entryAt(5, 98.0),
      entryAt(3, 98.5)
    ],
    now: NOW
  });
  assert.equal(model.pointCount, 3);
  assert.equal(model.points[0].tempF, 98.0);
  assert.equal(model.points[1].tempF, 98.5);
  assert.equal(model.points[2].tempF, 99.0);
});

test('multi-point model computes min, max, and latest temperatures', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(5, 97.8),
      entryAt(3, 101.2),
      entryAt(1, 99.1)
    ],
    now: NOW
  });
  assert.equal(model.minTempF, 97.8);
  assert.equal(model.maxTempF, 101.2);
  assert.equal(model.latestTempF, 99.1);
});

test('y domain always includes the 100.4 F threshold', () => {
  const belowOnly = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.0), entryAt(2, 98.5)],
    now: NOW
  });
  assert.ok(belowOnly.domainMin < FEVER_THRESHOLD_F);
  assert.ok(belowOnly.domainMax > FEVER_THRESHOLD_F);

  const aboveOnly = buildTrendSparklineModel({
    logEntries: [entryAt(1, 101.0), entryAt(2, 102.0)],
    now: NOW
  });
  assert.ok(aboveOnly.domainMin < FEVER_THRESHOLD_F);
  assert.ok(aboveOnly.domainMax > FEVER_THRESHOLD_F);
});

// ---------- Threshold crossing tests ----------

test('threshold crossings count entries at or above 100.4 F', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(5, 98.6),
      entryAt(3, 100.4),
      entryAt(1, 100.5)
    ],
    now: NOW
  });
  assert.equal(model.thresholdCrossings, 2);
});

test('zero threshold crossings when all temps are below 100.4 F', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(2, 98.6), entryAt(1, 99.9)],
    now: NOW
  });
  assert.equal(model.thresholdCrossings, 0);
});

test('fever spike flag is set on points at or above threshold', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(2, 98.6), entryAt(1, 100.4)],
    now: NOW
  });
  assert.equal(model.points[0].feverSpike, false);
  assert.equal(model.points[1].feverSpike, true);
});

test('summary text reports threshold crossings', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(2, 98.6), entryAt(1, 100.5)],
    now: NOW
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('100.4'));
  assert.ok(summary.includes('1 reading'));
});

test('print line reports threshold crossings compactly', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(2, 98.6), entryAt(1, 100.5)],
    now: NOW
  });
  const line = buildTrendPrintLine(model);
  assert.ok(line.includes('100.4'));
  assert.ok(line.includes('threshold'));
});

// ---------- Cold-exposure flag tests ----------

test('cold-exposure count tracks cold-related symptoms', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(5, 98.6, 'Chills'),
      entryAt(3, 98.6, 'Numbness or tingling'),
      entryAt(1, 98.6, 'None')
    ],
    now: NOW
  });
  assert.equal(model.coldExposureCount, 2);
  assert.equal(model.points[0].coldExposure, true);
  assert.equal(model.points[1].coldExposure, true);
  assert.equal(model.points[2].coldExposure, false);
});

test('chills count is tracked separately from general cold exposure', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(3, 98.6, 'Chills'),
      entryAt(1, 98.6, 'Pain on cold contact')
    ],
    now: NOW
  });
  assert.equal(model.chillsCount, 1);
  assert.equal(model.coldExposureCount, 2);
});

test('summary text reports cold-exposure flags', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6, 'Chills')],
    now: NOW
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('cold-exposure'));
});

// ---------- Urgent entry tracking ----------

test('urgent count tracks triage-flagged entries', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(3, 98.6, 'None', false),
      entryAt(1, 102.0, 'Chills', true)
    ],
    now: NOW
  });
  assert.equal(model.urgentCount, 1);
  assert.equal(model.points[1].triage, true);
  assert.equal(model.points[1].flagged, true);
});

// ---------- Demo data stamp ----------

test('demo data stamp is carried when demoData is true', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6)],
    now: NOW,
    demoData: true
  });
  assert.equal(model.demoData, true);
  assert.equal(model.demoDataStamp, DEMO_DATA_STAMP);
});

test('demo data stamp is null when demoData is false', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6)],
    now: NOW,
    demoData: false
  });
  assert.equal(model.demoData, false);
  assert.equal(model.demoDataStamp, null);
});

test('summary includes the demo stamp when demo data is active', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6)],
    now: NOW,
    demoData: true
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes(DEMO_DATA_STAMP));
});

test('print line includes the demo stamp when demo data is active', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6)],
    now: NOW,
    demoData: true
  });
  const line = buildTrendPrintLine(model);
  assert.ok(line.includes(DEMO_DATA_STAMP));
});

// ---------- Summary text ----------

test('summary text includes entry count and temperature range', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(3, 97.8), entryAt(1, 99.2)],
    now: NOW
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('2 log entries'));
  assert.ok(summary.includes('97.8'));
  assert.ok(summary.includes('99.2'));
  assert.ok(summary.includes('100.4'));
});

test('summary text includes the educational boundary', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6)],
    now: NOW
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('Not a medical device'));
  assert.ok(summary.includes('oncology care team'));
});

test('summary handles entries with no recorded temperature', () => {
  const model = buildTrendSparklineModel({
    logEntries: [{ timestamp: new Date(NOW - HOUR_MS).toISOString(), tempF: null, symptom: 'None', triage: false }],
    now: NOW
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('No oral temperature'));
});

test('summary uses singular form for one entry', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6)],
    now: NOW
  });
  const summary = buildTrendSparklineSummary(model);
  assert.ok(summary.includes('1 log entry'));
  assert.ok(!summary.includes('1 log entries'));
});

// ---------- Print line ----------

test('print line is a single compact line', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(3, 98.0), entryAt(1, 100.5, 'Chills', true)],
    now: NOW
  });
  const line = buildTrendPrintLine(model);
  assert.ok(!line.includes('\n'));
  assert.ok(line.startsWith('72h trend:'));
  assert.ok(line.endsWith('.'));
});

test('print line includes temp range, threshold, cold-exposure, and urgent counts', () => {
  const model = buildTrendSparklineModel({
    logEntries: [
      entryAt(5, 98.0, 'None'),
      entryAt(3, 100.5, 'Chills'),
      entryAt(1, 101.0, 'None', true)
    ],
    now: NOW
  });
  const line = buildTrendPrintLine(model);
  assert.ok(line.includes('temp 98 to 101 F'));
  assert.ok(line.includes('threshold'));
  assert.ok(line.includes('cold-exposure'));
  assert.ok(line.includes('urgent'));
});

// ---------- Determinism ----------

test('model building is deterministic for identical input', () => {
  const config = {
    logEntries: [entryAt(5, 98.0), entryAt(3, 100.5, 'Chills'), entryAt(1, 99.0)],
    now: NOW,
    demoData: true
  };
  const a = buildTrendSparklineModel(config);
  const b = buildTrendSparklineModel(config);
  assert.deepEqual(a, b);
});

test('summary text is deterministic', () => {
  const config = {
    logEntries: [entryAt(5, 98.0), entryAt(1, 100.5, 'Chills')],
    now: NOW,
    demoData: false
  };
  const model = buildTrendSparklineModel(config);
  assert.equal(buildTrendSparklineSummary(model), buildTrendSparklineSummary(model));
  assert.equal(buildTrendPrintLine(model), buildTrendPrintLine(model));
});

// ---------- No em/en dashes in output ----------

test('summary and print line contain no em or en dashes', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(3, 98.0), entryAt(1, 100.5, 'Chills', true)],
    now: NOW,
    demoData: true
  });
  const summary = buildTrendSparklineSummary(model);
  const line = buildTrendPrintLine(model);
  assert.ok(!summary.includes('\u2014') && !summary.includes('\u2013'));
  assert.ok(!line.includes('\u2014') && !line.includes('\u2013'));
});

// ---------- hoursAgo calculation ----------

test('hoursAgo is computed correctly for each point', () => {
  const model = buildTrendSparklineModel({
    logEntries: [entryAt(1, 98.6), entryAt(24, 99.0), entryAt(48, 97.5)],
    now: NOW
  });
  // Sorted oldest to newest: 48h, 24h, 1h ago
  assert.equal(model.points[0].hoursAgo, 48);
  assert.equal(model.points[1].hoursAgo, 24);
  assert.equal(model.points[2].hoursAgo, 1);
});
