// Tests for the zero-backend shareable caregiver plan links (#plan=).
// Covers round-trip encoding, strict decoding, PHI-free schema, the readiness
// checklist bitmask, and a wide hostile/malformed fuzz corpus that must always
// fail safely without throwing.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  encodePlan,
  buildPlanHash,
  buildPlanUrl,
  extractPlanPayload,
  decodePlan,
  contactsToBitmask,
  bitmaskToContacts,
  PLAN_HASH_PREFIX,
  PLAN_LINK_NOTE,
  PLAN_SCHEMA_VERSION
} from '../src/engine/share-link.js';
import { PRESETS } from '../src/engine/presets.js';
import { CHECKLIST_MAX_MASK } from '../src/engine/readiness-checklist.js';
import { respiratoryExposureIndex } from '../src/engine/neutropenia.js';

function customPlan(overrides = {}) {
  return Object.assign(
    {
      presetId: null,
      regimen: 'oxaliplatin',
      tempF: 28,
      windMph: 15,
      cycleDay: 3,
      cycleCount: 4,
      cycleLength: 21,
      exposureMinutes: 45,
      contacts: { icedDrink: true, refrigeratedItem: false, bareMetal: true, coldAirInhalation: true },
      checklistMask: 0,
      timelineCycle: 1,
      largeText: false,
      theme: 'light'
    },
    overrides
  );
}

// ---------- Round-trip ----------

test('custom plan round-trips exactly through encode then decode', () => {
  const plan = customPlan({ tempF: 28.5, windMph: 12.5, exposureMinutes: 45, checklistMask: 85, timelineCycle: 7 });
  const payload = encodePlan(plan);
  const result = decodePlan(payload);
  assert.equal(result.ok, true);
  assert.equal(result.plan.presetId, null);
  assert.equal(result.plan.regimen, 'oxaliplatin');
  assert.equal(result.plan.tempF, 28.5);
  assert.equal(result.plan.windMph, 12.5);
  assert.equal(result.plan.cycleDay, 3);
  assert.equal(result.plan.cycleCount, 4);
  assert.equal(result.plan.cycleLength, 21);
  assert.equal(result.plan.exposureMinutes, 45);
  assert.deepEqual(result.plan.contacts, plan.contacts);
  assert.equal(result.plan.checklistMask, 85);
  assert.equal(result.plan.timelineCycle, 7);
  assert.equal(result.plan.largeText, false);
  assert.equal(result.plan.theme, 'light');
});

test('the selected cycle length (7/14/21/28) survives the share link (P1 #18)', () => {
  for (const cycleLength of [7, 14, 21, 28]) {
    const plan = customPlan({ cycleLength, regimen: 'taxane', cycleDay: 5, cycleCount: 6 });
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true, 'cycle length ' + cycleLength + ' should round-trip');
    assert.equal(result.plan.cycleLength, cycleLength);
  }
});

test('a weekly custom plan no longer silently becomes a 21-day plan', () => {
  const plan = customPlan({ cycleLength: 7, regimen: 'taxane', cycleDay: 5, cycleCount: 6 });
  const payload = encodePlan(plan);
  assert.ok(payload.includes('cl=7'));
  const result = decodePlan(payload);
  assert.equal(result.ok, true);
  assert.equal(result.plan.cycleLength, 7);
});

test('every curated preset round-trips and keeps its identity', () => {
  for (const preset of PRESETS) {
    const plan = customPlan({ presetId: preset.id, checklistMask: 255, timelineCycle: 5, largeText: true, theme: 'dark' });
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true, 'preset ' + preset.id + ' should decode');
    assert.equal(result.plan.presetId, preset.id);
    assert.equal(result.plan.checklistMask, 255);
    assert.equal(result.plan.timelineCycle, 5);
    assert.equal(result.plan.largeText, true);
    assert.equal(result.plan.theme, 'dark');
    // Scenario values come from the preset itself.
    assert.equal(result.plan.tempF, preset.thermal.tempF);
    assert.equal(result.plan.cycleDay, preset.thermal.cycleDay);
    assert.deepEqual(result.plan.contacts, {
      icedDrink: Boolean(preset.thermal.contacts.icedDrink),
      refrigeratedItem: Boolean(preset.thermal.contacts.refrigeratedItem),
      bareMetal: Boolean(preset.thermal.contacts.bareMetal),
      coldAirInhalation: Boolean(preset.thermal.contacts.coldAirInhalation)
    });
  }
});

