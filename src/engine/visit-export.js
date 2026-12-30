// Field-limited Visit Summary export: one-click CSV and JSON builders that
// compile the caregiver log into a minimal visit summary for oncology
// appointments.
//
// STRICT field allowlist. The export contains ONLY:
//   - timestamp          (ISO string of the log entry)
//   - tempF              (oral temperature in Fahrenheit, or null)
//   - symptoms           (the structured symptom dropdown value)
//   - coldExposureFlag   (boolean derived from cold-related symptoms)
//   - regimen            (current session regimen id)
//   - cycleDay           (current session cycle day)
//   - checklistReadyCount (home cold-safety readiness count, 0 to 8)
//
// The export NEVER contains: patient name, caregiver name, free-text notes,
// the "Other" symptom free-text, dates of birth, addresses, phone numbers,
// ML scores, or any other direct identifiers. Free-text notes are dropped
// entirely rather than redacted, so no note content can leak through any
// field.
//
// P1 #7 (v16) disclosure accuracy: this export still contains timestamps and
// health observations (temperatures, symptoms, treatment context). Those can
// be sensitive even without names. The file says so explicitly instead of
// claiming categorical anonymity, and tells the caregiver to review it
// before sharing.
//
// CSV formula-injection neutralization (OWASP): any string cell whose first
// non-whitespace character is a spreadsheet formula trigger (=, +, -, @) or
// a tab/CR/LF that spreadsheet apps strip before parsing is prefixed with an
// apostrophe. Numeric JavaScript values bypass this check so genuine numbers
// (including negative temperatures) stay numeric.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import {
  BOUNDARY_SHORT,
  DEMO_DATA_STAMP,
  canonicalJson
} from './export.js';
import { isColdExposureSymptom } from './trend-sparkline.js';
import { readinessCount } from './readiness-checklist.js';
import { normalizeRegimen } from './thermal-risk.js';

export const VISIT_SUMMARY_CSV_HEADER =
  'timestamp,temp_f,symptoms,cold_exposure_flag';

// Matches string cells whose first non-whitespace character is a spreadsheet
// formula trigger (=, +, -, @) or a tab/CR/LF that spreadsheet apps strip
// before parsing. Numeric JavaScript values bypass this check entirely.
// LF is included in the trigger class (P2 fix): a leading line feed followed
// by ordinary text still earns the apostrophe prefix.
// The full-width forms U+FF0B, U+FF0D, U+FF1D, and U+FF20 are included
// (P1, v19.5): spreadsheet apps normalize them to ASCII before parsing, so
// they must earn the apostrophe prefix too.
const CSV_FORMULA_TRIGGER = /^[\t\r\n ]*[=+\-@\t\r\n\uFF0B\uFF0D\uFF1D\uFF20]/;

