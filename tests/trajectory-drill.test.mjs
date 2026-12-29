// Tests for the 12-Hour Temperature Trajectory and Caregiver Escalation Drill:
// band edges, unit conversion, change arithmetic, crossings, the three
// practice cases against the real triage engine, browser-storage isolation,
// and EN/ES parity down to the rendered text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import * as T from '../src/engine/trajectory-drill.js';
import * as N from '../src/engine/neutropenia.js';
import { renderTrajectoryChart, renderLivePanel, renderDrillPanel, chartSummary } from '../src/trajectory-view.js';
import { celsiusToFahrenheit } from '../src/engine/thermal-risk.js';
import { DEMO_DATA_STAMP } from '../src/engine/export.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const NOW = Date.parse('2027-01-05T18:00:00.000Z');
const MIN = 60 * 1000;
const LANGS = ['en', 'es'];
const UNITS = ['F', 'C'];
const CASES = ['climb', 'cold', 'override'];

function entry(minutesAgo, tempF, symptom = 'None', extra = {}) {
  const keys = {
    Chills: 'shakingChills',
    Confusion: 'confusion',
    'Chest pain or pressure': 'chestPain',
    'Shortness of breath': 'shortnessOfBreath'
  };
  const evaluation = N.evaluateRedFlags({ tempF, ...(keys[symptom] ? { [keys[symptom]]: true } : {}) });
  return {
    id: 'e' + minutesAgo,
    timestamp: new Date(NOW - minutesAgo * MIN).toISOString(),
    tempF,
    tempC: null,
    symptom,
    note: '',
    triage: evaluation.urgent,
    hypothermia: evaluation.hypothermia,
    tier: evaluation.tier,
    banner: evaluation.banner,
    reasonLabels: evaluation.reasonLabels,
    provenance: 'user',
    ...extra
  };
}

const live = (logEntries, extra = {}) => T.buildTrajectoryModel({ logEntries, now: NOW, ...extra });
const resolve = (logEntries, acknowledgedAt = null) =>
  N.resolveActiveTriage({ logEntries, acknowledgedAt }, NOW);

// ---------- Minimal DOM, enough for createElement/textContent rendering ----------

class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.className = '';
    this.own = '';
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
  }
  appendChild(node) {
    this.children.push(node);
    return node;
  }
  insertBefore(node, ref) {
    const i = this.children.indexOf(ref);
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
    return node;
  }
  set textContent(v) {
    this.own = v;
    this.children = [];
  }
  get textContent() {
    return this.own + this.children.map((c) => c.textContent).join(' ');
  }
  all(pred, out = []) {
    if (pred(this)) {
      out.push(this);
    }
    this.children.forEach((c) => c.all(pred, out));
    return out;
  }
}
const doc = {
  createElement: (tag) => new FakeNode(tag),
  createElementNS: (ns, tag) => new FakeNode(tag)
};
const attr = (node, name) => node.all((n) => name in n.attrs).map((n) => n.attrs[name]);
const chart = (model, lang = 'en', unit = 'F', reveal = true) =>
  renderTrajectoryChart(doc, model, { width: 640, fontSize: 12, lang, unit, reveal });

// ---------- Bands ----------

for (const [tempF, band] of [
  [90, 'low'],
  [94.7, 'low'],
  [94.99, 'low'],
  [95.0, 'clear'],
  [98.6, 'clear'],
  [99.9, 'clear'],
  [99.95, 'clear'],
  [99.999, 'clear'],
  [100.0, 'watch'],
  [100.3, 'watch'],
  [100.39, 'watch'],
  [100.4, 'fever'],
  [110, 'fever']
]) {
  test('band: ' + tempF + ' F is ' + band, () => {
    assert.equal(T.classifyBand(tempF), band);
  });
}

