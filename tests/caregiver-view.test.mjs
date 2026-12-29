import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caregiverLinks, urgentCard } from '../src/caregiver-view.js';
import { handoffSafetyBanner } from '../src/engine/handoff.js';
import { DEMO_DATA_STAMP, formatLocalTime } from '../src/engine/export.js';
import {
  evaluateRedFlags, resolveActiveTriage, GUIDANCE_911, GUIDANCE_FEVER,
  GUIDANCE_HYPOTHERMIA, URGENT_WINDOW_MS
} from '../src/engine/neutropenia.js';

const now = Date.parse('2027-01-02T12:00:00Z');
const at = (age) => new Date(now - age).toISOString();
function logged(age, input, provenance = 'user') {
  const flags = evaluateRedFlags(input);
  return {
    timestamp: at(age), provenance, tempF: flags.tempF, triage: flags.urgent,
    tier: flags.tier, banner: flags.banner, reasonLabels: flags.reasonLabels,
    hypothermia: flags.hypothermia, symptom: 'None'
  };
}

function card(input, logEntries = [], demo = false, acknowledgedAt = null) {
  const current = evaluateRedFlags(input);
  const resolved = resolveActiveTriage({ current, logEntries, acknowledgedAt }, now);
  return urgentCard(resolved, current, demo);
}

const emergency = logged(5000, { tempF: 101.5, chestPain: true });
const fever = logged(3000, { tempF: 100.4 });
const cold = logged(2000, { tempF: 94.7 });
const normal = logged(1000, { tempF: 98.4 });

test('persisted emergency keeps its own time, temperature, reason and origin under the default demo', () => {
  const html = card({ tempF: 98.9 }, [emergency, fever, cold, normal], true);
  for (const value of [GUIDANCE_911, 'Your log', formatLocalTime(emergency.timestamp),
    '101.5 F', 'Chest pain', '2 more active alerts', 'urgent-ack']) {
    assert.ok(html.includes(value), value);
  }
  assert.doesNotMatch(html, /98.9|98.4|DEMO DATA|cold risk|practice-jump|Not entered|oncology line now/i);
});

test('a logged fever wins over a lower planner reading and retains the medication warning', () => {
  const html = card({ tempF: 94.5 }, [fever, normal]);
  assert.ok(html.includes(GUIDANCE_FEVER));
  assert.match(html, /100.4 F/);
  assert.doesNotMatch(html, /94.5 F/);
});

test('isolated low reading remains urgent after a normal reading', () => {
  const html = card({}, [cold, normal]);
  assert.ok(html.includes(GUIDANCE_HYPOTHERMIA));
  assert.match(html, /94.7 F/);
  assert.doesNotMatch(html, /Temperature not entered|98.4 F/);
});

test('95 F and a normal log do not activate the urgent view', () => {
  assert.equal(card({ tempF: 95 }, [normal]), '');
});

for (const key of ['shortnessOfBreath', 'confusion', 'chestPain', 'bleeding']) {
  test(key + ' wins over fever and cannot be dismissed as a log event', () => {
    const html = card({ tempF: 100.4, [key]: true });
    assert.match(html, /Current planner/);
    assert.ok(html.includes(GUIDANCE_911));
    assert.doesNotMatch(html, /urgent-ack|practice-jump|Demo/);
  });
}

test('a low reading with current emergency symptoms retains both instructions', () => {
  const html = card({ tempF: 94.7, confusion: true });
  assert.match(html, /Call 911.*below 95 F/);
  assert.match(html, /94.7 F/);
});

test('an absent or invalid planner temperature never borrows a saved temperature', () => {
  assert.match(card({ confusion: true }, [normal]), /Temperature not entered/);
  const invalid = card({ tempInvalid: true, confusion: true }, [normal]);
  assert.match(invalid, /Invalid temperature/);
  assert.doesNotMatch(invalid, /98.4 F/);
});

test('only active log entries can be acknowledged', () => {
  assert.equal(card({}, [emergency], false, at(3000)), '');
  assert.equal(card({}, [logged(URGENT_WINDOW_MS, { chestPain: true })]), '');
  const html = card({ tempC: 38 }, [emergency], false, at(3000));
  assert.ok(html.includes(GUIDANCE_FEVER));
  assert.doesNotMatch(html, /urgent-ack|911/);
});

test('demo planner remains labeled and discloses a concurrent personal log alert', () => {
  const html = card({ tempF: 98.4, confusion: true }, [fever], true);
  assert.ok(html.includes(DEMO_DATA_STAMP));
  assert.match(html, /Demo planner/);
  assert.match(html, /Your log has 1 more active alert\./);
});

test('demo and legacy log entries never inherit personal provenance from the planner', () => {
  const demo = card({}, [{ ...fever, provenance: 'demo' }]);
  assert.match(demo, /Demo log/);
  assert.ok(demo.includes(DEMO_DATA_STAMP));
  const legacy = card({}, [{ ...fever, provenance: undefined }]);
  assert.match(legacy, /Saved log/);
  assert.doesNotMatch(legacy, /Your log|Demo log/);
});

test('a stored reason is escaped, and the urgent card never reads the note', () => {
  const entry = { ...fever, reasonLabels: ['<b>test</b>'], get note() { assert.fail('note read'); } };
  const html = card({}, [entry]);
  assert.match(html, /&lt;b&gt;test&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>/);
});

test('the handoff distinguishes an empty planner from saved readings', () => {
  const banner = handoffSafetyBanner({ redFlags: evaluateRedFlags({}), logEntries: [normal], now });
  assert.equal(banner.tier, 'monitor');
  assert.match(banner.banner, /Planner temperature not entered/);
  assert.match(banner.guidance, /log below/);
});

test('all caregiver shortcuts reach existing sections and practice disappears during an alert', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const urgent of [true, false]) {
    const html = caregiverLinks(urgent);
    const targets = Array.from(html.matchAll(/href="#([^"]+)"/g), match => match[1]);
    assert.deepEqual(targets, ['log-section', 'handoff-section', 'quick-ref-section',
      ...(urgent ? [] : ['trajectory-section'])]);
    for (const target of targets) assert.ok(index.includes('id="' + target + '"'));
  }
});

test('the caregiver view is available offline', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./src/caregiver-view.js'"));
});
