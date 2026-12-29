// Winter Febrile Neutropenia and ANC Nadir Timeline engine.
//
// Provides:
//   - A deterministic, clearly-labeled ILLUSTRATIVE textbook ANC trajectory
//     across a 7-day, 14-day, or 21-day cycle with the expected nadir
//     trough. This is NOT a lab measurement.
//   - A winter respiratory exposure index combining indoor crowd density,
//     room ventilation, mask tier, and humidity.
//   - A standard oncology urgent-escalation red-flag evaluator
//     (oral temp >= 100.4 F / 38.0 C, shaking chills, shortness of breath,
//     confusion, persistent vomiting, chest pain, bleeding) with tiered
//     guidance: emergency services first for breathing trouble, confusion,
//     chest pain, or heavy bleeding; the oncology line with a fever-reducer
//     warning for fever or chills.
//   - A 24-hour logged-emergency persistence helper so a recent logged red
//     flag stays active across later normal readings and page reloads until
//     the caregiver explicitly acknowledges speaking to the care team.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { clamp, round1, celsiusToFahrenheit, coldSensitivity } from './thermal-risk.js';

export const ANC_NOTICE =
  'Illustrative textbook trajectory only. Not a lab measurement. Always rely on your care team\'s actual lab results.';

export const ANC_BASELINE = 3000; // cells/uL, illustrative starting value
export const ANC_NADIR = 500; // cells/uL, illustrative trough value

export function ancNadirDay(cycleLength) {
  // Expected nadir trough: day 5 for weekly (7-day) cycles, inside day 7..14
  // for 14-day and 21-day cycles.
  if (cycleLength <= 7) {
    return 5;
  }
  return cycleLength <= 14 ? 9 : 10;
}

// Supported cycle lengths are 7 (weekly), 14, 21, and 28 days; anything
// else falls back to 21.
export function cycleLengthValue(cycleLength) {
  if (cycleLength === 7) {
    return 7;
  }
  if (cycleLength === 14) {
    return 14;
  }
  if (cycleLength === 28) {
    return 28;
  }
  return 21;
}

// Deterministic illustrative ANC value (cells/uL) for a cycle day.
export function ancTrajectory(day, cycleLength = 21, options = {}) {
  const baseline = Number.isFinite(options.baseline) ? options.baseline : ANC_BASELINE;
  const nadir = Number.isFinite(options.nadir) ? options.nadir : ANC_NADIR;
  const length = cycleLengthValue(cycleLength);
  const nadirDay = Number.isFinite(options.nadirDay) ? options.nadirDay : ancNadirDay(length);
  const sigma = Number.isFinite(options.sigma) ? options.sigma : 3.2;
  const d = clamp(day, 1, length);
  const dip = Math.exp(-((d - nadirDay) * (d - nadirDay)) / (2 * sigma * sigma));
  return Math.round(baseline - (baseline - nadir) * dip);
}

// Full illustrative timeline pairing ANC with cold sensitivity per day.
export function buildAncTimeline(cycleLength = 21, options = {}) {
  const length = cycleLengthValue(cycleLength);
  const cycleCount = Number.isFinite(options.cycleCount) ? options.cycleCount : 1;
  const regimen = options.regimen;
  const days = [];
  for (let d = 1; d <= length; d++) {
    days.push({
      day: d,
      anc: ancTrajectory(d, length, options),
      sensitivity: round1(coldSensitivity(d, cycleCount, regimen) * 100) / 100
    });
  }
  return days;
}

export const MASK_TIERS = {
  none: { protection: 0, label: 'None' },
  surgical: { protection: 0.45, label: 'Surgical' },
  kn95: { protection: 0.8, label: 'KN95/N95' }
};

export function maskTierInfo(tier) {
  return MASK_TIERS[tier] || MASK_TIERS.none;
}