for (const [tempC, band] of [
  [34.9, 'low'],
  [35.0, 'clear'],
  [37.7, 'clear'],
  [37.8, 'watch'],
  [37.9, 'watch'],
  [38.0, 'fever']
]) {
  test('band: ' + tempC + ' C is ' + band, () => {
    assert.equal(T.classifyBand(celsiusToFahrenheit(tempC)), band);
  });
}

test('band edges agree with the triage engine at every hundredth of a degree', () => {
  for (let i = 9000; i <= 11000; i++) {
    const tempF = i / 100;
    const engine = N.evaluateRedFlags({ tempF });
    const band = T.classifyBand(tempF);
    assert.equal(band === 'fever', engine.reasons.includes('fever'), String(tempF));
    assert.equal(band === 'low', engine.hypothermia, String(tempF));
  }
});

test('a missing or non-numeric temperature has no band', () => {
  for (const value of [null, undefined, NaN, '101', Infinity]) {
    assert.equal(T.classifyBand(value), null);
  }
});

// ---------- Display and change arithmetic ----------

test('a displayed reading never rounds into a different band', () => {
  assert.equal(T.formatTemp(100.36, 'F'), '100.36 F');
  assert.equal(T.formatTemp(94.96, 'F'), '94.96 F');
  assert.equal(T.formatTemp(100.4, 'C'), '38.0 C');
  assert.equal(T.formatTemp(98.4, 'C'), '36.9 C');
  for (let i = 9000; i <= 11000; i++) {
    for (const unit of UNITS) {
      const shown = T.displayTempValue(i / 100, unit).value;
      const back = unit === 'C' ? celsiusToFahrenheit(shown) : shown;
      assert.equal(T.classifyBand(back), T.classifyBand(i / 100), i / 100 + ' ' + unit);
    }
  }
});

test('change is signed, has no 32 degree offset in Celsius, and matches the shown readings', () => {
  assert.equal(T.deltaInUnit(99.4, 100.5, 'F').text, '+1.1 F');
  assert.equal(T.deltaInUnit(96.8, 94.7, 'F').text, '-2.1 F');
  assert.equal(T.deltaInUnit(96.8, 94.7, 'C').text, '-1.2 C');
  assert.equal(T.deltaInUnit(98.6, 98.6, 'F').text, '0.0 F');
  assert.equal(T.deltaInUnit(98.6, 100.4, 'C').text, '+1.0 C');
});

test('durations read as minutes under two hours, then hours and minutes', () => {
  assert.equal(T.formatDuration(90 * MIN), '90 min');
  assert.equal(T.formatDuration(120 * MIN), '2 h');
  assert.equal(T.formatDuration(125 * MIN), '2 h 5 min');
});

test('the change line reads "+1.1 F in 90 min" in English and Spanish', () => {
  const model = live([entry(90, 99.4), entry(0, 100.5)]);
  assert.equal(T.describeChange(model.lastChange, 'en', 'F'), 'Change since last check: +1.1 F in 90 min');
  assert.equal(T.describeChange(model.lastChange, 'es', 'F'), 'Cambio desde el último control: +1.1 F en 90 min');
});

test('checks under five minutes apart are not presented as a trend', () => {
  const model = live([entry(2, 98.6), entry(0, 101)]);
  assert.equal(T.describeChange(model.lastChange, 'en'), T.TRAJECTORY_COPY.en.changeClose);
  assert.equal(T.describeChange(null, 'en'), T.TRAJECTORY_COPY.en.changeNone);
});

// ---------- Live model ----------

test('only the last 12 hours are plotted, oldest first, without touching the log', () => {
  const log = [entry(30, 99), entry(13 * 60, 103), entry(11 * 60, 98)];
  const before = JSON.stringify(log);
  log.forEach(Object.freeze);
  const model = live(Object.freeze(log));
  assert.deepEqual(model.points.map((p) => p.tempF), [98, 99]);
  assert.equal(JSON.stringify(log), before);
});

test('corrupt rows are skipped and a slightly future check counts as now', () => {
  const model = live([null, { timestamp: 'nope' }, entry(-3, 101)]);
  assert.equal(model.points.length, 1);
  assert.equal(model.points[0].timeMs, NOW);
});

