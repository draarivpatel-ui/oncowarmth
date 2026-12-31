// Tests for the Interactive Multi-Cycle Oxaliplatin Cumulative Neuropathy &
// Infusion-Prep Timeline (Cycles 1-12).
// Covers all 12 cycles, phase groupings, regimen gating, non-prescriptive
// wording assertions, the educational-reference disclaimer, the demo-data
// stamp, SVG escaping safety, the share-link schema v3 integration, and the
// handoff call-sheet integration.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CYCLE_MIN,
  CYCLE_MAX,
  CYCLE_PHASES,
  CURVE_DISCLAIMER,
  NON_OXALIPLATIN_DISCLOSURE,
  TIMELINE_NOTICE,
  VISIT_QUESTIONS,
  clampCycle,
  phaseForCycle,
  acuteWindowIntensity,
  cumulativeNeuropathyAwareness,
  visitQuestionsForCycle,
  buildCycleTimelineModel,
  buildCycleTimelineSvg,
  buildCycleTimelineCaption
} from '../src/engine/cycle-timeline.js';
import { encodePlan, decodePlan } from '../src/engine/share-link.js';
import { buildShiftHandoffModel, buildShiftHandoffText, buildShiftHandoffHtml } from '../src/engine/handoff.js';
import { evaluateRedFlags, deriveUrgentState } from '../src/engine/neutropenia.js';
import { computeThermalRisk, MODERATE_FLOOR } from '../src/engine/thermal-risk.js';
import { ML_HIDDEN_NOTICE } from '../src/engine/ml-triage.js';
import { DEMO_DATA_STAMP } from '../src/engine/export.js';

const NOW = Date.parse('2027-01-04T12:00:00.000Z');

// ---------- Structure ----------

test('cycle range is exactly 1 to 12', () => {
  assert.equal(CYCLE_MIN, 1);
  assert.equal(CYCLE_MAX, 12);
});

test('there are exactly 4 cycle phases covering cycles 1-12 without gaps', () => {
  assert.equal(CYCLE_PHASES.length, 4);
  assert.deepEqual(CYCLE_PHASES.map((p) => p.id), ['early', 'mid', 'watch', 'late']);
  // Phases tile 1..12 contiguously.
  let expected = 1;
  for (const phase of CYCLE_PHASES) {
    assert.equal(phase.min, expected, 'phase ' + phase.id + ' should start at ' + expected);
    expected = phase.max + 1;
  }
  assert.equal(expected, 13, 'phases should cover through cycle 12');
});

test('phase labels match the required wording', () => {
  assert.equal(CYCLE_PHASES[0].label, 'Cycle 1-3 Early');
  assert.equal(CYCLE_PHASES[1].label, 'Cycle 4-6 Mid');
  assert.equal(CYCLE_PHASES[2].label, 'Cycle 7-9 Cumulative Watch');
  assert.equal(CYCLE_PHASES[3].label, 'Cycle 10-12 Late');
});

// ---------- clampCycle ----------

test('clampCycle clamps to 1..12', () => {
  assert.equal(clampCycle(0), 1);
  assert.equal(clampCycle(-5), 1);
  assert.equal(clampCycle(1), 1);
  assert.equal(clampCycle(6), 6);
  assert.equal(clampCycle(12), 12);
  assert.equal(clampCycle(13), 12);
  assert.equal(clampCycle(999), 12);
  assert.equal(clampCycle(NaN), 1);
  assert.equal(clampCycle(undefined), 1);
  assert.equal(clampCycle(3.7), 3);
});

// ---------- phaseForCycle ----------

test('phaseForCycle maps all 12 cycles to the correct phase', () => {
  const expected = {
    1: 'early', 2: 'early', 3: 'early',
    4: 'mid', 5: 'mid', 6: 'mid',
    7: 'watch', 8: 'watch', 9: 'watch',
    10: 'late', 11: 'late', 12: 'late'
  };
  for (let c = 1; c <= 12; c++) {
    assert.equal(phaseForCycle(c).id, expected[c], 'cycle ' + c + ' should be ' + expected[c]);
  }
});

// ---------- Educational reference curves ----------

test('acuteWindowIntensity stays in 0..1 for all 12 cycles', () => {
  for (let c = 1; c <= 12; c++) {
    const v = acuteWindowIntensity(c);
    assert.ok(v >= 0 && v <= 1, 'cycle ' + c + ' acute intensity ' + v + ' out of range');
  }
});