// Winter respiratory exposure index, 0..100.
// Input: { crowdDensity (0..1), ventilation (0..1, 1 = well ventilated),
//          maskTier ('none' | 'surgical' | 'kn95'), humidityPct (0..100) }
export function respiratoryExposureIndex(input) {
  const crowd = clamp(Number.isFinite(input.crowdDensity) ? input.crowdDensity : 0, 0, 1);
  const ventilation = clamp(Number.isFinite(input.ventilation) ? input.ventilation : 1, 0, 1);
  const mask = maskTierInfo(input.maskTier);
  const humidity = clamp(Number.isFinite(input.humidityPct) ? input.humidityPct : 40, 0, 100);

  // Dry indoor air (below 40 percent) irritates airways and favors virus survival.
  const dryness = clamp((40 - humidity) / 40, 0, 1);

  const components = {
    crowd: 0.35 * crowd,
    ventilation: 0.25 * (1 - ventilation),
    mask: 0.25 * (1 - mask.protection),
    dryness: 0.15 * dryness
  };
  const raw = components.crowd + components.ventilation + components.mask + components.dryness;
  return {
    index: round1(clamp(raw, 0, 1) * 100),
    components: {
      crowd: round1(components.crowd * 100),
      ventilation: round1(components.ventilation * 100),
      mask: round1(components.mask * 100),
      dryness: round1(components.dryness * 100)
    },
    maskLabel: mask.label,
    humidityPct: humidity
  };
}

export const FEVER_THRESHOLD_F = 100.4;
export const FEVER_THRESHOLD_C = 38.0;
export const TRIAGE_BANNER = 'Call Oncology Triage Line Now';
export const EMERGENCY_BANNER = 'Call 911 or Your Local Emergency Number Now';

// Hypothermia safety guard (P0-3). CDC winter-weather guidance calls for
// immediate medical attention when body temperature falls below 95 F
// (35.0 C). This guard sits OUTSIDE the seven oncology red flags: a valid
// oral temperature below the threshold triggers an explicit urgent
// low-temperature warning and suppresses all reassurance and ML estimates.
export const HYPOTHERMIA_THRESHOLD_F = 95.0;
export const HYPOTHERMIA_THRESHOLD_C = 35.0;
export const HYPOTHERMIA_BANNER = 'Seek Urgent Medical Care Now: Body Temperature Below 95 F (35 C)';
export const GUIDANCE_HYPOTHERMIA =
  'Body temperature below 95 F (35 C) needs urgent medical attention now. CDC winter-weather guidance calls for immediate medical care below 95 F. A low reading alone does not establish a diagnosis; call your care team or emergency services.';
// When hypothermia co-occurs with oncology-tier flags (no 911 emergency),
// the oncology call guidance is preserved and the hypothermia warning is
// surfaced alongside it so a low reading is never silently masked (F1).
export const GUIDANCE_FEVER_HYPOTHERMIA =
  'Call your oncology line now. Do not take acetaminophen, ibuprofen or aspirin before talking with them. Body temperature below 95 F (35 C) also needs urgent medical attention now. Call your care team or emergency services.';
export const GUIDANCE_ONCOLOGY_HYPOTHERMIA =
  'Call your oncology line now. Body temperature below 95 F (35 C) also needs urgent medical attention now. Call your care team or emergency services.';
// When a 911 emergency flag co-occurs with a sub-95 F reading, the emergency
// instruction is preserved and the low temperature is surfaced alongside it so
// a hypothermic reading is never silently masked by the 911 wording (F-4).
export const GUIDANCE_911_HYPOTHERMIA =
  'Call 911 or your local emergency number now, then your oncology team. Body temperature below 95 F (35 C) also needs urgent medical attention now. Tell the dispatcher and your care team about the low reading.';

// Severity tiers for the single shared triage resolver (P0-1). An
// unacknowledged emergency-911 event is NEVER displaced by a later
// oncology-tier fever or preset switch: every surface resolves all active
// events by severity tier first, then recency.
export const TIER_NONE = 'none';
export const TIER_HYPOTHERMIA = 'hypothermia_urgent';
export const TIER_ONCOLOGY = 'oncology_call';
export const TIER_911 = 'emergency_911';
export const TIER_RANK = {
  none: 0,
  hypothermia_urgent: 1,
  oncology_call: 2,
  emergency_911: 3
};

export function tierRank(tier) {
  return TIER_RANK[tier] || 0;
}

