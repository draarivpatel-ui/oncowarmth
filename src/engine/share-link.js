// Shareable caregiver plan links (zero-backend).
//
// A plan link encodes ONLY non-identifying scenario settings into the URL
// hash (#plan=...): the selected regimen or curated preset, the cold-weather
// exposure parameters (air temperature, wind, cycle day, cycle count,
// outdoor exposure minutes, contact exposures), the winter respiratory
// exposure inputs (crowd density, ventilation, mask tier, humidity), the home
// cold-safety readiness checklist bitmask (8 booleans, zero PHI), the active
// cumulative neuropathy timeline cycle (1-12, zero PHI), and handoff view
// preferences (oral-temperature unit, quick-reference language, theme, and
// large-text caregiver mode). It NEVER contains a patient name, free-text
// notes, caregiver log entries, oral temperature readings, symptoms, ML
// scores, or any other private health information.
//
// Wire format: #plan=5.<pairs> where <pairs> is key=value&key=value with
// encodeURIComponent-escaped values. Schema version 5 (adds the respiratory
// exposure keys "cr"/"vt"/"m"/"hu" on the custom branch and the oral-temp
// unit key "u" and language key "lg" on both branches, so a shared custom
// plan reproduces the sender's exact exposure index, unit, and language;
// version 4 added the cycle length key "cl"; version 3 added the active
// timeline cycle key "y"; version 2 payloads decode with a default cycle
// derived from cycleCount; version 1 payloads decode with a default
// checklist mask of 0 and a default cycle). Decoding is strict: any
// malformed, hostile, duplicated, out-of-range, or wrong-typed payload
// returns { ok: false } and never throws, so the app falls back to the
// default scenario with zero console errors.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { getPreset } from './presets.js';
import { normalizeRegimen } from './thermal-risk.js';
import { CHECKLIST_MAX_MASK } from './readiness-checklist.js';
import { clampCycle, CYCLE_MIN, CYCLE_MAX } from './cycle-timeline.js';

export const PLAN_HASH_PREFIX = '#plan=';
export const PLAN_SCHEMA_VERSION = '5';
export const PLAN_MAX_PAYLOAD = 320;

// Schema versions that decodePlan accepts. Version 5 is current (adds the
// respiratory exposure keys and the oral-temp unit and language keys so a
// shared custom plan no longer silently drops them); versions 1, 2, 3, and 4
// are accepted for backwards compatibility with previously shared links and
// fill missing keys with safe defaults.
const ACCEPTED_SCHEMA_VERSIONS = ['1', '2', '3', '4', '5'];

// Cycle lengths preserved in the plan link (P1 #18).
export const PLAN_CYCLE_LENGTHS = [7, 14, 21, 28];

export const PLAN_LINK_NOTE =
  'Plan links contain only non-identifying scenario settings (regimen or preset, weather, cycle day, respiratory exposure inputs, oral-temp unit, language, and view preferences). They never contain names, notes, log entries, oral temperature readings, symptoms, or any private patient information.';

const REGIMEN_IDS = ['oxaliplatin', 'taxane', 'other'];
const THEME_IDS = ['light', 'dark'];
const MASK_TIER_IDS = ['none', 'surgical', 'kn95'];
const UNIT_IDS = ['F', 'C'];
const LANG_IDS = ['en', 'es'];

// Field constraints mirror the planner form in index.html exactly, so a
// decoded link can always be applied to the form without clamping surprises.
const LIMITS = {
  tempF: { min: -40, max: 120, integer: false, fallback: 40 },
  windMph: { min: 0, max: 100, integer: false, fallback: 5 },
  cycleDay: { min: 1, max: 21, integer: true, fallback: 1 },
  cycleCount: { min: 1, max: 24, integer: true, fallback: 1 },
  exposureMinutes: { min: 0, max: 600, integer: false, fallback: 30 },
  timelineCycle: { min: CYCLE_MIN, max: CYCLE_MAX, integer: true, fallback: 1 },
  crowdPct: { min: 0, max: 100, integer: true, fallback: 40 },
  ventilationPct: { min: 0, max: 100, integer: true, fallback: 50 },
  humidityPct: { min: 0, max: 100, integer: false, fallback: 40 }
};

