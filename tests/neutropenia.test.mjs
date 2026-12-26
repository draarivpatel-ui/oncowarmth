import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANC_NOTICE,
  ANC_BASELINE,
  ANC_NADIR,
  ancNadirDay,
  ancTrajectory,
  buildAncTimeline,
  cycleLengthValue,
  MASK_TIERS,
  maskTierInfo,
  respiratoryExposureIndex,
  FEVER_THRESHOLD_F,
  FEVER_THRESHOLD_C,
  TRIAGE_BANNER,
  EMERGENCY_BANNER,
  GUIDANCE_911,
  GUIDANCE_FEVER,
  GUIDANCE_ONCOLOGY,
  GUIDANCE_NO_FLAGS,
  GUIDANCE_TEMP_MISSING,
  GUIDANCE_TEMP_INVALID,
  UNREAD_NOTES_NOTICE,
  RED_FLAG_DEFS,
  EMERGENCY_911_FLAGS,
  evaluateRedFlags,
  URGENT_WINDOW_MS,
  recentUrgentEntries,
  deriveUrgentState
} from '../src/engine/neutropenia.js';
import { coldSensitivity } from '../src/engine/thermal-risk.js';

// ---------- ANC trajectory ----------

test('ANC notice labels the trajectory as illustrative, not a lab measurement', () => {
  assert.ok(ANC_NOTICE.toLowerCase().includes('illustrative'));
  assert.ok(ANC_NOTICE.toLowerCase().includes('not a lab measurement'));
});

for (const length of [14, 21]) {
  test('nadir day for a ' + length + '-day cycle falls within day 7..14', () => {
    const d = ancNadirDay(length);
    assert.ok(d >= 7 && d <= 14);
  });

  test('ANC reaches its minimum exactly on the nadir day for a ' + length + '-day cycle', () => {
    const nadirDay = ancNadirDay(length);
    let minDay = 1;
    let minVal = Infinity;
    for (let d = 1; d <= length; d++) {
      const v = ancTrajectory(d, length);
      if (v < minVal) {
        minVal = v;
        minDay = d;
      }
    }
    assert.equal(minDay, nadirDay);
    assert.equal(minVal, ANC_NADIR);
  });

  test('ANC stays within [nadir, baseline] across a ' + length + '-day cycle', () => {
    for (let d = 1; d <= length; d++) {
      const v = ancTrajectory(d, length);
      assert.ok(v >= ANC_NADIR && v <= ANC_BASELINE, 'day ' + d + ' value ' + v);
    }
  });

  test('ANC on day 1 of a ' + length + '-day cycle is near baseline', () => {
    assert.ok(ancTrajectory(1, length) > 2500);
  });

  test('ANC recovers substantially by the end of a ' + length + '-day cycle', () => {
    const nadirDay = ancNadirDay(length);
    const end = ancTrajectory(length, length);
    assert.ok(end > ancTrajectory(nadirDay, length) + 1000, 'end ' + end);
    if (length === 21) {
      assert.ok(end > 2500, 'full recovery expected by day 21, got ' + end);
    }
  });

  test('ANC decreases monotonically from day 1 to the nadir of a ' + length + '-day cycle', () => {
    const nadirDay = ancNadirDay(length);
    for (let d = 1; d < nadirDay; d++) {
      assert.ok(ancTrajectory(d + 1, length) < ancTrajectory(d, length));
    }
  });

  test('ANC increases monotonically from the nadir to the end of a ' + length + '-day cycle', () => {
    const nadirDay = ancNadirDay(length);
    for (let d = nadirDay; d < length; d++) {
      assert.ok(ancTrajectory(d + 1, length) > ancTrajectory(d, length));
    }
  });
}

test('ancTrajectory is deterministic', () => {
  assert.equal(ancTrajectory(7, 21), ancTrajectory(7, 21));
});

test('ancTrajectory respects custom baseline and nadir options', () => {
  const v = ancTrajectory(ancNadirDay(21), 21, { baseline: 4000, nadir: 800 });
  assert.equal(v, 800);
  assert.ok(ancTrajectory(1, 21, { baseline: 4000, nadir: 800 }) > 3500);
});

