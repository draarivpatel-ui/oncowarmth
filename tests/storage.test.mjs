import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  THEME_KEY,
  LARGE_TEXT_KEY,
  URGENT_ACK_KEY,
  CHECKLIST_KEY,
  loadLog,
  saveLog,
  addEntry,
  clearLog,
  loadPreference,
  savePreference
} from '../src/storage.js';

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
    _data: data
  };
}

test('storage key names are namespaced', () => {
  assert.equal(STORAGE_KEY, 'oncowarmth-caregiver-log-v1');
  assert.equal(THEME_KEY, 'oncowarmth-theme');
  assert.equal(LARGE_TEXT_KEY, 'oncowarmth-large-text');
  assert.equal(URGENT_ACK_KEY, 'oncowarmth-urgent-ack');
  assert.equal(CHECKLIST_KEY, 'oncowarmth-readiness-checklist');
});

test('loadLog returns an empty array when nothing is stored', () => {
  assert.deepEqual(loadLog(fakeStorage()), []);
});

test('loadLog returns an empty array when storage is unavailable', () => {
  assert.deepEqual(loadLog(null), []);
});

test('saveLog and loadLog round trip entries', () => {
  const storage = fakeStorage();
  const entries = [{ timestamp: 't1', tempF: 98.6, symptom: 'None', note: '', triage: false }];
  assert.equal(saveLog(entries, storage), true);
  assert.deepEqual(loadLog(storage), entries);
});

test('loadLog tolerates corrupt JSON', () => {
  const storage = fakeStorage({ [STORAGE_KEY]: '{not valid json' });
  assert.deepEqual(loadLog(storage), []);
});

test('loadLog tolerates non-array JSON', () => {
  const storage = fakeStorage({ [STORAGE_KEY]: '{"a":1}' });
  assert.deepEqual(loadLog(storage), []);
});

test('addEntry appends and persists', () => {
  const storage = fakeStorage();
  const first = addEntry([], { timestamp: 't1', tempF: 98.6 }, storage);
  const second = addEntry(first, { timestamp: 't2', tempF: 99.1 }, storage);
  assert.equal(second.length, 2);
  assert.deepEqual(loadLog(storage), second);
});

test('addEntry does not mutate the original array', () => {
  const storage = fakeStorage();
  const original = [{ timestamp: 't1' }];
  addEntry(original, { timestamp: 't2' }, storage);
  assert.equal(original.length, 1);
});

test('clearLog removes the stored log and returns an empty array', () => {
  const storage = fakeStorage();
  saveLog([{ timestamp: 't1' }], storage);
  const result = clearLog(storage);
  assert.deepEqual(result, []);
  assert.deepEqual(loadLog(storage), []);
});

test('clearLog is safe with no storage', () => {
  assert.deepEqual(clearLog(null), []);
});

test('saveLog returns false when storage throws', () => {
  const broken = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {}
  };
  assert.equal(saveLog([], broken), false);
});

test('loadLog returns empty when storage throws', () => {
  const broken = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {},
    removeItem: () => {}
  };
  assert.deepEqual(loadLog(broken), []);
});

test('preference round trip', () => {
  const storage = fakeStorage();
  assert.equal(savePreference(THEME_KEY, 'dark', storage), true);
  assert.equal(loadPreference(THEME_KEY, storage), 'dark');
});

test('loadPreference returns null when missing', () => {
  assert.equal(loadPreference(THEME_KEY, fakeStorage()), null);
  assert.equal(loadPreference(THEME_KEY, null), null);
});

test('savePreference stringifies values', () => {
  const storage = fakeStorage();
  savePreference(LARGE_TEXT_KEY, 'on', storage);
  assert.equal(storage._data[LARGE_TEXT_KEY], 'on');
});

test('log order is preserved across save and load', () => {
  const storage = fakeStorage();
  const entries = [3, 1, 2].map((n) => ({ timestamp: 't' + n, tempF: 98 + n / 10 }));
  saveLog(entries, storage);
  assert.deepEqual(loadLog(storage).map((e) => e.timestamp), ['t3', 't1', 't2']);
});