// Tiered emergency wording. Breathing trouble, confusion, chest pain, or
// heavy bleeding need emergency services first. Fever or chills need the
// oncology line now, with an explicit warning not to take fever reducers
// first because they can mask the fever.
export const GUIDANCE_911 = 'Call 911 or your local emergency number now, then your oncology team.';
export const GUIDANCE_FEVER =
  'Call your oncology line now. Do not take acetaminophen, ibuprofen or aspirin before talking with them.';
export const GUIDANCE_ONCOLOGY = 'Call your oncology line now.';
export const GUIDANCE_NO_FLAGS = 'This does not rule out infection. Steroids and fever reducers can hide a fever.';
export const GUIDANCE_TEMP_MISSING = 'Temperature not entered, fever not assessed.';
export const GUIDANCE_TEMP_INVALID =
  'Temperature entered is outside the valid range, fever not assessed. If you are worried, call your care team.';

// Free-text notes and the "Other" symptom are never read by this app, so the
// UI and every export must say so instead of implying they were assessed.
export const UNREAD_NOTES_NOTICE = 'This app does not read notes. If you are worried, call your care team.';

export const RED_FLAG_DEFS = [
  { key: 'fever', label: 'Oral temperature of 100.4 F (38.0 C) or higher' },
  { key: 'shakingChills', label: 'Shaking chills or rigors' },
  { key: 'shortnessOfBreath', label: 'Shortness of breath' },
  { key: 'confusion', label: 'New confusion or unusual drowsiness' },
  { key: 'persistentVomiting', label: 'Persistent vomiting' },
  { key: 'chestPain', label: 'Chest pain or pressure' },
  { key: 'bleeding', label: 'Bleeding that will not stop, or black or bloody stool' }
];

// Flags that need emergency services first, then the oncology team.
export const EMERGENCY_911_FLAGS = ['shortnessOfBreath', 'confusion', 'chestPain', 'bleeding'];

// Standard oncology urgent-escalation red-flag evaluator.
// Input: { tempF?, tempC?, tempInvalid?, shakingChills?, shortnessOfBreath?,
//          confusion?, persistentVomiting?, chestPain?, bleeding? }
// tempF/tempC null (or absent) means the temperature was not validly entered;
// tempInvalid marks an out-of-range entry so reassurance is never shown.
export function evaluateRedFlags(input) {
  const reasons = [];
  const feverF = Number.isFinite(input.tempF) && input.tempF >= FEVER_THRESHOLD_F - 1e-9;
  const feverC = Number.isFinite(input.tempC) && input.tempC >= FEVER_THRESHOLD_C - 1e-9;
  if (feverF || feverC) {
    reasons.push('fever');
  }
  for (const def of RED_FLAG_DEFS) {
    if (def.key === 'fever') {
      continue;
    }
    if (input[def.key]) {
      reasons.push(def.key);
    }
  }
  const urgent = reasons.length > 0;
  const tempF = Number.isFinite(input.tempF)
    ? input.tempF
    : Number.isFinite(input.tempC)
      ? round1(celsiusToFahrenheit(input.tempC))
      : null;
  const tempAssessed = Number.isFinite(input.tempF) || Number.isFinite(input.tempC);
  const needs911 = reasons.some((key) => EMERGENCY_911_FLAGS.includes(key));
  const feverOrChills = reasons.includes('fever') || reasons.includes('shakingChills');
  // P0-3: a valid oral temperature below 95 F (35.0 C) is a hypothermia
  // safety event outside the seven oncology flags.
  const hypothermia = tempAssessed && tempF !== null && tempF < HYPOTHERMIA_THRESHOLD_F - 1e-9;

  let guidance;
  let banner = null;
  if (needs911) {
    guidance = hypothermia ? GUIDANCE_911_HYPOTHERMIA : GUIDANCE_911;
    banner = EMERGENCY_BANNER;
  } else if (feverOrChills) {
    guidance = hypothermia ? GUIDANCE_FEVER_HYPOTHERMIA : GUIDANCE_FEVER;
    banner = TRIAGE_BANNER;
  } else if (urgent) {
    guidance = hypothermia ? GUIDANCE_ONCOLOGY_HYPOTHERMIA : GUIDANCE_ONCOLOGY;
    banner = TRIAGE_BANNER;
  } else if (hypothermia) {
    // The hypothermia warning replaces reassurance entirely.
    guidance = GUIDANCE_HYPOTHERMIA;
    banner = HYPOTHERMIA_BANNER;
  } else if (input.tempInvalid) {
    guidance = GUIDANCE_TEMP_INVALID;
  } else if (!tempAssessed) {
    guidance = GUIDANCE_TEMP_MISSING;
  } else {
    guidance = GUIDANCE_NO_FLAGS;
  }

  // Severity tier for the shared resolver: 911 flags outrank oncology
  // flags, which outrank the hypothermia guard, which outranks none.
  let tier = TIER_NONE;
  if (needs911) {
    tier = TIER_911;
  } else if (urgent) {
    tier = TIER_ONCOLOGY;
  } else if (hypothermia) {
    tier = TIER_HYPOTHERMIA;
  }

  return {
    urgent,
    reasons,
    reasonLabels: reasons.map((key) => RED_FLAG_DEFS.find((d) => d.key === key).label),
    banner: urgent || hypothermia ? banner : null,
    tempF,
    tempAssessed,
    tempInvalid: Boolean(input.tempInvalid),
    hypothermia,
    tier,
    guidance,
    notice: ANC_NOTICE
  };
}