test('a red flag logged without a temperature is kept and drawn as a 911 badge', () => {
  const model = live([entry(60, 98.6), entry(10, null, 'Chest pain or pressure')]);
  assert.equal(model.points[1].level, T.LEVEL_911);
  const badge = (emergencyActive) =>
    attr(
      renderTrajectoryChart(doc, model, { width: 640, fontSize: 12, lang: 'en', unit: 'F', emergencyActive }),
      'data-flag-badge'
    );
  assert.deepEqual(badge(true), ['911']);
  assert.deepEqual(badge(false), ['!'], 'no 911 badge once the care team was contacted');
});

test('beside an active 911 alert, no live row, chart label, or summary says to call oncology', () => {
  const log = [entry(200, 101.4), entry(100, 98.6, 'Chest pain or pressure'), entry(10, 100.9, 'Chills')];
  for (const lang of LANGS) {
    const model = live(log);
    const resolved = resolve(log);
    const panel = renderLivePanel(doc, { model, resolved, lang, unit: 'F', paused: true });
    const svg = chart(model, lang);
    const c = T.TRAJECTORY_COPY[lang];
    for (const text of [panel.textContent, svg.textContent, svg.attrs['aria-label']]) {
      for (const lower of [c.levels.oncology, c.levelsShort.oncology, c.live.trendTitle, T.engineText(N.TRIAGE_BANNER, lang)]) {
        assert.ok(!text.includes(lower), lower + ' in: ' + text);
      }
    }
    assert.match(panel.textContent, /911/);
  }
});

test('after acknowledgment the live card gives no call instruction for old alerts', () => {
  const log = [entry(100, 98.6, 'Chest pain or pressure')];
  const resolved = resolve(log, new Date(NOW).toISOString());
  const model = live(log);
  const text = renderLivePanel(doc, { model, resolved, lang: 'en', unit: 'F' }).textContent + chart(model).textContent;
  assert.ok(!text.includes('911'));
  assert.ok(text.includes(T.TRAJECTORY_COPY.en.live.ackTitle));
});

test('a caregiver entry is never placed under the demo stamp', () => {
  const show = (log) =>
    renderLivePanel(doc, {
      model: live(log, { planner: { tempF: 98.9, demo: true } }),
      resolved: resolve(log),
      lang: 'en',
      unit: 'F'
    }).textContent;
  assert.ok(show([]).includes(DEMO_DATA_STAMP));
  assert.ok(show([entry(60, 98.6, 'None', { provenance: 'demo' })]).includes(DEMO_DATA_STAMP));
  const mixed = show([entry(60, 98.6, 'None', { provenance: 'demo' }), entry(30, 101)]);
  assert.ok(!mixed.includes(DEMO_DATA_STAMP));
  assert.equal(mixed.split('demo example').length - 1, 2);
});

test('the unlogged planner temperature is never joined to the logged line or the change', () => {
  const model = live([entry(120, 99), entry(60, 101)], { planner: { tempF: 98.9, demo: true } });
  assert.equal(model.lastChange.toF, 101);
  const svg = chart(model);
  const line = svg.all((n) => n.tag === 'polyline')[0];
  assert.equal(line.attrs.points.split(' ').length, 2);
  assert.deepEqual(attr(svg, 'data-planner'), ['clear']);
  assert.equal(attr(svg, 'data-check').length, 2);
});

test('the crossing marks the check where the highest level was first seen', () => {
  const model = live([entry(180, 98.6), entry(90, 100.1), entry(20, 101.2)]);
  assert.equal(model.crossing.index, 2);
  assert.equal(model.crossing.level, T.LEVEL_ONCOLOGY);
  assert.equal(T.describeCrossing(model, 'en'), 'First seen at this check (20 min ago): Red flag');
  assert.equal(live([entry(60, 98), entry(0, 98.4)]).crossing, null);
  // A fever that comes and goes keeps its FIRST check as the onset, also when
  // a check without a temperature sits between two fevers.
  assert.equal(live([entry(180, 101), entry(120, 98.6), entry(60, 101)]).crossing.index, 0);
  assert.equal(live([entry(240, 98.6), entry(180, 101), entry(120, null), entry(60, 101)]).crossing.index, 1);
  assert.equal(live([entry(60, 103)]).crossing.isFirstCheck, true);
});