// Neutral custom defaults for the respiratory exposure inputs and view
// preferences, matching startCustom() in the app. Older (v1-v4) links decode
// with these so a previously shared link behaves exactly as before.
const DEFAULT_CROWD_DENSITY = 0.4;
const DEFAULT_VENTILATION = 0.5;
const DEFAULT_MASK_TIER = 'none';
const DEFAULT_HUMIDITY_PCT = 40;
const DEFAULT_ORAL_TEMP_UNIT = 'F';
const DEFAULT_LANG = 'en';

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

// Encode a 0..1 ratio (crowd density, ventilation) as an integer 0..100
// percent key, matching the planner form's range sliders.
function encodePercent(ratio, fallbackPct) {
  const pct = Number.isFinite(ratio) ? ratio * 100 : fallbackPct;
  return String(Math.min(100, Math.max(0, Math.round(pct))));
}

// Encode a normalized plan into the payload string that follows "#plan=".
// plan: { presetId, regimen, tempF, windMph, cycleDay, cycleCount,
//         exposureMinutes, contacts, checklistMask, timelineCycle,
//         cycleLength, crowdDensity, ventilation, maskTier, humidityPct,
//         oralTempUnit, lang, largeText, theme }
// Numeric fields are sanitized into their valid ranges first, so encodePlan
// always emits a payload that decodePlan accepts (round-trip guarantee).
// Schema v5 adds the respiratory exposure keys (cr/vt/m/hu) on the custom
// branch and the oral-temp unit (u) and language (lg) keys on both branches
// so a shared custom plan reproduces the sender's exact exposure index, unit,
// and language (P1 F-2).
export function encodePlan(plan) {
  const source = plan || {};
  const preset = source.presetId ? getPreset(source.presetId) : null;
  const checklistMask = Number.isInteger(source.checklistMask)
    ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, source.checklistMask))
    : 0;
  const timelineCycle = clampCycle(
    Number.isInteger(source.timelineCycle) ? source.timelineCycle : 1
  );
  const oralTempUnit = UNIT_IDS.includes(source.oralTempUnit)
    ? source.oralTempUnit
    : DEFAULT_ORAL_TEMP_UNIT;
  const lang = LANG_IDS.includes(source.lang) ? source.lang : DEFAULT_LANG;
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
    // v5 respiratory exposure inputs (custom branch only; presets carry their
    // own curated values).
    pairs.push(['cr', encodePercent(source.crowdDensity, LIMITS.crowdPct.fallback)]);
    pairs.push(['vt', encodePercent(source.ventilation, LIMITS.ventilationPct.fallback)]);
    pairs.push(['m', MASK_TIER_IDS.includes(source.maskTier) ? source.maskTier : DEFAULT_MASK_TIER]);
    pairs.push(['hu', formatNumber(clampToLimit(source.humidityPct, LIMITS.humidityPct))]);
  }
  pairs.push(['c', String(checklistMask)]);
  pairs.push(['y', String(timelineCycle)]);
  pairs.push(['l', source.largeText ? '1' : '0']);
  pairs.push(['h', THEME_IDS.includes(source.theme) ? source.theme : 'light']);
  // v5 view preferences (both branches).
  pairs.push(['u', oralTempUnit]);
  pairs.push(['lg', lang]);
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
// Accepts schema versions 1, 2, 3, 4, and 5. Version 5 carries the
// respiratory exposure keys (cr/vt/m/hu, custom branch) and the oral-temp
// unit (u) and language (lg) keys (both branches). Version 4 carries the
// timeline cycle key "y" and, on the custom branch, the cycle length key
// "cl". Version 3 carries "y" but no "cl". Version 2 payloads (no "y")
// decode with a default timeline cycle derived from cycleCount clamped to
// 1..12. Version 1 payloads (no "c" and no "y") decode with checklistMask 0
// and the same default cycle. Payloads before v5 decode the respiratory
// exposure inputs and view preferences with the neutral custom defaults.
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
    const vNum = Number(version);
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
    if (vNum >= 2) {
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

    // Timeline cycle: required in v3+, optional in v1/v2 (defaults derived
    // from cycleCount clamped to 1..12).
    let timelineCycle = 1;
    if (vNum >= 3) {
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

    // Cycle length: carried on the v4+ custom branch only (the preset branch
    // derives it from the curated preset). Forbidden before v4. Presence is
    // enforced by the per-branch key-count checks below.
    let cycleLength = 21;
    if (vNum >= 4) {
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

    // v5 view preferences: oral-temperature unit (u) and quick-reference
    // language (lg), carried on BOTH branches. Forbidden before v5.
    let oralTempUnit = DEFAULT_ORAL_TEMP_UNIT;
    let lang = DEFAULT_LANG;
    if (vNum >= 5) {
      const uRaw = map.get('u');
      if (!validEnum(uRaw, UNIT_IDS)) {
        return fail();
      }
      oralTempUnit = uRaw;
      const lgRaw = map.get('lg');
      if (!validEnum(lgRaw, LANG_IDS)) {
        return fail();
      }
      lang = lgRaw;
    } else if (map.has('u') || map.has('lg')) {
      // v1-v4 payloads must not carry the v5-only view preference keys.
      return fail();
    }

    if (preset) {
      // Preset branch: v5 carries { p, c, y, l, h, u, lg } (7); v4 and v3
      // carry { p, c, y, l, h } (5); v2 carries { p, c, l, h } (4); v1
      // carries { p, l, h } (3). Scenario values come from the curated preset
      // so the demo-data stamp is preserved on load.
      const expectedSize = vNum >= 5 ? 7 : vNum >= 3 ? 5 : vNum === 2 ? 4 : 3;
      if (map.size !== expectedSize) {
        return fail();
      }
      const t = preset.thermal;
      const n = preset.neutropenia || {};
      // Default timeline cycle for v1/v2 preset links: derive from the
      // preset's own cycleCount clamped to 1..12.
      if (vNum < 3) {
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
          crowdDensity: Number.isFinite(n.crowdDensity) ? n.crowdDensity : DEFAULT_CROWD_DENSITY,
          ventilation: Number.isFinite(n.ventilation) ? n.ventilation : DEFAULT_VENTILATION,
          maskTier: MASK_TIER_IDS.includes(n.maskTier) ? n.maskTier : DEFAULT_MASK_TIER,
          humidityPct: Number.isFinite(n.humidityPct) ? n.humidityPct : DEFAULT_HUMIDITY_PCT,
          checklistMask: c,
          timelineCycle,
          largeText: l === '1',
          theme: h,
          oralTempUnit,
          lang
        }
      };
    }

    // Custom branch respiratory exposure inputs: carried on v5 only.
    // Forbidden before v5 (enforced by the key-count check below).
    let crowdDensity = DEFAULT_CROWD_DENSITY;
    let ventilation = DEFAULT_VENTILATION;
    let maskTier = DEFAULT_MASK_TIER;
    let humidityPct = DEFAULT_HUMIDITY_PCT;
    if (vNum >= 5) {
      const cr = validNumber(map.get('cr'), LIMITS.crowdPct);
      const vt = validNumber(map.get('vt'), LIMITS.ventilationPct);
      const mRaw = map.get('m');
      const hu = validNumber(map.get('hu'), LIMITS.humidityPct);
      if (cr === null || vt === null || hu === null || !validEnum(mRaw, MASK_TIER_IDS)) {
        return fail();
      }
      crowdDensity = cr / 100;
      ventilation = vt / 100;
      maskTier = mRaw;
      humidityPct = hu;
    } else if (map.has('cr') || map.has('vt') || map.has('m') || map.has('hu')) {
      // v1-v4 payloads must not carry the v5-only respiratory exposure keys.
      return fail();
    }

    // Custom branch: v5 carries { p, r, t, w, d, n, e, k, cl, c, y, l, h,
    // cr, vt, m, hu, u, lg } (19); v4 carries 13; v3 carries 12; v2 carries
    // 11; v1 carries 10.
    const expectedSize = vNum >= 5 ? 19 : vNum === 4 ? 13 : vNum === 3 ? 12 : vNum === 2 ? 11 : 10;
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
    if (vNum < 3) {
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
        crowdDensity,
        ventilation,
        maskTier,
        humidityPct,
        checklistMask: c,
        timelineCycle,
        largeText: l === '1',
        theme: h,
        oralTempUnit,
        lang
      }
    };
  } catch (err) {
    return fail();
  }
}