test('all 16 contact bitmask combinations round-trip', () => {
  for (let mask = 0; mask < 16; mask++) {
    const contacts = bitmaskToContacts(mask);
    assert.equal(contactsToBitmask(contacts), mask);
    const plan = customPlan({ contacts });
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true);
    assert.deepEqual(result.plan.contacts, contacts);
  }
});

test('all 256 checklist bitmask combinations round-trip', () => {
  for (let mask = 0; mask <= CHECKLIST_MAX_MASK; mask++) {
    const plan = customPlan({ checklistMask: mask });
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true, 'checklist mask ' + mask + ' should round-trip');
    assert.equal(result.plan.checklistMask, mask);
  }
});

test('encodePlan sanitizes out-of-range input into a decodable payload', () => {
  const plan = customPlan({ tempF: 9999, windMph: -5, cycleDay: 0, cycleCount: 999, exposureMinutes: -10, checklistMask: 9999 });
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.tempF, 120);
  assert.equal(result.plan.windMph, 0);
  assert.equal(result.plan.cycleDay, 1);
  assert.equal(result.plan.cycleCount, 24);
  assert.equal(result.plan.exposureMinutes, 0);
  assert.equal(result.plan.checklistMask, CHECKLIST_MAX_MASK);
});

test('encodePlan sanitizes negative checklist mask to 0', () => {
  const plan = customPlan({ checklistMask: -5 });
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.checklistMask, 0);
});

test('encodePlan is deterministic for identical input', () => {
  const a = encodePlan(customPlan());
  const b = encodePlan(customPlan());
  assert.equal(a, b);
});

test('buildPlanHash prefixes the payload with #plan=', () => {
  const hash = buildPlanHash(customPlan());
  assert.ok(hash.startsWith(PLAN_HASH_PREFIX));
  assert.ok(hash.startsWith('#plan=' + PLAN_SCHEMA_VERSION + '.'));
});

test('buildPlanUrl strips any existing hash and unrelated query params (P1 #12)', () => {
  const url = buildPlanUrl(customPlan(), 'https://example.com/app/#old=1');
  assert.ok(url.startsWith('https://example.com/app/#plan='));
  assert.ok(!url.includes('#old=1'));
  const withQuery = buildPlanUrl(customPlan(), 'https://example.com/app/?audit=example&utm_source=x#old=1');
  assert.ok(withQuery.startsWith('https://example.com/app/#plan='));
  assert.ok(!withQuery.includes('audit=example'));
  assert.ok(!withQuery.includes('utm_source'));
});

test('extractPlanPayload reads the payload and ignores other hashes', () => {
  const hash = buildPlanHash(customPlan());
  assert.equal(extractPlanPayload(hash), hash.slice(PLAN_HASH_PREFIX.length));
  assert.equal(extractPlanPayload('#section-2'), null);
  assert.equal(extractPlanPayload(''), null);
  assert.equal(extractPlanPayload(null), null);
  assert.equal(extractPlanPayload(undefined), null);
});

// ---------- Schema v5: respiratory exposure inputs, unit, and language ----------

test('v5 custom plan round-trips the respiratory exposure inputs, unit, and language exactly (F-2)', () => {
  const plan = customPlan({
    crowdDensity: 0.9,
    ventilation: 0.2,
    maskTier: 'kn95',
    humidityPct: 25,
    oralTempUnit: 'C',
    lang: 'es'
  });
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.crowdDensity, 0.9);
  assert.equal(result.plan.ventilation, 0.2);
  assert.equal(result.plan.maskTier, 'kn95');
  assert.equal(result.plan.humidityPct, 25);
  assert.equal(result.plan.oralTempUnit, 'C');
  assert.equal(result.plan.lang, 'es');
});

