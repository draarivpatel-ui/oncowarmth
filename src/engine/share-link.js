// Shareable caregiver plan links (zero-backend).
//
// A plan link encodes ONLY non-identifying scenario settings into the URL
// hash (#plan=...): the selected regimen or curated preset, the cold-weather
// exposure parameters (air temperature, wind, cycle day, cycle count,
// outdoor exposure minutes, contact exposures), the home cold-safety
// readiness checklist bitmask (8 booleans, zero PHI), the active cumulative
// neuropathy timeline cycle (1-12, zero PHI), and handoff view preferences
// (theme and large-text caregiver mode). It NEVER contains a patient name,
// free-text notes, caregiver log entries, ML scores, or any other private
// health information.
//
// Wire format: #plan=4.<pairs> where <pairs> is key=value&key=value with
// encodeURIComponent-escaped values. Schema version 4 (adds the cycle length
// key "cl" on the custom branch so 7/14/21/28-day lengths survive sharing;
// version 3 added the active timeline cycle key "y"; version 2 payloads
// decode with a default cycle derived from cycleCount; version 1 payloads
// decode with a default checklist mask of 0 and a default cycle). Decoding
// is strict: any malformed, hostile, duplicated, out-of-range, or
// wrong-typed payload returns { ok: false } and never throws, so the app
// falls back to the default scenario with zero console errors.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { getPreset } from './presets.js';
import { normalizeRegimen } from './thermal-risk.js';
import { CHECKLIST_MAX_MASK } from './readiness-checklist.js';
import { clampCycle, CYCLE_MIN, CYCLE_MAX } from './cycle-timeline.js';

export const PLAN_HASH_PREFIX = '#plan=';
export const PLAN_SCHEMA_VERSION = '4';
export const PLAN_MAX_PAYLOAD = 320;

// Schema versions that decodePlan accepts. Version 4 is current (adds the
// cycle length key "cl" so a shared weekly custom plan no longer silently
// becomes a 21-day plan); versions 1, 2, and 3 are accepted for backwards
// compatibility with previously shared links and fill missing keys with safe
// defaults.
const ACCEPTED_SCHEMA_VERSIONS = ['1', '2', '3', '4'];

// Cycle lengths preserved in the plan link (P1 #18).
export const PLAN_CYCLE_LENGTHS = [7, 14, 21, 28];

export const PLAN_LINK_NOTE =
  'Plan links contain only non-identifying scenario settings (regimen or preset, weather, cycle day, and view preferences). They never contain names, notes, log entries, or any private patient information.';

const REGIMEN_IDS = ['oxaliplatin', 'taxane', 'other'];
const THEME_IDS = ['light', 'dark'];

// Field constraints mirror the planner form in index.html exactly, so a
// decoded link can always be applied to the form without clamping surprises.
const LIMITS = {
  tempF: { min: -40, max: 120, integer: false, fallback: 40 },
  windMph: { min: 0, max: 100, integer: false, fallback: 5 },
  cycleDay: { min: 1, max: 21, integer: true, fallback: 1 },
  cycleCount: { min: 1, max: 24, integer: true, fallback: 1 },
  exposureMinutes: { min: 0, max: 600, integer: false, fallback: 30 },
  timelineCycle: { min: CYCLE_MIN, max: CYCLE_MAX, integer: true, fallback: 1 }
};

// Normalize a cycle length into the supported set, falling back to 21.
function normalizeCycleLength(value) {
  const n = Number(value);
  return PLAN_CYCLE_LENGTHS.includes(n) ? n : 21;
}

const CONTACT_BITS = ['icedDrink', 'refrigeratedItem', 'bareMetal', 'coldAirInhalation'];

const RE_PRESET = /^[a-z0-9][a-z0-9-]*$/;
const RE_NUMBER = /^-?\d+(\.\d+)?$/;
const RE_INTEGER = /^-?\d+$/;

function clampToLimit(value, spec) {
  const n = Number.isFinite(value) ? value : spec.fallback;
  const clamped = Math.min(spec.max, Math.max(spec.min, n));
  return spec.integer ? Math.round(clamped) : Math.round(clamped * 10) / 10;
}

