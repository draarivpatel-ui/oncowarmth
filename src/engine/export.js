// Export builders: printable one-page Oncology Clinic Handoff Summary,
// CSV symptom/timeline log, and a deterministic JSON report.
//
// Every export carries the educational boundary statement. OncoWarmth is not
// a medical device or diagnostic tool and never replaces an oncology care team.
//
// Contradiction prevention: exports compute loggedUrgent from the caregiver
// log, so a handoff can never say "No urgent red flags" while the log holds
// an urgent entry. Rows the app cannot read (Other symptom or any free-text
// note) export as "not assessed", never "none".

import { TRIAGE_BANNER, resolveActiveTriage, entryIsSafetyEvent, entryTier, classifyLogEntries, TIER_HYPOTHERMIA } from './neutropenia.js';
import { PIPELINE_NOTICE } from './ml-triage.js';

export const BOUNDARY_STATEMENT =
  'OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is not a medical device, not a diagnostic tool, and never replaces your oncology care team.';

export const BOUNDARY_SHORT =
  'Educational use only. Not a medical device or diagnostic tool. Never replaces your oncology care team.';

export const DEMO_DATA_STAMP = 'DEMO DATA, NOT A PATIENT';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Human-readable local time for printouts and summaries.
export function formatLocalTime(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return String(timestamp ?? '');
  }
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

// P1 F-3: print-fit compaction. A heavy shift (many checks, some with long
// notes) must still print on ONE page on US Letter and A4, so the print
// builders cap the log table to the most recent rows and truncate long notes,
// then show a truthful "+N earlier checks in CSV/JSON" indicator for omitted
// rows. Safety banners always reflect the FULL log via the shared resolver,
// and the most recent checks always print; only older rows are omitted, and
// the full set stays in the CSV/JSON exports. These helpers are shared by the
// Shift Handoff Card (handoff.js) and the Clinic Handoff Summary (here).
export const PRINT_MAX_LOG_ROWS = 8;
export const PRINT_MAX_NOTE_CHARS = 60;

// Truncate a free-text note for print with a visible ellipsis so a 140-char
// note cannot add several wrapped lines to a printed row. The app never reads
// notes, so truncation loses no assessed content.
export function truncatePrintNote(note) {
  const s = typeof note === 'string' ? note : '';
  if (s.length <= PRINT_MAX_NOTE_CHARS) {
    return s;
  }
  return s.slice(0, PRINT_MAX_NOTE_CHARS).replace(/\s+$/, '') + '...';
}

// Return the most recent maxRows entries (by timestamp clamped to now, so
// future-dated clock-skew rows count as now) plus the count of older entries
// omitted. The kept rows preserve their input order.
export function capPrintLogEntries(entries, now, maxRows = PRINT_MAX_LOG_ROWS) {
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (list.length <= maxRows) {
    return { shown: list, omittedCount: 0 };
  }
  const time = (e) => {
    const t = Date.parse(e && e.timestamp);
    return Number.isFinite(t) ? Math.min(t, now) : 0;
  };
  const sorted = list.slice().sort((a, b) => time(a) - time(b));
  const keep = new Set(sorted.slice(-maxRows));
  const shown = list.filter((e) => keep.has(e));
  return { shown, omittedCount: list.length - shown.length };
}

// Matches string cells whose first non-whitespace character is a spreadsheet
// formula trigger (=, +, -, @, or the full-width forms U+FF0B, U+FF0D, U+FF1D,
// U+FF20 that spreadsheet apps normalize before parsing) or a tab/CR/LF that
// spreadsheet apps strip before parsing. Numeric JavaScript values bypass this
// check entirely so genuine numbers (including negative deltas and
// temperatures) stay numeric.
const CSV_FORMULA_TRIGGER = /^\s*[=+\-@\t\r\n\uFF0B\uFF0D\uFF1D\uFF20]/;