test('the trend rule needs an unbroken hour at or above 100.0 F', () => {
  const sustained = (log) => live(log).points.some((p) => p.sustained);
  assert.equal(sustained([entry(60, 100.0), entry(0, 100.2)]), true);
  assert.equal(sustained([entry(59, 100.0), entry(0, 100.2)]), false);
  assert.equal(sustained([entry(120, 100.0), entry(60, 99.9), entry(0, 100.2)]), false);
  assert.equal(sustained([entry(60, 99.99), entry(0, 100.2)]), false);
});

test('the trend rule changes nothing in the triage engine', () => {
  for (const tempF of [100.0, 100.2, 100.3]) {
    assert.equal(N.evaluateRedFlags({ tempF }).tier, N.TIER_NONE);
  }
  assert.equal(resolve([entry(60, 100.0), entry(0, 100.2)]).urgent, false);
});

test('zero contradiction: the watch band and trend label never say call now or raise the action above the engine', () => {
  for (const lang of LANGS) {
    const c = T.TRAJECTORY_COPY[lang];
    // Watch-band and trend LABELS and TITLES must never contain a call instruction.
    for (const text of [
      c.levels.watch,
      c.levels.trend,
      c.levelsShort.watch,
      c.levelsShort.trend,
      c.findings.watch,
      c.findings.trend,
      c.live.watchTitle,
      c.live.trendTitle,
      c.drill.engineQuiet
    ]) {
      assert.ok(!/call|llame/i.test(text), lang + ': ' + text);
    }
    // The engine-tier copy keeps its call instruction, so the contrast is real.
    assert.match(c.levels.oncology, /call|llame/i);
    assert.match(c.levelsShort.oncology, /call|llame/i);
  }
  // A sub-100.4 F sustained climb never raises the required action above wait,
  // even when the sustained-trend flag is set.
  for (const tempF of [100.0, 100.1, 100.2, 100.3]) {
    const evaluation = N.evaluateRedFlags({ tempF });
    assert.equal(evaluation.tier, N.TIER_NONE);
    const resolved = N.resolveActiveTriage({ current: evaluation }, NOW);
    assert.equal(resolved.urgent, false);
    const model = { resolved, trend: true, evaluation };
    assert.equal(T.requiredAction(model), T.ACTION_WAIT, String(tempF));
  }
  // Only at the engine's own 100.4 F threshold does the required action rise.
  const feverEval = N.evaluateRedFlags({ tempF: N.FEVER_THRESHOLD_F });
  const feverResolved = N.resolveActiveTriage({ current: feverEval }, NOW);
  assert.equal(T.requiredAction({ resolved: feverResolved, trend: false, evaluation: feverEval }), T.ACTION_ONCOLOGY);
});

// ---------- Live status wording ----------

test('an active 911 event decides the live wording, never a newer fever', () => {
  const log = [entry(120, 98.6, 'Chest pain or pressure'), entry(10, 101)];
  for (const lang of LANGS) {
    const status = T.buildLiveStatus(live(log), resolve(log), lang);
    assert.match(status.title, /911/);
    assert.ok(!status.title.includes(T.engineText(N.TRIAGE_BANNER, lang)));
  }
});

test('a logged low temperature with chills shows both warnings', () => {
  const log = [entry(10, 94.7, 'Chills')];
  const status = T.buildLiveStatus(live(log), resolve(log), 'en');
  assert.equal(status.title, N.TRIAGE_BANNER);
  assert.ok(status.body.includes(T.TRAJECTORY_COPY.en.live.lowAlso));
});

