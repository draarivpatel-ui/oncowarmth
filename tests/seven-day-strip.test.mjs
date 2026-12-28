// Tests for the 7-day cold-sensitivity and symptom pattern strip.
// Covers the pure model builder, the oxaliplatin days 1-5 Moderate floor and
// acute-window highlighting, the demo-data stamp, log alignment by recency,
// SVG escaping safety, and the ML-hide invariant (no numeric ML scores leak).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildSevenDayModel,
  buildSevenDayStrip,
  buildSevenDayCaption,
  symptomSeverity,
  STRIP_DAY_COUNT
} from '../src/engine/seven-day-strip.js';
import { DEMO_DATA_STAMP } from '../src/engine/export.js';
import { MODERATE_FLOOR, OXALIPLATIN_ACUTE_MAX_DAY } from '../src/engine/thermal-risk.js';

const NOW = Date.parse('2027-01-04T12:00:00.000Z');

function mildThermal(overrides = {}) {
  return Object.assign(
    {
      tempF: 70,
      windMph: 0,
      exposureMinutes: 10,
      contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: false }
    },
    overrides
  );
}

function baseConfig(overrides = {}) {
  return Object.assign(
    {
      cycleDay: 3,
      cycleLength: 21,
      cycleCount: 1,
      regimen: 'oxaliplatin',
      thermalInput: mildThermal(),
      logEntries: [],
      now: NOW,
      demoData: false
    },
    overrides
  );
}

// ---------- Model shape ----------

test('the model always spans exactly 7 consecutive cycle days', () => {
  const model = buildSevenDayModel(baseConfig());
  assert.equal(model.days.length, STRIP_DAY_COUNT);
  for (let i = 1; i < model.days.length; i++) {
    assert.equal(model.days[i].cycleDay, model.days[i - 1].cycleDay + 1);
  }
});

test('the 7-day window ends at the current cycle day when it fits', () => {
  const model = buildSevenDayModel(baseConfig({ cycleDay: 10, cycleLength: 21 }));
  assert.equal(model.endDay, 10);
  assert.equal(model.startDay, 4);
  assert.equal(model.today, 10);
});

test('the window shifts back to fit short cycles', () => {
  const model = buildSevenDayModel(baseConfig({ cycleDay: 7, cycleLength: 7 }));
  assert.equal(model.startDay, 1);
  assert.equal(model.endDay, 7);
  assert.equal(model.days.length, 7);
});

test('the current cycle day column is flagged as today', () => {
  const model = buildSevenDayModel(baseConfig({ cycleDay: 5, cycleLength: 14 }));
  const todayCols = model.days.filter((d) => d.isToday);
  assert.equal(todayCols.length, 1);
  assert.equal(todayCols[0].cycleDay, 5);
});

test('risk scores stay within 0 to 100 across the strip', () => {
  const model = buildSevenDayModel(baseConfig({ thermalInput: mildThermal({ tempF: -20, windMph: 60 }) }));
  for (const d of model.days) {
    assert.ok(d.score >= 0 && d.score <= 100, 'score out of range: ' + d.score);
    assert.ok(d.sensitivityPct >= 0 && d.sensitivityPct <= 100);
  }
});

// ---------- Oxaliplatin days 1-5 floor and acute window ----------

test('oxaliplatin days 1 to 5 apply the Moderate floor in mild weather', () => {
  const model = buildSevenDayModel(baseConfig({ cycleDay: 3, cycleLength: 21, regimen: 'oxaliplatin' }));
  for (const d of model.days) {
    if (d.cycleDay >= 1 && d.cycleDay <= OXALIPLATIN_ACUTE_MAX_DAY) {
      assert.equal(d.acuteWindow, true, 'day ' + d.cycleDay + ' should be in the acute window');
      assert.equal(d.floorApplied, true, 'day ' + d.cycleDay + ' should have the floor applied');
      assert.ok(d.score >= MODERATE_FLOOR, 'day ' + d.cycleDay + ' score should be floored');
      assert.equal(d.band, 'Moderate');
    } else {
      assert.equal(d.acuteWindow, false);
      assert.equal(d.floorApplied, false);
    }
  }
  assert.deepEqual(model.floorDays, [1, 2, 3, 4, 5]);
});

