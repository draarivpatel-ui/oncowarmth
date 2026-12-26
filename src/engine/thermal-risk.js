// Cold-Induced Peripheral Neuropathy (CIPN) Thermal Risk Engine.
//
// Established standards used directly:
//   - National Weather Service wind chill formula (valid for T <= 50 F and
//     wind >= 3 mph) with a continuous transition outside that domain.
//   - Standard oncology febrile neutropenia threshold of oral temperature
//     >= 100.4 F / 38.0 C (applied in neutropenia.js).
//   - Standard oxaliplatin acute cold-induced peripheral neuropathy window
//     peaking in days 1 to 5 post-infusion.
//
// Educational heuristic parameters (deliberate modeling choices for
// demonstration, not published constants and not fitted to patient data):
//   - Gaussian acute sensitivity curve, sigma = 2.5, peaking on cycle day 3.
//   - Baseline sensitivity increment of 0.15 per additional cycle beyond the
//     first, capped at 0.6.
//   - Contact factor weights 0.35 / 0.30 / 0.35.
//   - Illustrative textbook ANC curve (defined in neutropenia.js).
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

export function round1(value) {
  return Math.round(value * 10) / 10;
}

export function fahrenheitToCelsius(f) {
  return ((f - 32) * 5) / 9;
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
  const blended = tempF + weight * (raw - tempF);
  // Wind chill can never exceed the air temperature; the clamp only affects
  // out-of-domain blends and is continuous everywhere.
  return Math.min(tempF, blended);
}

export function windChillC(tempF, windMph) {
  return fahrenheitToCelsius(windChillF(tempF, windMph));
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

// Combined cold sensitivity normalized to 0..1.
// Maximum possible raw value is 0.6 (baseline cap) + 1.0 (acute peak) = 1.6.
export function coldSensitivity(cycleDay, cycleCount) {
  const raw = baselineSensitivity(cycleCount) + acuteSensitivity(cycleDay);
  return clamp(raw / 1.6, 0, 1);
}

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
//   { tempF, windMph, cycleDay, cycleCount, exposureMinutes, contacts:
//     { icedDrink, refrigeratedItem, bareMetal, coldAirInhalation } }
export function computeThermalRisk(input) {
  const tempF = Number.isFinite(input.tempF) ? input.tempF : 40;
  const windMph = Number.isFinite(input.windMph) ? Math.max(input.windMph, 0) : 5;
  const cycleDay = Number.isFinite(input.cycleDay) ? input.cycleDay : 1;
  const cycleCount = Number.isFinite(input.cycleCount) ? input.cycleCount : 1;
  const exposureMinutes = Number.isFinite(input.exposureMinutes) ? Math.max(input.exposureMinutes, 0) : 30;
  const contacts = input.contacts || {};

  const wcF = windChillF(tempF, windMph);
  const wcC = fahrenheitToCelsius(wcF);
  const sensitivity = coldSensitivity(cycleDay, cycleCount);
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
  const score = round1(total);

  const result = {
    input: { tempF, windMph, cycleDay, cycleCount, exposureMinutes, contacts },
    tempC: round1(fahrenheitToCelsius(tempF)),
    windChillF: round1(wcF),
    windChillC: round1(wcC),
    windKmh: round1(mphToKmh(windMph)),
    sensitivity: {
      value: round1(sensitivity * 100) / 100,
      acute: round1(acuteSensitivity(cycleDay) * 100) / 100,
      baseline: round1(baselineSensitivity(cycleCount) * 100) / 100
    },
    contact,
    components: {
      windChill: { points: round1(windChillPoints), max: COMPONENT_MAX.windChill },
      sensitivity: { points: round1(sensitivityPoints), max: COMPONENT_MAX.sensitivity },
      contact: { points: round1(contactPoints), max: COMPONENT_MAX.contact },
      airway: { points: round1(airwayPoints), max: COMPONENT_MAX.airway }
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