test('a held 100.0 F climb advises watching closely until the care team is contacted', () => {
  const log = [entry(90, 100.0), entry(10, 100.2)];
  const title = T.TRAJECTORY_COPY.en.live.trendTitle;
  assert.equal(T.buildLiveStatus(live(log), resolve(log), 'en').title, title);
  const later = log.concat([entry(5, 98.6)]);
  assert.equal(T.buildLiveStatus(live(later), resolve(later), 'en').title, title);
  const ack = resolve(log, new Date(NOW).toISOString());
  assert.equal(T.buildLiveStatus(live(log), ack, 'en').title, T.TRAJECTORY_COPY.en.live.ackTitle);
});

test('an older fever row without a triage flag is never reported as acknowledged', () => {
  const log = [entry(30, 101.5, 'None', { triage: false, tier: 'none', banner: null, reasonLabels: [] })];
  assert.equal(T.buildLiveStatus(live(log), resolve(log), 'en').title, N.TRIAGE_BANNER);
});

test('a clear chart still says infection is not ruled out, and unread notes are disclosed', () => {
  const log = [entry(30, 98.6, 'Other')];
  const status = T.buildLiveStatus(live(log), resolve(log), 'en');
  assert.ok(status.body.includes(N.GUIDANCE_NO_FLAGS));
  assert.ok(status.body.includes(N.UNREAD_NOTES_NOTICE));
});

// ---------- Practice cases against the real engine ----------

test('case A: the climb crosses the published 100.4 F fever line and the engine calls it', () => {
  const model = T.buildDrillModel('climb');
  assert.deepEqual(model.points.map((p) => p.tempF), [99.4, 100.1, 100.4]);
  assert.equal(model.points[2].timeMs - model.points[0].timeMs, 120 * MIN);
  // The final reading crosses the engine's own fever threshold, so the
  // shared triage engine (not an app-side trend rule) raises the call.
  assert.equal(model.evaluation.tier, N.TIER_ONCOLOGY);
  assert.equal(model.resolved.urgent, true);
  assert.equal(model.resolved.tier, N.TIER_ONCOLOGY);
  // The crossing is the engine's fever tier, never the app's watch label.
  assert.equal(model.crossing.level, T.LEVEL_ONCOLOGY);
  assert.equal(T.requiredAction(model), T.ACTION_ONCOLOGY);
});

test('case B: chills at 94.7 F give the oncology call plus the low-temperature warning', () => {
  const model = T.buildDrillModel('cold');
  assert.deepEqual(model.points.map((p) => p.tempF), [96.8, 94.7]);
  assert.equal(model.resolved.tier, N.TIER_ONCOLOGY);
  assert.equal(model.resolved.guidance, N.GUIDANCE_FEVER_HYPOTHERMIA);
  assert.equal(T.requiredAction(model), T.ACTION_ONCOLOGY);
});

test('case C: confusion and trouble breathing at 98.4 F mean 911', () => {
  const model = T.buildDrillModel('override');
  assert.equal(model.points[0].band, T.BAND_CLEAR);
  assert.equal(model.resolved.tier, N.TIER_911);
  assert.equal(model.resolved.banner, N.EMERGENCY_BANNER);
  assert.equal(T.requiredAction(model), T.ACTION_911);
});

const OUTCOMES = {
  climb: { wait: 'under', oncology: 'best', call911: 'safe' },
  cold: { wait: 'under', oncology: 'best', call911: 'alsoRight' },
  override: { wait: 'under', oncology: 'under', call911: 'best' }
};
for (const id of CASES) {
  for (const action of T.DRILL_ACTIONS) {
    test('grading: ' + id + ' with ' + action + ' is ' + OUTCOMES[id][action], () => {
      assert.equal(T.gradeDrillAction(id, action).outcome, OUTCOMES[id][action]);
    });
  }
}