test('v5 share link reproduces the sender exposure index 62.1 with mask kn95, unit C, lang es (F-2)', () => {
  // Sender: crowd 90, ventilation 20, mask kn95, humidity 25 -> index 62.1.
  const sender = customPlan({
    crowdDensity: 0.9,
    ventilation: 0.2,
    maskTier: 'kn95',
    humidityPct: 25,
    oralTempUnit: 'C',
    lang: 'es'
  });
  const senderIndex = respiratoryExposureIndex({
    crowdDensity: sender.crowdDensity,
    ventilation: sender.ventilation,
    maskTier: sender.maskTier,
    humidityPct: sender.humidityPct
  }).index;
  assert.equal(senderIndex, 62.1);
  // Fresh recipient decodes the link and recomputes the identical index.
  const received = decodePlan(encodePlan(sender));
  assert.equal(received.ok, true);
  const recipientIndex = respiratoryExposureIndex({
    crowdDensity: received.plan.crowdDensity,
    ventilation: received.plan.ventilation,
    maskTier: received.plan.maskTier,
    humidityPct: received.plan.humidityPct
  }).index;
  assert.equal(recipientIndex, senderIndex);
  assert.equal(recipientIndex, 62.1);
  assert.equal(received.plan.maskTier, 'kn95');
  assert.equal(received.plan.oralTempUnit, 'C');
  assert.equal(received.plan.lang, 'es');
});

test('v5 preset links carry the oral-temp unit and language on the preset branch', () => {
  const plan = customPlan({ presetId: PRESETS[0].id, oralTempUnit: 'C', lang: 'es' });
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.presetId, PRESETS[0].id);
  assert.equal(result.plan.oralTempUnit, 'C');
  assert.equal(result.plan.lang, 'es');
});

test('v1-v4 links decode the new fields with the neutral custom defaults (backwards compatible)', () => {
  // A v4 custom payload (no v5 keys) still decodes, filling safe defaults.
  const v4 = '4.p=custom&r=taxane&t=33.3&w=12.5&d=7&n=5&e=45&k=5&cl=14&c=3&y=9&l=1&h=dark';
  const result = decodePlan(v4);
  assert.equal(result.ok, true);
  assert.equal(result.plan.crowdDensity, 0.4);
  assert.equal(result.plan.ventilation, 0.5);
  assert.equal(result.plan.maskTier, 'none');
  assert.equal(result.plan.humidityPct, 40);
  assert.equal(result.plan.oralTempUnit, 'F');
  assert.equal(result.plan.lang, 'en');
});

test('v5 respiratory and view keys are rejected on a v4 payload (fail closed)', () => {
  const base = '4.p=custom&r=taxane&t=33.3&w=12.5&d=7&n=5&e=45&k=5&cl=14&c=3&y=9&l=1&h=dark';
  for (const extra of ['&cr=90', '&vt=20', '&m=kn95', '&hu=25', '&u=C', '&lg=es']) {
    const result = decodePlan(base + extra);
    assert.equal(result.ok, false, 'v4 payload carrying ' + extra + ' must be rejected');
  }
});

test('v5 payloads with out-of-range or wrong-typed respiratory fields fail closed', () => {
  const base = '5.p=custom&r=taxane&t=33.3&w=12.5&d=7&n=5&e=45&k=5&cl=14&c=3&y=9&l=1&h=dark&cr=90&vt=20&m=kn95&hu=25&u=C&lg=es';
  assert.equal(decodePlan(base).ok, true, 'well-formed v5 payload decodes');
  for (const bad of [
    base.replace('cr=90', 'cr=101'),
    base.replace('cr=90', 'cr=-1'),
    base.replace('cr=90', 'cr=9.5'),
    base.replace('vt=20', 'vt=200'),
    base.replace('m=kn95', 'm=paper'),
    base.replace('hu=25', 'hu=101'),
    base.replace('u=C', 'u=K'),
    base.replace('lg=es', 'lg=fr')
  ]) {
    assert.equal(decodePlan(bad).ok, false, 'bad v5 field must be rejected: ' + bad);
  }
});

// ---------- PHI-free schema ----------

test('the plan link note states links are non-identifying and never carry PHI', () => {
  assert.ok(PLAN_LINK_NOTE.includes('non-identifying'));
  assert.ok(PLAN_LINK_NOTE.includes('never contain names'));
});

