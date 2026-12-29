// 12-Hour Temperature Trajectory and Caregiver Escalation Drill (EN/ES).
//
// Two pure models share one point builder:
//   - The LIVE trajectory places every logged check of the last 12 hours in a
//     temperature band, measures the change between checks, and finds the
//     check where the urgency level first went up.
//   - The PRACTICE drill walks a caregiver through three fixed cases. Every
//     case is graded from the real triage engine (evaluateRedFlags and
//     resolveActiveTriage), never from a hand-written answer key.
//
// Isolation contract: this module never imports the storage layer, never
// touches browser storage, and never returns anything shaped for the
// caregiver log. Practice cases cannot reach a real patient's record.
//
// Honesty contract: the 100.0 F watch band below is OncoWarmth's own cautious
// label. It is not a published US cutoff, the copy says so in both languages,
// and it never changes or lowers a result from the triage engine. The watch
// band and the sustained-trend label say "recheck soon", never "call now";
// only the engine's own 100.4 F / 38.0 C fever threshold triggers a call
// instruction, so Section 11 can never contradict the top card.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import {
  evaluateRedFlags,
  resolveActiveTriage,
  entryTier,
  tierRank,
  tierBanner,
  tierGuidance,
  FEVER_THRESHOLD_F,
  HYPOTHERMIA_THRESHOLD_F,
  RED_FLAG_DEFS,
  EMERGENCY_911_FLAGS,
  EMERGENCY_BANNER,
  TRIAGE_BANNER,
  HYPOTHERMIA_BANNER,
  GUIDANCE_911,
  GUIDANCE_911_HYPOTHERMIA,
  GUIDANCE_FEVER,
  GUIDANCE_ONCOLOGY,
  GUIDANCE_HYPOTHERMIA,
  GUIDANCE_FEVER_HYPOTHERMIA,
  GUIDANCE_ONCOLOGY_HYPOTHERMIA,
  GUIDANCE_NO_FLAGS,
  GUIDANCE_TEMP_MISSING,
  GUIDANCE_TEMP_INVALID,
  UNREAD_NOTES_NOTICE,
  TIER_NONE,
  TIER_HYPOTHERMIA,
  TIER_ONCOLOGY,
  TIER_911
} from './neutropenia.js';
import { celsiusToFahrenheit, fahrenheitToCelsius } from './thermal-risk.js';
import { QUICK_REFERENCE_CONTENT, DEMO_DATA_STAMP_ES, normalizeLang } from './quick-reference.js';
import { DEMO_DATA_STAMP, entryHasUnreadNote } from './export.js';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const EPS = 1e-9;

export const TRAJECTORY_WINDOW_HOURS = 12;
export const DRILL_WINDOW_HOURS = 3;

// ---------- Temperature bands ----------

// Lower edge of the watch band. This edge is the app's own cautious choice;
// the other two edges are the triage engine's published thresholds. The watch
// band is labeled "Rising / Watch Closely" and always advises a recheck, never
// a call; only the engine's 100.4 F fever edge carries a call instruction.
export const WATCH_THRESHOLD_F = 100.0;

export const BAND_LOW = 'low';
export const BAND_CLEAR = 'clear';
export const BAND_WATCH = 'watch';
export const BAND_FEVER = 'fever';
export const TRAJECTORY_BANDS = [BAND_LOW, BAND_CLEAR, BAND_WATCH, BAND_FEVER];

// Contiguous edges on the raw reading with the engine's own tolerance, so no
// value (99.95 F, or 38.0 C converted to F) can fall between two bands.
export function classifyBand(tempF) {
  if (typeof tempF !== 'number' || !Number.isFinite(tempF)) {
    return null;
  }
  if (tempF < HYPOTHERMIA_THRESHOLD_F - EPS) {
    return BAND_LOW;
  }
  if (tempF < WATCH_THRESHOLD_F - EPS) {
    return BAND_CLEAR;
  }
  return tempF < FEVER_THRESHOLD_F - EPS ? BAND_WATCH : BAND_FEVER;
}

// ---------- Units and formatting ----------

export function normalizeDisplayUnit(unit) {
  return unit === 'C' ? 'C' : 'F';
}

// The number shown for a reading. One decimal, unless rounding would move it
// into a different band (100.36 F must never be displayed as 100.4 F while it
// is classified below the fever line); then more decimals are kept.
export function displayTempValue(tempF, unit = 'F') {
  const u = normalizeDisplayUnit(unit);
  const raw = u === 'C' ? fahrenheitToCelsius(tempF) : tempF;
  const band = classifyBand(tempF);
  for (let decimals = 1; decimals <= 4; decimals++) {
    const text = raw.toFixed(decimals);
    const back = u === 'C' ? celsiusToFahrenheit(Number(text)) : Number(text);
    if (classifyBand(back) === band) {
      return { value: Number(text), decimals, text };
    }
  }
  return { value: raw, decimals: 6, text: raw.toFixed(6) };
}

export function formatTemp(tempF, unit = 'F') {
  return displayTempValue(tempF, unit).text + ' ' + normalizeDisplayUnit(unit);
}

// Change between two readings in the shown unit. It subtracts the two shown
// numbers, so the arithmetic always matches what the caregiver sees.
export function deltaInUnit(fromF, toF, unit = 'F') {
  const a = displayTempValue(fromF, unit);
  const b = displayTempValue(toF, unit);
  const decimals = Math.max(a.decimals, b.decimals);
  const value = Number((b.value - a.value).toFixed(decimals));
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return {
    value,
    text: sign + Math.abs(value).toFixed(decimals) + ' ' + normalizeDisplayUnit(unit)
  };
}