test('unknown cases and actions are rejected and steps are clamped', () => {
  assert.equal(T.buildDrillModel('nope'), null);
  assert.equal(T.gradeDrillAction('climb', 'nope'), null);
  assert.equal(T.buildDrillModel('climb', 0).step, 1);
  assert.equal(T.buildDrillModel('climb', 99).step, 3);
});

test('an unanswered question never gives the answer away', () => {
  for (const lang of LANGS) {
    for (const id of CASES) {
      const { panel, model, reveal } = renderDrillPanel(doc, { drill: { id, step: 9, action: null }, lang, unit: 'F' });
      assert.equal(reveal, false);
      assert.equal(panel.all((n) => /traj-(level|crossing|feedback)/.test(n.className)).length, 0);
      const svg = chart(model, lang, 'F', false);
      assert.equal(attr(svg, 'data-crossing').length, 0);
      assert.ok(!attr(svg, 'data-flag-badge').includes('911'));
      assert.ok(!svg.attrs['aria-label'].includes(T.TRAJECTORY_COPY[lang].levels.emergency));
    }
  }
});

test('case C feedback shows the 911 banner in both languages', () => {
  const text = (lang) =>
    renderDrillPanel(doc, { drill: { id: 'override', step: 1, action: 'wait' }, lang, unit: 'F' }).panel.textContent;
  assert.ok(text('en').includes(N.EMERGENCY_BANNER));
  assert.ok(text('es').includes('Llame al 911'));
});

test('case A feedback says the 100.0 F watch band is not a published cutoff', () => {
  assert.match(T.TRAJECTORY_COPY.en.scenarios.climb.source, /not a published cutoff/);
  assert.match(T.TRAJECTORY_COPY.es.scenarios.climb.source, /no un límite publicado/);
});

// ---------- Storage isolation ----------

test('running every case, step, action, language, and unit never touches browser storage', () => {
  const touched = [];
  const trap = new Proxy({}, {
    get: (t, key) => {
      touched.push(key);
      return () => null;
    },
    set: (t, key) => {
      touched.push(key);
      return true;
    }
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: trap, configurable: true, writable: true });
  try {
    for (const lang of LANGS) {
      for (const unit of UNITS) {
        for (const id of CASES) {
          for (const action of [null, ...T.DRILL_ACTIONS]) {
            for (const step of [1, 2, 3]) {
              const { model, reveal } = renderDrillPanel(doc, { drill: { id, step, action }, lang, unit });
              chart(model, lang, unit, reveal);
            }
          }
        }
      }
    }
    assert.deepEqual(touched, []);
    globalThis.localStorage.getItem('control');
    assert.equal(touched.length, 1, 'the trap itself must be able to fail');
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      delete globalThis.localStorage;
    }
  }
});

test('the drill modules never import storage, and the app handlers never save or add', () => {
  for (const rel of ['src/engine/trajectory-drill.js', 'src/trajectory-view.js']) {
    const src = read(rel);
    assert.ok(!/storage\.js|localStorage|sessionStorage|innerHTML/.test(src), rel);
  }
  const app = read('src/app.js');
  const start = app.indexOf('// ---------- 12-Hour Trajectory and Caregiver Escalation Drill');
  const end = app.indexOf('function fillHandoffPrintArea');
  assert.ok(start > 0 && end > start);
  const block = app.slice(start, end).replace(/\/\/.*$/gm, '');
  assert.ok(!/savePreference|addEntry|localStorage|renderAll|state\.log\s*=|state\.log\.push|urgentAckAt/.test(block));
});

test('practice cases are frozen and clearly stamped as practice', () => {
  for (const scenario of T.DRILL_SCENARIOS) {
    assert.ok(Object.isFrozen(scenario) && Object.isFrozen(scenario.checks) && scenario.checks.every(Object.isFrozen));
  }
  for (const lang of LANGS) {
    const { panel } = renderDrillPanel(doc, { drill: { id: 'climb', step: 1, action: null }, lang, unit: 'F' });
    assert.ok(panel.textContent.includes(T.TRAJECTORY_COPY[lang].practiceStamp));
  }
});