// ---------- 24-hour logged-emergency persistence ----------

export const URGENT_WINDOW_MS = 24 * 60 * 60 * 1000;

// Log entries flagged urgent within the last 24 hours. A later normal
// reading never erases a recent emergency.
export function recentUrgentEntries(logEntries, now = Date.now()) {
  const list = Array.isArray(logEntries) ? logEntries : [];
  return list.filter((entry) => {
    if (!entry || !entry.triage) {
      return false;
    }
    const t = Date.parse(entry.timestamp);
    if (!Number.isFinite(t)) {
      return false;
    }
    const age = now - t;
    return age >= 0 && age < URGENT_WINDOW_MS;
  });
}

// Severity tier of an evaluateRedFlags result.
export function evaluationTier(evaluation) {
  if (!evaluation) {
    return TIER_NONE;
  }
  if (evaluation.tier) {
    return evaluation.tier;
  }
  // Legacy-shaped evaluations without a tier field.
  if (evaluation.urgent) {
    const reasons = evaluation.reasons || [];
    return reasons.some((key) => EMERGENCY_911_FLAGS.includes(key)) ? TIER_911 : TIER_ONCOLOGY;
  }
  return evaluation.hypothermia ? TIER_HYPOTHERMIA : TIER_NONE;
}

// Severity tier of a logged entry. Prefers the stored tier; falls back to
// the banner, reason labels, and hypothermia flag so older entries saved
// before v15 still resolve correctly.
export function entryTier(entry) {
  if (!entry) {
    return TIER_NONE;
  }
  if (entry.tier && TIER_RANK[entry.tier] !== undefined) {
    return entry.tier;
  }
  if (entry.hypothermia && !entry.triage) {
    return TIER_HYPOTHERMIA;
  }
  if (!entry.triage) {
    return TIER_NONE;
  }
  if (entry.banner === EMERGENCY_BANNER) {
    return TIER_911;
  }
  const labels = Array.isArray(entry.reasonLabels) ? entry.reasonLabels : [];
  const labelNeeds911 = RED_FLAG_DEFS.some(
    (def) => EMERGENCY_911_FLAGS.includes(def.key) && labels.includes(def.label)
  );
  if (labelNeeds911) {
    return TIER_911;
  }
  return TIER_ONCOLOGY;
}

// Banner and guidance for a severity tier, used when an event carries no
// stored wording of its own.
export function tierBanner(tier) {
  if (tier === TIER_911) {
    return EMERGENCY_BANNER;
  }
  if (tier === TIER_ONCOLOGY) {
    return TRIAGE_BANNER;
  }
  if (tier === TIER_HYPOTHERMIA) {
    return HYPOTHERMIA_BANNER;
  }
  return null;
}

export function tierGuidance(tier) {
  if (tier === TIER_911) {
    return GUIDANCE_911;
  }
  if (tier === TIER_ONCOLOGY) {
    return GUIDANCE_FEVER;
  }
  if (tier === TIER_HYPOTHERMIA) {
    return GUIDANCE_HYPOTHERMIA;
  }
  return GUIDANCE_NO_FLAGS;
}

