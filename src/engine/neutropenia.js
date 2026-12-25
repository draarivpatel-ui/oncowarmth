// Winter Febrile Neutropenia and ANC Nadir Timeline engine.
//
// Provides:
//   - A deterministic, clearly-labeled ILLUSTRATIVE textbook ANC trajectory
//     across a 14-day or 21-day cycle with the expected day 7..14 nadir
//     trough. This is NOT a lab measurement.
//   - A winter respiratory exposure index combining indoor crowd density,
//     room ventilation, mask tier, and humidity.
//   - A standard oncology urgent-escalation red-flag evaluator
//     (oral temp >= 100.4 F / 38.0 C, shaking chills, shortness of breath,
//     confusion, persistent vomiting).
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { clamp, round1, celsiusToFahrenheit, coldSensitivity } from './thermal-risk.js';

export const ANC_NOTICE =
  'Illustrative textbook trajectory only. Not a lab measurement. Always rely on your care team\'s actual lab results.';

export const ANC_BASELINE = 3000; // cells/uL, illustrative starting value
export const ANC_NADIR = 500; // cells/uL, illustrative trough value

export function ancNadirDay(cycleLength) {
  // Expected nadir trough falls inside day 7..14 for both cycle lengths.
  return cycleLength <= 14 ? 9 : 10;
}

// Deterministic illustrative ANC value (cells/uL) for a cycle day.
export function ancTrajectory(day, cycleLength = 21, options = {}) {
  const baseline = Number.isFinite(options.baseline) ? options.baseline : ANC_BASELINE;
  const nadir = Number.isFinite(options.nadir) ? options.nadir : ANC_NADIR;
  const length = cycleLength === 14 ? 14 : 21;
  const nadirDay = Number.isFinite(options.nadirDay) ? options.nadirDay : ancNadirDay(length);
  const sigma = Number.isFinite(options.sigma) ? options.sigma : 3.2;
  const d = clamp(day, 1, length);
  const dip = Math.exp(-((d - nadirDay) * (d - nadirDay)) / (2 * sigma * sigma));
  return Math.round(baseline - (baseline - nadir) * dip);
}

// Full illustrative timeline pairing ANC with cold sensitivity per day.
export function buildAncTimeline(cycleLength = 21, options = {}) {
  const length = cycleLength === 14 ? 14 : 21;
  const cycleCount = Number.isFinite(options.cycleCount) ? options.cycleCount : 1;
  const days = [];
  for (let d = 1; d <= length; d++) {
    days.push({
      day: d,
      anc: ancTrajectory(d, length, options),
      sensitivity: round1(coldSensitivity(d, cycleCount) * 100) / 100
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

export const RED_FLAG_DEFS = [
  { key: 'fever', label: 'Oral temperature of 100.4 F (38.0 C) or higher' },
  { key: 'shakingChills', label: 'Shaking chills or rigors' },
  { key: 'shortnessOfBreath', label: 'Shortness of breath' },
  { key: 'confusion', label: 'New confusion or unusual drowsiness' },
  { key: 'persistentVomiting', label: 'Persistent vomiting' }
];

// Standard oncology urgent-escalation red-flag evaluator.
// Input: { tempF?, tempC?, shakingChills?, shortnessOfBreath?, confusion?,
//          persistentVomiting? }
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
  return {
    urgent,
    reasons,
    reasonLabels: reasons.map((key) => RED_FLAG_DEFS.find((d) => d.key === key).label),
    banner: urgent ? TRIAGE_BANNER : null,
    tempF,
    guidance: urgent
      ? 'Febrile neutropenia is a medical emergency. Call your oncology triage line immediately, day or night, and follow their instructions.'
      : 'No red flags detected from the entered values. Keep monitoring and contact your care team with any concerns.',
    notice: ANC_NOTICE
  };
}
