import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTemperature,
  normalizeUnit,
  validRange,
  VALID_RANGE_F,
  VALID_RANGE_C,
  TEMP_UNITS
} from '../src/engine/temperature.js';

// ---------- Units and ranges ----------

test('temperature units are F and C', () => {
  assert.deepEqual(TEMP_UNITS, ['F', 'C']);
  assert.equal(normalizeUnit('C'), 'C');
  assert.equal(normalizeUnit('F'), 'F');
  assert.equal(normalizeUnit('kelvin'), 'F');
  assert.equal(normalizeUnit(undefined), 'F');
});

test('valid ranges are 90 to 110 F and 32 to 43.5 C', () => {
  assert.deepEqual(VALID_RANGE_F, { min: 90, max: 110 });
  assert.deepEqual(VALID_RANGE_C, { min: 32, max: 43.5 });
  assert.deepEqual(validRange('F'), VALID_RANGE_F);
  assert.deepEqual(validRange('C'), VALID_RANGE_C);
});

// ---------- Blank never becomes a default ----------

test('a blank field parses to empty with null temperatures', () => {
  const r = parseTemperature('', 'F');
  assert.equal(r.status, 'empty');
  assert.equal(r.tempF, null);
  assert.equal(r.tempC, null);
  assert.equal(r.hint, null);
});

test('whitespace-only input is empty, not a number', () => {
  const r = parseTemperature('   ', 'F');
  assert.equal(r.status, 'empty');
  assert.equal(r.tempF, null);
});

test('null and undefined input are empty', () => {
  assert.equal(parseTemperature(null, 'F').status, 'empty');
  assert.equal(parseTemperature(undefined, 'F').status, 'empty');
});

// ---------- Fahrenheit validation ----------

test('98.6 F is valid and converts to 37 C', () => {
  const r = parseTemperature('98.6', 'F');
  assert.equal(r.status, 'valid');
  assert.equal(r.tempF, 98.6);
  assert.ok(Math.abs(r.tempC - 37) < 1e-9);
});

test('100.4 F is valid and converts to 38 C', () => {
  const r = parseTemperature('100.4', 'F');
  assert.equal(r.status, 'valid');
  assert.ok(Math.abs(r.tempC - 38) < 1e-9);
});

test('89.9 F is invalid (below range) with no Celsius hint', () => {
  const r = parseTemperature('89.9', 'F');
  assert.equal(r.status, 'invalid');
  assert.equal(r.tempF, null);
  assert.equal(r.hint, null);
});

test('110.1 F is invalid (above range)', () => {
  const r = parseTemperature('110.1', 'F');
  assert.equal(r.status, 'invalid');
  assert.equal(r.tempF, null);
});

test('boundary values 90 F and 110 F are valid', () => {
  assert.equal(parseTemperature('90', 'F').status, 'valid');
  assert.equal(parseTemperature('110', 'F').status, 'valid');
});

// ---------- Celsius-like hint in a Fahrenheit field ----------

test('38.9 typed into an F field is invalid with a Celsius hint', () => {
  const r = parseTemperature('38.9', 'F');
  assert.equal(r.status, 'invalid');
  assert.equal(r.tempF, null);
  assert.equal(r.hint, 'Did you mean 38.9 C (102.0 F)?');
});

test('35 and 43 typed into an F field earn the hint', () => {
  assert.equal(parseTemperature('35', 'F').hint, 'Did you mean 35 C (95.0 F)?');
  assert.equal(parseTemperature('43', 'F').hint, 'Did you mean 43 C (109.4 F)?');
});

test('34.9 and 43.1 typed into an F field are invalid without the hint', () => {
  assert.equal(parseTemperature('34.9', 'F').hint, null);
  assert.equal(parseTemperature('43.1', 'F').hint, null);
});

test('non-numeric input is invalid without a hint', () => {
  const r = parseTemperature('abc', 'F');
  assert.equal(r.status, 'invalid');
  assert.equal(r.hint, null);
});

// ---------- Celsius validation ----------

test('38.9 C is valid and converts to about 102 F', () => {
  const r = parseTemperature('38.9', 'C');
  assert.equal(r.status, 'valid');
  assert.ok(Math.abs(r.tempF - 102.02) < 1e-9);
  assert.equal(r.tempC, 38.9);
});

test('38.0 C converts to exactly 100.4 F', () => {
  const r = parseTemperature('38', 'C');
  assert.equal(r.status, 'valid');
  assert.ok(Math.abs(r.tempF - 100.4) < 1e-9);
});

test('31.9 C is invalid (below range)', () => {
  assert.equal(parseTemperature('31.9', 'C').status, 'invalid');
});

test('43.6 C is invalid (above range)', () => {
  assert.equal(parseTemperature('43.6', 'C').status, 'invalid');
});

test('boundary values 32 C and 43.5 C are valid', () => {
  assert.equal(parseTemperature('32', 'C').status, 'valid');
  assert.equal(parseTemperature('43.5', 'C').status, 'valid');
});

test('a Fahrenheit-like value in a C field is invalid without a hint', () => {
  const r = parseTemperature('98.6', 'C');
  assert.equal(r.status, 'invalid');
  assert.equal(r.hint, null);
});

// ---------- Round trips ----------

test('F to C to F round trips through parseTemperature', () => {
  for (const f of [90, 95.5, 98.6, 100.4, 104, 110]) {
    const r = parseTemperature(String(f), 'F');
    const back = parseTemperature(String(r.tempC), 'C');
    assert.ok(Math.abs(back.tempF - f) < 0.05, 'round trip for ' + f);
  }
});

test('parseTemperature is deterministic', () => {
  assert.deepEqual(parseTemperature('38.9', 'F'), parseTemperature('38.9', 'F'));
  assert.deepEqual(parseTemperature('100.4', 'C'), parseTemperature('100.4', 'C'));
});