test('acuteWindowIntensity rises slowly across cycles (cumulative baseline)', () => {
  const first = acuteWindowIntensity(1);
  const last = acuteWindowIntensity(12);
  assert.ok(last > first, 'cycle 12 acute intensity should exceed cycle 1');
  // The rise is modest because the acute peak recurs each cycle.
  assert.ok(last - first < 0.5, 'acute intensity rise should be modest');
});

test('cumulativeNeuropathyAwareness stays in 0..1 for all 12 cycles', () => {
  for (let c = 1; c <= 12; c++) {
    const v = cumulativeNeuropathyAwareness(c);
    assert.ok(v >= 0 && v <= 1, 'cycle ' + c + ' cumulative awareness ' + v + ' out of range');
  }
});

test('cumulativeNeuropathyAwareness builds up over many cycles', () => {
  const c5 = cumulativeNeuropathyAwareness(5);
  const c6 = cumulativeNeuropathyAwareness(6);
  const c7 = cumulativeNeuropathyAwareness(7);
  const c8 = cumulativeNeuropathyAwareness(8);
  const c9 = cumulativeNeuropathyAwareness(9);
  const c12 = cumulativeNeuropathyAwareness(12);
  // Low early.
  assert.ok(cumulativeNeuropathyAwareness(1) < 0.1, 'cycle 1 should be near zero');
  assert.ok(cumulativeNeuropathyAwareness(3) < 0.2, 'cycle 3 should still be low');
  // Sharp rise past 6-8.
  assert.ok(c8 > c6, 'cycle 8 should exceed cycle 6');
  assert.ok(c9 > c7, 'cycle 9 should exceed cycle 7');
  assert.ok(c8 - c6 > 0.2, 'rise from cycle 6 to 8 should be sharp');
  // High late.
  assert.ok(c12 > 0.9, 'cycle 12 should be near the top');
  // Monotonic non-decreasing.
  for (let c = 2; c <= 12; c++) {
    assert.ok(
      cumulativeNeuropathyAwareness(c) >= cumulativeNeuropathyAwareness(c - 1),
      'cumulative awareness should be non-decreasing at cycle ' + c
    );
  }
});

test('curves are deterministic', () => {
  for (let c = 1; c <= 12; c++) {
    assert.equal(acuteWindowIntensity(c), acuteWindowIntensity(c));
    assert.equal(cumulativeNeuropathyAwareness(c), cumulativeNeuropathyAwareness(c));
  }
});

// ---------- Visit question prompts ----------

test('every phase has 3-4 visit questions', () => {
  for (const phase of CYCLE_PHASES) {
    const questions = VISIT_QUESTIONS[phase.id];
    assert.ok(Array.isArray(questions), 'phase ' + phase.id + ' should have questions');
    assert.ok(questions.length >= 3 && questions.length <= 4, 'phase ' + phase.id + ' should have 3-4 questions, got ' + questions.length);
  }
});

test('visitQuestionsForCycle returns the correct phase questions for all 12 cycles', () => {
  for (let c = 1; c <= 12; c++) {
    const phase = phaseForCycle(c);
    const questions = visitQuestionsForCycle(c);
    assert.deepEqual(questions, VISIT_QUESTIONS[phase.id], 'cycle ' + c + ' questions');
  }
});

test('visit questions are non-prescriptive: they ask, never tell', () => {
  const forbidden = [
    'reduce your dose',
    'skip your',
    'delay your',
    'stop taking',
    'you should take',
    'you must take',
    'increase your dose',
    'change your dose',
    'prescribe'
  ];
  for (const phase of CYCLE_PHASES) {
    for (const q of VISIT_QUESTIONS[phase.id]) {
      const lower = q.toLowerCase();
      for (const word of forbidden) {
        assert.ok(!lower.includes(word), 'question "' + q + '" must not contain "' + word + '"');
      }
      // Questions should be phrased as questions (end with ?).
      assert.ok(q.endsWith('?'), 'question "' + q + '" should end with ?');
    }
  }
});

test('visit questions mention buttoning shirts and persistent numbness where expected', () => {
  const allQuestions = Object.values(VISIT_QUESTIONS).flat().join(' ').toLowerCase();
  assert.ok(allQuestions.includes('button'), 'some question should mention buttoning');
  assert.ok(
    allQuestions.includes('persisting') || allQuestions.includes('persistent'),
    'some question should mention persistent symptoms'
  );
});