test('an encoded payload only ever contains the allowed scenario keys', () => {
  const allowed = new Set(['p', 'r', 't', 'w', 'd', 'n', 'e', 'k', 'cl', 'c', 'y', 'l', 'h', 'cr', 'vt', 'm', 'hu', 'u', 'lg']);
  for (const plan of [customPlan(), customPlan({ presetId: PRESETS[0].id })]) {
    const payload = encodePlan(plan);
    const body = payload.slice(payload.indexOf('.') + 1);
    for (const pair of body.split('&')) {
      const key = pair.split('=')[0];
      assert.ok(allowed.has(key), 'unexpected key ' + key + ' in payload');
    }
  }
});

test('the schema has no field for names, notes, log entries, or ML scores', () => {
  const payload = encodePlan(customPlan());
  for (const forbidden of ['name', 'note', 'patient', 'log', 'ml', 'auc', 'brier', 'prob']) {
    assert.ok(!payload.includes(forbidden + '='), 'payload must not carry ' + forbidden);
  }
});

test('the checklist bitmask is a single integer key with no PHI', () => {
  const payload = encodePlan(customPlan({ checklistMask: 170 }));
  assert.ok(payload.includes('c=170'));
  // The bitmask is just a number; no boolean labels or zone names leak.
  assert.ok(!payload.includes('kitchen'));
  assert.ok(!payload.includes('commute'));
  assert.ok(!payload.includes('bathroom'));
  assert.ok(!payload.includes('sleep'));
});

// ---------- Hostile / malformed fuzz corpus (must fail safely, never throw) ----------

