// Shareable caregiver plan links (zero-backend).
//
// A plan link encodes ONLY non-identifying scenario settings into the URL
// hash (#plan=...): the selected regimen or curated preset, the cold-weather
// exposure parameters (air temperature, wind, cycle day, cycle count,
// outdoor exposure minutes, contact exposures), the home cold-safety
// readiness checklist bitmask (8 booleans, zero PHI), and handoff view
// preferences (theme and large-text caregiver mode). It NEVER contains a
// patient name, free-text notes, caregiver log entries, ML scores, or any
// other private health information.
//
// Wire format: #plan=2.<pairs> where <pairs> is key=value&key=value with
// encodeURIComponent-escaped values. Schema version 2 (adds the readiness
// checklist bitmask key "c"; version 1 payloads are rejected and fall back
// to the default scenario). Decoding is strict: any malformed, hostile,
// duplicated, out-of-range, or wrong-typed payload returns { ok: false }
// and never throws, so the app falls back to the default scenario with zero
// console errors.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { getPreset } from './presets.js';
import { normalizeRegimen } from './thermal-risk.js';
import { CHECKLIST_MAX_MASK } from './readiness-checklist.js';

export const PLAN_HASH_PREFIX = '#plan=';
export const PLAN_SCHEMA_VERSION = '2';
export const PLAN_MAX_PAYLOAD = 300;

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
  exposureMinutes: { min: 0, max: 600, integer: false, fallback: 30 }
};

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
//         exposureMinutes, contacts, checklistMask, largeText, theme }
// Numeric fields are sanitized into their valid ranges first, so encodePlan
// always emits a payload that decodePlan accepts (round-trip guarantee).
export function encodePlan(plan) {
  const source = plan || {};
  const preset = source.presetId ? getPreset(source.presetId) : null;
  const checklistMask = Number.isInteger(source.checklistMask)
    ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, source.checklistMask))
    : 0;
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
  }
  pairs.push(['c', String(checklistMask)]);
  pairs.push(['l', source.largeText ? '1' : '0']);
  pairs.push(['h', THEME_IDS.includes(source.theme) ? source.theme : 'light']);
  const body = pairs.map((pair) => pair[0] + '=' + encodeURIComponent(pair[1])).join('&');
  return PLAN_SCHEMA_VERSION + '.' + body;
}

export function buildPlanHash(plan) {
  return PLAN_HASH_PREFIX + encodePlan(plan);
}

// Build a full shareable URL for a plan against a base URL (no hash).
export function buildPlanUrl(plan, baseUrl) {
  const base = typeof baseUrl === 'string' ? baseUrl : '';
  const hashIndex = base.indexOf('#');
  const clean = hashIndex === -1 ? base : base.slice(0, hashIndex);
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
export function decodePlan(payload) {
  try {
    if (typeof payload !== 'string' || payload.length === 0 || payload.length > PLAN_MAX_PAYLOAD) {
      return fail();
    }
    const dot = payload.indexOf('.');
    if (dot <= 0 || payload.slice(0, dot) !== PLAN_SCHEMA_VERSION) {
      return fail();
    }
    const map = parsePairs(payload.slice(dot + 1));
    if (!map) {
      return fail();
    }

    const p = map.get('p');
    if (typeof p !== 'string' || !RE_PRESET.test(p)) {
      return fail();
    }
    const cRaw = map.get('c');
    if (typeof cRaw !== 'string' || !RE_INTEGER.test(cRaw)) {
      return fail();
    }
    const c = Number(cRaw);
    if (!Number.isInteger(c) || c < 0 || c > CHECKLIST_MAX_MASK) {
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

    if (preset) {
      // Preset branch carries exactly { p, c, l, h }; scenario values come
      // from the curated preset so the demo-data stamp is preserved on load.
      if (map.size !== 4) {
        return fail();
      }
      const t = preset.thermal;
      return {
        ok: true,
        plan: {
          presetId: preset.id,
          regimen: normalizeRegimen(t.regimen || preset.regimenId),
          tempF: t.tempF,
          windMph: t.windMph,
          cycleDay: t.cycleDay,
          cycleCount: t.cycleCount,
          exposureMinutes: t.exposureMinutes,
          contacts: {
            icedDrink: Boolean(t.contacts.icedDrink),
            refrigeratedItem: Boolean(t.contacts.refrigeratedItem),
            bareMetal: Boolean(t.contacts.bareMetal),
            coldAirInhalation: Boolean(t.contacts.coldAirInhalation)
          },
          checklistMask: c,
          largeText: l === '1',
          theme: h
        }
      };
    }

    // Custom branch carries exactly { p, r, t, w, d, n, e, k, c, l, h }.
    if (map.size !== 11) {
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

    return {
      ok: true,
      plan: {
        presetId: null,
        regimen: r,
        tempF,
        windMph,
        cycleDay,
        cycleCount,
        exposureMinutes,
        contacts: bitmaskToContacts(k),
        checklistMask: c,
        largeText: l === '1',
        theme: h
      }
    };
  } catch (err) {
    return fail();
  }
}