// ---------- EN/ES parity ----------

function leaves(value, path = '') {
  return typeof value === 'string'
    ? [[path, value]]
    : Object.entries(value).flatMap(([k, v]) => leaves(v, path + '/' + k));
}

test('English and Spanish copy have identical keys, placeholders, and no blanks', () => {
  const en = new Map(leaves(T.TRAJECTORY_COPY.en));
  const es = new Map(leaves(T.TRAJECTORY_COPY.es));
  assert.deepEqual([...en.keys()].sort(), [...es.keys()].sort());
  const slots = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const [key, text] of en) {
    assert.ok(text.trim() && es.get(key).trim(), key);
    assert.equal(slots(text), slots(es.get(key)), key);
    assert.notEqual(text, es.get(key), key);
  }
});

test('English and Spanish copy carry the same numbers', () => {
  const es = new Map(leaves(T.TRAJECTORY_COPY.es));
  const numbers = (s) => (s.match(/\d+(\.\d+)?/g) || []).sort().join();
  for (const [key, text] of leaves(T.TRAJECTORY_COPY.en)) {
    assert.equal(numbers(text), numbers(es.get(key)), key);
  }
});

test('every banner and guidance constant in the triage engine has Spanish wording', () => {
  const names = Object.keys(N).filter((k) => /_BANNER$|^GUIDANCE_|^UNREAD_NOTES/.test(k));
  assert.ok(names.length >= 13);
  for (const name of names) {
    const es = T.engineText(N[name], 'es');
    assert.notEqual(es, N[name], name);
  }
  assert.match(T.engineText(N.EMERGENCY_BANNER, 'es'), /^Llame al 911/);
});

// Common English words that are not also Spanish words.
const ENGLISH = /\b(the|and|now|call|check|checks|below|above|with|your|this|ago|fever|watch|urgent|temperature|chills|breath|alert|practice|patient|demo data|no symptom|higher|or|is|to)\b/i;

test('nothing rendered in Spanish contains leftover English, in either unit', () => {
  const log = [
    entry(600, 98.6, 'Numbness or tingling', { provenance: 'demo' }),
    entry(500, 98.6, 'Pain on cold contact'),
    entry(400, 98.6, 'Other'),
    entry(300, 100.1),
    entry(200, 100.2),
    entry(100, 94.2, 'Chills'),
    entry(50, null, 'Chest pain or pressure'),
    entry(20, null, 'None', { tempInvalid: true })
  ];
  for (const unit of UNITS) {
    for (let n = 0; n <= log.length; n++) {
      const entries = log.slice(0, n);
      const model = live(entries, { planner: { tempF: 98.9, demo: true } });
      const panel = renderLivePanel(doc, { model, resolved: resolve(entries), lang: 'es', unit, paused: true });
      const svg = chart(model, 'es', unit);
      for (const text of [panel.textContent, svg.textContent, svg.attrs['aria-label']]) {
        assert.ok(!ENGLISH.test(text), n + ' ' + (text.match(ENGLISH) || [''])[0] + ' in: ' + text);
        assert.ok(!text.includes(DEMO_DATA_STAMP));
        assert.ok(!/undefined|NaN|\{\w+\}/.test(text));
        assert.ok(!new RegExp('\\d ' + (unit === 'C' ? 'F' : 'C') + '$').test(text));
      }
    }
    for (const id of CASES) {
      for (const action of [null, ...T.DRILL_ACTIONS]) {
        const { panel, model } = renderDrillPanel(doc, { drill: { id, step: 9, action }, lang: 'es', unit });
        for (const text of [panel.textContent, chart(model, 'es', unit).textContent]) {
          assert.ok(!ENGLISH.test(text), (text.match(ENGLISH) || [''])[0] + ' in: ' + text);
        }
      }
    }
  }
  assert.ok(ENGLISH.test(T.TRAJECTORY_COPY.en.scenarios.climb.why), 'the scan itself must be able to fail');
});

