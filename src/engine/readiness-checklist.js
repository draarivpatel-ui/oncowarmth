// Home Cold-Safety Readiness Checklist engine.
//
// A compact, practical, non-diagnostic prevention checklist covering the four
// real cold-neuropathy hazard zones for oxaliplatin patients: Kitchen/Fridge,
// Morning Commute/Car, Bathroom/Handwashing, and Evening Sleep/Warming. Each
// zone carries two yes/no readiness items (8 total, one byte of bitmask).
//
// The engine is a pure function module: same inputs always produce the same
// outputs. It computes an instant readiness badge (for example "6/8 ready")
// and highlights the top unaddressed cold-contact swaps tailored to today's
// active temperature and regimen context. It never prescribes medical action;
// every string stays educational and defers to the oncology care team.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { normalizeRegimen, OXALIPLATIN_ACUTE_MAX_DAY, windChillF } from './thermal-risk.js';

export const CHECKLIST_ITEM_COUNT = 8;
export const CHECKLIST_MAX_MASK = 255;

// The four hazard zones, each with two readiness items. The `bit` field is
// the position in the readiness bitmask (0 to 7). The `hazards` field lists
// which contact-exposure flags from the planner form this item addresses,
// used to prioritize unaddressed swaps. The `coldWeather` flag marks items
// that matter more when the wind chill is low. The `oxaliplatinAcute` flag
// marks items that matter most during the oxaliplatin days 1 to 5 window.
export const CHECKLIST_ZONES = [
  {
    id: 'kitchen',
    label: 'Kitchen and Fridge',
    items: [
      {
        id: 'kitchen_drinks',
        bit: 0,
        label: 'Warm or room-temperature drinks within reach instead of iced or refrigerated ones',
        hazards: ['icedDrink'],
        oxaliplatinAcute: true
      },
      {
        id: 'kitchen_food',
        bit: 1,
        label: 'Perishable food kept refrigerated until preparation, with insulated gloves or a cloth barrier for brief cold handling (ask your care team about safe food preparation)',
        hazards: ['refrigeratedItem'],
        oxaliplatinAcute: true
      }
    ]
  },
  {
    id: 'commute',
    label: 'Morning Commute and Car',
    items: [
      {
        id: 'commute_gloves',
        bit: 2,
        label: 'Insulated gloves ready for the steering wheel, door handles, and cart handles',
        hazards: ['bareMetal'],
        oxaliplatinAcute: true
      },
      {
        id: 'commute_prewarm',
        bit: 3,
        label: 'Car cabin pre-warmed before departure on cold mornings',
        hazards: ['coldAirInhalation'],
        coldWeather: true
      }
    ]
  },
  {
    id: 'bathroom',
    label: 'Bathroom and Handwashing',
    items: [
      {
        id: 'bathroom_warmwater',
        bit: 4,
        label: 'Warm water available for handwashing instead of icy cold tap water',
        hazards: [],
        oxaliplatinAcute: true
      },
      {
        id: 'bathroom_towel',
        bit: 5,
        label: 'Warm towel or cloth barrier within reach for metal fixtures and handles',
        hazards: ['bareMetal']
      }
    ]
  },
  {
    id: 'sleep',
    label: 'Evening Sleep and Warming',
    items: [
      {
        id: 'sleep_blanket',
        bit: 6,
        label: 'Warm blanket and extra layers within reach for the evening',
        hazards: [],
        coldWeather: true
      },
      {
        id: 'sleep_warmers',
        bit: 7,
        label: 'Hand and foot warmers accessible for cold evenings',
        hazards: [],
        coldWeather: true
      }
    ]
  }
];

// Flat list of all items in bitmask order for quick lookup.
export const CHECKLIST_ITEMS = CHECKLIST_ZONES.flatMap((zone) =>
  zone.items.map((item) => ({ ...item, zoneId: zone.id, zoneLabel: zone.label }))
);

export const CHECKLIST_NOTICE =
  'A non-diagnostic home cold-safety planning aid. It does not prescribe medical action. Always follow your oncology care team\'s guidance.';

// ---------- Bitmask codec ----------

// Convert a { itemId: boolean } map into an 8-bit mask. Unknown keys are
// ignored; missing keys read as false.
export function checklistToBitmask(state) {
  let mask = 0;
  for (const item of CHECKLIST_ITEMS) {
    if (state && state[item.id]) {
      mask |= 1 << item.bit;
    }
  }
  return mask;
}

