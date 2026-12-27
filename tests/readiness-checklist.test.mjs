// Tests for the Home Cold-Safety Readiness Checklist engine.
// Covers bitmask codec round-trips, readiness scoring, top-swap prioritization
// across scenario contexts, the share-link bitmask integration, the handoff
// summary, and the safety invariants (ML hiding, demo stamp, non-diagnostic
// framing, zero PHI).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CHECKLIST_ZONES,
  CHECKLIST_ITEMS,
  CHECKLIST_ITEM_COUNT,
  CHECKLIST_MAX_MASK,
  CHECKLIST_NOTICE,
  checklistToBitmask,
  bitmaskToChecklist,
  readinessCount,
  readinessBadge,
  topUnaddressedSwaps,
  buildReadinessModel
} from '../src/engine/readiness-checklist.js';
import { encodePlan, decodePlan } from '../src/engine/share-link.js';
import { buildShiftHandoffModel, buildShiftHandoffText, buildShiftHandoffHtml } from '../src/engine/handoff.js';
import { evaluateRedFlags, deriveUrgentState } from '../src/engine/neutropenia.js';
import { computeThermalRisk, MODERATE_FLOOR, OXALIPLATIN_ACUTE_MAX_DAY } from '../src/engine/thermal-risk.js';
import { ML_HIDDEN_NOTICE } from '../src/engine/ml-triage.js';
import { DEMO_DATA_STAMP } from '../src/engine/export.js';

const NOW = Date.parse('2027-01-04T12:00:00.000Z');

// ---------- Structure ----------

test('the checklist defines exactly 4 zones with 2 items each (8 total)', () => {
  assert.equal(CHECKLIST_ZONES.length, 4);
  assert.equal(CHECKLIST_ITEMS.length, CHECKLIST_ITEM_COUNT);
  assert.equal(CHECKLIST_ITEM_COUNT, 8);
  for (const zone of CHECKLIST_ZONES) {
    assert.equal(zone.items.length, 2, 'zone ' + zone.id + ' should have 2 items');
  }
});

test('the four hazard zones are Kitchen, Commute, Bathroom, and Sleep', () => {
  const ids = CHECKLIST_ZONES.map((z) => z.id);
  assert.deepEqual(ids, ['kitchen', 'commute', 'bathroom', 'sleep']);
});

