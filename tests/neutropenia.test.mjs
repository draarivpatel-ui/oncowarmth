import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANC_NOTICE,
  ANC_BASELINE,
  ANC_NADIR,
  ancNadirDay,
  ancTrajectory,
  buildAncTimeline,
  MASK_TIERS,
  maskTierInfo,
  respiratoryExposureIndex,
  FEVER_THRESHOLD_F,
  FEVER_THRESHOLD_C,
  TRIAGE_BANNER,
  RED_FLAG_DEFS,
  evaluateRedFlags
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

test('ancTrajectory treats non-14 lengths as 21-day cycles', () => {
  assert.equal(ancTrajectory(5, 7), ancTrajectory(5, 21));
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

test('red flag definitions cover the five standard flags', () => {
  const keys = RED_FLAG_DEFS.map((d) => d.key).sort();
  assert.deepEqual(keys, ['confusion', 'fever', 'persistentVomiting', 'shakingChills', 'shortnessOfBreath']);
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

for (const key of ['shakingChills', 'shortnessOfBreath', 'confusion', 'persistentVomiting']) {
  test('flag ' + key + ' alone triggers urgent escalation', () => {
    const input = { tempF: 98.6 };
    input[key] = true;
    const r = evaluateRedFlags(input);
    assert.equal(r.urgent, true);
    assert.deepEqual(r.reasons, [key]);
    assert.equal(r.banner, TRIAGE_BANNER);
  });
}

test('no flags and normal temperature is not urgent', () => {
  const r = evaluateRedFlags({
    tempF: 98.6,
    shakingChills: false,
    shortnessOfBreath: false,
    confusion: false,
    persistentVomiting: false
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

test('urgent results carry reason labels and guidance', () => {
  const r = evaluateRedFlags({ tempF: 100.4 });
  assert.equal(r.reasonLabels.length, 1);
  assert.ok(r.reasonLabels[0].includes('100.4'));
  assert.ok(r.guidance.toLowerCase().includes('triage'));
  assert.ok(r.guidance.toLowerCase().includes('emergency'));
});

test('non-urgent results carry reassuring guidance', () => {
  const r = evaluateRedFlags({ tempF: 98.6 });
  assert.ok(r.guidance.toLowerCase().includes('no red flags'));
});

test('evaluation includes the illustrative ANC notice', () => {
  const r = evaluateRedFlags({ tempF: 98.6 });
  assert.equal(r.notice, ANC_NOTICE);
});

test('evaluateRedFlags is deterministic', () => {
  const input = { tempF: 100.9, shakingChills: true };
  assert.equal(JSON.stringify(evaluateRedFlags(input)), JSON.stringify(evaluateRedFlags(input)));
});

test('missing temperature with no flags is not urgent', () => {
  const r = evaluateRedFlags({});
  assert.equal(r.urgent, false);
  assert.equal(r.tempF, null);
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
    confusion: symptom === 'Confusion'
  };
}

test('caregiver log Confusion symptom raises the urgent triage banner at normal temperature', () => {
  const flags = logSymptomFlags('Confusion');
  assert.equal(flags.confusion, true);
  const r = evaluateRedFlags({ tempF: 98.6, ...flags });
  assert.equal(r.urgent, true);
  assert.deepEqual(r.reasons, ['confusion']);
  assert.equal(r.banner, TRIAGE_BANNER);
});

test('caregiver log Confusion symptom reports the confusion reason label and guidance', () => {
  const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags('Confusion') });
  assert.deepEqual(r.reasonLabels, ['New confusion or unusual drowsiness']);
  assert.ok(r.guidance.toLowerCase().includes('triage'));
});

test('caregiver log non-red-flag symptoms stay non-urgent at normal temperature', () => {
  for (const symptom of ['None', 'Numbness or tingling', 'Pain on cold contact', 'Other']) {
    const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags(symptom) });
    assert.equal(r.urgent, false, 'symptom ' + symptom);
    assert.equal(r.banner, null, 'symptom ' + symptom);
  }
});

test('caregiver log red-flag symptoms each raise the urgent triage banner', () => {
  for (const symptom of ['Chills', 'Shortness of breath', 'Vomiting', 'Confusion']) {
    const r = evaluateRedFlags({ tempF: 98.6, ...logSymptomFlags(symptom) });
    assert.equal(r.urgent, true, 'symptom ' + symptom);
    assert.equal(r.banner, TRIAGE_BANNER, 'symptom ' + symptom);
  }
});