// Convert an 8-bit mask into a { itemId: boolean } map covering every item.
export function bitmaskToChecklist(mask) {
  const safe = Number.isInteger(mask) ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, mask)) : 0;
  const state = {};
  for (const item of CHECKLIST_ITEMS) {
    state[item.id] = (safe & (1 << item.bit)) !== 0;
  }
  return state;
}

// ---------- Readiness score ----------

// Count checked items from a bitmask.
export function readinessCount(mask) {
  const safe = Number.isInteger(mask) ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, mask)) : 0;
  let count = 0;
  for (const item of CHECKLIST_ITEMS) {
    if (safe & (1 << item.bit)) {
      count++;
    }
  }
  return count;
}

// Instant readiness badge text, for example "6/8 ready".
export function readinessBadge(mask) {
  return readinessCount(mask) + '/' + CHECKLIST_ITEM_COUNT + ' ready';
}

// ---------- Top unaddressed swaps ----------

// Compute a relevance score for an unaddressed item given the current
// scenario context. Higher scores surface first in the "top swaps" list.
// context: { tempF, windMph, regimen, cycleDay, contacts }
function itemRelevance(item, context) {
  const ctx = context || {};
  const regimen = normalizeRegimen(ctx.regimen);
  const cycleDay = Number.isFinite(ctx.cycleDay) ? ctx.cycleDay : 1;
  const tempF = Number.isFinite(ctx.tempF) ? ctx.tempF : 40;
  const windMph = Number.isFinite(ctx.windMph) ? ctx.windMph : 5;
  const contacts = ctx.contacts || {};
  const wcF = windChillF(tempF, windMph);
  const oxaliplatinAcute =
    regimen === 'oxaliplatin' && cycleDay >= 1 && cycleDay <= OXALIPLATIN_ACUTE_MAX_DAY;

  let score = 0;

  // Base relevance: every unaddressed item is worth surfacing.
  score += 1;

  // Items matching an active contact exposure jump the queue.
  for (const hazard of item.hazards || []) {
    if (contacts[hazard]) {
      score += 4;
    }
  }

  // Oxaliplatin acute window (days 1 to 5) raises kitchen, glove, and
  // warm-water items to the top.
  if (item.oxaliplatinAcute && oxaliplatinAcute) {
    score += 3;
  }

  // Cold-weather items surface when the wind chill is at or below 35 F.
  if (item.coldWeather && wcF <= 35) {
    score += 3;
  }

  return score;
}

// Return the top unaddressed cold-contact swaps tailored to the current
// context. Returns at most `limit` items, sorted by descending relevance
// then by bitmask order for determinism.
// mask: the current readiness bitmask
// context: { tempF, windMph, regimen, cycleDay, contacts }
// limit: maximum number of swaps to return (default 3)
export function topUnaddressedSwaps(mask, context, limit = 3) {
  const safe = Number.isInteger(mask) ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, mask)) : 0;
  const unaddressed = CHECKLIST_ITEMS.filter((item) => (safe & (1 << item.bit)) === 0);
  const scored = unaddressed.map((item) => ({
    item,
    relevance: itemRelevance(item, context)
  }));
  scored.sort((a, b) => b.relevance - a.relevance || a.item.bit - b.item.bit);
  return scored.slice(0, Math.max(0, limit)).map((entry) => ({
    id: entry.item.id,
    label: entry.item.label,
    zoneId: entry.item.zoneId,
    zoneLabel: entry.item.zoneLabel,
    relevance: entry.relevance
  }));
}

// ---------- Full readiness model ----------

// Compile the full readiness picture from a bitmask and scenario context.
// Pure function: same inputs always produce the same output.
export function buildReadinessModel(mask, context) {
  const safe = Number.isInteger(mask) ? Math.min(CHECKLIST_MAX_MASK, Math.max(0, mask)) : 0;
  const checked = readinessCount(safe);
  const state = bitmaskToChecklist(safe);
  const swaps = topUnaddressedSwaps(safe, context, 3);

  const zones = CHECKLIST_ZONES.map((zone) => ({
    id: zone.id,
    label: zone.label,
    items: zone.items.map((item) => ({
      id: item.id,
      bit: item.bit,
      label: item.label,
      checked: Boolean(state[item.id])
    })),
    checkedCount: zone.items.filter((item) => state[item.id]).length,
    totalCount: zone.items.length
  }));

  return {
    mask: safe,
    checked,
    total: CHECKLIST_ITEM_COUNT,
    badge: readinessBadge(safe),
    allReady: checked === CHECKLIST_ITEM_COUNT,
    noneReady: checked === 0,
    zones,
    topSwaps: swaps,
    hasUnaddressed: swaps.length > 0,
    notice: CHECKLIST_NOTICE
  };
}