function csvEscape(value) {
  if (typeof value === 'number') {
    return String(value);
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

export const CSV_HEADER = 'timestamp,oral_temp_f,symptom,note,triage_flag,note_assessment,provenance';

// Rows the app cannot read: the Other symptom or any non-empty free-text
// note. These export as "not assessed" so a handoff never implies the note
// content was reviewed.
export function entryHasUnreadNote(entry) {
  if (!entry) {
    return false;
  }
  if (entry.symptom === 'Other') {
    return true;
  }
  return typeof entry.note === 'string' && entry.note.trim() !== '';
}

// The structured triage flag, completely independent of any note content
// (P1 #10). Adding a note NEVER overwrites an urgent flag with
// "not assessed": urgency and note assessment are separate fields.
export function entryTriageFlag(entry) {
  if (!entry) {
    return 'none';
  }
  if (entry.triage) {
    return 'URGENT';
  }
  if (entry.hypothermia) {
    return 'HYPOTHERMIA';
  }
  return 'none';
}

// The note-assessment field, independent of the triage flag (P1 #10).
export function entryNoteAssessment(entry) {
  return entryHasUnreadNote(entry) ? 'not assessed' : 'none';
}

// Provenance tag separating demo preset examples from personal observations
// (P1 #6). Entries saved before v15 carry no tag and read "unknown".
export function entryProvenance(entry) {
  return entry && typeof entry.provenance === 'string' && entry.provenance !== ''
    ? entry.provenance
    : 'unknown';
}

export function entryAssessment(entry) {
  if (entryHasUnreadNote(entry)) {
    return 'not assessed';
  }
  // P1 #3 (v16): a hypothermia-guard entry is a safety event, not "none".
  if (entry && entry.triage) {
    return 'URGENT';
  }
  if (entry && entry.hypothermia) {
    return 'HYPOTHERMIA';
  }
  return 'none';
}

// Safety-event entries across the whole log (not just the last 24 hours),
// newest last. P1 #3 (v16): uses the safety-event classifier so a
// hypothermia-guard entry (below 95 F) counts as urgent in every export, not
// just the seven oncology triage flags. Used by every export so none can
// contradict the log.
export function loggedUrgentEntries(logEntries) {
  const list = Array.isArray(logEntries) ? logEntries : [];
  return list.filter((entry) => entryIsSafetyEvent(entry));
}

export function triageSummaryText(logEntries) {
  const urgent = loggedUrgentEntries(logEntries);
  if (urgent.length === 0) {
    return 'Triage summary: no urgent log entries.';
  }
  let latest = urgent[0];
  for (const entry of urgent) {
    if (Date.parse(entry.timestamp) > Date.parse(latest.timestamp)) {
      latest = entry;
    }
  }
  const tempText =
    latest.tempF === null || latest.tempF === undefined ? 'temperature not entered' : latest.tempF + ' F';
  // P1 #3 (v16): label the safety-event type explicitly so a hypothermia
  // entry never reads as a generic "urgent" row that contradicts the
  // HYPOTHERMIA flag on the same export.
  const kindLabel = entryTier(latest) === TIER_HYPOTHERMIA ? 'hypothermia urgent' : 'urgent';
  return (
    'Triage summary: ' +
    urgent.length +
    ' ' + kindLabel + ' log ' +
    (urgent.length === 1 ? 'entry' : 'entries') +
    '; most recent ' +
    formatLocalTime(latest.timestamp) +
    ', ' +
    tempText +
    ', ' +
    (latest.symptom || 'symptom not recorded') +
    '.'
  );
}

// CSV symptom/timeline log. Line 1 is the educational boundary statement,
// RFC-4180 quoted so its commas never split columns. Line 2 carries the
// triage summary so the CSV never contradicts the log. Urgency
// (triage_flag) and note assessment (note_assessment) are separate columns
// so a note can never erase a structured urgent flag.
export function buildCsv(entries, options = {}) {
  const list = entries || [];
  const lines = [csvEscape('# ' + BOUNDARY_STATEMENT)];
  if (options.demoData) {
    lines.push(csvEscape('# ' + DEMO_DATA_STAMP));
  }
  lines.push(csvEscape('# ' + triageSummaryText(list)));
  lines.push(CSV_HEADER);
  for (const entry of list) {
    lines.push(
      [
        entry.timestamp,
        entry.tempF,
        entry.symptom,
        entry.note,
        entryTriageFlag(entry),
        entryNoteAssessment(entry),
        entryProvenance(entry)
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n') + '\n';
}

// Deterministic canonical JSON: object keys sorted recursively, fixed indent.
// undefined coerces to null so an export never throws on a missing field.
export function canonicalJson(value) {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]));
  return '{' + parts.join(',') + '}';
}

// Deterministic JSON report. Same input state always produces the same
// string. `state.generatedAt` is supplied by the caller.
export function buildJsonReport(state) {
  const logEntries = state.logEntries || [];
  const loggedUrgent = loggedUrgentEntries(logEntries);
  // P1 #3 (v16): current urgency includes the hypothermia guard, not just
  // the seven oncology triage flags.
  const currentUrgent = Boolean(
    state.neutropenia &&
      state.neutropenia.redFlags &&
      (state.neutropenia.redFlags.urgent || state.neutropenia.redFlags.hypothermia)
  );
  const thermalInput = (state.thermalRisk && state.thermalRisk.input) || null;
  const report = {
    app: 'OncoWarmth',
    version: 2,
    generatedAt: state.generatedAt || null,
    boundary: BOUNDARY_STATEMENT,
    demoData: Boolean(state.demoData),
    demoDataStamp: state.demoData ? DEMO_DATA_STAMP : null,
    preset: state.preset
      ? {
          id: state.preset.id ?? null,
          name: state.preset.name ?? null,
          regimen: state.preset.regimen ?? null,
          demoData: Boolean(state.preset.demoData)
        }
      : null,
    thermalRisk: state.thermalRisk
      ? {
          score: state.thermalRisk.score,
          band: state.thermalRisk.band,
          windChillF: state.thermalRisk.windChillF,
          windChillC: state.thermalRisk.windChillC,
          input: thermalInput
            ? {
                tempF: thermalInput.tempF ?? null,
                windMph: thermalInput.windMph ?? null,
                cycleDay: thermalInput.cycleDay ?? null,
                cycleCount: thermalInput.cycleCount ?? null,
                exposureMinutes: thermalInput.exposureMinutes ?? null,
                regimen: thermalInput.regimen ?? null
              }
            : null,
          floor: state.thermalRisk.floor ?? null,
          components: state.thermalRisk.components,
          actions: state.thermalRisk.actions
        }
      : null,
    neutropenia: state.neutropenia
      ? {
          notice: state.neutropenia.notice,
          exposureIndex: state.neutropenia.exposureIndex,
          redFlags: state.neutropenia.redFlags
        }
      : null,
    mlDemo: state.mlDemo
      ? {
          notice: state.mlDemo.notice,
          trainSize: state.mlDemo.trainSize,
          testSize: state.mlDemo.testSize,
          metrics: state.mlDemo.metrics,
          baseline: state.mlDemo.baseline,
          baselines: state.mlDemo.baselines ?? null,
          calibration: state.mlDemo.calibration ?? null,
          confidence: state.mlDemo.confidence ?? null,
          pipelineNotice: state.mlDemo.pipelineNotice ?? null,
          trainingLimitsNotice: state.mlDemo.trainingLimitsNotice ?? null
        }
      : null,
    triageSummary: {
      currentUrgent,
      loggedUrgentCount: loggedUrgent.length,
      loggedUrgent: loggedUrgent.map((entry) => ({
        timestamp: entry.timestamp ?? null,
        tempF: entry.tempF ?? null,
        symptom: entry.symptom ?? null
      })),
      anyUrgent: currentUrgent || loggedUrgent.length > 0
    },
    caregiverLog: logEntries.map((entry) => ({
      timestamp: entry.timestamp ?? null,
      tempF: entry.tempF ?? null,
      symptom: entry.symptom ?? null,
      note: entry.note ?? null,
      triage: Boolean(entry.triage),
      hypothermia: Boolean(entry.hypothermia),
      triageFlag: entryTriageFlag(entry),
      noteAssessment: entryNoteAssessment(entry),
      provenance: entryProvenance(entry),
      assessment: entryAssessment(entry)
    }))
  };
  return JSON.stringify(JSON.parse(canonicalJson(report)), null, 2) + '\n';
}

// Printable one-page Oncology Clinic Handoff Summary (HTML string).
export function buildHandoffHtml(state) {
  const preset = state.preset || {};
  const thermal = state.thermalRisk || {};
  const redFlags = (state.neutropenia && state.neutropenia.redFlags) || {
    urgent: false,
    reasonLabels: [],
    tempAssessed: false,
    guidance: ''
  };
  const exposure = (state.neutropenia && state.neutropenia.exposureIndex) || {};
  const logEntries = state.logEntries || [];
  // Recalculate the active triage state at print time (P1 #9): active
  // (unacknowledged, inside 24h), acknowledged, and historical (>24h)
  // events are separated on every view, and the single shared resolver
  // decides the top instruction by severity first, then recency (P0-1).
  const now = Number.isFinite(state.now)
    ? state.now
    : Date.parse(state.generatedAt) || Date.now();
  const resolved = resolveActiveTriage(
    {
      current: redFlags && (redFlags.urgent || redFlags.hypothermia) ? redFlags : null,
      logEntries,
      acknowledgedAt: typeof state.acknowledgedAt === 'string' ? state.acknowledgedAt : null
    },
    now
  );
  const activeEvents = resolved.activeEntries;
  const acknowledgedEvents = resolved.acknowledgedEntries;
  const historicalEvents = resolved.historicalEntries;
  const tempAssessed = Boolean(redFlags.tempAssessed);

  const describeEntry = (entry) => {
    const tempText =
      entry.tempF === null || entry.tempF === undefined ? 'temperature not entered' : entry.tempF + ' F';
    return (
      '<li>' +
      escapeHtml(formatLocalTime(entry.timestamp)) +
      ' - ' +
      escapeHtml(tempText) +
      ' - ' +
      escapeHtml(entry.symptom || 'symptom not recorded') +
      (entryHasUnreadNote(entry) ? ' - note not read by this app' : '') +
      '</li>'
    );
  };

  // URGENT box at the very top whenever an ACTIVE safety event exists,
  // led by the single resolver's severity-first winner. The heading names
  // the winning source so the print never misattributes the banner (v15.1).
  let urgentBox = '';
  if (resolved.urgent) {
    const items = activeEvents.map(describeEntry).join('');
    const banner = resolved.banner || TRIAGE_BANNER;
    const heading =
      resolved.source === 'current'
        ? 'URGENT current red flags' +
          (activeEvents.length > 0
            ? ' (plus ' +
              activeEvents.length +
              ' active logged ' +
              (activeEvents.length === 1 ? 'entry' : 'entries') +
              ')'
            : '') +
          ':'
        : 'URGENT logged red flags (' + activeEvents.length + ' active):';
    urgentBox =
      '<div class="urgent"><p><strong>' +
      escapeHtml(heading) +
      '</strong> ' +
      escapeHtml(banner) +
      ' and share this handoff.</p>' +
      (resolved.source === 'current'
        ? '<p>Current inputs: ' + escapeHtml((resolved.reasons || []).join('; ')) + '. ' + escapeHtml(resolved.guidance || '') + '</p>'
        : '') +
      (items ? '<ul>' + items + '</ul>' : '') +
      '</div>';
  }

  // Acknowledged and historical events are listed for reference with explicit
  // labels, never as current call instructions (P1 #9).
  let statusBox = '';
  if (acknowledgedEvents.length > 0) {
    statusBox +=
      '<p><strong>Acknowledged (care team already contacted):</strong> ' +
      acknowledgedEvents.length +
      ' ' +
      (acknowledgedEvents.length === 1 ? 'entry' : 'entries') +
      '.</p><ul>' +
      acknowledgedEvents.map(describeEntry).join('') +
      '</ul>';
  }
  if (historicalEvents.length > 0) {
    statusBox +=
      '<p><strong>Historical urgent entries (older than 24 hours, no current call instruction):</strong> ' +
      historicalEvents.length +
      ' ' +
      (historicalEvents.length === 1 ? 'entry' : 'entries') +
      '.</p><ul>' +
      historicalEvents.map(describeEntry).join('') +
      '</ul>';
  }

  // P1 #5 (v16): provenance-aware demo stamp for the clinic print. When the
  // log holds personal observations alongside a demo scenario, a mixed-context
  // notice separates the two populations instead of a blanket demo stamp.
  const hasUserEntries = Boolean(state.hasUserEntries) ||
    logEntries.some((e) => e && e.provenance === 'user');
  let demoStamp = '';
  if (state.demoData && hasUserEntries) {
    demoStamp =
      '<p class="urgent"><strong>MIXED CONTEXT: scenario settings are demo preset data. Log entries marked "your entry" are personal observations, not demo data.</strong></p>';
  } else if (state.demoData) {
    demoStamp = '<p class="urgent"><strong>' + escapeHtml(DEMO_DATA_STAMP) + '</strong></p>';
  }

  // P1 F-3: in compact print mode, cap the log table to the most recent rows
  // and truncate long notes so a heavy shift still fits one page, tracking the
  // omitted count for a truthful indicator. The full log stays in CSV/JSON.
  const compact = Boolean(state.printCompact);
  let logRowsSource = logEntries;
  let logOmittedCount = 0;
  if (compact) {
    const capped = capPrintLogEntries(logEntries, now);
    logRowsSource = capped.shown;
    logOmittedCount = capped.omittedCount;
  }
  const logRows = logRowsSource
    .map((entry) => {
      // P1 #5 (v16): per-entry origin label in the clinic print.
      const prov = entryProvenance(entry);
      const originText =
        prov === 'demo' ? 'demo preset example' : prov === 'user' ? 'your entry' : 'entry';
      return (
        '<tr><td>' +
        escapeHtml(formatLocalTime(entry.timestamp)) +
        '</td><td>' +
        escapeHtml(entry.tempF ?? 'not entered') +
        '</td><td>' +
        escapeHtml(entry.symptom) +
        '</td><td>' +
        escapeHtml(compact ? truncatePrintNote(entry.note) : entry.note) +
        '</td><td>' +
        escapeHtml(entryTriageFlag(entry)) +
        '</td><td>' +
        escapeHtml(entryNoteAssessment(entry)) +
        '</td><td>' +
        escapeHtml(originText) +
        '</td></tr>'
      );
    })
    .join('');
  const logOmittedIndicator =
    logOmittedCount > 0
      ? '<p><strong>+ ' +
        logOmittedCount +
        ' earlier ' +
        (logOmittedCount === 1 ? 'check' : 'checks') +
        ' in the CSV/JSON export</strong></p>'
      : '';

  const components = thermal.components || {};
  const componentRows = Object.keys(components)
    .map(
      (key) =>
        '<tr><td>' +
        escapeHtml(key) +
        '</td><td>' +
        escapeHtml(components[key].points) +
        ' / ' +
        escapeHtml(components[key].max) +
        '</td></tr>'
    )
    .join('');

  const actionItems = (thermal.actions || []).map((a) => '<li>' + escapeHtml(a) + '</li>').join('');

  let redFlagParagraph;
  if (resolved.urgent && resolved.source === 'current') {
    redFlagParagraph =
      '<p class="urgent">' +
      escapeHtml(resolved.banner || TRIAGE_BANNER) +
      '<br>Reasons: ' +
      escapeHtml((resolved.reasons || []).join('; ')) +
      '<br>' +
      escapeHtml(resolved.guidance || '') +
      '</p>';
  } else if (resolved.urgent) {
    redFlagParagraph =
      '<p><strong>Urgent log entries exist.</strong> See the urgent box at the top of this handoff. ' +
      escapeHtml(resolved.guidance || redFlags.guidance || '') +
      '</p>';
  } else if (!tempAssessed) {
    redFlagParagraph = '<p>' + escapeHtml(redFlags.guidance || '') + '</p>';
  } else {
    redFlagParagraph = '<p>No urgent red flags from the entered values or the caregiver log.</p>';
    if (acknowledgedEvents.length > 0 || historicalEvents.length > 0) {
      redFlagParagraph +=
        '<p>For reference only: ' +
        acknowledgedEvents.length +
        ' acknowledged and ' +
        historicalEvents.length +
        ' historical urgent ' +
        (acknowledgedEvents.length + historicalEvents.length === 1 ? 'entry is' : 'entries are') +
        ' listed below. They carry no current call instruction.</p>';
    }
  }

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>OncoWarmth Clinic Handoff Summary</title>',
    '<style>',
    'body{font-family:Georgia,serif;color:#3a2e28;max-width:720px;margin:24px auto;padding:0 16px;line-height:1.5;}',
    'h1{font-size:22px;} h2{font-size:16px;margin-top:20px;border-bottom:1px solid #d8c7b8;padding-bottom:4px;}',
    'table{border-collapse:collapse;width:100%;font-size:13px;} td,th{border:1px solid #d8c7b8;padding:4px 8px;text-align:left;}',
    '.boundary{border:2px solid #9c4423;background:#fdf1e7;padding:10px 14px;font-size:13px;}',
    '.urgent{border:2px solid #b3261e;background:#fdeceb;padding:10px 14px;font-weight:bold;}',
    '@media print{body{margin:0;}}',
    '</style>',
    '</head>',
    '<body>',
    '<h1>OncoWarmth Oncology Clinic Handoff Summary</h1>',
    urgentBox,
    statusBox,
    demoStamp,
    '<p class="boundary"><strong>Educational boundary:</strong> ' + escapeHtml(BOUNDARY_STATEMENT) + '</p>',
    '<h2>Scenario</h2>',
    '<p><strong>Persona:</strong> ' + escapeHtml(preset.name || 'Custom') + '<br>',
    '<strong>Regimen:</strong> ' + escapeHtml(preset.regimen || 'Not specified') + '<br>',
    '<strong>Generated:</strong> ' + escapeHtml(formatLocalTime(state.generatedAt)) + '</p>',
    '<h2>Thermal Trigger Risk Index</h2>',
    '<p><strong>Score:</strong> ' + escapeHtml(thermal.score) + ' / 100 (' + escapeHtml(thermal.band) + ')<br>',
    '<strong>Air temperature:</strong> ' + escapeHtml(thermal.input ? thermal.input.tempF : '') + ' F<br>',
    '<strong>Wind chill:</strong> ' + escapeHtml(thermal.windChillF) + ' F (' + escapeHtml(thermal.windChillC) + ' C)<br>',
    '<strong>Cycle day:</strong> ' + escapeHtml(thermal.input ? thermal.input.cycleDay : '') +
    ', <strong>Current cycle number:</strong> ' + escapeHtml(thermal.input ? thermal.input.cycleCount : '') + '<br>',
    '<strong>Regimen:</strong> ' + escapeHtml(thermal.input ? thermal.input.regimen : '') + '</p>',
    thermal.floor && thermal.floor.applied
      ? '<p><strong>Floor applied:</strong> ' + escapeHtml(thermal.floor.reason) + '</p>'
      : '',
    '<table><tr><th>Component</th><th>Points</th></tr>' + componentRows + '</table>',
    '<h2>Winter Protection Actions</h2>',
    '<ul>' + actionItems + '</ul>',
    '<h2>Neutropenia and Exposure</h2>',
    '<p><strong>Winter respiratory exposure index:</strong> ' + escapeHtml(exposure.index) + ' / 100<br>',
    '<strong>ANC timeline:</strong> illustrative textbook trajectory only, not a lab measurement.</p>',
    redFlagParagraph,
    '<h2>Caregiver Symptom and Oral Temperature Log</h2>',
    '<p>' + escapeHtml(triageSummaryText(logEntries)) + '</p>',
    '<table><tr><th>Time</th><th>Temp F</th><th>Symptom</th><th>Note</th><th>Triage flag</th><th>Note assessment</th><th>Origin</th></tr>' +
      logRows +
      '</table>',
    logOmittedIndicator,
    '<h2>Machine Learning Demo Note</h2>',
    '<p>' +
    escapeHtml(
      'The symptom-escalation model in this app is a synthetic educational demonstration trained on-device on seeded fake data. It is not trained on real patients and must not be used for clinical decisions.'
    ) +
    '</p>',
    '<p>' + escapeHtml(PIPELINE_NOTICE) + '</p>',
    '<p class="boundary">' + escapeHtml(BOUNDARY_SHORT) + '</p>',
    '</body>',
    '</html>'
  ].join('\n');
}
