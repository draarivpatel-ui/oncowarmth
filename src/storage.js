// Caregiver log persistence. Uses localStorage in the browser; the storage
// backend is injectable so the module is fully testable in Node.

export const STORAGE_KEY = 'oncowarmth-caregiver-log-v1';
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

export function loadLog(storage = defaultStorage()) {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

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

export function addEntry(entries, entry, storage = defaultStorage()) {
  const next = entries.concat([entry]);
  saveLog(next, storage);
  return next;
}

export function clearLog(storage = defaultStorage()) {
  if (!storage) {
    return [];
  }
  try {
    storage.removeItem(STORAGE_KEY);
  } catch (err) {
    // Ignore storage errors; the in-memory log is still cleared by the caller.
  }
  return [];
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
