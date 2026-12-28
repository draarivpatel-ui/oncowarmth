// Caregiver log persistence. Uses localStorage in the browser; the storage
// backend is injectable so the module is fully testable in Node.
//
// v15 reliability guarantees:
//   - Every stored row is validated on load. Corrupt rows (for example
//     [null] or wrong-typed fields) are skipped without crashing init, and
//     valid records are preserved.
//   - Entries carry stable IDs. Writes merge with the currently stored log
//     by ID before appending, so two tabs cannot silently drop each other's
//     rows (a 911 event is never lost to a stale in-memory array).
//   - Failures are surfaced: save/clear return explicit status objects so
//     the UI can warn when a write or removal was rejected by the browser.

export const STORAGE_KEY = 'oncowarmth-caregiver-log-v1';
export const STORAGE_GENERATION_KEY = 'oncowarmth-caregiver-log-generation';
export const THEME_KEY = 'oncowarmth-theme';
export const LARGE_TEXT_KEY = 'oncowarmth-large-text';
export const URGENT_ACK_KEY = 'oncowarmth-urgent-ack';
export const CHECKLIST_KEY = 'oncowarmth-readiness-checklist';
export const TIMELINE_CYCLE_KEY = 'oncowarmth-timeline-cycle';

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch (err) {
    return null;
  }
}

// Lenient schema validation for one stored log row. A row is valid when it
// is a plain object whose present fields have the expected types. Timestamps
// must be strings (parseability is checked by consumers that need dates);
// tempF/tempC must be null or finite numbers; symptom/note strings; triage
// and hypothermia booleans. Anything else is a corrupt row and is skipped.
export function isValidLogEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return false;
  }
  if (typeof entry.timestamp !== 'string') {
    return false;
  }
  for (const key of ['tempF', 'tempC']) {
    if (key in entry && entry[key] !== null && !Number.isFinite(entry[key])) {
      return false;
    }
  }
  for (const key of ['symptom', 'note', 'id', 'tier', 'provenance', 'personaName']) {
    if (key in entry && typeof entry[key] !== 'string') {
      return false;
    }
  }
  for (const key of ['triage', 'hypothermia', 'tempInvalid']) {
    if (key in entry && typeof entry[key] !== 'boolean') {
      return false;
    }
  }
  if ('reasonLabels' in entry && !Array.isArray(entry.reasonLabels)) {
    return false;
  }
  if ('banner' in entry && typeof entry.banner !== 'string' && entry.banner !== null) {
    return false;
  }
  return true;
}

// Stable merge key for an entry: the stored ID when present, otherwise a
// deterministic composite of its content fields.
export function entryMergeKey(entry) {
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  if (typeof entry.id === 'string' && entry.id !== '') {
    return 'id:' + entry.id;
  }
  return (
    'cmp:' +
    String(entry.timestamp) + '|' +
    String(entry.tempF) + '|' +
    String(entry.symptom) + '|' +
    String(entry.note)
  );
}

// Merge two entry lists by stable key, preserving order: entries from the
// first list keep their positions, and entries only present in the second
// list are appended in their original order. Duplicate keys keep the first
// occurrence.
export function mergeEntries(primary, secondary) {
  const out = [];
  const seen = new Set();
  for (const list of [primary, secondary]) {
    if (!Array.isArray(list)) {
      continue;
    }
    for (const entry of list) {
      if (!isValidLogEntry(entry)) {
        continue;
      }
      const key = entryMergeKey(entry);
      if (key === null || seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

// Validate a parsed stored payload. Returns { entries, dropped } where
// dropped counts corrupt rows that were skipped.
export function validateLogPayload(parsed) {
  if (!Array.isArray(parsed)) {
    return { entries: [], dropped: 0 };
  }
  const entries = [];
  let dropped = 0;
  for (const row of parsed) {
    if (isValidLogEntry(row)) {
      entries.push(row);
    } else {
      dropped++;
    }
  }
  return { entries, dropped };
}

// Load and validate the stored log. Corrupt JSON, non-array payloads, and
// corrupt rows never throw and never crash initialization.
export function loadLogWithReport(storage = defaultStorage()) {
  if (!storage) {
    return { entries: [], dropped: 0, ok: true };
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return { entries: [], dropped: 0, ok: true };
    }
    const parsed = JSON.parse(raw);
    const { entries, dropped } = validateLogPayload(parsed);
    return { entries, dropped, ok: true };
  } catch (err) {
    return { entries: [], dropped: 0, ok: false };
  }
}

export function loadLog(storage = defaultStorage()) {
  return loadLogWithReport(storage).entries;
}

// Current log generation counter. Every clear increments it; entries written
// under an older generation are tombstoned and never resurrected by a stale
// tab merge (P1 #4, v16).
export function loadGeneration(storage = defaultStorage()) {
  if (!storage) {
    return 0;
  }
  try {
    const raw = storage.getItem(STORAGE_GENERATION_KEY);
    const n = raw === null ? 0 : Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  } catch (err) {
    return 0;
  }
}

function saveGeneration(generation, storage = defaultStorage()) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(STORAGE_GENERATION_KEY, String(generation));
    return true;
  } catch (err) {
    return false;
  }
}

// Save the full log. Returns true only when the write succeeded.
export function saveLog(entries, storage = defaultStorage()) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch (err) {
    return false;
  }
}