function formatNumber(value) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function contactsToBitmask(contacts) {
  let mask = 0;
  for (let i = 0; i < CONTACT_BITS.length; i++) {
    if (contacts && contacts[CONTACT_BITS[i]]) {
      mask |= 1 << i;
    }
  }
  return mask;
}

export function bitmaskToContacts(mask) {
  const contacts = {};
  for (let i = 0; i < CONTACT_BITS.length; i++) {
    contacts[CONTACT_BITS[i]] = (mask & (1 << i)) !== 0;
  }
  return contacts;
}

// Encode a normalized plan into the payload string that follows "#plan=".
// plan: { presetId, regimen, tempF, windMph, cycleDay, cycleCount,
//         exposureMinutes, contacts, checklistMask, timelineCycle,
//         cycleLength, largeText, theme }
// Numeric fields are sanitized into their valid ranges first, so encodePlan
// always emits a payload that decodePlan accepts (round-trip guarantee).
// Schema v4 adds the cycle length key "cl" on the custom branch so the
// selected 7/14/21/28-day length survives the share (P1 #18).
export function encodePlan(plan) {
  const source = plan || {};
  const preset = source.presetId ? getPreset(source.presetId) : null;
  const checklistMask = Number.isInteger(source.checklistMask)
    ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, source.checklistMask))
    : 0;
  const timelineCycle = clampCycle(
    Number.isInteger(source.timelineCycle) ? source.timelineCycle : 1
  );
  const pairs = [];
  pairs.push(['p', preset ? preset.id : 'custom']);
  if (!preset) {
    pairs.push(['r', normalizeRegimen(source.regimen)]);
    pairs.push(['t', formatNumber(clampToLimit(source.tempF, LIMITS.tempF))]);
    pairs.push(['w', formatNumber(clampToLimit(source.windMph, LIMITS.windMph))]);
    pairs.push(['d', String(clampToLimit(source.cycleDay, LIMITS.cycleDay))]);
    pairs.push(['n', String(clampToLimit(source.cycleCount, LIMITS.cycleCount))]);
    pairs.push(['e', formatNumber(clampToLimit(source.exposureMinutes, LIMITS.exposureMinutes))]);
    pairs.push(['k', String(contactsToBitmask(source.contacts))]);
    pairs.push(['cl', String(normalizeCycleLength(source.cycleLength))]);
  }
  pairs.push(['c', String(checklistMask)]);
  pairs.push(['y', String(timelineCycle)]);
  pairs.push(['l', source.largeText ? '1' : '0']);
  pairs.push(['h', THEME_IDS.includes(source.theme) ? source.theme : 'light']);
  const body = pairs.map((pair) => pair[0] + '=' + encodeURIComponent(pair[1])).join('&');
  return PLAN_SCHEMA_VERSION + '.' + body;
}

export function buildPlanHash(plan) {
  return PLAN_HASH_PREFIX + encodePlan(plan);
}

// Build a full shareable URL for a plan against a base URL. Any existing
// hash AND any unrelated query parameters are stripped (P1 #12): the
// fragment allowlist cannot protect the query part of the URL, so a plan
// link never carries over tracking or audit parameters from the page URL.
export function buildPlanUrl(plan, baseUrl) {
  const base = typeof baseUrl === 'string' ? baseUrl : '';
  const hashIndex = base.indexOf('#');
  const withoutHash = hashIndex === -1 ? base : base.slice(0, hashIndex);
  const queryIndex = withoutHash.indexOf('?');
  const clean = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  return clean + buildPlanHash(plan);
}

// Extract the plan payload from a location.hash string such as
// "#plan=1.p=custom&...". Returns null when no plan hash is present.
export function extractPlanPayload(hash) {
  if (typeof hash !== 'string') {
    return null;
  }
  const idx = hash.indexOf(PLAN_HASH_PREFIX);
  if (idx === -1) {
    return null;
  }
  return hash.slice(idx + PLAN_HASH_PREFIX.length);
}

function fail() {
  return { ok: false };
}