export function formatDuration(ms) {
  const minutes = Math.max(0, Math.round(ms / MINUTE_MS));
  if (minutes < 120) {
    return minutes + ' min';
  }
  const rest = minutes % 60;
  return Math.floor(minutes / 60) + ' h' + (rest > 0 ? ' ' + rest + ' min' : '');
}

// ---------- Urgency levels ----------

// Display levels, in rising order. Four are the engine's own tiers. Two are
// added by this module between them: one reading in the watch band, and a
// climb that holds there. Neither can ever outrank an engine tier it sits
// below, neither is written anywhere, and neither ever says "call now";
// both say "watch closely and recheck" so Section 11 never contradicts the
// top card, which only escalates at the engine's own 100.4 F threshold.
export const LEVEL_NONE = 'none';
export const LEVEL_WATCH = 'watch';
export const LEVEL_HYPOTHERMIA = 'hypothermia';
export const LEVEL_TREND = 'trend';
export const LEVEL_ONCOLOGY = 'oncology';
export const LEVEL_911 = 'emergency';
export const LEVEL_ORDER = [
  LEVEL_NONE,
  LEVEL_WATCH,
  LEVEL_HYPOTHERMIA,
  LEVEL_TREND,
  LEVEL_ONCOLOGY,
  LEVEL_911
];

export function levelRank(level) {
  return Math.max(0, LEVEL_ORDER.indexOf(level));
}

const TIER_LEVEL = {
  [TIER_NONE]: LEVEL_NONE,
  [TIER_HYPOTHERMIA]: LEVEL_HYPOTHERMIA,
  [TIER_ONCOLOGY]: LEVEL_ONCOLOGY,
  [TIER_911]: LEVEL_911
};

export const SUSTAINED_MIN_MS = HOUR_MS;

// Marks each point that ends a run of consecutive temperature checks at or
// above 100.0 F spanning at least one hour. Checks without a temperature do
// not break a run, because nothing was measured. A sustained run raises the
// display level to the watch-trend label ("Rising / Watch Closely"), which
// advises a prompt recheck; it never raises the required action, because only
// the shared triage engine's own tier can do that.
export function markSustained(points) {
  let runStart = null;
  return points.map((point) => {
    if (point.tempF === null) {
      return false;
    }
    if (point.tempF < WATCH_THRESHOLD_F - EPS) {
      runStart = null;
      return false;
    }
    if (runStart === null) {
      runStart = point.timeMs;
    }
    return point.timeMs - runStart >= SUSTAINED_MIN_MS;
  });
}

function withLevels(rawPoints) {
  const sustained = markSustained(rawPoints);
  return rawPoints.map((point, i) => {
    let level = TIER_LEVEL[point.tier] || LEVEL_NONE;
    if (point.band === BAND_WATCH && levelRank(level) < levelRank(LEVEL_WATCH)) {
      level = LEVEL_WATCH;
    }
    if (sustained[i] && levelRank(level) < levelRank(LEVEL_TREND)) {
      level = LEVEL_TREND;
    }
    return { ...point, sustained: sustained[i], level };
  });
}

// Readings closer together than this are shown, but not called a trend.
export const TREND_MIN_GAP_MS = 5 * MINUTE_MS;

function changeAt(points, index) {
  const to = points[index];
  if (!to || to.tempF === null) {
    return null;
  }
  for (let i = index - 1; i >= 0; i--) {
    if (points[i].tempF !== null) {
      const ms = to.timeMs - points[i].timeMs;
      return { fromF: points[i].tempF, toF: to.tempF, ms, tooClose: ms < TREND_MIN_GAP_MS };
    }
  }
  return null;
}

// The check where urgency first went up. When several checks raised it, the
// highest level wins, then the EARLIEST, so a fever that comes and goes never
// reports a late onset. The true crossing happened some
// time between two checks, so the copy says "first seen at this check".
export function findCrossing(points) {
  let best = null;
  points.forEach((point, index) => {
    const from = index > 0 ? points[index - 1].level : LEVEL_NONE;
    if (levelRank(point.level) <= levelRank(from)) {
      return;
    }
    if (!best || levelRank(point.level) > levelRank(best.level)) {
      best = {
        index,
        level: point.level,
        fromLevel: from,
        isFirstCheck: index === 0,
        change: changeAt(points, index)
      };
    }
  });
  return best;
}

function finishModel(rawPoints, now, windowHours) {
  const points = withLevels(rawPoints);
  let lastTempIndex = -1;
  points.forEach((p, i) => {
    if (p.tempF !== null) {
      lastTempIndex = i;
    }
  });
  return {
    now,
    windowHours,
    points,
    lastTempIndex,
    lastChange: lastTempIndex >= 0 ? changeAt(points, lastTempIndex) : null,
    crossing: findCrossing(points)
  };
}

// ---------- Live trajectory (real log, read only) ----------

const SYMPTOM_FLAG_KEYS = {
  Chills: 'shakingChills',
  'Shortness of breath': 'shortnessOfBreath',
  Vomiting: 'persistentVomiting',
  Confusion: 'confusion',
  'Chest pain or pressure': 'chestPain',
  'Bleeding that will not stop, or black or bloody stool': 'bleeding'
};

