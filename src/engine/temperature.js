// Oral temperature parsing, unit conversion, and plausibility guards.
//
// A blank field is never silently treated as a normal temperature: it parses
// to status "empty" with tempF null so every downstream consumer can say
// "fever not assessed" instead of reassuring the user. Values outside the
// plausible range for the selected unit are entry errors, never measurements,
// and a Celsius-like number typed into a Fahrenheit field earns an explicit
// conversion hint instead of silence.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { fahrenheitToCelsius, celsiusToFahrenheit } from './thermal-risk.js';

export const TEMP_UNITS = ['F', 'C'];

// Plausible oral temperature ranges. Values outside these ranges are treated
// as entry errors, never as measurements.
export const VALID_RANGE_F = { min: 90, max: 110 };
export const VALID_RANGE_C = { min: 32, max: 43.5 };

// Values in this band look like a Celsius reading typed into a Fahrenheit
// field, so the parser offers a conversion hint instead of silence.
export const CELSIUS_LIKE_MIN = 35;
export const CELSIUS_LIKE_MAX = 43;

export function normalizeUnit(unit) {
  return unit === 'C' ? 'C' : 'F';
}

export function validRange(unit) {
  return normalizeUnit(unit) === 'C' ? VALID_RANGE_C : VALID_RANGE_F;
}

// Parse a raw field value plus its unit selector.
//
// Returns { status, unit, value, tempF, tempC, hint } where status is one of:
//   'empty'   nothing entered; tempF and tempC are null (fever not assessed)
//   'invalid' outside the plausible range for the unit; tempF/tempC are null
//             and hint carries a Celsius suggestion when the value looks like
//             a Celsius reading typed into a Fahrenheit field
//   'valid'   tempF and tempC are both filled in (full precision)
export function parseTemperature(raw, unit = 'F') {
  const u = normalizeUnit(unit);
  const text = String(raw ?? '').trim();
  if (text === '') {
    return { status: 'empty', unit: u, value: null, tempF: null, tempC: null, hint: null };
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    return { status: 'invalid', unit: u, value: null, tempF: null, tempC: null, hint: null };
  }
  const range = validRange(u);
  if (value < range.min || value > range.max) {
    let hint = null;
    if (u === 'F' && value >= CELSIUS_LIKE_MIN && value <= CELSIUS_LIKE_MAX) {
      hint = 'Did you mean ' + value + ' C (' + celsiusToFahrenheit(value).toFixed(1) + ' F)?';
    }
    return { status: 'invalid', unit: u, value, tempF: null, tempC: null, hint };
  }
  const tempF = u === 'C' ? celsiusToFahrenheit(value) : value;
  const tempC = u === 'C' ? value : fahrenheitToCelsius(value);
  return { status: 'valid', unit: u, value, tempF, tempC, hint: null };
}