test('ancTrajectory clamps days outside the cycle', () => {
  assert.equal(ancTrajectory(0, 21), ancTrajectory(1, 21));
  assert.equal(ancTrajectory(99, 21), ancTrajectory(21, 21));
});

test('ancTrajectory treats unsupported lengths as 21-day cycles', () => {
  assert.equal(ancTrajectory(5, 10), ancTrajectory(5, 21));
  assert.equal(ancTrajectory(5, 30), ancTrajectory(5, 21));
});

// ---------- 7-day (weekly) cycles ----------

test('cycleLengthValue supports 7, 14, and 21 and falls back to 21', () => {
  assert.equal(cycleLengthValue(7), 7);
  assert.equal(cycleLengthValue(14), 14);
  assert.equal(cycleLengthValue(21), 21);
  assert.equal(cycleLengthValue(10), 21);
  assert.equal(cycleLengthValue(undefined), 21);
});

test('nadir day for a 7-day weekly cycle falls inside the cycle', () => {
  const d = ancNadirDay(7);
  assert.ok(d >= 1 && d <= 7);
});

test('buildAncTimeline returns 7 entries for a 7-day cycle', () => {
  const timeline = buildAncTimeline(7, { cycleCount: 8 });
  assert.equal(timeline.length, 7);
  for (let d = 1; d <= 7; d++) {
    assert.equal(timeline[d - 1].day, d);
  }
});

test('ANC reaches its minimum on the nadir day of a 7-day cycle', () => {
  const nadirDay = ancNadirDay(7);
  let minDay = 1;
  let minVal = Infinity;
  for (let d = 1; d <= 7; d++) {
    const v = ancTrajectory(d, 7);
    if (v < minVal) {
      minVal = v;
      minDay = d;
    }
  }
  assert.equal(minDay, nadirDay);
  assert.equal(minVal, ANC_NADIR);
});

// ---------- ANC timeline ----------

for (const length of [14, 21]) {
  test('buildAncTimeline returns ' + length + ' entries for a ' + length + '-day cycle', () => {
    const timeline = buildAncTimeline(length);
    assert.equal(timeline.length, length);
    for (let d = 1; d <= length; d++) {
      assert.equal(timeline[d - 1].day, d);
    }
  });
}

test('buildAncTimeline pairs ANC with cold sensitivity', () => {
  const timeline = buildAncTimeline(21, { cycleCount: 4 });
  for (const entry of timeline) {
    assert.ok(Number.isFinite(entry.anc));
    assert.ok(Math.abs(entry.sensitivity - coldSensitivity(entry.day, 4)) < 0.011);
  }
});

test('buildAncTimeline sensitivity rises with cycle count', () => {
  const low = buildAncTimeline(14, { cycleCount: 1 });
  const high = buildAncTimeline(14, { cycleCount: 8 });
  for (let i = 0; i < low.length; i++) {
    assert.ok(high[i].sensitivity >= low[i].sensitivity);
  }
});

test('buildAncTimeline is deterministic', () => {
  assert.equal(JSON.stringify(buildAncTimeline(21, { cycleCount: 3 })), JSON.stringify(buildAncTimeline(21, { cycleCount: 3 })));
});

// ---------- Mask tiers ----------

test('mask tier protections are ordered none < surgical < kn95', () => {
  assert.ok(MASK_TIERS.none.protection < MASK_TIERS.surgical.protection);
  assert.ok(MASK_TIERS.surgical.protection < MASK_TIERS.kn95.protection);
});

test('maskTierInfo falls back to none for unknown tiers', () => {
  assert.equal(maskTierInfo('dragon').protection, 0);
  assert.equal(maskTierInfo(undefined).label, 'None');
});

test('mask tier labels are human readable', () => {
  assert.equal(MASK_TIERS.none.label, 'None');
  assert.equal(MASK_TIERS.surgical.label, 'Surgical');
  assert.equal(MASK_TIERS.kn95.label, 'KN95/N95');
});

// ---------- Respiratory exposure index ----------