function entryPoint(entry, timeMs) {
  const tempF = typeof entry.tempF === 'number' && Number.isFinite(entry.tempF) ? entry.tempF : null;
  const labels = Array.isArray(entry.reasonLabels) ? entry.reasonLabels : [];
  const symptomKey = SYMPTOM_FLAG_KEYS[entry.symptom] || null;
  const flags = RED_FLAG_DEFS.filter(
    (def) => def.key !== 'fever' && (labels.includes(def.label) || def.key === symptomKey)
  ).map((def) => def.key);
  // The stored tier and a fresh evaluation should agree. If an older row
  // disagrees, the more urgent of the two is shown.
  const flagInput = Object.fromEntries(flags.map((key) => [key, true]));
  const fresh = evaluateRedFlags({ tempF, ...flagInput }).tier;
  const stored = entryTier(entry);
  return {
    timeMs,
    tempF,
    tempInvalid: Boolean(entry.tempInvalid),
    band: classifyBand(tempF),
    flags,
    symptom: typeof entry.symptom === 'string' ? entry.symptom : 'None',
    unreadNote: entryHasUnreadNote(entry),
    demo: entry.provenance === 'demo',
    tier: tierRank(stored) > tierRank(fresh) ? stored : fresh
  };
}

// config: {
//   logEntries: [...]  caregiver log, never modified
//   now: ms
//   planner: { tempF, demo } | null
//       the unlogged temperature in the planner form. It is drawn as a
//       separate hollow marker and is never joined to the line, because a
//       persona's 98.9 F next to a real 101 F would look like a recovery.
// }
export function buildTrajectoryModel(config = {}) {
  const now = Number.isFinite(config.now) ? config.now : Date.now();
  const list = Array.isArray(config.logEntries) ? config.logEntries : [];
  const windowMs = TRAJECTORY_WINDOW_HOURS * HOUR_MS;
  const raw = [];
  for (const entry of list) {
    const t = entry ? Date.parse(entry.timestamp) : NaN;
    if (!Number.isFinite(t) || now - t > windowMs) {
      continue;
    }
    // Clock-skew tolerance, matching the triage resolver: a slightly future
    // check counts as now instead of disappearing.
    raw.push(entryPoint(entry, Math.min(t, now)));
  }
  raw.sort((a, b) => a.timeMs - b.timeMs);
  const model = finishModel(raw, now, TRAJECTORY_WINDOW_HOURS);
  const planner = config.planner;
  const hasPlanner = Boolean(planner) && Number.isFinite(planner.tempF);
  return {
    ...model,
    kind: 'live',
    planner: hasPlanner
      ? { tempF: planner.tempF, band: classifyBand(planner.tempF), demo: Boolean(planner.demo) }
      : null,
    // The demo stamp covers the whole chart, so it is used only when nothing
    // on it was logged by the caregiver. Mixed charts tag each demo item.
    allDemo: raw.every((p) => p.demo) && (raw.length > 0 || Boolean(hasPlanner && planner.demo)),
    hasUnreadNote: raw.some((p) => p.unreadNote)
  };
}

// ---------- Practice drill (sandbox) ----------

export const ACTION_WAIT = 'wait';
export const ACTION_ONCOLOGY = 'oncology';
export const ACTION_911 = 'call911';
export const DRILL_ACTIONS = [ACTION_WAIT, ACTION_ONCOLOGY, ACTION_911];

// Fixed reference time, so practice never depends on the device clock.
export const DRILL_NOW = Date.UTC(2027, 0, 5, 18, 0, 0);

export const DRILL_SCENARIOS = Object.freeze([
  Object.freeze({
    id: 'climb',
    letter: 'A',
    checks: Object.freeze([
      Object.freeze({ minutesAgo: 120, tempF: 99.4, flags: Object.freeze([]) }),
      Object.freeze({ minutesAgo: 60, tempF: 100.1, flags: Object.freeze([]) }),
      Object.freeze({ minutesAgo: 0, tempF: 100.4, flags: Object.freeze([]) })
    ])
  }),
  Object.freeze({
    id: 'cold',
    letter: 'B',
    checks: Object.freeze([
      Object.freeze({ minutesAgo: 90, tempF: 96.8, flags: Object.freeze([]) }),
      Object.freeze({ minutesAgo: 0, tempF: 94.7, flags: Object.freeze(['shakingChills']) })
    ])
  }),
  Object.freeze({
    id: 'override',
    letter: 'C',
    checks: Object.freeze([
      Object.freeze({ minutesAgo: 0, tempF: 98.4, flags: Object.freeze(['shortnessOfBreath', 'confusion']) })
    ])
  })
]);

export function getScenario(id) {
  return DRILL_SCENARIOS.find((s) => s.id === id) || null;
}

function evaluateCheck(check) {
  return evaluateRedFlags({
    tempF: check.tempF,
    ...Object.fromEntries(check.flags.map((key) => [key, true]))
  });
}

