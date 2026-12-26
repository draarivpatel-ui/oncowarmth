import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, getPreset, DEFAULT_PRESET_ID } from '../src/engine/presets.js';
import { computeThermalRisk } from '../src/engine/thermal-risk.js';
import { evaluateRedFlags, respiratoryExposureIndex, buildAncTimeline } from '../src/engine/neutropenia.js';

test('exactly four curated presets exist', () => {
  assert.equal(PRESETS.length, 4);
});

test('preset ids are unique', () => {
  const ids = PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('preset names are unique', () => {
  const names = PRESETS.map((p) => p.name);
  assert.equal(new Set(names).size, names.length);
});

test('default preset id resolves to a real preset', () => {
  assert.ok(getPreset(DEFAULT_PRESET_ID));
});

test('getPreset returns null for unknown ids', () => {
  assert.equal(getPreset('no-such-preset'), null);
});

for (const preset of PRESETS) {
  test('preset ' + preset.id + ' has all required metadata fields', () => {
    assert.ok(preset.id && typeof preset.id === 'string');
    assert.ok(preset.name && typeof preset.name === 'string');
    assert.ok(preset.regimen && typeof preset.regimen === 'string');
    assert.ok(preset.summary && typeof preset.summary === 'string');
    assert.ok(preset.thermal && typeof preset.thermal === 'object');
    assert.ok(preset.neutropenia && typeof preset.neutropenia === 'object');
    assert.ok(preset.symptoms && typeof preset.symptoms === 'object');
  });

  test('preset ' + preset.id + ' thermal inputs are complete', () => {
    const t = preset.thermal;
    for (const key of ['tempF', 'windMph', 'cycleDay', 'cycleCount', 'exposureMinutes']) {
      assert.ok(Number.isFinite(t[key]), 'missing ' + key);
    }
    for (const key of ['icedDrink', 'refrigeratedItem', 'bareMetal', 'coldAirInhalation']) {
      assert.equal(typeof t.contacts[key], 'boolean', 'missing contact ' + key);
    }
  });

  test('preset ' + preset.id + ' neutropenia inputs are complete', () => {
    const n = preset.neutropenia;
    assert.ok([7, 14, 21].includes(n.cycleLength));
    assert.ok(Number.isFinite(n.cycleCount));
    assert.ok(n.crowdDensity >= 0 && n.crowdDensity <= 1);
    assert.ok(n.ventilation >= 0 && n.ventilation <= 1);
    assert.ok(['none', 'surgical', 'kn95'].includes(n.maskTier));
    assert.ok(n.humidityPct >= 0 && n.humidityPct <= 100);
  });

  test('preset ' + preset.id + ' symptom inputs are complete', () => {
    const s = preset.symptoms;
    assert.ok(Number.isFinite(s.tempF));
    for (const key of [
      'shakingChills',
      'shortnessOfBreath',
      'confusion',
      'persistentVomiting',
      'chestPain',
      'bleeding'
    ]) {
      assert.equal(typeof s[key], 'boolean', 'missing flag ' + key);
    }
  });

  test('preset ' + preset.id + ' carries a valid regimen id', () => {
    assert.ok(['oxaliplatin', 'taxane', 'other'].includes(preset.regimenId));
    assert.equal(preset.thermal.regimen, preset.regimenId);
  });

  test('preset ' + preset.id + ' produces a valid thermal risk result', () => {
    const r = computeThermalRisk(preset.thermal);
    assert.ok(r.score >= 0 && r.score <= 100);
    assert.ok(['Low', 'Moderate', 'Elevated', 'High'].includes(r.band));
    assert.ok(r.actions.length >= 1);
  });

  test('preset ' + preset.id + ' produces a valid exposure index', () => {
    const r = respiratoryExposureIndex(preset.neutropenia);
    assert.ok(r.index >= 0 && r.index <= 100);
  });

  test('preset ' + preset.id + ' produces a valid ANC timeline', () => {
    const timeline = buildAncTimeline(preset.neutropenia.cycleLength, { cycleCount: preset.neutropenia.cycleCount });
    assert.equal(timeline.length, preset.neutropenia.cycleLength);
  });

  test('preset ' + preset.id + ' red-flag evaluation is well formed', () => {
    const r = evaluateRedFlags(preset.symptoms);
    assert.equal(typeof r.urgent, 'boolean');
    assert.ok(Array.isArray(r.reasons));
    if (r.urgent) {
      assert.equal(r.banner, 'Call Oncology Triage Line Now');
    } else {
      assert.equal(r.banner, null);
    }
  });
}

// ---------- Scenario-specific expectations ----------

test('FOLFOX Cold Commute is day 3 at 28 F with 15 mph wind on cycle 4', () => {
  const p = getPreset('folfox-cold-commute');
  assert.equal(p.thermal.cycleDay, 3);
  assert.equal(p.thermal.tempF, 28);
  assert.equal(p.thermal.windMph, 15);
  assert.equal(p.thermal.cycleCount, 4);
  assert.ok(p.regimen.toLowerCase().includes('oxaliplatin'));
});

test('FOLFOX Cold Commute lands in the Elevated or High band', () => {
  const r = computeThermalRisk(getPreset('folfox-cold-commute').thermal);
  assert.ok(r.band === 'Elevated' || r.band === 'High', 'band ' + r.band + ' score ' + r.score);
  assert.ok(r.score >= 50);
});

test('R-CHOP Nadir Watch is day 10 of a 21-day cycle with a crowded waiting room', () => {
  const p = getPreset('rchop-nadir-watch');
  assert.equal(p.thermal.cycleDay, 10);
  assert.equal(p.neutropenia.cycleLength, 21);
  assert.ok(p.neutropenia.crowdDensity >= 0.8);
  assert.ok(p.neutropenia.ventilation <= 0.3);
});

test('R-CHOP Nadir Watch triggers the urgent triage banner', () => {
  const r = evaluateRedFlags(getPreset('rchop-nadir-watch').symptoms);
  assert.equal(r.urgent, true);
  assert.equal(r.banner, 'Call Oncology Triage Line Now');
  assert.ok(r.reasons.includes('fever'));
});

test('R-CHOP Nadir Watch has a high respiratory exposure index', () => {
  const r = respiratoryExposureIndex(getPreset('rchop-nadir-watch').neutropenia);
  assert.ok(r.index >= 50, 'index ' + r.index);
});

test('Weekly Paclitaxel Errands reflects cumulative neuropathy and cold aisles', () => {
  const p = getPreset('paclitaxel-winter-errands');
  assert.ok(p.thermal.cycleCount >= 6);
  assert.equal(p.thermal.contacts.refrigeratedItem, true);
  assert.equal(p.thermal.contacts.bareMetal, true);
  assert.ok(p.regimen.toLowerCase().includes('paclitaxel'));
});

test('Weekly Paclitaxel Errands uses the weekly 7-day cadence', () => {
  const p = getPreset('paclitaxel-winter-errands');
  assert.equal(p.neutropenia.cycleLength, 7);
  assert.equal(p.regimenId, 'taxane');
  assert.ok(p.summary.toLowerCase().includes('7-day'));
});

test('persona regimen ids gate the sensitivity curves correctly', () => {
  assert.equal(getPreset('folfox-cold-commute').regimenId, 'oxaliplatin');
  assert.equal(getPreset('paclitaxel-winter-errands').regimenId, 'taxane');
  assert.equal(getPreset('rchop-nadir-watch').regimenId, 'other');
  assert.equal(getPreset('warm-recovery-day').regimenId, 'other');
});

test('Weekly Paclitaxel Errands does not trigger the urgent banner', () => {
  const r = evaluateRedFlags(getPreset('paclitaxel-winter-errands').symptoms);
  assert.equal(r.urgent, false);
});

test('Warm Recovery Day is day 13 with mild weather and no contacts', () => {
  const p = getPreset('warm-recovery-day');
  assert.equal(p.thermal.cycleDay, 13);
  assert.ok(p.thermal.tempF >= 40);
  assert.ok(p.thermal.windMph <= 5);
  for (const key of ['icedDrink', 'refrigeratedItem', 'bareMetal', 'coldAirInhalation']) {
    assert.equal(p.thermal.contacts[key], false);
  }
});

test('Warm Recovery Day lands in the Low band', () => {
  const r = computeThermalRisk(getPreset('warm-recovery-day').thermal);
  assert.equal(r.band, 'Low');
  assert.ok(r.score < 25);
});

test('Warm Recovery Day has a low respiratory exposure index', () => {
  const warm = respiratoryExposureIndex(getPreset('warm-recovery-day').neutropenia);
  const rchop = respiratoryExposureIndex(getPreset('rchop-nadir-watch').neutropenia);
  assert.ok(warm.index < 40, 'index ' + warm.index);
  assert.ok(warm.index < rchop.index);
});

test('Warm Recovery Day does not trigger the urgent banner', () => {
  const r = evaluateRedFlags(getPreset('warm-recovery-day').symptoms);
  assert.equal(r.urgent, false);
});

test('the four presets span a range of risk scores', () => {
  const scores = PRESETS.map((p) => computeThermalRisk(p.thermal).score);
  assert.ok(Math.max.apply(null, scores) - Math.min.apply(null, scores) > 20);
});

test('preset evaluation is deterministic', () => {
  const a = PRESETS.map((p) => JSON.stringify(computeThermalRisk(p.thermal)));
  const b = PRESETS.map((p) => JSON.stringify(computeThermalRisk(p.thermal)));
  assert.deepEqual(a, b);
});