test('the floor is not marked when cold weather already scores above it', () => {
  const model = buildSevenDayModel(
    baseConfig({ cycleDay: 3, regimen: 'oxaliplatin', thermalInput: mildThermal({ tempF: 0, windMph: 40 }) })
  );
  const day3 = model.days.find((d) => d.cycleDay === 3);
  assert.equal(day3.acuteWindow, true, 'acute window still highlighted');
  assert.equal(day3.floorApplied, false, 'floor not applied when score already exceeds it');
  assert.ok(day3.score > MODERATE_FLOOR);
});

test('non-oxaliplatin regimens never show the acute window or floor', () => {
  for (const regimen of ['taxane', 'other']) {
    const model = buildSevenDayModel(baseConfig({ cycleDay: 3, regimen }));
    assert.equal(model.oxaliplatinWindow, false);
    for (const d of model.days) {
      assert.equal(d.acuteWindow, false, regimen + ' day ' + d.cycleDay);
      assert.equal(d.floorApplied, false, regimen + ' day ' + d.cycleDay);
    }
    assert.deepEqual(model.floorDays, []);
  }
});

// ---------- Demo-data stamp ----------

test('the SVG carries the demo-data stamp only for preset data', () => {
  const demo = buildSevenDayStrip(buildSevenDayModel(baseConfig({ demoData: true })), { width: 680 });
  assert.ok(demo.includes(DEMO_DATA_STAMP));
  const custom = buildSevenDayStrip(buildSevenDayModel(baseConfig({ demoData: false })), { width: 680 });
  assert.ok(!custom.includes(DEMO_DATA_STAMP));
});

test('the caption repeats the demo-data stamp for preset data', () => {
  const caption = buildSevenDayCaption(buildSevenDayModel(baseConfig({ demoData: true })));
  assert.ok(caption.includes(DEMO_DATA_STAMP));
  const customCaption = buildSevenDayCaption(buildSevenDayModel(baseConfig({ demoData: false })));
  assert.ok(!customCaption.includes(DEMO_DATA_STAMP));
});

// ---------- Log alignment by actual local date (P1 #8) ----------

test('symptomSeverity maps entries to none, noted, and urgent tiers', () => {
  assert.equal(symptomSeverity(null), 0);
  assert.equal(symptomSeverity({ symptom: 'None', triage: false }), 0);
  assert.equal(symptomSeverity({ symptom: 'Chills', triage: false }), 1);
  assert.equal(symptomSeverity({ symptom: 'Chills', triage: true }), 2);
});

test('log entries group by actual local date, highest severity kept per day', () => {
  // Three same-minute rows must never be relabeled as days 1, 2, and 3.
  // Timestamps are constructed relative to now so the test is robust across
  // local timezones.
  const now = Date.parse('2027-01-04T12:00:00.000Z');
  const mk = (minutesAgo) => new Date(now - minutesAgo * 60000).toISOString();
  const sameMinute = [
    { timestamp: mk(3), tempF: 98.6, symptom: 'Chills', note: '', triage: false },
    { timestamp: mk(2), tempF: 101.2, symptom: 'Vomiting', note: '', triage: true },
    { timestamp: mk(1), tempF: 98.6, symptom: 'None', note: '', triage: false }
  ];
  const model = buildSevenDayModel(baseConfig({ cycleDay: 6, cycleLength: 21, logEntries: sameMinute, now }));
  const today = model.days.find((d) => d.isToday);
  assert.equal(today.hasLog, true);
  assert.equal(today.readingCount, 3);
  // Highest severity retained: the urgent Vomiting entry wins.
  assert.equal(today.severity, 2);
  assert.equal(today.symptom, 'Vomiting');
  // No other column received a same-minute row.
  const others = model.days.filter((d) => !d.isToday && d.hasLog);
  assert.equal(others.length, 0);
});

