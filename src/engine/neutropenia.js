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

// Supported cycle lengths are 7 (weekly), 14, and 21 days; anything else
// falls back to 21.
export function cycleLengthValue(cycleLength) {
  if (cycleLength === 7) {
    return 7;
  }
  return cycleLength === 14 ? 14 : 21;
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

  let guidance;
  let banner = null;
  if (needs911) {
    guidance = GUIDANCE_911;
    banner = EMERGENCY_BANNER;
  } else if (feverOrChills) {
    guidance = GUIDANCE_FEVER;
    banner = TRIAGE_BANNER;
  } else if (urgent) {
    guidance = GUIDANCE_ONCOLOGY;
    banner = TRIAGE_BANNER;
  } else if (input.tempInvalid) {
    guidance = GUIDANCE_TEMP_INVALID;
  } else if (!tempAssessed) {
    guidance = GUIDANCE_TEMP_MISSING;
  } else {
    guidance = GUIDANCE_NO_FLAGS;
  }

  return {
    urgent,
    reasons,
    reasonLabels: reasons.map((key) => RED_FLAG_DEFS.find((d) => d.key === key).label),
    banner: urgent ? banner : null,
    tempF,
    tempAssessed,
    tempInvalid: Boolean(input.tempInvalid),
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

// Combine current inputs with the caregiver log. A logged emergency stays
// active for 24 hours, survives later normal readings and page reloads, and
// clears only when the caregiver explicitly acknowledges speaking to the
// care team after the most recent urgent entry. Current-input urgency always
// shows regardless of acknowledgment.
export function deriveUrgentState(
  { currentUrgent = false, logEntries = [], acknowledgedAt = null } = {},
  now = Date.now()
) {
  const recent = recentUrgentEntries(logEntries, now);
  let latest = null;
  for (const entry of recent) {
    if (!latest || Date.parse(entry.timestamp) > Date.parse(latest.timestamp)) {
      latest = entry;
    }
  }
  const ackMs = typeof acknowledgedAt === 'string' ? Date.parse(acknowledgedAt) : NaN;
  const hasAck = Number.isFinite(ackMs);
  const logUrgent = Boolean(latest) && (!hasAck || Date.parse(latest.timestamp) > ackMs);
  return {
    urgent: Boolean(currentUrgent) || logUrgent,
    currentUrgent: Boolean(currentUrgent),
    logUrgent,
    latestEntry: latest,
    acknowledgedAt: hasAck ? acknowledgedAt : null
  };
}