test('every item has a unique bit position from 0 to 7', () => {
  const bits = CHECKLIST_ITEMS.map((item) => item.bit).sort((a, b) => a - b);
  assert.deepEqual(bits, [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('the notice is non-diagnostic and defers to the care team', () => {
  assert.ok(CHECKLIST_NOTICE.includes('non-diagnostic'));
  assert.ok(CHECKLIST_NOTICE.includes('oncology care team'));
  assert.ok(CHECKLIST_NOTICE.includes('does not prescribe'));
});

// ---------- Bitmask codec ----------

test('checklistToBitmask and bitmaskToChecklist round-trip all 256 masks', () => {
  for (let mask = 0; mask <= CHECKLIST_MAX_MASK; mask++) {
    const state = bitmaskToChecklist(mask);
    assert.equal(checklistToBitmask(state), mask, 'mask ' + mask + ' should round-trip');
  }
});

test('bitmaskToChecklist clamps out-of-range masks', () => {
  const high = bitmaskToChecklist(999);
  assert.equal(checklistToBitmask(high), CHECKLIST_MAX_MASK);
  const low = bitmaskToChecklist(-5);
  assert.equal(checklistToBitmask(low), 0);
  const nan = bitmaskToChecklist(NaN);
  assert.equal(checklistToBitmask(nan), 0);
});

test('checklistToBitmask ignores unknown keys and missing keys read false', () => {
  const state = { kitchen_drinks: true, unknown_item: true, fake: true };
  const mask = checklistToBitmask(state);
  assert.equal(mask, 1); // only bit 0 (kitchen_drinks)
  const decoded = bitmaskToChecklist(mask);
  assert.equal(decoded.kitchen_drinks, true);
  assert.equal(decoded.kitchen_food, false);
  assert.equal(decoded.unknown_item, undefined);
});

test('checklistToBitmask handles null and undefined state', () => {
  assert.equal(checklistToBitmask(null), 0);
  assert.equal(checklistToBitmask(undefined), 0);
  assert.equal(checklistToBitmask({}), 0);
});

// ---------- Readiness score ----------

test('readinessCount counts checked items correctly', () => {
  assert.equal(readinessCount(0), 0);
  assert.equal(readinessCount(1), 1); // bit 0
  assert.equal(readinessCount(3), 2); // bits 0,1
  assert.equal(readinessCount(255), 8); // all bits
  assert.equal(readinessCount(85), 4); // 0b01010101 = bits 0,2,4,6
});

test('readinessBadge produces the correct format', () => {
  assert.equal(readinessBadge(0), '0/8 ready');
  assert.equal(readinessBadge(255), '8/8 ready');
  assert.equal(readinessBadge(85), '4/8 ready');
});

test('readinessCount clamps out-of-range masks', () => {
  assert.equal(readinessCount(999), 8);
  assert.equal(readinessCount(-1), 0);
  assert.equal(readinessCount(NaN), 0);
});

// ---------- Top unaddressed swaps ----------

test('topUnaddressedSwaps returns nothing when all items are checked', () => {
  const swaps = topUnaddressedSwaps(255, {});
  assert.equal(swaps.length, 0);
});

test('topUnaddressedSwaps returns at most the limit', () => {
  const swaps = topUnaddressedSwaps(0, {}, 3);
  assert.equal(swaps.length, 3);
  const all = topUnaddressedSwaps(0, {}, 100);
  assert.equal(all.length, 8);
});

test('oxaliplatin acute window prioritizes kitchen and glove items', () => {
  const context = {
    tempF: 70,
    windMph: 0,
    regimen: 'oxaliplatin',
    cycleDay: 3,
    contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: false }
  };
  const swaps = topUnaddressedSwaps(0, context, 8);
  // Kitchen items (bits 0,1) and commute_gloves (bit 2) have oxaliplatinAcute
  // and should score higher than non-acute items.
  const topIds = swaps.slice(0, 4).map((s) => s.id);
  assert.ok(topIds.includes('kitchen_drinks'), 'kitchen_drinks should be top for oxaliplatin day 3');
  assert.ok(topIds.includes('kitchen_food'), 'kitchen_food should be top for oxaliplatin day 3');
});

test('active contact exposures boost matching items', () => {
  const context = {
    tempF: 40,
    windMph: 5,
    regimen: 'other',
    cycleDay: 10,
    contacts: { icedDrink: true, refrigeratedItem: false, bareMetal: true, coldAirInhalation: false }
  };
  const swaps = topUnaddressedSwaps(0, context, 8);
  const topIds = swaps.slice(0, 4).map((s) => s.id);
  // kitchen_drinks (icedDrink) and commute_gloves/bathroom_towel (bareMetal)
  // should be boosted.
  assert.ok(topIds.includes('kitchen_drinks'), 'icedDrink contact should boost kitchen_drinks');
});

test('cold weather boosts coldWeather items', () => {
  const coldContext = {
    tempF: 10,
    windMph: 30,
    regimen: 'other',
    cycleDay: 10,
    contacts: {}
  };
  const warmContext = {
    tempF: 70,
    windMph: 0,
    regimen: 'other',
    cycleDay: 10,
    contacts: {}
  };
  const coldSwaps = topUnaddressedSwaps(0, coldContext, 8);
  const warmSwaps = topUnaddressedSwaps(0, warmContext, 8);
  // commute_prewarm (bit 3), sleep_blanket (bit 6), sleep_warmers (bit 7)
  // have coldWeather: true and should rank higher in cold contexts.
  const coldTopIds = coldSwaps.slice(0, 4).map((s) => s.id);
  const warmTopIds = warmSwaps.slice(0, 4).map((s) => s.id);
  const coldWeatherItems = ['commute_prewarm', 'sleep_blanket', 'sleep_warmers'];
  const coldCount = coldTopIds.filter((id) => coldWeatherItems.includes(id)).length;
  const warmCount = warmTopIds.filter((id) => coldWeatherItems.includes(id)).length;
  assert.ok(coldCount >= warmCount, 'cold weather should surface cold-weather items');
});

test('topUnaddressedSwaps is deterministic for identical input', () => {
  const context = { tempF: 28, windMph: 15, regimen: 'oxaliplatin', cycleDay: 3, contacts: { bareMetal: true } };
  const a = topUnaddressedSwaps(85, context, 3);
  const b = topUnaddressedSwaps(85, context, 3);
  assert.deepEqual(a, b);
});

test('topUnaddressedSwaps only returns unaddressed items', () => {
  // Mask 0b00000011 = bits 0,1 checked (kitchen_drinks, kitchen_food)
  const swaps = topUnaddressedSwaps(3, {}, 8);
  const ids = swaps.map((s) => s.id);
  assert.ok(!ids.includes('kitchen_drinks'));
  assert.ok(!ids.includes('kitchen_food'));
  assert.equal(swaps.length, 6);
});

// ---------- Full readiness model ----------

test('buildReadinessModel compiles zones, badge, and swaps', () => {
  const model = buildReadinessModel(0, {});
  assert.equal(model.mask, 0);
  assert.equal(model.checked, 0);
  assert.equal(model.total, 8);
  assert.equal(model.badge, '0/8 ready');
  assert.equal(model.allReady, false);
  assert.equal(model.noneReady, true);
  assert.equal(model.zones.length, 4);
  assert.equal(model.hasUnaddressed, true);
  assert.ok(model.topSwaps.length > 0);
});

test('buildReadinessModel marks all-ready correctly', () => {
  const model = buildReadinessModel(255, {});
  assert.equal(model.allReady, true);
  assert.equal(model.noneReady, false);
  assert.equal(model.badge, '8/8 ready');
  assert.equal(model.hasUnaddressed, false);
  assert.equal(model.topSwaps.length, 0);
});

test('buildReadinessModel zone counts are accurate', () => {
  // Mask 0b00001111 = bits 0,1,2,3 (kitchen both + commute both)
  const model = buildReadinessModel(15, {});
  const kitchen = model.zones.find((z) => z.id === 'kitchen');
  const commute = model.zones.find((z) => z.id === 'commute');
  const bathroom = model.zones.find((z) => z.id === 'bathroom');
  const sleep = model.zones.find((z) => z.id === 'sleep');
  assert.equal(kitchen.checkedCount, 2);
  assert.equal(commute.checkedCount, 2);
  assert.equal(bathroom.checkedCount, 0);
  assert.equal(sleep.checkedCount, 0);
});

test('buildReadinessModel is deterministic', () => {
  const ctx = { tempF: 28, windMph: 15, regimen: 'oxaliplatin', cycleDay: 3, contacts: { icedDrink: true } };
  const a = buildReadinessModel(85, ctx);
  const b = buildReadinessModel(85, ctx);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('buildReadinessModel clamps out-of-range masks', () => {
  const high = buildReadinessModel(999, {});
  assert.equal(high.mask, CHECKLIST_MAX_MASK);
  const low = buildReadinessModel(-1, {});
  assert.equal(low.mask, 0);
});

// ---------- Share-link bitmask integration ----------

test('checklist mask round-trips through the plan link codec', () => {
  for (const mask of [0, 1, 85, 170, 255]) {
    const plan = {
      presetId: null,
      regimen: 'oxaliplatin',
      tempF: 28,
      windMph: 15,
      cycleDay: 3,
      cycleCount: 4,
      exposureMinutes: 45,
      contacts: { icedDrink: true, refrigeratedItem: false, bareMetal: true, coldAirInhalation: true },
      checklistMask: mask,
      largeText: false,
      theme: 'light'
    };
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true);
    assert.equal(result.plan.checklistMask, mask);
  }
});

test('checklist mask round-trips through preset plan links', () => {
  const plan = {
    presetId: 'folfox-cold-commute',
    checklistMask: 170,
    largeText: false,
    theme: 'dark'
  };
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.checklistMask, 170);
  assert.equal(result.plan.presetId, 'folfox-cold-commute');
});

// ---------- Handoff integration ----------

function handoffState(overrides = {}) {
  return Object.assign(
    {
      generatedAt: '2027-01-04T12:00:00.000Z',
      demoData: false,
      redFlags: evaluateRedFlags({ tempF: 98.6 }),
      urgentState: deriveUrgentState({ currentUrgent: false, logEntries: [] }, NOW),
      thermalRisk: computeThermalRisk({
        tempF: 28,
        windMph: 15,
        cycleDay: 3,
        cycleCount: 4,
        exposureMinutes: 45,
        regimen: 'oxaliplatin',
        contacts: { icedDrink: true, bareMetal: true }
      }),
      logEntries: [],
      checklistMask: 85,
      mlProbability: 0.05,
      now: NOW
    },
    overrides
  );
}

test('handoff model includes the readiness summary', () => {
  const model = buildShiftHandoffModel(handoffState());
  assert.ok(model.readiness);
  assert.equal(model.readiness.badge, '4/8 ready');
  assert.equal(model.readiness.checked, 4);
  assert.equal(model.readiness.total, 8);
  assert.equal(model.readiness.zones.length, 4);
});

test('handoff text includes the readiness checklist section', () => {
  const text = buildShiftHandoffText(handoffState());
  assert.ok(text.includes('HOME COLD-SAFETY READINESS CHECKLIST'));
  assert.ok(text.includes('4/8 ready'));
  assert.ok(text.includes('Kitchen and Fridge'));
  assert.ok(text.includes('Morning Commute and Car'));
  assert.ok(text.includes('Bathroom and Handwashing'));
  assert.ok(text.includes('Evening Sleep and Warming'));
});

test('handoff html includes the readiness checklist section', () => {
  const html = buildShiftHandoffHtml(handoffState());
  assert.ok(html.includes('Home Cold-Safety Readiness Checklist'));
  assert.ok(html.includes('4/8 ready'));
  assert.ok(html.includes('handoff-readiness-zone'));
});

test('handoff readiness shows top swaps when items are unaddressed', () => {
  const text = buildShiftHandoffText(handoffState({ checklistMask: 0 }));
  assert.ok(text.includes('Top unaddressed swaps'));
});

test('handoff readiness omits top swaps when all items are checked', () => {
  const text = buildShiftHandoffText(handoffState({ checklistMask: 255 }));
  assert.ok(!text.includes('Top unaddressed swaps'));
});

test('handoff readiness includes the non-diagnostic notice', () => {
  const text = buildShiftHandoffText(handoffState());
  assert.ok(text.includes('non-diagnostic'));
  const html = buildShiftHandoffHtml(handoffState());
  assert.ok(html.includes('non-diagnostic'));
});

// ---------- Safety invariants ----------

test('ML urgency hiding invariant is preserved with checklist data present', () => {
  // Urgent current inputs: ML must stay hidden.
  const urgentState = handoffState({
    redFlags: evaluateRedFlags({ tempF: 100.6 }),
    urgentState: deriveUrgentState({ currentUrgent: true, logEntries: [] }, NOW)
  });
  const model = buildShiftHandoffModel(urgentState);
  assert.equal(model.mlNote.hidden, true);
  assert.equal(model.mlNote.text, ML_HIDDEN_NOTICE);

  // Persisted 24h urgency: ML must stay hidden.
  const log = [
    {
      timestamp: '2027-01-04T09:00:00.000Z',
      tempF: 102.5,
      symptom: 'Chills',
      note: '',
      triage: true,
      banner: 'Call Oncology Triage Line Now'
    }
  ];
  const persistedState = handoffState({
    redFlags: evaluateRedFlags({ tempF: 98.6 }),
    urgentState: deriveUrgentState({ currentUrgent: false, logEntries: log }, NOW),
    logEntries: log
  });
  const persistedModel = buildShiftHandoffModel(persistedState);
  assert.equal(persistedModel.mlNote.hidden, true);

  // The readiness data must not interfere with ML hiding.
  assert.ok(persistedModel.readiness);
  assert.equal(persistedModel.readiness.badge, '4/8 ready');
});

test('oxaliplatin days 1-5 Moderate floor is preserved with checklist data', () => {
  const thermalRisk = computeThermalRisk({
    tempF: 70,
    windMph: 0,
    cycleDay: 3,
    cycleCount: 1,
    exposureMinutes: 10,
    regimen: 'oxaliplatin',
    contacts: {}
  });
  assert.equal(thermalRisk.floor.applied, true);
  assert.ok(thermalRisk.score >= MODERATE_FLOOR);

  const model = buildShiftHandoffModel(handoffState({ thermalRisk }));
  assert.ok(model.readiness);
  assert.equal(model.regimen.oxaliplatinAcute, true);
});

test('demo data stamp is preserved on handoff with checklist data', () => {
  const demoModel = buildShiftHandoffModel(handoffState({ demoData: true }));
  assert.equal(demoModel.demoDataStamp, DEMO_DATA_STAMP);
  const demoText = buildShiftHandoffText(handoffState({ demoData: true }));
  assert.ok(demoText.includes(DEMO_DATA_STAMP));
});

test('checklist data carries zero PHI (only boolean bitmask)', () => {
  const model = buildReadinessModel(170, {});
  const serialized = JSON.stringify(model);
  // No names, notes, or free-text fields.
  assert.ok(!serialized.includes('name'));
  assert.ok(!serialized.includes('note'));
  assert.ok(!serialized.includes('patient'));
  // The mask is just an integer.
  assert.equal(typeof model.mask, 'number');
});

test('handoff text with checklist contains no em or en dashes', () => {
  const text = buildShiftHandoffText(handoffState());
  assert.ok(!text.includes('\u2014'));
  assert.ok(!text.includes('\u2013'));
});

test('handoff html with checklist contains no em or en dashes', () => {
  const html = buildShiftHandoffHtml(handoffState());
  assert.ok(!html.includes('\u2014'));
  assert.ok(!html.includes('\u2013'));
});

test('readiness engine output contains no em or en dashes', () => {
  const model = buildReadinessModel(85, { tempF: 28, regimen: 'oxaliplatin', cycleDay: 3 });
  const serialized = JSON.stringify(model);
  assert.ok(!serialized.includes('\u2014'));
  assert.ok(!serialized.includes('\u2013'));
});

// ---------- Edge cases ----------

test('buildReadinessModel handles empty context gracefully', () => {
  assert.doesNotThrow(() => buildReadinessModel(0));
  assert.doesNotThrow(() => buildReadinessModel(0, null));
  assert.doesNotThrow(() => buildReadinessModel(0, undefined));
});

test('topUnaddressedSwaps handles empty context gracefully', () => {
  assert.doesNotThrow(() => topUnaddressedSwaps(0));
  assert.doesNotThrow(() => topUnaddressedSwaps(0, null));
});

test('non-oxaliplatin regimens do not boost oxaliplatinAcute items', () => {
  const oxContext = { tempF: 70, windMph: 0, regimen: 'oxaliplatin', cycleDay: 3, contacts: {} };
  const taxContext = { tempF: 70, windMph: 0, regimen: 'taxane', cycleDay: 3, contacts: {} };
  const oxSwaps = topUnaddressedSwaps(0, oxContext, 8);
  const taxSwaps = topUnaddressedSwaps(0, taxContext, 8);
  // Kitchen items should rank higher for oxaliplatin day 3 than for taxane.
  const oxKitchenRank = oxSwaps.findIndex((s) => s.id === 'kitchen_drinks');
  const taxKitchenRank = taxSwaps.findIndex((s) => s.id === 'kitchen_drinks');
  assert.ok(oxKitchenRank <= taxKitchenRank, 'kitchen should rank higher for oxaliplatin acute window');
});