test('chart labels follow the unit, with no Fahrenheit left on a Celsius chart', () => {
  const model = T.buildDrillModel('cold');
  const text = chart(model, 'en', 'C').textContent;
  assert.match(text, /34\.8 C/);
  assert.match(text, /36\.0 C/);
  assert.match(text, /35\.0 C/);
  assert.match(text, /38\.0 C/);
  assert.ok(!/\d F\b/.test(text));
  assert.match(chartSummary(model, { lang: 'en', unit: 'C' }), /-1\.2 C in 90 min/);
});

test('band labels state the exact range in both units', () => {
  assert.equal(T.bandLabel('watch', 'en', 'F'), 'Watch: 100.0 to 100.4 F');
  assert.equal(T.bandLabel('watch', 'es', 'C'), 'Vigilar: 37.8 a 38.0 C');
  assert.equal(T.bandLabel('low', 'en', 'F'), 'Low: below 95.0 F');
  assert.equal(T.bandLabel('fever', 'es', 'F'), 'Fiebre: 100.4 F o más');
  assert.equal(T.bandLabel('clear', 'en', 'F'), 'No temperature alert: 95.0 to 100.0 F');
  assert.equal(T.bandLabel('clear', 'en', 'C'), 'No temperature alert: 35.0 to 37.8 C');
});

test('F-8: band labels are contiguous so gap values fall inside their own band label', () => {
  // Adjacent bands share their boundary value, so no reading sits in a label
  // gap. 99.95 F and 37.75 C are clear; 100.39 F and 37.8 C are watch.
  const clearF = T.bandLabel('clear', 'en', 'F');
  const watchF = T.bandLabel('watch', 'en', 'F');
  const clearC = T.bandLabel('clear', 'en', 'C');
  const watchC = T.bandLabel('watch', 'en', 'C');
  // The clear label's upper edge (100.0 F / 37.8 C) covers the former gap.
  assert.ok(clearF.includes('100.0'), 'clear F label reaches the 100.0 F boundary: ' + clearF);
  assert.ok(clearC.includes('37.8'), 'clear C label reaches the 37.8 C boundary: ' + clearC);
  assert.ok(watchF.includes('100.0') && watchF.includes('100.4'), 'watch F label spans 100.0 to 100.4: ' + watchF);
  assert.ok(watchC.includes('37.8') && watchC.includes('38.0'), 'watch C label spans 37.8 to 38.0: ' + watchC);
  // Classification is unchanged: the gap values keep their correct bands.
  assert.equal(T.classifyBand(99.95), 'clear');
  assert.equal(T.classifyBand(100.39), 'watch');
  assert.equal(T.classifyBand(celsiusToFahrenheit(37.75)), 'clear');
});

test('no copy uses a long dash or names an unverified guideline body', () => {
  const all = JSON.stringify(T.TRAJECTORY_COPY) + JSON.stringify(T.ENGINE_TEXT_ES);
  assert.ok(!/[\u2013\u2014]/.test(all));
  assert.ok(!all.includes('NCCN'));
});

// ---------- App wiring ----------

test('the section is last, sections 1 to 10 keep their numbers, and it adds no live region', () => {
  const html = read('index.html');
  const steps = [...html.matchAll(/class="step-number">(\d+)</g)].map((m) => Number(m[1]));
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const section = html.slice(html.indexOf('id="trajectory-section"'), html.indexOf('</main>'));
  assert.ok(!/aria-live|role="(alert|status)"/.test(section));
  for (const scenario of T.DRILL_SCENARIOS) {
    assert.ok(section.includes('id="traj-case-' + scenario.id + '"'));
  }
  assert.ok(section.includes(T.TRAJECTORY_COPY.en.heading));
});

test('the service worker precaches both new modules', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("'./src/trajectory-view.js'"));
  assert.ok(sw.includes("'./src/engine/trajectory-drill.js'"));
});