// ---------- Notices and disclaimers ----------

test('the curve disclaimer is exact', () => {
  assert.equal(CURVE_DISCLAIMER, 'Educational reference curve, not a personal clinical prediction');
});

test('the timeline notice is non-diagnostic and defers to the care team', () => {
  assert.ok(TIMELINE_NOTICE.includes('non-diagnostic'));
  assert.ok(TIMELINE_NOTICE.includes('does not prescribe'));
  assert.ok(TIMELINE_NOTICE.includes('oncology care team'));
});

test('the non-oxaliplatin disclosure names oxaliplatin specifically', () => {
  assert.ok(NON_OXALIPLATIN_DISCLOSURE.includes('oxaliplatin'));
  assert.ok(NON_OXALIPLATIN_DISCLOSURE.includes('FOLFOX'));
  assert.ok(NON_OXALIPLATIN_DISCLOSURE.includes('oncology care team'));
});

// ---------- Full model ----------

test('buildCycleTimelineModel covers all 12 cycles', () => {
  const model = buildCycleTimelineModel({ activeCycle: 1, regimen: 'oxaliplatin', demoData: false });
  assert.equal(model.cycles.length, 12);
  for (let i = 0; i < 12; i++) {
    assert.equal(model.cycles[i].cycle, i + 1);
    assert.ok(model.cycles[i].acuteIntensity >= 0 && model.cycles[i].acuteIntensity <= 100);
    assert.ok(model.cycles[i].cumulativeAwareness >= 0 && model.cycles[i].cumulativeAwareness <= 100);
  }
});

test('buildCycleTimelineModel marks exactly one active cycle', () => {
  for (let c = 1; c <= 12; c++) {
    const model = buildCycleTimelineModel({ activeCycle: c, regimen: 'oxaliplatin', demoData: false });
    const active = model.cycles.filter((entry) => entry.isActive);
    assert.equal(active.length, 1, 'exactly one active cycle for activeCycle=' + c);
    assert.equal(active[0].cycle, c);
    assert.equal(model.activeCycle, c);
  }
});

test('buildCycleTimelineModel clamps out-of-range activeCycle', () => {
  const low = buildCycleTimelineModel({ activeCycle: 0, regimen: 'oxaliplatin' });
  assert.equal(low.activeCycle, 1);
  const high = buildCycleTimelineModel({ activeCycle: 99, regimen: 'oxaliplatin' });
  assert.equal(high.activeCycle, 12);
});

test('oxaliplatin regimen: no disclosure, questions present', () => {
  const model = buildCycleTimelineModel({ activeCycle: 5, regimen: 'oxaliplatin', demoData: false });
  assert.equal(model.isOxaliplatin, true);
  assert.equal(model.nonOxaliplatinDisclosure, null);
  assert.ok(model.questions.length >= 3);
});

test('non-oxaliplatin regimen: disclosure present', () => {
  for (const regimen of ['taxane', 'other']) {
    const model = buildCycleTimelineModel({ activeCycle: 5, regimen, demoData: false });
    assert.equal(model.isOxaliplatin, false);
    assert.equal(model.nonOxaliplatinDisclosure, NON_OXALIPLATIN_DISCLOSURE);
  }
});

test('demo data stamp is carried on the model', () => {
  const demo = buildCycleTimelineModel({ activeCycle: 1, regimen: 'oxaliplatin', demoData: true });
  assert.equal(demo.demoDataStamp, DEMO_DATA_STAMP);
  const custom = buildCycleTimelineModel({ activeCycle: 1, regimen: 'oxaliplatin', demoData: false });
  assert.equal(custom.demoDataStamp, null);
});

test('buildCycleTimelineModel is deterministic', () => {
  const a = buildCycleTimelineModel({ activeCycle: 7, regimen: 'oxaliplatin', demoData: true });
  const b = buildCycleTimelineModel({ activeCycle: 7, regimen: 'oxaliplatin', demoData: true });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('buildCycleTimelineModel handles empty config gracefully', () => {
  assert.doesNotThrow(() => buildCycleTimelineModel());
  assert.doesNotThrow(() => buildCycleTimelineModel(null));
  assert.doesNotThrow(() => buildCycleTimelineModel({}));
});

// ---------- SVG builder ----------

test('SVG builder produces valid SVG with the disclaimer stamped and a wrapping HTML legend', () => {
  const model = buildCycleTimelineModel({ activeCycle: 3, regimen: 'oxaliplatin', demoData: false });
  const svg = buildCycleTimelineSvg(model, { width: 680, fontSize: 12 });
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.includes('</svg>'));
  assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes(CURVE_DISCLAIMER));
  // P1 #19: the legend is wrapping HTML outside the SVG, and the rotated
  // axis label emits its transform.
  assert.ok(svg.includes('chart-legend'));
  assert.ok(svg.includes('rotate(-90'));
});