const BASE_EXPOSURE = { crowdDensity: 0.5, ventilation: 0.5, maskTier: 'surgical', humidityPct: 40 };

test('exposure index is within [0, 100]', () => {
  for (const crowd of [0, 0.25, 0.5, 0.75, 1]) {
    for (const vent of [0, 0.5, 1]) {
      for (const mask of ['none', 'surgical', 'kn95']) {
        for (const hum of [10, 40, 70]) {
          const r = respiratoryExposureIndex({ crowdDensity: crowd, ventilation: vent, maskTier: mask, humidityPct: hum });
          assert.ok(r.index >= 0 && r.index <= 100, 'index ' + r.index);
        }
      }
    }
  }
});

test('exposure index increases with crowd density', () => {
  const low = respiratoryExposureIndex({ ...BASE_EXPOSURE, crowdDensity: 0.1 });
  const high = respiratoryExposureIndex({ ...BASE_EXPOSURE, crowdDensity: 0.9 });
  assert.ok(high.index > low.index);
});

test('exposure index decreases with better ventilation', () => {
  const poor = respiratoryExposureIndex({ ...BASE_EXPOSURE, ventilation: 0.1 });
  const good = respiratoryExposureIndex({ ...BASE_EXPOSURE, ventilation: 0.9 });
  assert.ok(good.index < poor.index);
});

test('exposure index decreases with better mask tiers', () => {
  const none = respiratoryExposureIndex({ ...BASE_EXPOSURE, maskTier: 'none' });
  const surgical = respiratoryExposureIndex({ ...BASE_EXPOSURE, maskTier: 'surgical' });
  const kn95 = respiratoryExposureIndex({ ...BASE_EXPOSURE, maskTier: 'kn95' });
  assert.ok(none.index > surgical.index);
  assert.ok(surgical.index > kn95.index);
});

test('dry air raises the exposure index below 40 percent humidity', () => {
  const dry = respiratoryExposureIndex({ ...BASE_EXPOSURE, humidityPct: 15 });
  const ok = respiratoryExposureIndex({ ...BASE_EXPOSURE, humidityPct: 40 });
  assert.ok(dry.index > ok.index);
});

test('humidity at or above 40 percent adds no dryness penalty', () => {
  const a = respiratoryExposureIndex({ ...BASE_EXPOSURE, humidityPct: 40 });
  const b = respiratoryExposureIndex({ ...BASE_EXPOSURE, humidityPct: 65 });
  assert.equal(a.index, b.index);
});

test('exposure index components sum to the index', () => {
  const r = respiratoryExposureIndex({ crowdDensity: 0.7, ventilation: 0.3, maskTier: 'none', humidityPct: 20 });
  const c = r.components;
  const sum = c.crowd + c.ventilation + c.mask + c.dryness;
  assert.ok(Math.abs(sum - r.index) < 0.25, 'sum ' + sum + ' vs index ' + r.index);
});

test('maximum exposure scenario approaches 100', () => {
  const r = respiratoryExposureIndex({ crowdDensity: 1, ventilation: 0, maskTier: 'none', humidityPct: 0 });
  assert.ok(r.index > 95);
});

test('minimum exposure scenario approaches 0', () => {
  const r = respiratoryExposureIndex({ crowdDensity: 0, ventilation: 1, maskTier: 'kn95', humidityPct: 50 });
  assert.ok(r.index < 6);
});

test('exposure index reports the mask label', () => {
  const r = respiratoryExposureIndex({ ...BASE_EXPOSURE, maskTier: 'kn95' });
  assert.equal(r.maskLabel, 'KN95/N95');
});

test('exposure index handles missing input with defaults', () => {
  const r = respiratoryExposureIndex({});
  assert.ok(r.index >= 0 && r.index <= 100);
});