// OWASP CSV formula-injection neutralization. Numbers pass through untouched
// so genuine numeric values (including negative temperatures) stay numeric.
// Strings starting with a formula trigger get an apostrophe prefix.
export function neutralizeCsvCell(value) {
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  let s = String(value ?? '');
  if (CSV_FORMULA_TRIGGER.test(s)) {
    s = "'" + s;
  }
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// Compile the field-limited visit summary model from log entries and session
// context. Pure function: same input always produces the same output.
// config: {
//   logEntries: [...],      caregiver log entries
//   regimen: string,        current session regimen id
//   cycleDay: number,       current session cycle day
//   checklistMask: number,  readiness checklist bitmask (0 to 255)
//   demoData: boolean,      whether preset demo data is active
//   generatedAt: string     ISO timestamp supplied by the caller
// }
export function buildVisitSummaryModel(config = {}) {
  const list = Array.isArray(config.logEntries) ? config.logEntries : [];
  const regimen = normalizeRegimen(config.regimen);
  const cycleDay = Number.isFinite(config.cycleDay) ? Math.round(config.cycleDay) : 1;
  const checklistMask = Number.isInteger(config.checklistMask)
    ? Math.min(255, Math.max(0, config.checklistMask))
    : 0;
  const demoData = Boolean(config.demoData);
  const generatedAt = typeof config.generatedAt === 'string' ? config.generatedAt : null;

  // Per-entry rows carry ONLY the four allowlisted fields. The free-text
  // note field is dropped entirely: it is never read, never copied, never
  // referenced. The "Other" symptom exports as the literal string "Other"
  // (a structured dropdown value, not free text). Every string cell still
  // passes through OWASP formula-injection neutralization at CSV build time.
  const entries = list.map((entry) => {
    const e = entry && typeof entry === 'object' ? entry : {};
    const symptom = typeof e.symptom === 'string' ? e.symptom : 'None';
    return {
      timestamp: typeof e.timestamp === 'string' ? e.timestamp : null,
      tempF: Number.isFinite(e.tempF) ? e.tempF : null,
      symptoms: symptom,
      coldExposureFlag: isColdExposureSymptom(symptom)
    };
  });

  return {
    app: 'OncoWarmth',
    reportType: 'field-limited-visit-summary',
    schemaVersion: 1,
    generatedAt,
    boundary: BOUNDARY_SHORT,
    sharingWarning:
      'This export contains timestamps and health observations (temperatures, symptoms, treatment context) but no names or free-text notes. Those details can still be sensitive. Review the file before sharing and share it only with your care team.',
    demoData,
    demoDataStamp: demoData ? DEMO_DATA_STAMP : null,
    regimen,
    cycleDay,
    checklistReadyCount: readinessCount(checklistMask),
    checklistTotalCount: 8,
    entryCount: entries.length,
    entries
  };
}

// Build the field-limited visit summary as CSV. Session-level fields
// (regimen, cycleDay, checklistReadyCount) appear as RFC-4180-quoted comment
// lines at the top, followed by the header row and one row per log entry
// carrying only timestamp, tempF, symptoms, and coldExposureFlag. Every
// string cell passes through OWASP formula-injection neutralization.
// P1 #7 (v16): the comment line states the actual field exclusions and a
// sharing warning instead of claiming categorical anonymity.
export function buildVisitSummaryCsv(config = {}) {
  const model = buildVisitSummaryModel(config);
  const lines = [];

  // Boundary comment (RFC-4180 quoted so commas never split columns).
  lines.push(neutralizeCsvCell('# ' + model.boundary));
  if (model.demoData) {
    lines.push(neutralizeCsvCell('# ' + DEMO_DATA_STAMP));
  }
  // Session context as quoted comment lines: regimen, cycle day, readiness.
  lines.push(neutralizeCsvCell('# regimen: ' + model.regimen));
  lines.push(neutralizeCsvCell('# cycle_day: ' + model.cycleDay));
  lines.push(
    neutralizeCsvCell(
      '# checklist_ready: ' + model.checklistReadyCount + ' of ' + model.checklistTotalCount
    )
  );
  lines.push(
    neutralizeCsvCell(
      '# field-limited export: no names, no free-text notes, no direct identifiers. Contains timestamps and health observations; review before sharing and share only with your care team.'
    )
  );

  lines.push(VISIT_SUMMARY_CSV_HEADER);
  for (const entry of model.entries) {
    lines.push(
      [
        neutralizeCsvCell(entry.timestamp),
        neutralizeCsvCell(entry.tempF),
        neutralizeCsvCell(entry.symptoms),
        neutralizeCsvCell(entry.coldExposureFlag)
      ].join(',')
    );
  }
  return lines.join('\n') + '\n';
}

// Build the field-limited visit summary as deterministic canonical JSON.
// Keys are sorted recursively; undefined coerces to null. Same input always
// produces the same string.
export function buildVisitSummaryJson(config = {}) {
  const model = buildVisitSummaryModel(config);
  return JSON.stringify(JSON.parse(canonicalJson(model)), null, 2) + '\n';
}