// Build the practice model for the first `step` checks of a case.
export function buildDrillModel(id, step = Infinity) {
  const scenario = getScenario(id);
  if (!scenario) {
    return null;
  }
  const total = scenario.checks.length;
  const shown = Math.min(total, Math.max(1, Number.isFinite(step) ? Math.floor(step) : total));
  const evaluated = scenario.checks.slice(0, shown).map((check) => ({
    check,
    evaluation: evaluateCheck(check)
  }));
  const raw = evaluated.map(({ check, evaluation }) => ({
    timeMs: DRILL_NOW - check.minutesAgo * MINUTE_MS,
    minutesAgo: check.minutesAgo,
    tempF: check.tempF,
    tempInvalid: false,
    band: classifyBand(check.tempF),
    flags: check.flags.slice(),
    symptom: 'None',
    unreadNote: false,
    demo: false,
    tier: evaluation.tier
  }));
  const model = finishModel(raw, DRILL_NOW, DRILL_WINDOW_HOURS);
  const last = evaluated[evaluated.length - 1].evaluation;
  // The same severity-first resolver as the rest of the app, given only
  // in-memory practice rows.
  const resolved = resolveActiveTriage(
    {
      current: last,
      logEntries: evaluated.slice(0, -1).map(({ check, evaluation }) => ({
        timestamp: new Date(DRILL_NOW - check.minutesAgo * MINUTE_MS).toISOString(),
        triage: evaluation.urgent,
        hypothermia: evaluation.hypothermia,
        tier: evaluation.tier,
        banner: evaluation.banner,
        reasonLabels: evaluation.reasonLabels
      }))
    },
    DRILL_NOW
  );
  return {
    ...model,
    kind: 'practice',
    scenarioId: scenario.id,
    step: shown,
    totalSteps: total,
    isLastStep: shown === total,
    evaluation: last,
    resolved,
    trend: model.points[model.points.length - 1].sustained
  };
}

export const OUTCOME_BEST = 'best';
export const OUTCOME_ALSO_RIGHT = 'alsoRight';
export const OUTCOME_SAFE = 'safe';
export const OUTCOME_UNDER = 'under';

const ACTION_RANK = { [ACTION_WAIT]: 0, [ACTION_ONCOLOGY]: 1, [ACTION_911]: 2 };

// The action the shared triage engine result asks for. Only the engine's own
// severity tier can raise the required action; the watch band and the
// sustained-trend label never do, so the drill can never tell a caregiver to
// call for a sub-100.4 F reading while the top card says no alert.
export function requiredAction(model) {
  if (model.resolved.tier === TIER_911) {
    return ACTION_911;
  }
  return model.resolved.urgent ? ACTION_ONCOLOGY : ACTION_WAIT;
}

// Grade a choice. Calling for more help than needed is never marked wrong.
export function gradeDrillAction(id, action) {
  const model = buildDrillModel(id);
  if (!model || !DRILL_ACTIONS.includes(action)) {
    return null;
  }
  const required = requiredAction(model);
  let outcome = OUTCOME_BEST;
  if (ACTION_RANK[action] < ACTION_RANK[required]) {
    outcome = OUTCOME_UNDER;
  } else if (ACTION_RANK[action] > ACTION_RANK[required]) {
    // The engine's low-temperature guidance itself names emergency services.
    outcome = model.evaluation.hypothermia ? OUTCOME_ALSO_RIGHT : OUTCOME_SAFE;
  }
  return { action, required, outcome, model };
}

// ---------- Bilingual copy ----------