test('respiratoryExposureIndex is deterministic', () => {
  const a = respiratoryExposureIndex({ crowdDensity: 0.33, ventilation: 0.66, maskTier: 'surgical', humidityPct: 33 });
  const b = respiratoryExposureIndex({ crowdDensity: 0.33, ventilation: 0.66, maskTier: 'surgical', humidityPct: 33 });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

// ---------- Red-flag evaluator ----------

test('fever threshold constants are 100.4 F and 38.0 C', () => {
  assert.equal(FEVER_THRESHOLD_F, 100.4);
  assert.equal(FEVER_THRESHOLD_C, 38.0);
});

test('triage banner text is exact', () => {
  assert.equal(TRIAGE_BANNER, 'Call Oncology Triage Line Now');
});

test('red flag definitions cover the seven standard flags', () => {
  const keys = RED_FLAG_DEFS.map((d) => d.key).sort();
  assert.deepEqual(keys, [
    'bleeding',
    'chestPain',
    'confusion',
    'fever',
    'persistentVomiting',
    'shakingChills',
    'shortnessOfBreath'
  ]);
});

test('emergency 911 flags are breathing, confusion, chest pain, and bleeding', () => {
  assert.deepEqual(EMERGENCY_911_FLAGS.slice().sort(), ['bleeding', 'chestPain', 'confusion', 'shortnessOfBreath']);
});

test('100.3 F alone does not trigger the fever flag', () => {
  const r = evaluateRedFlags({ tempF: 100.3 });
  assert.equal(r.urgent, false);
  assert.equal(r.banner, null);
});

test('100.4 F triggers the fever flag', () => {
  const r = evaluateRedFlags({ tempF: 100.4 });
  assert.equal(r.urgent, true);
  assert.deepEqual(r.reasons, ['fever']);
});

test('100.5 F triggers the fever flag', () => {
  assert.equal(evaluateRedFlags({ tempF: 100.5 }).urgent, true);
});

test('104 F triggers the fever flag', () => {
  assert.equal(evaluateRedFlags({ tempF: 104 }).urgent, true);
});

test('38.0 C triggers the fever flag via the Celsius path', () => {
  const r = evaluateRedFlags({ tempC: 38.0 });
  assert.equal(r.urgent, true);
  assert.deepEqual(r.reasons, ['fever']);
});

test('37.9 C does not trigger the fever flag', () => {
  assert.equal(evaluateRedFlags({ tempC: 37.9 }).urgent, false);
});

test('39.5 C triggers the fever flag', () => {
  assert.equal(evaluateRedFlags({ tempC: 39.5 }).urgent, true);
});

test('Celsius input is converted for display', () => {
  const r = evaluateRedFlags({ tempC: 38.0 });
  assert.ok(Math.abs(r.tempF - 100.4) < 1e-9);
});

const FLAG_BANNERS = {
  shakingChills: TRIAGE_BANNER,
  persistentVomiting: TRIAGE_BANNER,
  shortnessOfBreath: EMERGENCY_BANNER,
  confusion: EMERGENCY_BANNER,
  chestPain: EMERGENCY_BANNER,
  bleeding: EMERGENCY_BANNER
};

for (const key of Object.keys(FLAG_BANNERS)) {
  test('flag ' + key + ' alone triggers urgent escalation with the right banner', () => {
    const input = { tempF: 98.6 };
    input[key] = true;
    const r = evaluateRedFlags(input);
    assert.equal(r.urgent, true);
    assert.deepEqual(r.reasons, [key]);
    assert.equal(r.banner, FLAG_BANNERS[key]);
  });
}

test('no flags and normal temperature is not urgent', () => {
  const r = evaluateRedFlags({
    tempF: 98.6,
    shakingChills: false,
    shortnessOfBreath: false,
    confusion: false,
    persistentVomiting: false,
    chestPain: false,
    bleeding: false
  });
  assert.equal(r.urgent, false);
  assert.equal(r.banner, null);
  assert.deepEqual(r.reasons, []);
});

test('multiple flags produce multiple reasons', () => {
  const r = evaluateRedFlags({ tempF: 101.2, shakingChills: true, confusion: true });
  assert.equal(r.urgent, true);
  assert.equal(r.reasons.length, 3);
  assert.ok(r.reasons.includes('fever'));
  assert.ok(r.reasons.includes('shakingChills'));
  assert.ok(r.reasons.includes('confusion'));
});

// ---------- Tiered guidance wording ----------

test('fever guidance sends the user to the oncology line and warns about fever reducers', () => {
  const r = evaluateRedFlags({ tempF: 100.4 });
  assert.equal(r.guidance, GUIDANCE_FEVER);
  assert.ok(r.guidance.includes('oncology line'));
  assert.ok(r.guidance.includes('acetaminophen'));
  assert.ok(r.guidance.includes('ibuprofen'));
  assert.ok(r.guidance.includes('aspirin'));
  assert.equal(r.banner, TRIAGE_BANNER);
});

test('chills guidance carries the same fever-reducer warning', () => {
  const r = evaluateRedFlags({ tempF: 98.6, shakingChills: true });
  assert.equal(r.guidance, GUIDANCE_FEVER);
});

test('breathing trouble guidance says call 911 first, then the oncology team', () => {
  const r = evaluateRedFlags({ tempF: 98.6, shortnessOfBreath: true });
  assert.equal(r.guidance, GUIDANCE_911);
  assert.ok(r.guidance.includes('911'));
  assert.ok(r.guidance.includes('oncology team'));
  assert.equal(r.banner, EMERGENCY_BANNER);
});

test('confusion guidance says call 911 first', () => {
  const r = evaluateRedFlags({ tempF: 98.6, confusion: true });
  assert.equal(r.guidance, GUIDANCE_911);
  assert.equal(r.banner, EMERGENCY_BANNER);
});

test('chest pain guidance says call 911 first', () => {
  const r = evaluateRedFlags({ tempF: 98.6, chestPain: true });
  assert.equal(r.guidance, GUIDANCE_911);
  assert.equal(r.banner, EMERGENCY_BANNER);
  assert.deepEqual(r.reasonLabels, ['Chest pain or pressure']);
});

test('bleeding guidance says call 911 first', () => {
  const r = evaluateRedFlags({ tempF: 98.6, bleeding: true });
  assert.equal(r.guidance, GUIDANCE_911);
  assert.equal(r.banner, EMERGENCY_BANNER);
  assert.deepEqual(r.reasonLabels, ['Bleeding that will not stop, or black or bloody stool']);
});

test('a 911 flag outranks a fever flag in the guidance tier', () => {
  const r = evaluateRedFlags({ tempF: 101.5, bleeding: true });
  assert.equal(r.guidance, GUIDANCE_911);
  assert.equal(r.banner, EMERGENCY_BANNER);
  assert.ok(r.reasons.includes('fever'));
  assert.ok(r.reasons.includes('bleeding'));
});

test('persistent vomiting alone routes to the oncology line', () => {
  const r = evaluateRedFlags({ tempF: 98.6, persistentVomiting: true });
  assert.equal(r.guidance, GUIDANCE_ONCOLOGY);
  assert.equal(r.banner, TRIAGE_BANNER);
});

test('no flags with a valid temperature says infection is not ruled out', () => {
  const r = evaluateRedFlags({ tempF: 98.6 });
  assert.equal(r.guidance, GUIDANCE_NO_FLAGS);
  assert.ok(r.guidance.includes('does not rule out infection'));
  assert.ok(r.guidance.includes('hide a fever'));
});

test('missing temperature says fever not assessed, never reassurance', () => {
  const r = evaluateRedFlags({});
  assert.equal(r.urgent, false);
  assert.equal(r.tempF, null);
  assert.equal(r.tempAssessed, false);
  assert.equal(r.guidance, GUIDANCE_TEMP_MISSING);
  assert.ok(!r.guidance.includes('does not rule out'));
});

test('invalid temperature says fever not assessed, never reassurance', () => {
  const r = evaluateRedFlags({ tempF: null, tempInvalid: true });
  assert.equal(r.urgent, false);
  assert.equal(r.tempAssessed, false);
  assert.equal(r.tempInvalid, true);
  assert.equal(r.guidance, GUIDANCE_TEMP_INVALID);
  assert.ok(!r.guidance.includes('does not rule out'));
  assert.ok(!r.guidance.toLowerCase().includes('no urgent red flags'));
});

test('valid temperature marks tempAssessed true', () => {
  const r = evaluateRedFlags({ tempF: 98.6 });
  assert.equal(r.tempAssessed, true);
  assert.equal(r.tempInvalid, false);
});

test('urgent results carry reason labels', () => {
  const r = evaluateRedFlags({ tempF: 100.4 });
  assert.equal(r.reasonLabels.length, 1);
  assert.ok(r.reasonLabels[0].includes('100.4'));
});

test('evaluation includes the illustrative ANC notice', () => {
  const r = evaluateRedFlags({ tempF: 98.6 });
  assert.equal(r.notice, ANC_NOTICE);
});

test('evaluateRedFlags is deterministic', () => {
  const input = { tempF: 100.9, shakingChills: true };
  assert.equal(JSON.stringify(evaluateRedFlags(input)), JSON.stringify(evaluateRedFlags(input)));
});

test('unread notes notice text is exact', () => {
  assert.equal(UNREAD_NOTES_NOTICE, 'This app does not read notes. If you are worried, call your care team.');
});

// ---------- 24-hour logged-emergency persistence ----------

const T1 = '2027-01-04T09:00:00.000Z';
const T2 = '2027-01-04T10:00:00.000Z';
const NOW = Date.parse('2027-01-04T12:00:00.000Z');

function urgentEntry(timestamp, tempF) {
  return { timestamp, tempF, symptom: 'Chills', note: '', triage: true };
}

function normalEntry(timestamp, tempF) {
  return { timestamp, tempF, symptom: 'None', note: '', triage: false };
}

test('recentUrgentEntries keeps only triage entries inside the 24-hour window', () => {
  const entries = [urgentEntry(T1, 102.5), normalEntry(T2, 98.6)];
  const recent = recentUrgentEntries(entries, NOW);
  assert.equal(recent.length, 1);
  assert.equal(recent[0].tempF, 102.5);
});

test('recentUrgentEntries drops entries older than 24 hours', () => {
  const later = Date.parse('2027-01-05T09:00:00.001Z');
  assert.equal(recentUrgentEntries([urgentEntry(T1, 102.5)], later).length, 0);
});

test('recentUrgentEntries handles empty and malformed input', () => {
  assert.deepEqual(recentUrgentEntries(null, NOW), []);
  assert.deepEqual(recentUrgentEntries([], NOW), []);
  assert.deepEqual(recentUrgentEntries([{ timestamp: 'not-a-date', triage: true }], NOW), []);
  assert.deepEqual(recentUrgentEntries([{ timestamp: T1 }], NOW), []);
});

test('a logged 102.5 F followed by a 98.6 F reading stays urgent', () => {
  const log = [urgentEntry(T1, 102.5), normalEntry(T2, 98.6)];
  const s = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  assert.equal(s.urgent, true);
  assert.equal(s.currentUrgent, false);
  assert.equal(s.logUrgent, true);
  assert.equal(s.latestEntry.tempF, 102.5);
});

test('the logged emergency persists across a reload (same inputs, same result)', () => {
  const log = [urgentEntry(T1, 102.5), normalEntry(T2, 98.6)];
  const first = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  const second = deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW);
  assert.equal(first.urgent, true);
  assert.equal(second.urgent, true);
  assert.deepEqual(first, second);
});

test('the logged emergency clears only after explicit acknowledgment', () => {
  const log = [urgentEntry(T1, 102.5), normalEntry(T2, 98.6)];
  const acked = deriveUrgentState(
    { currentUrgent: false, logEntries: log, acknowledgedAt: '2027-01-04T11:00:00.000Z' },
    NOW
  );
  assert.equal(acked.urgent, false);
  assert.equal(acked.logUrgent, false);
});

test('an acknowledgment older than the latest urgent entry does not clear it', () => {
  const log = [urgentEntry(T1, 102.5), urgentEntry(T2, 103.1)];
  const s = deriveUrgentState(
    { currentUrgent: false, logEntries: log, acknowledgedAt: '2027-01-04T09:30:00.000Z' },
    NOW
  );
  assert.equal(s.urgent, true);
  assert.equal(s.latestEntry.tempF, 103.1);
});

test('current-input urgency shows regardless of acknowledgment', () => {
  const log = [urgentEntry(T1, 102.5)];
  const s = deriveUrgentState(
    { currentUrgent: true, logEntries: log, acknowledgedAt: '2027-01-04T11:00:00.000Z' },
    NOW
  );
  assert.equal(s.urgent, true);
  assert.equal(s.currentUrgent, true);
});

test('the logged emergency expires after 24 hours', () => {
  const log = [urgentEntry(T1, 102.5)];
  const later = Date.parse('2027-01-05T09:00:00.001Z');
  const s = deriveUrgentState({ currentUrgent: false, logEntries: log }, later);
  assert.equal(s.urgent, false);
  assert.equal(s.logUrgent, false);
});

test('no log and no current flags is not urgent', () => {
  const s = deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW);
  assert.equal(s.urgent, false);
  assert.equal(s.latestEntry, null);
});