test('SVG builder includes the DEMO DATA stamp only for demo data', () => {
  const demo = buildCycleTimelineModel({ activeCycle: 3, regimen: 'oxaliplatin', demoData: true });
  const demoSvg = buildCycleTimelineSvg(demo, { width: 680, fontSize: 12 });
  assert.ok(demoSvg.includes(DEMO_DATA_STAMP));

  const custom = buildCycleTimelineModel({ activeCycle: 3, regimen: 'oxaliplatin', demoData: false });
  const customSvg = buildCycleTimelineSvg(custom, { width: 680, fontSize: 12 });
  assert.ok(!customSvg.includes(DEMO_DATA_STAMP));
});

test('SVG builder escapes all dynamic text (no raw injection)', () => {
  const model = buildCycleTimelineModel({ activeCycle: 1, regimen: 'oxaliplatin', demoData: false });
  const svg = buildCycleTimelineSvg(model, { width: 680, fontSize: 12, title: '<script>alert(1)</script>' });
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
});

test('SVG builder contains no em or en dashes', () => {
  const model = buildCycleTimelineModel({ activeCycle: 6, regimen: 'oxaliplatin', demoData: true });
  const svg = buildCycleTimelineSvg(model, { width: 680, fontSize: 12 });
  assert.ok(!svg.includes('\u2014'));
  assert.ok(!svg.includes('\u2013'));
});

test('SVG builder marks the active cycle', () => {
  const model = buildCycleTimelineModel({ activeCycle: 8, regimen: 'oxaliplatin', demoData: false });
  const svg = buildCycleTimelineSvg(model, { width: 680, fontSize: 12 });
  // The active cycle gets a filled badge with the active background paint.
  assert.ok(svg.includes('var(--plum-fill'));
});

// ---------- Caption ----------

test('caption describes the timeline honestly', () => {
  const model = buildCycleTimelineModel({ activeCycle: 7, regimen: 'oxaliplatin', demoData: false });
  const caption = buildCycleTimelineCaption(model);
  assert.ok(caption.includes('Cycle 7 of 12'));
  assert.ok(caption.includes('Cycle 7-9 Cumulative Watch'));
  assert.ok(caption.includes(CURVE_DISCLAIMER));
  assert.ok(caption.includes('Days 1 to 5'));
  assert.ok(caption.includes('builds up over many cycles'));
});

test('caption includes the non-oxaliplatin disclosure for non-oxaliplatin regimens', () => {
  const model = buildCycleTimelineModel({ activeCycle: 3, regimen: 'taxane', demoData: false });
  const caption = buildCycleTimelineCaption(model);
  assert.ok(caption.includes(NON_OXALIPLATIN_DISCLOSURE));
});

test('caption includes the demo stamp for demo data', () => {
  const model = buildCycleTimelineModel({ activeCycle: 3, regimen: 'oxaliplatin', demoData: true });
  const caption = buildCycleTimelineCaption(model);
  assert.ok(caption.includes(DEMO_DATA_STAMP));
});

test('caption contains no em or en dashes', () => {
  const model = buildCycleTimelineModel({ activeCycle: 6, regimen: 'oxaliplatin', demoData: true });
  const caption = buildCycleTimelineCaption(model);
  assert.ok(!caption.includes('\u2014'));
  assert.ok(!caption.includes('\u2013'));
});

// ---------- Share-link schema v3 integration ----------

test('timeline cycle round-trips through the plan link codec (v3)', () => {
  for (let c = 1; c <= 12; c++) {
    const plan = {
      presetId: null,
      regimen: 'oxaliplatin',
      tempF: 28,
      windMph: 15,
      cycleDay: 3,
      cycleCount: 4,
      exposureMinutes: 45,
      contacts: { icedDrink: true, refrigeratedItem: false, bareMetal: true, coldAirInhalation: true },
      checklistMask: 0,
      timelineCycle: c,
      largeText: false,
      theme: 'light'
    };
    const result = decodePlan(encodePlan(plan));
    assert.equal(result.ok, true, 'timelineCycle ' + c + ' should round-trip');
    assert.equal(result.plan.timelineCycle, c);
  }
});