export const TRAJECTORY_COPY = {
  en: {
    heading: '12-Hour Temperature Trajectory and Caregiver Escalation Drill',
    langToggle: 'Ver en español',
    unitToggle: { F: 'Show in Celsius', C: 'Show in Fahrenheit' },
    practiceHeading: 'Practice scenarios',
    demoStamp: DEMO_DATA_STAMP,
    practiceStamp: 'PRACTICE, NOT A PATIENT. Nothing here is saved.',
    chartHeading: { live: 'Your checks, last 12 hours', practice: 'Practice chart' },
    bands: {
      low: 'Low: below {a}',
      clear: 'No temperature alert: {a} to {b}',
      watch: 'Watch: {a} to {b}',
      fever: 'Fever: {a} or higher'
    },
    levels: {
      none: 'No alert',
      watch: 'Watch',
      hypothermia: 'Urgent care: low temperature',
      trend: 'Rising / Watch Closely: recheck in 30-60 min; approaching 100.4 F',
      oncology: 'Call oncology now',
      emergency: 'Call 911'
    },
    // Used on the live chart and list. These name what was found and never
    // tell anyone whom to call, so an old fever cannot say "call oncology"
    // beside an active 911 alert. Live instructions come from the resolver.
    findings: {
      none: 'No alert',
      watch: 'Watch',
      hypothermia: 'Low temperature',
      trend: 'Rising, watch closely',
      oncology: 'Red flag',
      emergency: 'Emergency red flag'
    },
    levelsShort: {
      watch: 'Watch',
      hypothermia: 'Urgent care',
      trend: 'Watch closely',
      oncology: 'Call oncology',
      emergency: 'Call 911'
    },
    now: 'Now',
    ago: '{t} ago',
    change: 'Change since last check: {d} in {t}',
    changeNone: 'First temperature check, so there is no change to show yet.',
    changeClose: 'The last two checks are less than 5 minutes apart, so no change is shown.',
    crossing: 'First seen at this check ({w}): {l}',
    crossingFirst: 'Already at this level on the first check ({w}): {l}',
    redFlagLane: 'Symptom',
    noTemp: 'No temperature',
    badTemp: 'Temperature not valid',
    noSymptom: 'No symptom',
    demoEntry: 'demo example',
    planner: 'Not logged yet, from section 2: {v}',
    moreChecks: '{n} earlier checks with no alert are on the chart only.',
    symptoms: {
      'Numbness or tingling': 'Numbness or tingling',
      'Pain on cold contact': 'Pain on cold contact',
      Other: 'Other symptom, not assessed by this app'
    },
    live: {
      emptyTitle: 'No checks logged in the last 12 hours',
      emptyBody: 'Add a temperature in section 8 to start the line, or try a practice scenario.',
      trendTitle: 'Rising temperature: watch closely and recheck',
      trendBody:
        'Checks held at or above 100.0 F (37.8 C) for an hour or longer. That is below the 100.4 F (38.0 C) fever line, so this is a cautious watch label of this app, not a published cutoff and not a call instruction. Recheck in 30-60 min. If any reading reaches 100.4 F (38.0 C), call your oncology line now.',
      watchTitle: 'Watch closely',
      watchBody:
        'The latest reading is in the 100.0 to 100.3 F (37.8 to 37.9 C) watch band, just under the 100.4 F (38.0 C) fever line. Recheck in 30-60 min. Call now if your care team gave you a lower number, if any reading reaches 100.4 F (38.0 C), or if anything feels wrong.',
      ackTitle: 'Care team contacted',
      ackBody: 'Earlier alerts stay on the chart. Call again if anything changes or gets worse.',
      clearTitle: 'No temperature alert in these checks',
      lowAlso: 'A body temperature below 95 F (35 C) was also logged. It needs urgent medical attention.'
    },
    paused:
      'Practice is paused because a real alert is active. Act on the alert first. Practice opens again once the alert is cleared or acknowledged at the top of the page.',
    drill: {
      step: 'Check {i} of {n}',
      next: 'Show next check',
      question: 'What would you do now?',
      actions: {
        wait: 'Wait and recheck',
        oncology: 'Call oncology team now',
        call911: 'Call 911 now'
      },
      outcomes: {
        best: 'Right call',
        alsoRight: 'Also right',
        safe: 'A safe choice',
        under: 'This needs more help, sooner'
      },
      leads: {
        best: 'This matches what the app says.',
        alsoRight: 'The oncology line is the first call here, and a reading this low also justifies emergency help.',
        safe: 'Asking for more help is never wrong. The first call for this pattern is the oncology line.',
        underWait: 'Waiting is the risky choice here.',
        underOncology: 'The oncology team matters, but 911 comes first.'
      },
      bestAction: 'Best action: {a}',
      engineHeading: 'What the app says',
      engineQuiet: 'No reading here has crossed the 100.4 F (38.0 C) fever line yet. Watch closely and recheck in 30-60 min.',
      whyHeading: 'Why',
      sourceHeading: 'What the guidance says',
      restart: 'Restart this case',
      exit: 'Exit practice'
    },
    scenarios: {
      climb: {
        button: 'Case A: a slow climb',
        title: 'Rising toward the fever line',
        why: 'The temperature climbed from normal (99.4 F) into the watch band (100.1 F) and then crossed the published 100.4 F (38.0 C) fever line. A rising reading like 100.1 F needs a prompt recheck in 30-60 min precisely so that crossing 100.4 F triggers an immediate oncology call. When blood counts are low, a fever can be the only sign of a serious infection.',
        source:
          'ASCO and IDSA define fever as one reading of 101 F (38.3 C), or 100.4 F (38.0 C) lasting an hour. CDC says to call at 100.4 F (38.0 C). Macmillan Cancer Support in the UK says to call above 99.5 F (37.5 C). The 100.0 F (37.8 C) watch band is a cautious label of this app, not a published cutoff and not a call instruction. Always use the number your care team gave you.'
      },
      cold: {
        button: 'Case B: a cold reading',
        title: 'Silent hypothermia with chills',
        why: 'There was never a fever. Shaking chills alone mean call the oncology line now, and a body temperature below 95 F (35 C) needs urgent care too. When blood counts are very low, a serious infection can show up cold instead of hot. If you cannot reach the team right away, call 911.',
        source:
          'ASCO and IDSA note that people with very low neutrophil counts can have an infection with no fever, or even with a low temperature. CDC lists shivering or feeling very cold among the signs of sepsis.'
      },
      override: {
        button: 'Case C: a normal reading',
        title: 'Red flag at a normal temperature',
        why: 'The number looks fine, and that is the trap. New confusion or trouble breathing outranks any temperature. Call 911 first, then tell the oncology team.',
        source:
          'IDSA says people with low neutrophil counts who have new signs of infection but no fever should be evaluated and treated as high risk. CDC lists confusion and shortness of breath among the signs of sepsis.'
      }
    }
  },
  es: {
    heading: 'Trayectoria de temperatura de 12 horas y práctica de emergencia para el cuidador',
    langToggle: 'View in English',
    unitToggle: { F: 'Mostrar en Celsius', C: 'Mostrar en Fahrenheit' },
    practiceHeading: 'Escenarios de práctica',
    demoStamp: DEMO_DATA_STAMP_ES.split(' / ')[1],
    practiceStamp: 'PRÁCTICA, NO ES UN PACIENTE. Aquí no se guarda nada.',
    chartHeading: { live: 'Sus controles, últimas 12 horas', practice: 'Gráfica de práctica' },
    bands: {
      low: 'Baja: menos de {a}',
      clear: 'Sin alerta por temperatura: {a} a {b}',
      watch: 'Vigilar: {a} a {b}',
      fever: 'Fiebre: {a} o más'
    },
    levels: {
      none: 'Sin alerta',
      watch: 'Vigilar',
      hypothermia: 'Atención urgente: temperatura baja',
      trend: 'Subiendo / Vigilar de cerca: vuelva a medir en 30-60 min; se acerca a 100.4 F',
      oncology: 'Llame a oncología ahora',
      emergency: 'Llame al 911'
    },
    findings: {
      none: 'Sin alerta',
      watch: 'Vigilar',
      hypothermia: 'Temperatura baja',
      trend: 'Subiendo, vigilar de cerca',
      oncology: 'Señal de alarma',
      emergency: 'Señal de emergencia'
    },
    levelsShort: {
      watch: 'Vigilar',
      hypothermia: 'Atención urgente',
      trend: 'Vigilar de cerca',
      oncology: 'Llame a oncología',
      emergency: 'Llame al 911'
    },
    now: 'Ahora',
    ago: 'hace {t}',
    change: 'Cambio desde el último control: {d} en {t}',
    changeNone: 'Es el primer control de temperatura; todavía no hay cambio que mostrar.',
    changeClose: 'Los dos últimos controles tienen menos de 5 minutos de diferencia; no se muestra un cambio.',
    crossing: 'Visto por primera vez en este control ({w}): {l}',
    crossingFirst: 'Ya estaba en este nivel en el primer control ({w}): {l}',
    redFlagLane: 'Síntoma',
    noTemp: 'Sin temperatura',
    badTemp: 'Temperatura no válida',
    noSymptom: 'Sin síntomas',
    demoEntry: 'ejemplo de demostración',
    planner: 'Aún sin registrar, de la sección 2: {v}',
    moreChecks: '{n} controles anteriores sin alerta aparecen solo en la gráfica.',
    symptoms: {
      'Numbness or tingling': 'Entumecimiento u hormigueo',
      'Pain on cold contact': 'Dolor al contacto con el frío',
      Other: 'Otro síntoma, no evaluado por esta aplicación'
    },
    live: {
      emptyTitle: 'No hay controles registrados en las últimas 12 horas',
      emptyBody: 'Agregue una temperatura en la sección 8 para comenzar la línea, o pruebe un escenario de práctica.',
      trendTitle: 'Temperatura en subida: vigile de cerca y vuelva a medir',
      trendBody:
        'Los controles se mantuvieron en 100.0 F (37.8 C) o más durante una hora o más. Eso está por debajo de la línea de fiebre de 100.4 F (38.0 C); es una etiqueta de precaución de esta aplicación, no un límite publicado ni una instrucción de llamar. Vuelva a medir en 30-60 min. Si alguna lectura llega a 100.4 F (38.0 C), llame a su línea de oncología ahora.',
      watchTitle: 'Vigile de cerca',
      watchBody:
        'La última lectura está en la banda de vigilancia de 100.0 a 100.3 F (37.8 a 37.9 C), justo por debajo de la línea de fiebre de 100.4 F (38.0 C). Vuelva a medir en 30-60 min. Llame ahora si su equipo le dio un número más bajo, si alguna lectura llega a 100.4 F (38.0 C), o si algo no se siente bien.',
      ackTitle: 'Equipo de atención contactado',
      ackBody: 'Las alertas anteriores siguen en la gráfica. Llame de nuevo si algo cambia o empeora.',
      clearTitle: 'Sin alerta por temperatura en estos controles',
      lowAlso: 'También se registró una temperatura corporal por debajo de 95 F (35 C). Requiere atención médica urgente.'
    },
    paused:
      'La práctica está en pausa porque hay una alerta real activa. Atienda primero la alerta. La práctica se abre de nuevo cuando la alerta se resuelva o se confirme al inicio de la página.',
    drill: {
      step: 'Control {i} de {n}',
      next: 'Mostrar el siguiente control',
      question: '¿Qué haría usted ahora?',
      actions: {
        wait: 'Esperar y volver a medir',
        oncology: 'Llamar a oncología ahora',
        call911: 'Llamar al 911 ahora'
      },
      outcomes: {
        best: 'Decisión correcta',
        alsoRight: 'También es correcto',
        safe: 'Una decisión segura',
        under: 'Esto necesita más ayuda, y antes'
      },
      leads: {
        best: 'Coincide con lo que indica la aplicación.',
        alsoRight: 'La línea de oncología es la primera llamada, y una lectura tan baja también justifica pedir ayuda de emergencia.',
        safe: 'Pedir más ayuda nunca está mal. La primera llamada para este patrón es la línea de oncología.',
        underWait: 'Esperar es la opción riesgosa aquí.',
        underOncology: 'El equipo de oncología es importante, pero el 911 va primero.'
      },
      bestAction: 'Mejor acción: {a}',
      engineHeading: 'Lo que indica la aplicación',
      engineQuiet: 'Ninguna lectura aquí ha cruzado todavía la línea de fiebre de 100.4 F (38.0 C). Vigile de cerca y vuelva a medir en 30-60 min.',
      whyHeading: 'Por qué',
      sourceHeading: 'Lo que dicen las guías',
      restart: 'Reiniciar este caso',
      exit: 'Salir de la práctica'
    },
    scenarios: {
      climb: {
        button: 'Caso A: una subida lenta',
        title: 'Subida hacia la línea de fiebre',
        why: 'La temperatura subió de normal (99.4 F) a la banda de vigilancia (100.1 F) y luego cruzó la línea de fiebre publicada de 100.4 F (38.0 C). Una lectura en subida como 100.1 F necesita una nueva medición pronto, en 30-60 min, precisamente para que al cruzar 100.4 F se active una llamada inmediata a oncología. Cuando las defensas están bajas, la fiebre puede ser la única señal de una infección grave.',
        source:
          'ASCO e IDSA definen la fiebre como una sola lectura de 101 F (38.3 C), o 100.4 F (38.0 C) durante una hora. Los CDC indican llamar a los 100.4 F (38.0 C). Macmillan Cancer Support, del Reino Unido, indica llamar por encima de 99.5 F (37.5 C). La banda de vigilancia de 100.0 F (37.8 C) es una etiqueta de precaución de esta aplicación, no un límite publicado ni una instrucción de llamar. Use siempre el número que le dio su equipo de atención.'
      },
      cold: {
        button: 'Caso B: una lectura fría',
        title: 'Hipotermia silenciosa con escalofríos',
        why: 'Nunca hubo fiebre. Los escalofríos intensos por sí solos significan llamar a la línea de oncología ahora, y una temperatura corporal por debajo de 95 F (35 C) también requiere atención urgente. Cuando las defensas están muy bajas, una infección grave puede presentarse con frío en lugar de calor. Si no logra comunicarse con el equipo de inmediato, llame al 911.',
        source:
          'ASCO e IDSA señalan que las personas con neutrófilos muy bajos pueden tener una infección sin fiebre, o incluso con temperatura baja. Los CDC incluyen los escalofríos o sentir mucho frío entre las señales de sepsis.'
      },
      override: {
        button: 'Caso C: una lectura normal',
        title: 'Señal de alarma con temperatura normal',
        why: 'El número parece normal, y esa es la trampa. La confusión nueva o la dificultad para respirar pesan más que cualquier temperatura. Llame al 911 primero y luego avise al equipo de oncología.',
        source:
          'IDSA indica que las personas con neutrófilos bajos que tienen nuevas señales de infección sin fiebre deben ser evaluadas y tratadas como de alto riesgo. Los CDC incluyen la confusión y la falta de aire entre las señales de sepsis.'
      }
    }
  }
};

