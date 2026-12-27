// Tests for the zero-backend shareable caregiver plan links (#plan=).
// Covers round-trip encoding, strict decoding, PHI-free schema, and a wide
// hostile/malformed fuzz corpus that must always fail safely without throwing.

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

function customPlan(overrides = {}) {
  return Object.assign(
    {
      presetId: null,
      regimen: 'oxaliplatin',
      tempF: 28,
      windMph: 15,
      cycleDay: 3,
      cycleCount: 4,
      exposureMinutes: 45,
      contacts: { icedDrink: true, refrigeratedItem: false, bareMetal: true, coldAirInhalation: true },
      largeText: false,
      theme: 'light'
    },
    overrides
  );
}

// ---------- Round-trip ----------

test('custom plan round-trips exactly through encode then decode', () => {
  const plan = customPlan({ tempF: 28.5, windMph: 12.5, exposureMinutes: 45 });
  const payload = encodePlan(plan);
  const result = decodePlan(payload);
  assert.equal(result.ok, true);
  assert.equal(result.plan.presetId, null);
  assert.equal(result.plan.regimen, 'oxaliplatin');
  assert.equal(result.plan.tempF, 28.5);
  assert.equal(result.plan.windMph, 12.5);
  assert.equal(result.plan.cycleDay, 3);
  assert.equal(result.plan.cycleCount, 4);
  assert.equal(result.plan.exposureMinutes, 45);
  assert.deepEqual(result.plan.contacts, plan.contacts);
  assert.equal(result.plan.largeText, false);
  assert.equal(result.plan.theme, 'light');
});

test('every curated preset round-trips and keeps its identity', () => {
  for (const preset of PRESETS) {
    const plan = customPlan({ presetId: preset.id, largeText: true, theme: 'dark' });
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true, 'preset ' + preset.id + ' should decode');
    assert.equal(result.plan.presetId, preset.id);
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

test('encodePlan sanitizes out-of-range input into a decodable payload', () => {
  const plan = customPlan({ tempF: 9999, windMph: -5, cycleDay: 0, cycleCount: 999, exposureMinutes: -10 });
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.tempF, 120);
  assert.equal(result.plan.windMph, 0);
  assert.equal(result.plan.cycleDay, 1);
  assert.equal(result.plan.cycleCount, 24);
  assert.equal(result.plan.exposureMinutes, 0);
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

test('buildPlanUrl strips any existing hash before appending the plan', () => {
  const url = buildPlanUrl(customPlan(), 'https://example.com/app/#old=1');
  assert.ok(url.startsWith('https://example.com/app/#plan='));
  assert.ok(!url.includes('#old=1'));
});

test('extractPlanPayload reads the payload and ignores other hashes', () => {
  const hash = buildPlanHash(customPlan());
  assert.equal(extractPlanPayload(hash), hash.slice(PLAN_HASH_PREFIX.length));
  assert.equal(extractPlanPayload('#section-2'), null);
  assert.equal(extractPlanPayload(''), null);
  assert.equal(extractPlanPayload(null), null);
  assert.equal(extractPlanPayload(undefined), null);
});

// ---------- PHI-free schema ----------

test('the plan link note states links are non-identifying and never carry PHI', () => {
  assert.ok(PLAN_LINK_NOTE.includes('non-identifying'));
  assert.ok(PLAN_LINK_NOTE.includes('never contain names'));
});

test('an encoded payload only ever contains the allowed scenario keys', () => {
  const allowed = new Set(['p', 'r', 't', 'w', 'd', 'n', 'e', 'k', 'l', 'h']);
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

// ---------- Hostile / malformed fuzz corpus (must fail safely, never throw) ----------

const HOSTILE_PAYLOADS = [
  ['empty string', ''],
  ['version only, no dot', '1'],
  ['empty version', '.p=custom&l=0&h=light'],
  ['wrong version 2', '2.p=custom&l=0&h=light'],
  ['wrong version 0', '0.p=custom&l=0&h=light'],
  ['non-numeric version', 'v1.p=custom&l=0&h=light'],
  ['empty body', '1.'],
  ['key with no value', '1.p'],
  ['empty value', '1.p='],
  ['preset missing view prefs', '1.p=custom'],
  ['preset missing theme', '1.p=custom&l=0'],
  ['bad theme value', '1.p=custom&l=0&h=blue'],
  ['bad large-text flag', '1.p=custom&l=2&h=light'],
  ['extra key on preset branch', '1.p=folfox-cold-commute&l=0&h=light&extra=1'],
  ['unknown preset id', '1.p=nonexistentpreset&l=0&h=light'],
  ['bad regimen enum', '1.p=custom&r=platinum&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['temperature way too high', '1.p=custom&r=oxaliplatin&t=9999&w=15&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['temperature way too low', '1.p=custom&r=oxaliplatin&t=-999&w=15&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['temperature non-numeric', '1.p=custom&r=oxaliplatin&t=abc&w=15&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['temperature with two dots', '1.p=custom&r=oxaliplatin&t=1.5.3&w=15&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['wind negative', '1.p=custom&r=oxaliplatin&t=28&w=-5&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['wind too high', '1.p=custom&r=oxaliplatin&t=28&w=500&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['cycle day zero', '1.p=custom&r=oxaliplatin&t=28&w=15&d=0&n=4&e=45&k=5&l=0&h=light'],
  ['cycle day too high', '1.p=custom&r=oxaliplatin&t=28&w=15&d=99&n=4&e=45&k=5&l=0&h=light'],
  ['cycle day non-integer', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3.5&n=4&e=45&k=5&l=0&h=light'],
  ['cycle count zero', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=0&e=45&k=5&l=0&h=light'],
  ['cycle count too high', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=99&e=45&k=5&l=0&h=light'],
  ['exposure negative', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=-1&k=5&l=0&h=light'],
  ['exposure too high', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=9999&k=5&l=0&h=light'],
  ['bitmask too high', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=16&l=0&h=light'],
  ['bitmask negative', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=-1&l=0&h=light'],
  ['bitmask non-integer', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=3.5&l=0&h=light'],
  ['PHI name key injection', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light&name=Alice'],
  ['PHI note key injection', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light&note=secret'],
  ['PHI patient key injection', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light&patient=John'],
  ['ML score key injection', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light&ml=0.9149'],
  ['duplicate key', '1.p=custom&p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light'],
  ['custom branch missing theme', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0'],
  ['custom branch missing contacts', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&l=0&h=light'],
  ['XSS in preset id', '1.p=<script>alert(1)</script>&l=0&h=light'],
  ['XSS trailing payload', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light"><script>'],
  ['proto pollution key', '1.p=__proto__&l=0&h=light'],
  ['constructor key', '1.p=constructor&l=0&h=light'],
  ['emoji in preset id', '1.p=\u{1F600}&l=0&h=light'],
  ['over-long body', '1.' + 'a'.repeat(500)],
  ['over-long via extra key', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light&x=' + 'y'.repeat(400)],
  ['fragment injected into theme', '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&l=0&h=light#frag'],
  ['null payload', null],
  ['undefined payload', undefined],
  ['numeric payload', 123],
  ['object payload', { p: 'custom' }],
  ['array payload', ['1.p=custom']]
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