const HOSTILE_PAYLOADS = [
  ['empty string', ''],
  ['version only, no dot', '3'],
  ['empty version', '.p=custom&c=0&y=1&l=0&h=light'],
  ['v1 payload carrying the v2-only checklist key', '1.p=custom&c=0&l=0&h=light'],
  ['v2 payload carrying the v3-only timeline cycle key', '2.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=5&l=0&h=light'],
  ['v3 payload missing the timeline cycle key', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&l=0&h=light'],
  ['wrong version 0', '0.p=custom&c=0&l=0&h=light'],
  ['wrong version 6', '6.p=custom&c=0&y=1&l=0&h=light'],
  ['v3 payload carrying the v4-only cycle length key', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&cl=7&c=0&y=1&l=0&h=light'],
  ['v4 custom payload missing the cycle length key', '4.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['bad cycle length value', '4.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&cl=10&c=0&y=1&l=0&h=light'],
  ['non-integer cycle length', '4.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&cl=7.5&c=0&y=1&l=0&h=light'],
  ['non-numeric version', 'v3.p=custom&c=0&y=1&l=0&h=light'],
  ['empty body', '3.'],
  ['key with no value', '3.p'],
  ['empty value', '3.p='],
  ['preset missing view prefs', '3.p=custom&c=0'],
  ['preset missing theme', '3.p=custom&c=0&y=1&l=0'],
  ['preset missing checklist', '3.p=custom&y=1&l=0&h=light'],
  ['bad theme value', '3.p=custom&c=0&y=1&l=0&h=blue'],
  ['bad large-text flag', '3.p=custom&c=0&y=1&l=2&h=light'],
  ['bad checklist mask non-integer', '3.p=custom&c=3.5&y=1&l=0&h=light'],
  ['bad checklist mask negative', '3.p=custom&c=-1&y=1&l=0&h=light'],
  ['bad checklist mask too high', '3.p=custom&c=256&y=1&l=0&h=light'],
  ['bad checklist mask non-numeric', '3.p=custom&c=abc&y=1&l=0&h=light'],
  ['bad timeline cycle zero', '3.p=custom&c=0&y=0&l=0&h=light'],
  ['bad timeline cycle too high', '3.p=custom&c=0&y=13&l=0&h=light'],
  ['bad timeline cycle negative', '3.p=custom&c=0&y=-1&l=0&h=light'],
  ['bad timeline cycle non-integer', '3.p=custom&c=0&y=3.5&l=0&h=light'],
  ['bad timeline cycle non-numeric', '3.p=custom&c=0&y=abc&l=0&h=light'],
  ['extra key on preset branch', '3.p=folfox-cold-commute&c=0&y=1&l=0&h=light&extra=1'],
  ['unknown preset id', '3.p=nonexistentpreset&c=0&y=1&l=0&h=light'],
  ['bad regimen enum', '3.p=custom&r=platinum&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['temperature way too high', '3.p=custom&r=oxaliplatin&t=9999&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['temperature way too low', '3.p=custom&r=oxaliplatin&t=-999&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['temperature non-numeric', '3.p=custom&r=oxaliplatin&t=abc&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['temperature with two dots', '3.p=custom&r=oxaliplatin&t=1.5.3&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['wind negative', '3.p=custom&r=oxaliplatin&t=28&w=-5&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['wind too high', '3.p=custom&r=oxaliplatin&t=28&w=500&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['cycle day zero', '3.p=custom&r=oxaliplatin&t=28&w=15&d=0&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['cycle day too high', '3.p=custom&r=oxaliplatin&t=28&w=15&d=99&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['cycle day non-integer', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3.5&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['cycle count zero', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=0&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['cycle count too high', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=99&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['exposure negative', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=-1&k=5&c=0&y=1&l=0&h=light'],
  ['exposure too high', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=9999&k=5&c=0&y=1&l=0&h=light'],
  ['bitmask too high', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=16&c=0&y=1&l=0&h=light'],
  ['bitmask negative', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=-1&c=0&y=1&l=0&h=light'],
  ['bitmask non-integer', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=3.5&c=0&y=1&l=0&h=light'],
  ['PHI name key injection', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light&name=Alice'],
  ['PHI note key injection', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light&note=secret'],
  ['PHI patient key injection', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light&patient=John'],
  ['ML score key injection', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light&ml=0.9149'],
  ['duplicate key', '3.p=custom&p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light'],
  ['duplicate checklist key', '3.p=custom&c=0&c=255&y=1&l=0&h=light'],
  ['duplicate timeline cycle key', '3.p=custom&c=0&y=1&y=5&l=0&h=light'],
  ['custom branch missing theme', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0'],
  ['custom branch missing contacts', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&c=0&y=1&l=0&h=light'],
  ['custom branch missing checklist', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&y=1&l=0&h=light'],
  ['custom branch missing timeline cycle', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&l=0&h=light'],
  ['XSS in preset id', '3.p=<script>alert(1)</script>&c=0&y=1&l=0&h=light'],
  ['XSS trailing payload', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light"><script>'],
  ['proto pollution key', '3.p=__proto__&c=0&y=1&l=0&h=light'],
  ['constructor key', '3.p=constructor&c=0&y=1&l=0&h=light'],
  ['emoji in preset id', '3.p=\u{1F600}&c=0&y=1&l=0&h=light'],
  ['over-long body', '3.' + 'a'.repeat(500)],
  ['over-long via extra key', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light&x=' + 'y'.repeat(400)],
  ['fragment injected into theme', '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=1&l=0&h=light#frag'],
  ['null payload', null],
  ['undefined payload', undefined],
  ['numeric payload', 123],
  ['object payload', { p: 'custom' }],
  ['array payload', ['3.p=custom']]
];

test('hostile fuzz corpus has at least 40 entries', () => {
  assert.ok(HOSTILE_PAYLOADS.length >= 40, 'expected 40+ hostile payloads, got ' + HOSTILE_PAYLOADS.length);
});

for (const [label, payload] of HOSTILE_PAYLOADS) {
  test('hostile payload fails safely without throwing: ' + label, () => {
    let result;
    assert.doesNotThrow(() => {
      result = decodePlan(payload);
    });
    assert.equal(result.ok, false, 'payload should be rejected: ' + label);
    assert.equal(result.plan, undefined);
  });
}

test('decodePlan never throws across a seeded random byte fuzz', () => {
  // Deterministic pseudo-random byte strings (no platform randomness).
  let seed = 12345;
  const next = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  const alphabet = 'abcXYZ019=&.%#_-!<>"\'()';
  for (let i = 0; i < 200; i++) {
    const len = next() % 40;
    let s = '';
    for (let j = 0; j < len; j++) {
      s += alphabet[next() % alphabet.length];
    }
    let result;
    assert.doesNotThrow(() => {
      result = decodePlan(s);
    });
    assert.equal(typeof result.ok, 'boolean');
  }
});