test('deriveUrgentState defaults are safe', () => {
  const s = deriveUrgentState();
  assert.equal(s.urgent, false);
});

// ---------- Caregiver log red-flag path ----------

// Mirrors the symptom-to-flag mapping used by the caregiver log in src/app.js
// (symptomFlags). The mapping itself is guarded by a source check in
// tests/hygiene.test.mjs; these tests verify the triage outcome end to end.
function logSymptomFlags(symptom) {
  return {
    shakingChills: symptom === 'Chills',
    shortnessOfBreath: symptom === 'Shortness of breath',
    persistentVomiting: symptom === 'Vomiting',
    confusion: symptom === 'Confusion',
    chestPain: symptom === 'Chest pain or pressure',
    bleeding: symptom === 'Bleeding that will not stop, or black or bloody stool'
  };
}

test('caregiver log Confusion symptom raises the 911 banner at normal temperature', () => {
  const flags = logSymptomFlags('Confusion');
  assert.equal(flags.confusion, true);
  const r = evaluateRedFlags({ tempF: 98.6, ...flags });
  assert.equal(r.urgent, true);
  assert.deepEqual(r.reasons, ['confusion']);
  assert.equal(r.banner, EMERGENCY_BANNER);
  assert.equal(r.guidance, GUIDANCE_911);
});

