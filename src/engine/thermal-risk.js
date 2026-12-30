// Chemotherapy-Induced Peripheral Neuropathy (CIPN) Thermal Risk Engine,
// including oxaliplatin cold dysesthesia.
//
// Established standards used directly:
//   - National Weather Service wind chill formula (valid for T <= 50 F and
//     wind >= 3 mph) with a continuous transition outside that domain.
//   - Standard oncology febrile neutropenia threshold of oral temperature
//     >= 100.4 F / 38.0 C (applied in neutropenia.js).
//   - Standard oxaliplatin acute cold dysesthesia window peaking in days 1
//     to 5 post-infusion (N08CB trial, PubMed 26282635).
//
// Educational heuristic parameters (deliberate modeling choices for
// demonstration, not published constants and not fitted to patient data):
//   - Gaussian acute sensitivity curve, sigma = 2.5, peaking on cycle day 3.
//   - Baseline sensitivity increment of 0.15 per additional cycle beyond the
//     first, capped at 0.6.
//   - Contact factor weights 0.35 / 0.30 / 0.35.
//   - Illustrative textbook ANC curve (defined in neutropenia.js).
//
// Regimen gating: the day-3 acute cold dysesthesia curve applies ONLY to
// oxaliplatin; taxanes carry cumulative baseline sensitivity only; other
// regimens get a flat general cold-comfort sensitivity. For oxaliplatin
// cycle days 1 to 5 the risk score enforces at least a Moderate floor and
// cold-drink, cold-food, and bare-metal guidance is always shown.
//
// Output is a transparent 0-100 Thermal Trigger Risk Index with a severity
// band, a component breakdown, and tailored winter protection actions.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