function validEnum(value, allowed) {
  return typeof value === 'string' && allowed.indexOf(value) !== -1;
}

// Strict numeric validation. Returns the number on success, null on failure.
function validNumber(value, spec) {
  if (typeof value !== 'string' || !RE_NUMBER.test(value)) {
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return null;
  }
  if (spec.integer && !Number.isInteger(n)) {
    return null;
  }
  if (n < spec.min || n > spec.max) {
    return null;
  }
  return n;
}

// Parse the key=value body into a Map, rejecting duplicate keys and
// over-long bodies. Returns null when malformed.
function parsePairs(body) {
  if (typeof body !== 'string' || body.length === 0 || body.length > PLAN_MAX_PAYLOAD) {
    return null;
  }
  let params;
  try {
    params = new URLSearchParams(body);
  } catch (err) {
    return null;
  }
  const map = new Map();
  for (const entry of params.entries()) {
    if (map.has(entry[0])) {
      return null;
    }
    map.set(entry[0], entry[1]);
  }
  return map;
}

// Strictly decode a plan payload. Never throws. Returns
// { ok: true, plan } or { ok: false }.
//
// Accepts schema versions 1, 2, 3, and 4. Version 4 carries the timeline
// cycle key "y" and, on the custom branch, the cycle length key "cl".
// Version 3 carries "y" but no "cl". Version 2 payloads (no "y") decode
// with a default timeline cycle derived from cycleCount clamped to 1..12.
// Version 1 payloads (no "c" and no "y") decode with checklistMask 0 and
// the same default cycle. Custom payloads before v4 decode with the default
// 21-day cycle length.
export function decodePlan(payload) {
  try {
    if (typeof payload !== 'string' || payload.length === 0 || payload.length > PLAN_MAX_PAYLOAD) {
      return fail();
    }
    const dot = payload.indexOf('.');
    if (dot <= 0 || !ACCEPTED_SCHEMA_VERSIONS.includes(payload.slice(0, dot))) {
      return fail();
    }
    const version = payload.slice(0, dot);
    const map = parsePairs(payload.slice(dot + 1));
    if (!map) {
      return fail();
    }

    const p = map.get('p');
    if (typeof p !== 'string' || !RE_PRESET.test(p)) {
      return fail();
    }

    // Checklist mask: required in v2+, optional in v1 (defaults to 0).
    let c = 0;
    if (version !== '1') {
      const cRaw = map.get('c');
      if (typeof cRaw !== 'string' || !RE_INTEGER.test(cRaw)) {
        return fail();
      }
      c = Number(cRaw);
      if (!Number.isInteger(c) || c < 0 || c > CHECKLIST_MAX_MASK) {
        return fail();
      }
    } else if (map.has('c')) {
      // v1 payloads must not carry the v2-only checklist key.
      return fail();
    }

    const l = map.get('l');
    if (l !== '0' && l !== '1') {
      return fail();
    }
    const h = map.get('h');
    if (!validEnum(h, THEME_IDS)) {
      return fail();
    }

    const preset = p === 'custom' ? null : getPreset(p);
    if (p !== 'custom' && !preset) {
      return fail();
    }

    // Timeline cycle: required in v3 and v4, optional in v1/v2 (defaults derived
    // from cycleCount clamped to 1..12).
    let timelineCycle = 1;
    if (version === '3' || version === '4') {
      const yRaw = map.get('y');
      if (typeof yRaw !== 'string' || !RE_INTEGER.test(yRaw)) {
        return fail();
      }
      const y = Number(yRaw);
      if (!Number.isInteger(y) || y < CYCLE_MIN || y > CYCLE_MAX) {
        return fail();
      }
      timelineCycle = y;
    } else if (map.has('y')) {
      // v1/v2 payloads must not carry the v3-only timeline cycle key.
      return fail();
    }

    // Cycle length: carried on the v4 custom branch only (the preset branch
    // derives it from the curated preset). Forbidden before v4. Presence is
    // enforced by the per-branch key-count checks below.
    let cycleLength = 21;
    if (version === '4') {
      if (map.has('cl')) {
        const clRaw = map.get('cl');
        if (typeof clRaw !== 'string' || !RE_INTEGER.test(clRaw)) {
          return fail();
        }
        const cl = Number(clRaw);
        if (!PLAN_CYCLE_LENGTHS.includes(cl)) {
          return fail();
        }
        cycleLength = cl;
      }
    } else if (map.has('cl')) {
      // v1/v2/v3 payloads must not carry the v4-only cycle length key.
      return fail();
    }

    if (preset) {
      // Preset branch: v4 carries { p, c, y, l, h } (cycle length comes from
      // the curated preset); v3 carries { p, c, y, l, h }; v2 carries
      // { p, c, l, h }; v1 carries { p, l, h }. Scenario values come from the
      // curated preset so the demo-data stamp is preserved on load.
      const expectedSize = version === '4' || version === '3' ? 5 : version === '2' ? 4 : 3;
      if (map.size !== expectedSize) {
        return fail();
      }
      const t = preset.thermal;
      // Default timeline cycle for v1/v2 preset links: derive from the
      // preset's own cycleCount clamped to 1..12.
      if (version !== '3' && version !== '4') {
        timelineCycle = clampCycle(t.cycleCount);
      }
      return {
        ok: true,
        plan: {
          presetId: preset.id,
          regimen: normalizeRegimen(t.regimen || preset.regimenId),
          tempF: t.tempF,
          windMph: t.windMph,
          cycleDay: t.cycleDay,
          cycleCount: t.cycleCount,
          cycleLength: normalizeCycleLength(preset.neutropenia.cycleLength),
          exposureMinutes: t.exposureMinutes,
          contacts: {
            icedDrink: Boolean(t.contacts.icedDrink),
            refrigeratedItem: Boolean(t.contacts.refrigeratedItem),
            bareMetal: Boolean(t.contacts.bareMetal),
            coldAirInhalation: Boolean(t.contacts.coldAirInhalation)
          },
          checklistMask: c,
          timelineCycle,
          largeText: l === '1',
          theme: h
        }
      };
    }

    // Custom branch: v4 carries { p, r, t, w, d, n, e, k, cl, c, y, l, h }
    // (13); v3 carries { p, r, t, w, d, n, e, k, c, y, l, h } (12);
    // v2 carries { p, r, t, w, d, n, e, k, c, l, h } (11);
    // v1 carries { p, r, t, w, d, n, e, k, l, h } (10).
    const expectedSize =
      version === '4' ? 13 : version === '3' ? 12 : version === '2' ? 11 : 10;
    if (map.size !== expectedSize) {
      return fail();
    }
    const r = map.get('r');
    if (!validEnum(r, REGIMEN_IDS)) {
      return fail();
    }
    const tempF = validNumber(map.get('t'), LIMITS.tempF);
    const windMph = validNumber(map.get('w'), LIMITS.windMph);
    const cycleDay = validNumber(map.get('d'), LIMITS.cycleDay);
    const cycleCount = validNumber(map.get('n'), LIMITS.cycleCount);
    const exposureMinutes = validNumber(map.get('e'), LIMITS.exposureMinutes);
    if (
      tempF === null ||
      windMph === null ||
      cycleDay === null ||
      cycleCount === null ||
      exposureMinutes === null
    ) {
      return fail();
    }
    const kRaw = map.get('k');
    if (typeof kRaw !== 'string' || !RE_INTEGER.test(kRaw)) {
      return fail();
    }
    const k = Number(kRaw);
    if (!Number.isInteger(k) || k < 0 || k > 15) {
      return fail();
    }

    // Default timeline cycle for v1/v2 custom links: derive from cycleCount.
    if (version !== '3' && version !== '4') {
      timelineCycle = clampCycle(cycleCount);
    }

    return {
      ok: true,
      plan: {
        presetId: null,
        regimen: r,
        tempF,
        windMph,
        cycleDay,
        cycleCount,
        cycleLength,
        exposureMinutes,
        contacts: bitmaskToContacts(k),
        checklistMask: c,
        timelineCycle,
        largeText: l === '1',
        theme: h
      }
    };
  } catch (err) {
    return fail();
  }
}