// Spanish wording for every banner and guidance string the triage engine can
// produce. Keyed by the engine's own constants, so a renamed or new constant
// fails the parity test instead of showing English inside the Spanish card.
export const ENGINE_TEXT_ES = {
  [EMERGENCY_BANNER]: 'Llame al 911 o a su número local de emergencias ahora',
  [TRIAGE_BANNER]: 'Llame ahora a la línea de oncología',
  [HYPOTHERMIA_BANNER]: 'Busque atención médica urgente ahora: temperatura corporal por debajo de 95 F (35 C)',
  [GUIDANCE_911]: 'Llame al 911 o a su número local de emergencias ahora, y luego a su equipo de oncología.',
  [GUIDANCE_911_HYPOTHERMIA]:
    'Llame al 911 o a su número local de emergencias ahora, y luego a su equipo de oncología. Una temperatura corporal por debajo de 95 F (35 C) también necesita atención médica urgente ahora. Informe al operador y a su equipo de atención sobre la lectura baja.',
  [GUIDANCE_FEVER]:
    'Llame a su línea de oncología ahora. No tome acetaminofén, ibuprofeno ni aspirina antes de hablar con ellos.',
  [GUIDANCE_ONCOLOGY]: 'Llame a su línea de oncología ahora.',
  [GUIDANCE_HYPOTHERMIA]:
    'Una temperatura corporal por debajo de 95 F (35 C) necesita atención médica urgente ahora. La guía de los CDC para el invierno pide atención médica inmediata por debajo de 95 F. Una lectura baja por sí sola no establece un diagnóstico; llame a su equipo de atención o a los servicios de emergencia.',
  [GUIDANCE_FEVER_HYPOTHERMIA]:
    'Llame a su línea de oncología ahora. No tome acetaminofén, ibuprofeno ni aspirina antes de hablar con ellos. Una temperatura corporal por debajo de 95 F (35 C) también necesita atención médica urgente ahora. Llame a su equipo de atención o a los servicios de emergencia.',
  [GUIDANCE_ONCOLOGY_HYPOTHERMIA]:
    'Llame a su línea de oncología ahora. Una temperatura corporal por debajo de 95 F (35 C) también necesita atención médica urgente ahora. Llame a su equipo de atención o a los servicios de emergencia.',
  [GUIDANCE_NO_FLAGS]:
    'Esto no descarta una infección. Los esteroides y los reductores de fiebre pueden ocultar una fiebre.',
  [GUIDANCE_TEMP_MISSING]: 'Temperatura no ingresada, fiebre no evaluada.',
  [GUIDANCE_TEMP_INVALID]:
    'La temperatura ingresada está fuera del rango válido, fiebre no evaluada. Si le preocupa algo, llame a su equipo de atención.',
  [UNREAD_NOTES_NOTICE]: 'Esta aplicación no lee las notas. Si le preocupa algo, llame a su equipo de atención.'
};