test('an entry on a previous local date lands on that date column, not today', () => {
  const now = Date.parse('2027-01-04T12:00:00.000Z');
  const twoDaysAgo = Date.parse('2027-01-02T12:00:00.000Z');
  const logEntries = [
    { timestamp: new Date(twoDaysAgo).toISOString(), tempF: 98.6, symptom: 'Chills', note: '', triage: false },
    { timestamp: new Date(now).toISOString(), tempF: 101.2, symptom: 'Vomiting', note: '', triage: true }
  ];
  const model = buildSevenDayModel(baseConfig({ cycleDay: 6, cycleLength: 21, logEntries, now }));
  const today = model.days.find((d) => d.isToday);
  assert.equal(today.symptom, 'Vomiting');
  const idx = model.days.indexOf(today);
  // The entry from two local days earlier sits two columns to the left.
  const older = model.days[idx - 2];
  assert.equal(older.symptom, 'Chills');
  assert.equal(older.severity, 1);
  assert.equal(older.readingCount, 1);
});

test('log entries older than 7 days are not plotted', () => {
  const logEntries = [
    { timestamp: '2026-12-20T09:00:00.000Z', tempF: 98.6, symptom: 'Chills', note: '', triage: false }
  ];
  const model = buildSevenDayModel(baseConfig({ logEntries }));
  assert.equal(model.hasAnyLog, false);
  assert.ok(model.days.every((d) => !d.hasLog));
});

// ---------- SVG structure and escaping safety ----------

test('the SVG is a role=img with a title and one column per day', () => {
  const model = buildSevenDayModel(baseConfig({ cycleDay: 3, cycleLength: 21 }));
  const svg = buildSevenDayStrip(model, { width: 680, title: 'Test strip' });
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes('<title>Test strip</title>'));
  for (const d of model.days) {
    assert.ok(svg.includes('Day ' + d.cycleDay), 'missing day badge ' + d.cycleDay);
  }
});

test('hostile symptom text is escaped in the SVG and the caption is textContent-bound', () => {
  const hostile = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const logEntries = [
    { timestamp: '2027-01-04T09:00:00.000Z', tempF: 98.6, symptom: hostile, note: '', triage: false }
  ];
  const model = buildSevenDayModel(baseConfig({ logEntries }));
  const svg = buildSevenDayStrip(model, { width: 680 });
  assert.ok(!svg.includes('<script>'), 'raw script tag must not appear in the SVG');
  assert.ok(!svg.includes('<img'), 'raw img tag must not appear in the SVG');
  assert.ok(svg.includes('&lt;script&gt;'), 'hostile text should appear escaped in the SVG');

  // The caption is plain text assigned via textContent in app.js, so raw
  // user text there is never parsed as markup. Verify that binding exists.
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.ok(
    app.includes('caption.textContent = buildSevenDayCaption'),
    'app.js must assign the strip caption via textContent'
  );
});

test('the strip render is deterministic for identical input', () => {
  const config = baseConfig({ cycleDay: 8, cycleLength: 14, regimen: 'taxane' });
  const a = buildSevenDayStrip(buildSevenDayModel(config), { width: 680 });
  const b = buildSevenDayStrip(buildSevenDayModel(config), { width: 680 });
  assert.equal(a, b);
});

// ---------- Caption honesty ----------

test('the caption states the floor, the window, and the educational boundary', () => {
  const model = buildSevenDayModel(baseConfig({ cycleDay: 3, regimen: 'oxaliplatin', demoData: true }));
  const caption = buildSevenDayCaption(model);
  assert.ok(caption.includes('Moderate floor applied'));
  assert.ok(caption.includes('acute window') || caption.includes('Oxaliplatin acute window'));
  assert.ok(caption.includes('not a medical device') || caption.includes('never replaces your oncology care team'));
});

// ---------- ML-hide safety invariant ----------

test('the strip model and SVG never leak numeric ML scores', () => {
  const model = buildSevenDayModel(baseConfig({ demoData: true }));
  assert.ok(!('mlProbability' in model));
  assert.ok(!('auc' in model));
  const serialized = JSON.stringify(model);
  assert.ok(!serialized.includes('0.9149'), 'ROC-AUC must not leak');
  assert.ok(!serialized.includes('0.115'), 'Brier score must not leak');
  const svg = buildSevenDayStrip(model, { width: 680 });
  assert.ok(!svg.includes('0.9149'));
  assert.ok(!svg.includes('ROC-AUC'));
  assert.ok(!svg.includes('Brier'));
});