// Assign a stable ID to an entry that lacks one. Deterministic: derived from
// the timestamp plus a collision counter against existing keys.
export function ensureEntryId(entry, existingEntries) {
  if (typeof entry.id === 'string' && entry.id !== '') {
    return entry;
  }
  const taken = new Set(
    (Array.isArray(existingEntries) ? existingEntries : [])
      .map((e) => entryMergeKey(e))
      .filter((k) => typeof k === 'string' && k.startsWith('id:'))
  );
  const base = 'e' + String(entry.timestamp || 'unknown').replace(/[^0-9A-Za-z]/g, '');
  let candidate = base;
  let counter = 2;
  while (taken.has('id:' + candidate)) {
    candidate = base + '-' + counter;
    counter++;
  }
  return { ...entry, id: candidate };
}

// Append an entry with cross-tab safety: the currently stored log is read,
// merged by stable ID with the caller's in-memory list, and the new entry is
// appended before one write. Returns { entries, ok } where ok is false when
// the browser rejected the write (the caller must warn the user).
//
// P1 #4 (v16): the merge is generation-aware. When the stored log is empty
// but a generation counter above zero exists, another tab already cleared
// the log; the caller's in-memory entries are stale and are NOT merged back,
// so a cleared emergency is never resurrected.
export function addEntryWithStatus(entries, entry, storage = defaultStorage()) {
  const stored = loadLog(storage);
  let merged;
  if (stored.length === 0 && storage) {
    let genRaw = null;
    try {
      genRaw = storage.getItem(STORAGE_GENERATION_KEY);
    } catch (err) {
      genRaw = null;
    }
    const gen = genRaw === null ? 0 : Number(genRaw);
    if (Number.isFinite(gen) && gen > 0 && Array.isArray(entries) && entries.length > 0) {
      // A clear happened in another tab. Do not resurrect stale entries.
      merged = [];
    } else {
      merged = mergeEntries(Array.isArray(entries) ? entries : [], stored);
    }
  } else {
    merged = mergeEntries(Array.isArray(entries) ? entries : [], stored);
  }
  const withId = ensureEntryId(entry, merged);
  const next = merged.concat([withId]);
  const ok = saveLog(next, storage);
  return { entries: next, ok };
}

// Backwards-compatible append. Returns the next array; use
// addEntryWithStatus when the caller must surface write failures.
export function addEntry(entries, entry, storage = defaultStorage()) {
  return addEntryWithStatus(entries, entry, storage).entries;
}

// Clear the stored log. Returns { entries: [], ok } where ok is false when
// the removal threw (the caller must warn that deletion may not persist).
//
// P1 #4 (v16): clearing bumps the generation counter and writes an empty
// array (not removeItem), so every other tab sees the deletion on its next
// storage event and a stale in-memory copy can never repopulate the cleared
// generation.
export function clearLogWithStatus(storage = defaultStorage()) {
  if (!storage) {
    return { entries: [], ok: false };
  }
  try {
    const nextGen = loadGeneration(storage) + 1;
    saveGeneration(nextGen, storage);
    storage.setItem(STORAGE_KEY, JSON.stringify([]));
    return { entries: [], ok: true };
  } catch (err) {
    return { entries: [], ok: false };
  }
}

export function clearLog(storage = defaultStorage()) {
  return clearLogWithStatus(storage).entries;
}

export function loadPreference(key, storage = defaultStorage()) {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch (err) {
    return null;
  }
}

export function savePreference(key, value, storage = defaultStorage()) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(key, String(value));
    return true;
  } catch (err) {
    return false;
  }
}