test('timeline cycle round-trips through preset plan links (v3)', () => {
  const plan = {
    presetId: 'folfox-cold-commute',
    checklistMask: 170,
    timelineCycle: 9,
    largeText: false,
    theme: 'dark'
  };
  const result = decodePlan(encodePlan(plan));
  assert.equal(result.ok, true);
  assert.equal(result.plan.timelineCycle, 9);
  assert.equal(result.plan.presetId, 'folfox-cold-commute');
});

test('v2 payloads decode with a default timeline cycle derived from cycleCount', () => {
  // v2 custom payload (no "y" key): 11 keys.
  const v2Custom = '2.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&l=0&h=light';
  const result = decodePlan(v2Custom);
  assert.equal(result.ok, true);
  assert.equal(result.plan.timelineCycle, 4, 'v2 default should derive from cycleCount=4');

  // v2 preset payload (no "y" key): 4 keys.
  const v2Preset = '2.p=folfox-cold-commute&c=0&l=0&h=light';
  const presetResult = decodePlan(v2Preset);
  assert.equal(presetResult.ok, true);
  // folfox-cold-commute has cycleCount 4.
  assert.equal(presetResult.plan.timelineCycle, 4);
});

test('v1 payloads decode with checklistMask 0 and a default timeline cycle', () => {
  // v1 custom payload (no "c", no "y"): 10 keys.
  const v1Custom = '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=7&e=45&k=5&l=0&h=light';
  const result = decodePlan(v1Custom);
  assert.equal(result.ok, true);
  assert.equal(result.plan.checklistMask, 0);
  assert.equal(result.plan.timelineCycle, 7, 'v1 default should derive from cycleCount=7');

  // v1 preset payload (no "c", no "y"): 3 keys.
  const v1Preset = '1.p=folfox-cold-commute&l=0&h=light';
  const presetResult = decodePlan(v1Preset);
  assert.equal(presetResult.ok, true);
  assert.equal(presetResult.plan.checklistMask, 0);
  assert.equal(presetResult.plan.timelineCycle, 4);
});

test('v3 payloads missing the timeline cycle key are rejected', () => {
  const noY = '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&l=0&h=light';
  assert.equal(decodePlan(noY).ok, false);
});

test('v3 payloads with out-of-range timeline cycle are rejected', () => {
  const base = '3.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=';
  assert.equal(decodePlan(base + '0&l=0&h=light').ok, false);
  assert.equal(decodePlan(base + '13&l=0&h=light').ok, false);
  assert.equal(decodePlan(base + '-1&l=0&h=light').ok, false);
  assert.equal(decodePlan(base + 'abc&l=0&h=light').ok, false);
  assert.equal(decodePlan(base + '3.5&l=0&h=light').ok, false);
});

test('v2 payloads carrying the v3-only timeline cycle key are rejected', () => {
  const v2WithY = '2.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&y=5&l=0&h=light';
  assert.equal(decodePlan(v2WithY).ok, false);
});

test('v1 payloads carrying the v2-only checklist key are rejected', () => {
  const v1WithC = '1.p=custom&r=oxaliplatin&t=28&w=15&d=3&n=4&e=45&k=5&c=0&l=0&h=light';
  assert.equal(decodePlan(v1WithC).ok, false);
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
      timelineCycle: 5,
      mlProbability: 0.05,
      now: NOW
    },
    overrides
  );
}

test('handoff model includes the cycle timeline', () => {
  const model = buildShiftHandoffModel(handoffState());
  assert.ok(model.cycleTimeline);
  assert.equal(model.cycleTimeline.activeCycle, 5);
  assert.equal(model.cycleTimeline.activePhase.id, 'mid');
  assert.equal(model.cycleTimeline.isOxaliplatin, true);
  assert.ok(model.cycleTimeline.questions.length >= 3);
});

test('handoff text includes the cycle timeline section', () => {
  const text = buildShiftHandoffText(handoffState());
  assert.ok(text.includes('CUMULATIVE NEUROPATHY TIMELINE'));
  assert.ok(text.includes('Active cycle: 5 of 12'));
  assert.ok(text.includes('Cycle 4-6 Mid'));
  assert.ok(text.includes('Acute cold-window intensity'));
  assert.ok(text.includes('Cumulative neuropathy awareness'));
  assert.ok(text.includes('Questions to ask the oncology team'));
});