export const BOUNDARY_SHORT =
  'Educational self-tracking companion only. Not a medical device or diagnostic tool. Never replaces your oncology care team.';

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Cycle day normalization shared by every view (P1 #7). An invalid or
// out-of-range cycle day (for example 0) clamps to day 1 consistently across
// the thermal risk engine, the quick reference, and the handoff, so no view
// silently disagrees with another.
export function clampCycleDay(value, max = 28) {
  const n = Number.isFinite(value) ? Math.round(value) : 1;
  return clamp(n, 1, max);
}

// Cycle count normalization: invalid or below 1 clamps to cycle 1.
export function clampCycleCount(value) {
  const n = Number.isFinite(value) ? Math.round(value) : 1;
  return clamp(n, 1, 24);
}

export function round1(value) {
  // P2 (v19.5): scaling an extreme finite value (for example 1e308) by 10
  // overflows to Infinity, which would turn a finite input into a non-finite
  // output. Return the value unchanged when it or its scaled form is
  // non-finite so finite inputs stay finite.
  if (!Number.isFinite(value)) {
    return value;
  }
  const scaled = value * 10;
  if (!Number.isFinite(scaled)) {
    return value;
  }
  return Math.round(scaled) / 10;
}

export function fahrenheitToCelsius(f) {
  const c = ((f - 32) * 5) / 9;
  // P2 (v19.5): for extreme finite inputs (for example 1e308) the
  // intermediate (f - 32) * 5 overflows to Infinity even though the true
  // result is finite, which leaked Infinity into windChillC and tempC.
  // Recompute in a non-overflowing order in that case only, so ordinary
  // values keep their exact previous results. Multiplying a finite value by
  // 5/9 cannot overflow, so the fallback is finite for every finite input.
  if (!Number.isFinite(c) && Number.isFinite(f)) {
    return (f - 32) * (5 / 9);
  }
  return c;
}

export function celsiusToFahrenheit(c) {
  return (c * 9) / 5 + 32;
}

export function mphToKmh(mph) {
  return mph * 1.609344;
}

// Raw NWS wind chill formula in degrees F (T in F, wind in mph).
// Officially valid for T <= 50 F and wind >= 3 mph.
export function nwsWindChillF(tempF, windMph) {
  const v = Math.pow(Math.max(windMph, 0), 0.16);
  return 35.74 + 0.6215 * tempF - 35.75 * v + 0.4275 * tempF * v;
}

// Wind chill with a continuous transition outside the NWS domain so the
// curve never jumps: full formula inside (T <= 50 F, wind >= 3 mph),
// smoothly blending back to the air temperature outside it.
export function windChillF(tempF, windMph) {
  const wind = Math.max(windMph, 0);
  const tempFactor = clamp((55 - tempF) / 5, 0, 1); // 1 at or below 50 F, 0 at 55 F+
  const windFactor = clamp((wind - 1) / 2, 0, 1); // 1 at or above 3 mph, 0 at 1 mph or less
  const weight = tempFactor * windFactor;
  const raw = nwsWindChillF(tempF, wind);
  // P2 (v19.5): extreme finite inputs (for example tempF = 1e308 with strong
  // wind) overflow the raw formula to Infinity, and 0 * Infinity then yields
  // NaN. Fall back to the air temperature whenever the raw value is
  // non-finite so the wind chill stays finite for every finite input.
  if (!Number.isFinite(raw)) {
    return tempF;
  }
  const blended = tempF + weight * (raw - tempF);
  // Wind chill can never exceed the air temperature; the clamp only affects
  // out-of-domain blends and is continuous everywhere.
  const result = Math.min(tempF, blended);
  return Number.isFinite(result) ? result : tempF;
}

export function windChillC(tempF, windMph) {
  return fahrenheitToCelsius(windChillF(tempF, windMph));
}

// ---------- Regimen gating ----------

export const REGIMENS = [
  { id: 'oxaliplatin', label: 'Oxaliplatin / FOLFOX' },
  { id: 'taxane', label: 'Taxane / Paclitaxel' },
  { id: 'other', label: 'Other / General Chemo like R-CHOP' }
];

export function normalizeRegimen(regimen) {
  return REGIMENS.some((r) => r.id === regimen) ? regimen : 'oxaliplatin';
}

export function regimenLabel(regimen) {
  const found = REGIMENS.find((r) => r.id === normalizeRegimen(regimen));
  return found ? found.label : REGIMENS[0].label;
}

// Acute post-infusion cold sensitivity for a cycle day (1..28).
// Educational heuristic Gaussian (sigma 2.5) peaking around day 3, plateauing
// across the established days 1..5 oxaliplatin acute window, then tapering.
export function acuteSensitivity(cycleDay) {
  const d = clamp(cycleDay, 1, 28);
  const sigma = 2.5;
  return Math.exp(-((d - 3) * (d - 3)) / (2 * sigma * sigma));
}

// Cumulative baseline sensitivity raised by repeated cycles.
// Educational heuristic increment: 0.15 per additional cycle beyond the
// first, capped at 0.6 (cycle 1 yields 0).
export function baselineSensitivity(cycleCount) {
  const c = Math.max(1, Math.floor(cycleCount));
  return Math.min(0.15 * (c - 1), 0.6);
}

// Flat general cold-comfort sensitivity for regimens without an established
// cold-dysesthesia curve. Educational heuristic, not a published constant.
export const GENERAL_COLD_COMFORT = 0.25;

// Per-regimen sensitivity components. Oxaliplatin combines the acute day-3
// curve with the cumulative baseline; taxanes carry the cumulative baseline
// only; other regimens carry the flat general cold-comfort value.
export function sensitivityComponents(cycleDay, cycleCount, regimen = 'oxaliplatin') {
  const r = normalizeRegimen(regimen);
  if (r === 'taxane') {
    return { acute: 0, baseline: baselineSensitivity(cycleCount) };
  }
  if (r === 'other') {
    return { acute: 0, baseline: GENERAL_COLD_COMFORT };
  }
  return { acute: acuteSensitivity(cycleDay), baseline: baselineSensitivity(cycleCount) };
}

// Combined cold sensitivity normalized to 0..1.
// Maximum possible raw value is 0.6 (baseline cap) + 1.0 (acute peak) = 1.6.
export function coldSensitivity(cycleDay, cycleCount, regimen = 'oxaliplatin') {
  const c = sensitivityComponents(cycleDay, cycleCount, regimen);
  return clamp((c.acute + c.baseline) / 1.6, 0, 1);
}

// Oxaliplatin acute window: cycle days 1 to 5 enforce a Moderate risk floor
// and always-on cold-contact guidance.
export const OXALIPLATIN_ACUTE_MAX_DAY = 5;
export const MODERATE_FLOOR = 25;

// Contact-surface thermal shock factors. Educational heuristic weights that
// sum to 1.0; they are demonstration parameters, not published constants.
export const CONTACT_FACTORS = {
  icedDrink: { weight: 0.35, label: 'Iced or refrigerated drink' },
  refrigeratedItem: { weight: 0.3, label: 'Refrigerated or frozen item handling' },
  bareMetal: { weight: 0.35, label: 'Bare metal contact (doorknob, steering wheel, cart handle)' }
};

export function contactShockRisk(contacts) {
  const active = [];
  let score = 0;
  for (const key of Object.keys(CONTACT_FACTORS)) {
    if (contacts && contacts[key]) {
      score += CONTACT_FACTORS[key].weight;
      active.push(key);
    }
  }
  return { score: clamp(score, 0, 1), active };
}

export const RISK_BANDS = [
  { band: 'Low', min: 0, max: 25 },
  { band: 'Moderate', min: 25, max: 50 },
  { band: 'Elevated', min: 50, max: 75 },
  { band: 'High', min: 75, max: 100.0001 }
];

export function severityBand(score) {
  const s = clamp(score, 0, 100);
  for (const entry of RISK_BANDS) {
    if (s >= entry.min && s < entry.max) {
      return entry.band;
    }
  }
  return 'High';
}

export const COMPONENT_MAX = {
  windChill: 40,
  sensitivity: 30,
  contact: 20,
  airway: 10
};

// Core risk computation. Input:
//   { tempF, windMph, cycleDay, cycleCount, exposureMinutes, regimen,
//     contacts: { icedDrink, refrigeratedItem, bareMetal, coldAirInhalation } }
export function computeThermalRisk(input) {
  const tempF = Number.isFinite(input.tempF) ? input.tempF : 40;
  const windMph = Number.isFinite(input.windMph) ? Math.max(input.windMph, 0) : 5;
  const cycleDay = clampCycleDay(input.cycleDay);
  const cycleCount = clampCycleCount(input.cycleCount);
  const exposureMinutes = Number.isFinite(input.exposureMinutes) ? Math.max(input.exposureMinutes, 0) : 30;
  const regimen = normalizeRegimen(input.regimen);
  const contacts = input.contacts || {};

  const wcF = windChillF(tempF, windMph);
  const wcC = fahrenheitToCelsius(wcF);
  const comp = sensitivityComponents(cycleDay, cycleCount, regimen);
  const sensitivity = clamp((comp.acute + comp.baseline) / 1.6, 0, 1);
  const contact = contactShockRisk(contacts);

  // Component 1: wind chill severity, 0..40 points (50 F -> 0, -20 F -> 40).
  const windSeverity = clamp((50 - wcF) / 70, 0, 1);
  const windChillPoints = windSeverity * COMPONENT_MAX.windChill;

  // Component 2: post-infusion cold sensitivity, 0..30 points.
  const sensitivityPoints = sensitivity * COMPONENT_MAX.sensitivity;

  // Component 3: contact-surface thermal shock, 0..20 points.
  const contactPoints = contact.score * COMPONENT_MAX.contact;

  // Component 4: cold air inhalation / airway exposure, 0..10 points.
  const coldAir = contacts.coldAirInhalation ? 0.6 : 0;
  const airwayRaw = clamp(coldAir + 0.4 * windSeverity, 0, 1);
  const airwayPoints = airwayRaw * COMPONENT_MAX.airway;

  const total = clamp(windChillPoints + sensitivityPoints + contactPoints + airwayPoints, 0, 100);
  let score = round1(total);

  // Oxaliplatin acute window floor: days 1 to 5 never read below Moderate,
  // because acute cold dysesthesia can be triggered even in mild weather.
  const day = clamp(cycleDay, 1, 28);
  const floorApplied = regimen === 'oxaliplatin' && day <= OXALIPLATIN_ACUTE_MAX_DAY && score < MODERATE_FLOOR;
  if (floorApplied) {
    score = MODERATE_FLOOR;
  }

  const result = {
    input: { tempF, windMph, cycleDay, cycleCount, exposureMinutes, regimen, contacts },
    tempC: round1(fahrenheitToCelsius(tempF)),
    windChillF: round1(wcF),
    windChillC: round1(wcC),
    windKmh: round1(mphToKmh(windMph)),
    sensitivity: {
      value: round1(sensitivity * 100) / 100,
      acute: round1(comp.acute * 100) / 100,
      baseline: round1(comp.baseline * 100) / 100,
      regimen
    },
    contact,
    components: {
      windChill: { points: round1(windChillPoints), max: COMPONENT_MAX.windChill },
      sensitivity: { points: round1(sensitivityPoints), max: COMPONENT_MAX.sensitivity },
      contact: { points: round1(contactPoints), max: COMPONENT_MAX.contact },
      airway: { points: round1(airwayPoints), max: COMPONENT_MAX.airway }
    },
    floor: {
      applied: floorApplied,
      minimum: MODERATE_FLOOR,
      reason: 'Oxaliplatin acute window (cycle days 1 to 5): risk floor set to Moderate.'
    },
    score,
    band: severityBand(score),
    actions: []
  };
  result.actions = protectionActions(result);
  return result;
}

// Tailored winter protection actions derived from the component breakdown.
export function protectionActions(result) {
  const actions = [];
  const c = result.components;
  const contacts = result.input.contacts || {};
  const regimen = normalizeRegimen(result.input.regimen);
  const day = clamp(Number.isFinite(result.input.cycleDay) ? result.input.cycleDay : 1, 1, 28);

  // Oxaliplatin days 1 to 5: cold-drink, cold-food, and bare-metal guidance
  // is always shown, even when the matching contact boxes are unticked.
  if (regimen === 'oxaliplatin' && day <= OXALIPLATIN_ACUTE_MAX_DAY) {
    actions.push('Avoid cold drinks and iced beverages during the oxaliplatin acute window (cycle days 1 to 5), even if you feel fine.');
    actions.push('Keep perishable food refrigerated until preparation during cycle days 1 to 5 after oxaliplatin; use insulated gloves or a cloth barrier for brief cold handling and ask your care team about safe food preparation.');
    actions.push('Protect bare metal contact (doorknobs, steering wheels, cart handles) with gloves or a cloth barrier during cycle days 1 to 5 after oxaliplatin.');
  }
  if (c.windChill.points >= 12 || result.windChillF <= 35) {
    actions.push('Wear insulated gloves and warm layers, and cover all exposed skin before going outdoors.');
  }
  if (c.sensitivity.points >= 10) {
    actions.push('Use a nose and mouth scarf buffer outdoors to warm inhaled air and reduce pharyngolaryngeal dysesthesia risk.');
  }
  if (contacts.icedDrink) {
    actions.push('Swap iced or refrigerated drinks for warm or room-temperature beverages in the days after infusion.');
  }
  if (contacts.bareMetal) {
    actions.push('Use a cloth barrier or gloves before touching bare metal doorknobs, steering wheels, and cart handles.');
  }
  if (contacts.refrigeratedItem) {
    actions.push('Ask someone else to handle refrigerated or frozen items, or use insulated gloves in cold aisles.');
  }
  if (result.windChillF <= 30 && result.input.exposureMinutes >= 20) {
    actions.push('Pre-warm the car cabin and limit outdoor exposure during the coldest hours of the day.');
  }
  if (actions.length === 0) {
    actions.push('Keep up usual winter warmth precautions and continue regular check-ins with your oncology care team.');
  }
  actions.push(BOUNDARY_SHORT);
  return actions;
}

// Deterministic diurnal temperature curve: coldest around 5 AM, warmest
// around 5 PM, amplitude 8 F around the base temperature.
export function diurnalTempF(baseTempF, hour) {
  const amplitude = 8;
  return baseTempF + amplitude * Math.sin(((hour - 11) / 24) * 2 * Math.PI);
}

// 24-hour Winter Comfort and Wind-Chill Risk Curve for the current inputs.
// Illustrative daily pattern only, not a forecast.
export function build24HourCurve(input) {
  const hours = [];
  for (let h = 0; h < 24; h++) {
    const tempF = diurnalTempF(input.tempF, h);
    const windMph = Math.max(input.windMph, 0) * (1 + 0.15 * Math.sin(((h - 4) / 24) * 2 * Math.PI));
    const risk = computeThermalRisk({ ...input, tempF, windMph });
    hours.push({
      hour: h,
      tempF: round1(tempF),
      windMph: round1(windMph),
      windChillF: risk.windChillF,
      riskScore: risk.score,
      band: risk.band
    });
  }
  return hours;
}