export function engineText(text, lang) {
  return normalizeLang(lang) === 'es' ? ENGINE_TEXT_ES[text] || text : text;
}

export function flagLabel(key, lang) {
  return QUICK_REFERENCE_CONTENT[normalizeLang(lang)].flagItems[key] || key;
}

export function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
}

// Band label with its range in the shown unit. Adjacent bands SHARE their
// boundary value so the labeled ranges are contiguous and no reading falls
// into a gap between two labels (F-8: 99.95 F / 37.75 C previously sat
// outside every band label). The shared boundary belongs to the upper band,
// matching classifyBand's strict inequality (100.0 F is watch, not clear).
// In Celsius the clear/watch boundary (100.0 F = 37.78 C) is shown at the
// one-decimal display precision of 37.8 C.
export function bandLabel(band, lang, unit = 'F') {
  const u = normalizeDisplayUnit(unit);
  const edges =
    u === 'C'
      ? { low: ['35.0'], clear: ['35.0', '37.8'], watch: ['37.8', '38.0'], fever: ['38.0'] }
      : { low: ['95.0'], clear: ['95.0', '100.0'], watch: ['100.0', '100.4'], fever: ['100.4'] };
  const [a, b] = edges[band];
  return fill(TRAJECTORY_COPY[normalizeLang(lang)].bands[band], {
    a: b ? a : a + ' ' + u,
    b: b ? b + ' ' + u : ''
  });
}