test('handoff html includes the cycle timeline section', () => {
  const html = buildShiftHandoffHtml(handoffState());
  assert.ok(html.includes('Cumulative Neuropathy Timeline'));
  assert.ok(html.includes('Active cycle:'));
  assert.ok(html.includes('handoff-timeline-questions'));
});

test('handoff timeline shows the non-oxaliplatin disclosure for non-oxaliplatin regimens', () => {
  const state = handoffState({
    thermalRisk: computeThermalRisk({
      tempF: 28, windMph: 15, cycleDay: 3, cycleCount: 4, exposureMinutes: 45,
      regimen: 'taxane', contacts: {}
    })
  });
  const text = buildShiftHandoffText(state);
  assert.ok(text.includes(NON_OXALIPLATIN_DISCLOSURE));
  const html = buildShiftHandoffHtml(state);
  assert.ok(html.includes('handoff-timeline-disclosure'));
});

test('ML urgency hiding invariant is preserved with timeline data present', () => {
  const urgentState = handoffState({
    redFlags: evaluateRedFlags({ tempF: 100.6 }),
    urgentState: deriveUrgentState({ currentUrgent: true, logEntries: [] }, NOW)
  });
  const model = buildShiftHandoffModel(urgentState);
  assert.equal(model.mlNote.hidden, true);
  assert.equal(model.mlNote.text, ML_HIDDEN_NOTICE);
  assert.ok(model.cycleTimeline);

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
  assert.ok(persistedModel.cycleTimeline);
});

test('oxaliplatin days 1-5 Moderate floor is preserved with timeline data', () => {
  const thermalRisk = computeThermalRisk({
    tempF: 70, windMph: 0, cycleDay: 3, cycleCount: 1, exposureMinutes: 10,
    regimen: 'oxaliplatin', contacts: {}
  });
  assert.equal(thermalRisk.floor.applied, true);
  assert.ok(thermalRisk.score >= MODERATE_FLOOR);
  const model = buildShiftHandoffModel(handoffState({ thermalRisk }));
  assert.ok(model.cycleTimeline);
  assert.equal(model.regimen.oxaliplatinAcute, true);
});

test('demo data stamp is preserved on handoff with timeline data', () => {
  const demoModel = buildShiftHandoffModel(handoffState({ demoData: true }));
  assert.equal(demoModel.demoDataStamp, DEMO_DATA_STAMP);
  assert.equal(demoModel.cycleTimeline.demoDataStamp, DEMO_DATA_STAMP);
  const demoText = buildShiftHandoffText(handoffState({ demoData: true }));
  assert.ok(demoText.includes(DEMO_DATA_STAMP));
});

test('handoff text with timeline contains no em or en dashes', () => {
  const text = buildShiftHandoffText(handoffState());
  assert.ok(!text.includes('\u2014'));
  assert.ok(!text.includes('\u2013'));
});

test('handoff html with timeline contains no em or en dashes', () => {
  const html = buildShiftHandoffHtml(handoffState());
  assert.ok(!html.includes('\u2014'));
  assert.ok(!html.includes('\u2013'));
});

test('timeline model output contains no em or en dashes', () => {
  const model = buildCycleTimelineModel({ activeCycle: 6, regimen: 'oxaliplatin', demoData: true });
  const serialized = JSON.stringify(model);
  assert.ok(!serialized.includes('\u2014'));
  assert.ok(!serialized.includes('\u2013'));
});

// ---------- Edge cases ----------

test('buildCycleTimelineModel handles unknown regimen gracefully', () => {
  const model = buildCycleTimelineModel({ activeCycle: 5, regimen: 'nonexistent' });
  // normalizeRegimen falls back to oxaliplatin for unknown values.
  assert.equal(model.isOxaliplatin, true);
});

test('visitQuestionsForCycle handles out-of-range cycles', () => {
  assert.deepEqual(visitQuestionsForCycle(0), VISIT_QUESTIONS.early);
  assert.deepEqual(visitQuestionsForCycle(99), VISIT_QUESTIONS.late);
  assert.deepEqual(visitQuestionsForCycle(NaN), VISIT_QUESTIONS.early);
});