// A log entry is an active safety event when it is triage-flagged or carries
// the hypothermia guard.
export function entryIsSafetyEvent(entry) {
  return Boolean(entry && (entry.triage || entry.hypothermia));
}

// Classify every safety-event log entry as active (unacknowledged, inside
// the 24-hour window), acknowledged (the caregiver confirmed speaking to
// the care team after it), or historical (older than 24 hours). Recalculated
// at render and print time so every view agrees (P1 #9).
export function classifyLogEntries(logEntries, acknowledgedAt = null, now = Date.now()) {
  const list = Array.isArray(logEntries) ? logEntries : [];
  const ackMs = typeof acknowledgedAt === 'string' ? Date.parse(acknowledgedAt) : NaN;
  const hasAck = Number.isFinite(ackMs);
  const active = [];
  const acknowledged = [];
  const historical = [];
  for (const entry of list) {
    if (!entryIsSafetyEvent(entry)) {
      continue;
    }
    const t = Date.parse(entry.timestamp);
    if (!Number.isFinite(t)) {
      continue;
    }
    // Clock-skew tolerance: a timestamp slightly in the future (device clock
    // differences) still counts as inside the window, never as historical.
    const age = Math.max(0, now - t);
    if (age >= URGENT_WINDOW_MS) {
      historical.push(entry);
    } else if (hasAck && t <= ackMs) {
      acknowledged.push(entry);
    } else {
      active.push(entry);
    }
  }
  return { active, acknowledged, historical };
}

// THE single shared triage resolver (P0-1). Every surface (hero, call card,
// log banner, live status, handoff preview, clinic print, exports) reuses
// this exact resolution: all unacknowledged current and logged safety events
// are compared by SEVERITY TIER FIRST (emergency_911 > oncology_call >
// hypothermia_urgent > none), then by recency. A lower-severity event can
// never displace a higher-severity unacknowledged one.
//
// Input: {
//   current: evaluateRedFlags result or null (preferred),
//   currentUrgent: legacy boolean fallback when no evaluation is supplied,
//   logEntries: [...], acknowledgedAt: ISO string or null
// }
// Returns a deterministic object; same input always produces the same output.
export function resolveActiveTriage(
  { current = null, currentUrgent = false, logEntries = [], acknowledgedAt = null } = {},
  now = Date.now()
) {
  const classified = classifyLogEntries(logEntries, acknowledgedAt, now);

  // Current-input event. Current inputs are always active regardless of
  // acknowledgment and count as the most recent event (timestamp = now).
  let currentEvent = null;
  const currentTier = evaluationTier(current);
  if (current && currentTier !== TIER_NONE) {
    currentEvent = {
      tier: currentTier,
      banner: current.banner || tierBanner(currentTier),
      guidance: current.guidance || tierGuidance(currentTier),
      reasons: current.reasonLabels || [],
      source: 'current',
      entry: null,
      timestamp: now
    };
  } else if (!current && currentUrgent) {
    // Legacy boolean path: treat as an oncology-tier current event.
    currentEvent = {
      tier: TIER_ONCOLOGY,
      banner: TRIAGE_BANNER,
      guidance: GUIDANCE_FEVER,
      reasons: [],
      source: 'current',
      entry: null,
      timestamp: now
    };
  }

  // Unacknowledged logged events inside the 24-hour window.
  const logEvents = classified.active.map((entry) => {
    const tier = entryTier(entry);
    return {
      tier,
      banner: entry.banner || tierBanner(tier),
      guidance: tier === TIER_911 ? GUIDANCE_911 : tier === TIER_HYPOTHERMIA ? GUIDANCE_HYPOTHERMIA : GUIDANCE_FEVER,
      reasons: Array.isArray(entry.reasonLabels) ? entry.reasonLabels : [],
      source: 'log',
      entry,
      timestamp: Date.parse(entry.timestamp)
    };
  });

  // Severity first, then recency. Current inputs win ties (they are now).
  const events = [];
  if (currentEvent) {
    events.push(currentEvent);
  }
  for (const event of logEvents) {
    events.push(event);
  }
  let winner = null;
  for (const event of events) {
    if (
      !winner ||
      tierRank(event.tier) > tierRank(winner.tier) ||
      (tierRank(event.tier) === tierRank(winner.tier) && event.timestamp >= winner.timestamp)
    ) {
      winner = event;
    }
  }

  // latestEntry: the highest-severity, most recent safety-event entry in the
  // 24-hour window (acknowledged or not), for status display.
  let latestEntry = null;
  let latestRank = -1;
  let latestTs = -Infinity;
  for (const entry of classified.active.concat(classified.acknowledged)) {
    const tier = entryTier(entry);
    const ts = Date.parse(entry.timestamp);
    if (
      tierRank(tier) > latestRank ||
      (tierRank(tier) === latestRank && ts > latestTs)
    ) {
      latestEntry = entry;
      latestRank = tierRank(tier);
      latestTs = ts;
    }
  }

  const logUrgent = logEvents.length > 0;
  const tier = winner ? winner.tier : TIER_NONE;
  return {
    urgent: Boolean(winner),
    tier,
    banner: winner ? winner.banner : null,
    guidance: winner ? winner.guidance : null,
    reasons: winner ? winner.reasons : [],
    source: winner ? winner.source : null,
    winningEntry: winner && winner.source === 'log' ? winner.entry : null,
    currentUrgent: Boolean(currentEvent),
    logUrgent,
    latestEntry,
    acknowledgedAt: typeof acknowledgedAt === 'string' ? acknowledgedAt : null,
    activeEntries: classified.active,
    acknowledgedEntries: classified.acknowledged,
    historicalEntries: classified.historical
  };
}