export function describeChange(change, lang, unit = 'F') {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  if (!change) {
    return c.changeNone;
  }
  if (change.tooClose) {
    return c.changeClose;
  }
  return fill(c.change, {
    d: deltaInUnit(change.fromF, change.toF, unit).text,
    t: formatDuration(change.ms)
  });
}

export function describeWhen(point, now, lang) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  const ms = now - point.timeMs;
  return ms < MINUTE_MS ? c.now : fill(c.ago, { t: formatDuration(ms) });
}

export function describeCrossing(model, lang) {
  if (!model.crossing) {
    return '';
  }
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  return fill(model.crossing.isFirstCheck ? c.crossingFirst : c.crossing, {
    w: describeWhen(model.points[model.crossing.index], model.now, lang),
    l: (model.kind === 'live' ? c.findings : c.levels)[model.crossing.level]
  });
}

export function describeTemp(point, lang, unit = 'F') {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  return point.tempF !== null ? formatTemp(point.tempF, unit) : point.tempInvalid ? c.badTemp : c.noTemp;
}

export function describeSymptoms(point, lang) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  if (point.flags.length > 0) {
    return point.flags.map((key) => flagLabel(key, lang)).join('; ');
  }
  return c.symptoms[point.symptom] || c.noSymptom;
}

export function hasEmergencyFlag(point) {
  return point.flags.some((key) => EMERGENCY_911_FLAGS.includes(key));
}

// Status shown beside the live chart. When any safety event is active, the
// wording comes ONLY from the app's shared severity-first resolver, so this
// card can never show a lower instruction beside a higher active one.
export function buildLiveStatus(model, resolved, lang) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)].live;
  const unread = model.hasUnreadNote ? [engineText(UNREAD_NOTES_NOTICE, lang)] : [];
  if (resolved && resolved.urgent) {
    const loggedLow = (resolved.activeEntries || []).some((entry) => entry && entry.hypothermia);
    const lowCovered =
      resolved.tier === TIER_HYPOTHERMIA ||
      resolved.guidance === GUIDANCE_911_HYPOTHERMIA ||
      resolved.guidance === GUIDANCE_FEVER_HYPOTHERMIA ||
      resolved.guidance === GUIDANCE_ONCOLOGY_HYPOTHERMIA;
    return {
      tone: 'urgent',
      title: engineText(resolved.banner, lang),
      body: [engineText(resolved.guidance, lang)].concat(loggedLow && !lowCovered ? [c.lowAlso] : [], unread)
    };
  }
  const ackMs = resolved && resolved.acknowledgedAt ? Date.parse(resolved.acknowledgedAt) : NaN;
  const isOpen = (point) => !(point.timeMs <= ackMs);
  // An older stored row can carry a fever reading without a triage flag, so
  // the resolver stays quiet. Never call that acknowledged: show its level.
  const unflagged = model.points
    .filter((point) => isOpen(point) && point.tier !== TIER_NONE)
    .reduce((a, b) => (a && tierRank(a.tier) > tierRank(b.tier) ? a : b), null);
  if (unflagged) {
    return {
      tone: 'urgent',
      title: engineText(tierBanner(unflagged.tier), lang),
      body: [engineText(tierGuidance(unflagged.tier), lang)].concat(unread)
    };
  }
  if (model.points.some((point) => point.sustained && isOpen(point))) {
    return { tone: 'watch', title: c.trendTitle, body: [c.trendBody].concat(unread) };
  }
  const last = model.points[model.lastTempIndex];
  const handled = model.points.some((point) => levelRank(point.level) > levelRank(LEVEL_WATCH));
  if ((last && last.band === BAND_WATCH && (isOpen(last) || !handled)) || (model.planner && model.planner.band === BAND_WATCH)) {
    return { tone: 'watch', title: c.watchTitle, body: [c.watchBody].concat(unread) };
  }
  if (handled) {
    return { tone: 'calm', title: c.ackTitle, body: [c.ackBody].concat(unread) };
  }
  if (!last) {
    return {
      tone: 'calm',
      title: c.emptyTitle,
      body: [c.emptyBody].concat(unread)
    };
  }
  return { tone: 'calm', title: c.clearTitle, body: [engineText(GUIDANCE_NO_FLAGS, lang)].concat(unread) };
}