test('caregiver log chest pain symptom raises the 911 banner', () => {
  const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags('Chest pain or pressure') });
  assert.equal(r.urgent, true);
  assert.equal(r.banner, EMERGENCY_BANNER);
  assert.deepEqual(r.reasons, ['chestPain']);
});

test('caregiver log bleeding symptom raises the 911 banner', () => {
  const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags('Bleeding that will not stop, or black or bloody stool') });
  assert.equal(r.urgent, true);
  assert.equal(r.banner, EMERGENCY_BANNER);
  assert.deepEqual(r.reasons, ['bleeding']);
});

test('caregiver log non-red-flag symptoms stay non-urgent at normal temperature', () => {
  for (const symptom of ['None', 'Numbness or tingling', 'Pain on cold contact', 'Other']) {
    const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags(symptom) });
    assert.equal(r.urgent, false, 'symptom ' + symptom);
    assert.equal(r.banner, null, 'symptom ' + symptom);
  }
});

test('caregiver log red-flag symptoms each raise the urgent banner with the right tier', () => {
  const expected = {
    Chills: TRIAGE_BANNER,
    'Shortness of breath': EMERGENCY_BANNER,
    Vomiting: TRIAGE_BANNER,
    Confusion: EMERGENCY_BANNER,
    'Chest pain or pressure': EMERGENCY_BANNER,
    'Bleeding that will not stop, or black or bloody stool': EMERGENCY_BANNER
  };
  for (const symptom of Object.keys(expected)) {
    const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags(symptom) });
    assert.equal(r.urgent, true, 'symptom ' + symptom);
    assert.equal(r.banner, expected[symptom], 'symptom ' + symptom);
  }
});