// Per-row caregiver-log banner resolution (v15.1 P0 follow-up). Every
// visible log row consumes the SAME severity-first resolveActiveTriage
// result as the hero, live status, call card, handoff, and clinic print:
// an ACTIVE row renders the resolved winning banner, never its own lower
// tier, so "Call Oncology Triage Line Now" can never appear on any visible
// banner while an unacknowledged 911 emergency is active. Acknowledged and
// historical rows render a status label with NO current call instruction.
// Returns null for rows that are not safety events at all.
//   entry:    the log entry being rendered
//   resolved: a resolveActiveTriage (or deriveUrgentState) result computed
//             from the same log array; when omitted, the row falls back to
//             its own stored banner for legacy callers.
export function logRowBanner(entry, resolved = null) {
  if (!entryIsSafetyEvent(entry)) {
    return null;
  }
  const lists = resolved || {};
  const inList = (list) =>
    Array.isArray(list) &&
    list.some(
      (item) =>
        item === entry ||
        (item && entry && typeof item.timestamp === 'string' && item.timestamp === entry.timestamp)
    );
  if (inList(lists.activeEntries)) {
    return {
      status: 'active',
      banner:
        (resolved && resolved.urgent && resolved.banner) ||
        entry.banner ||
        tierBanner(entryTier(entry)) ||
        TRIAGE_BANNER
    };
  }
  if (inList(lists.acknowledgedEntries)) {
    return { status: 'acknowledged', banner: null };
  }
  if (inList(lists.historicalEntries)) {
    return { status: 'historical', banner: null };
  }
  // Legacy caller without a resolved state: keep the row's own stored banner.
  return {
    status: 'active',
    banner: entry.banner || tierBanner(entryTier(entry)) || TRIAGE_BANNER
  };
}

// Backwards-compatible wrapper kept for older call sites and tests. New code
// should call resolveActiveTriage directly.
export function deriveUrgentState(
  { current = null, currentUrgent = false, logEntries = [], acknowledgedAt = null } = {},
  now = Date.now()
) {
  const resolved = resolveActiveTriage({ current, currentUrgent, logEntries, acknowledgedAt }, now);
  return {
    urgent: resolved.urgent,
    currentUrgent: resolved.currentUrgent,
    logUrgent: resolved.logUrgent,
    latestEntry: resolved.latestEntry,
    winningEntry: resolved.winningEntry,
    acknowledgedAt: resolved.acknowledgedAt,
    tier: resolved.tier,
    banner: resolved.banner,
    guidance: resolved.guidance,
    reasons: resolved.reasons,
    source: resolved.source,
    activeEntries: resolved.activeEntries,
    acknowledgedEntries: resolved.acknowledgedEntries,
    historicalEntries: resolved.historicalEntries
  };
}
