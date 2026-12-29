// Shift Handoff Card builder: compiles live session state into a structured,
// scan-friendly caregiver and ER handoff summary for the live preview panel,
// the one-page print sheet, and the safe text export.
//
// Every clinical-safety invariant holds by construction:
//   - A blank or unassessed temperature reads "No temperature recorded",
//     never an invented 98.6 F.
//   - The top safety banner mirrors the active 911 / Oncology Line / Monitor
//     tier and never hides an unacknowledged 24-hour urgent log event.
//   - Oxaliplatin cycle days 1 to 5 carry the cold-avoidance callout with
//     cold-drink, cold-food, and bare-metal guidance.
//   - The ML numeric score is never shown when urgent or unassessed, and
//     displayed probabilities cap at "over 99 percent".
//   - Zero personal data is prefilled; clinic phone, pharmacist, and shift
//     note lines stay blank for handwriting.
//   - The educational planning disclaimer prints at the footer.
//   - All user-supplied strings are HTML-escaped; the text export is pure
//     textContent-safe with no markup.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import {
  BOUNDARY_SHORT,
  DEMO_DATA_STAMP,
  escapeHtml,
  formatLocalTime,
  entryHasUnreadNote,
  entryAssessment,
  entryTriageFlag,
  entryNoteAssessment,
  entryProvenance,
  loggedUrgentEntries,
  capPrintLogEntries,
  truncatePrintNote
} from './export.js';
import {
  TRIAGE_BANNER,
  GUIDANCE_TEMP_MISSING,
  GUIDANCE_TEMP_INVALID,
  GUIDANCE_NO_FLAGS,
  FEVER_THRESHOLD_F,
  FEVER_THRESHOLD_C,
  URGENT_WINDOW_MS,
  TIER_NONE,
  TIER_HYPOTHERMIA,
  TIER_911,
  evaluationTier,
  tierBanner,
  tierGuidance,
  resolveActiveTriage,
  classifyLogEntries
} from './neutropenia.js';
import { regimenLabel, OXALIPLATIN_ACUTE_MAX_DAY, fahrenheitToCelsius, round1, clampCycleDay, clampCycleCount } from './thermal-risk.js';
import { formatProbability, ML_HIDDEN_NOTICE, ML_TEMP_MISSING_NOTICE, ML_TEMP_INVALID_NOTICE, ML_HYPOTHERMIA_NOTICE, ML_CONTEXT_NOTICE } from './ml-triage.js';
import { buildReadinessModel, CHECKLIST_NOTICE } from './readiness-checklist.js';
import { buildCycleTimelineModel, TIMELINE_NOTICE } from './cycle-timeline.js';

export const HANDOFF_TITLE = 'OncoWarmth Shift Handoff Card';

export const HANDOFF_QUESTIONS = [
  'Has the care team been notified of the most recent temperature and symptoms?',
  'Is the current cycle day inside the expected ANC nadir window?',
  'Are there any new or worsening symptoms since the last shift?',
  'Does the patient need help with cold-avoidance during the oxaliplatin window?',
  'What is the plan if the temperature reaches 100.4 F (38.0 C) or higher?'
];

export const HANDOFF_WRITE_IN_LINES = [
  'Clinic phone',
  'Pharmacist',
  'Caregiver shift notes'
];

// ---------- Safety banner ----------

// Determine the top safety banner for the handoff from the SINGLE shared
// severity-first resolver (P0-1, v15.1 follow-up). Every surface (hero, log
// banner, live status, call card, handoff, clinic print) consumes the exact
// same resolveActiveTriage result, so an unacknowledged emergency-911 event
// is never displaced or contradicted by a later oncology-tier fever, and an
// acknowledged higher-tier entry can never lend its banner to a lower-tier
// active winner.
//
// Resolution inputs, in priority order:
//   1. logEntries + acknowledgedAt supplied: recalculated authoritatively at
//      build/print time from the raw inputs (same as the clinic print).
//   2. urgentState supplied (a resolveActiveTriage / deriveUrgentState
//      result): its classified active/acknowledged/historical entries are
//      re-resolved together with the current red flags.
//   3. Neither: the current red flags alone.
//
// Tier names returned here keep the historical '911' / 'oncology' /
// 'monitor' / 'clear' vocabulary used by the print stylesheet, plus
// 'hypothermia' for the low-temperature guard.
export function handoffSafetyBanner({
  redFlags,
  urgentState,
  logEntries,
  acknowledgedAt = null,
  now = Date.now()
}) {
  const flags =
    redFlags || { urgent: false, reasons: [], reasonLabels: [], tempAssessed: false, guidance: '' };
  const currentTier = evaluationTier(flags);
  const current = currentTier !== TIER_NONE ? flags : null;
  const ack =
    typeof acknowledgedAt === 'string'
      ? acknowledgedAt
      : urgentState && typeof urgentState.acknowledgedAt === 'string'
        ? urgentState.acknowledgedAt
        : null;

  let resolved;
  if (Array.isArray(logEntries)) {
    resolved = resolveActiveTriage({ current, logEntries, acknowledgedAt: ack }, now);
  } else if (urgentState && Array.isArray(urgentState.activeEntries)) {
    // Backwards-compatible path for callers that pass only a derived urgent
    // state: re-resolve the classified safety entries it carries together
    // with the current red flags.
    const entries = [].concat(
      urgentState.activeEntries || [],
      urgentState.acknowledgedEntries || [],
      urgentState.historicalEntries || []
    );
    resolved = resolveActiveTriage({ current, logEntries: entries, acknowledgedAt: ack }, now);
  } else {
    resolved = resolveActiveTriage({ current }, now);
  }

  if (resolved.urgent) {
    const tier = resolved.tier;
    return {
      tier: tier === TIER_911 ? '911' : tier === TIER_HYPOTHERMIA ? 'hypothermia' : 'oncology',
      urgent: true,
      banner: resolved.banner || tierBanner(tier) || TRIAGE_BANNER,
      guidance: resolved.guidance || tierGuidance(tier),
      reasons: resolved.reasons || [],
      source: resolved.source,
      latestEntry: resolved.winningEntry || null
    };
  }

  // No urgency: report the honest monitoring status.
  if (flags.tempInvalid) {
    return {
      tier: 'monitor',
      urgent: false,
      banner: 'Monitor: temperature entry invalid',
      guidance: GUIDANCE_TEMP_INVALID,
      reasons: [],
      source: 'none'
    };
  }
  if (!flags.tempAssessed) {
    return {
      tier: 'monitor',
      urgent: false,
      banner: 'Planner temperature not entered',
      guidance: Array.isArray(logEntries) && logEntries.length
        ? 'Fever was not assessed in the planner. See the log below for saved readings.'
        : GUIDANCE_TEMP_MISSING,
      reasons: [],
      source: 'none'
    };
  }
  return {
    tier: 'clear',
    urgent: false,
    banner: 'No urgent red flags from the entered values or the caregiver log.',
    guidance: GUIDANCE_NO_FLAGS,
    reasons: [],
    source: 'none'
  };
}

// ---------- Regimen and cycle day ----------

export function handoffRegimenInfo({ thermalRisk }) {
  const thermal = thermalRisk || {};
  const input = thermal.input || {};
  const regimen = input.regimen || 'other';
  // Invalid cycle days (for example 0) clamp to day 1 consistently with the
  // thermal engine and the quick reference (P1 #7).
  const cycleDay = clampCycleDay(input.cycleDay);
  const cycleCount = clampCycleCount(input.cycleCount);
  const oxaliplatinAcute =
    regimen === 'oxaliplatin' && cycleDay >= 1 && cycleDay <= OXALIPLATIN_ACUTE_MAX_DAY;

  const coldGuidance = oxaliplatinAcute
    ? [
        'Avoid cold drinks and iced beverages during the oxaliplatin acute window (cycle days 1 to 5), even if you feel fine.',
        'Keep perishable food refrigerated until preparation during cycle days 1 to 5 after oxaliplatin; use insulated gloves or a cloth barrier for brief cold handling and ask your care team about safe food preparation.',
        'Protect bare metal contact (doorknobs, steering wheels, cart handles) with gloves or a cloth barrier during cycle days 1 to 5 after oxaliplatin.'
      ]
    : [];

  return {
    label: regimenLabel(regimen),
    regimen,
    cycleDay,
    cycleCount,
    oxaliplatinAcute,
    coldGuidance,
    floorApplied: Boolean(thermal.floor && thermal.floor.applied),
    floorReason: thermal.floor && thermal.floor.applied ? thermal.floor.reason : null
  };
}

// ---------- Last 24h temperature and symptom log ----------

// Log entries from the last 24 hours, newest last. Each entry carries both
// F and C temperatures. A null temperature is rendered as "No temperature
// recorded", never as an invented value. The triage flag and the note
// assessment are separate fields (P1 #10): a note never overwrites an
// urgent flag. Each entry also carries its active/acknowledged/historical
// status recalculated at build time (P1 #9).
export function handoffTemperatureLog({ logEntries, now = Date.now(), acknowledgedAt = null, compact = false }) {
  const list = Array.isArray(logEntries) ? logEntries : [];
  const cutoff = now - URGENT_WINDOW_MS;
  const ackMs = typeof acknowledgedAt === 'string' ? Date.parse(acknowledgedAt) : NaN;
  const hasAck = Number.isFinite(ackMs);
  const recent = list.filter((entry) => {
    if (!entry) {
      return false;
    }
    const t = Date.parse(entry.timestamp);
    // Clock-skew tolerance (F-6), matching the triage resolver and the
    // trajectory chart: a future-dated entry is clamped to now and counts as
    // inside the window instead of disappearing from the 24h table while
    // other surfaces still show it.
    return Number.isFinite(t) && Math.min(t, now) >= cutoff;
  });

  // P1 F-3: compact print mode caps the table to the most recent rows so a
  // heavy shift still fits one page, tracking omitted earlier checks for a
  // truthful indicator. The live preview and text export stay complete.
  let shown = recent;
  let omittedCount = 0;
  if (compact) {
    const capped = capPrintLogEntries(recent, now);
    shown = capped.shown;
    omittedCount = capped.omittedCount;
  }

  const entries = shown.map((entry) => {
    const hasTemp = Number.isFinite(entry.tempF);
    const tempF = hasTemp ? entry.tempF : null;
    const tempC = hasTemp
      ? round1(fahrenheitToCelsius(entry.tempF))
      : Number.isFinite(entry.tempC)
        ? entry.tempC
        : null;
    const fever =
      hasTemp &&
      (entry.tempF >= FEVER_THRESHOLD_F - 1e-9 ||
        (Number.isFinite(entry.tempC) && entry.tempC >= FEVER_THRESHOLD_C - 1e-9));
    // Clamp a future-dated (clock-skew) timestamp to now so the row's status
    // and displayed time agree with the resolver and the trajectory chart (F-6).
    const t = Math.min(Date.parse(entry.timestamp), now);
    const safetyEvent = Boolean(entry.triage || entry.hypothermia);
    const status = !safetyEvent
      ? 'none'
      : hasAck && t <= ackMs
        ? 'acknowledged'
        : 'active';
    return {
      timestamp: entry.timestamp,
      displayTime: formatLocalTime(t),
      tempF,
      tempC,
      hasTemp,
      tempText: hasTemp ? entry.tempF + ' F (' + tempC + ' C)' : 'No temperature recorded',
      symptom: entry.symptom || 'None',
      // P1 F-3: truncate long notes in compact print mode so they cannot add
      // several wrapped lines to a printed row.
      note: compact ? truncatePrintNote(entry.note || '') : entry.note || '',
      triage: Boolean(entry.triage),
      hypothermia: Boolean(entry.hypothermia),
      fever,
      flagged: Boolean(entry.triage) || Boolean(entry.hypothermia) || fever,
      triageFlag: entryTriageFlag(entry),
      noteAssessment: entryNoteAssessment(entry),
      status,
      assessment: entryAssessment(entry),
      unreadNote: entryHasUnreadNote(entry),
      // P1 #5 (v16): per-entry provenance so personal observations are
      // labeled individually, never covered by a scenario-wide demo stamp.
      provenance: entryProvenance(entry)
    };
  });

  return {
    entries,
    omittedCount,
    hasEntries: entries.length > 0,
    hasRecordedTemp: entries.some((e) => e.hasTemp),
    urgentCount: entries.filter((e) => e.triage).length,
    activeCount: entries.filter((e) => e.status === 'active').length,
    acknowledgedCount: entries.filter((e) => e.status === 'acknowledged').length
  };
}

// ---------- ML note ----------

// The ML score is hidden whenever current or persisted 24h red flags are
// active, the hypothermia guard is triggered (P0-3), or the temperature was
// not validly assessed. When shown, the probability caps at "over 99
// percent" via formatProbability and the concise synthetic-model
// limitations travel with the number (P1 #15).
export function handoffMlNote({ redFlags, urgentState, mlProbability }) {
  const flags = redFlags || { urgent: false, tempAssessed: false };
  const logUrgent = Boolean(urgentState && urgentState.logUrgent);
  const resolvedUrgent = Boolean(urgentState && urgentState.urgent);
  if (flags.urgent || logUrgent || resolvedUrgent) {
    return { hidden: true, text: ML_HIDDEN_NOTICE, context: ML_CONTEXT_NOTICE };
  }
  if (flags.hypothermia) {
    return { hidden: true, text: ML_HYPOTHERMIA_NOTICE, context: ML_CONTEXT_NOTICE };
  }
  if (flags.tempInvalid) {
    return { hidden: true, text: ML_TEMP_INVALID_NOTICE, context: ML_CONTEXT_NOTICE };
  }
  if (!flags.tempAssessed) {
    return { hidden: true, text: ML_TEMP_MISSING_NOTICE, context: ML_CONTEXT_NOTICE };
  }
  if (!Number.isFinite(mlProbability)) {
    return { hidden: true, text: ML_TEMP_MISSING_NOTICE, context: ML_CONTEXT_NOTICE };
  }
  return {
    hidden: false,
    text: formatProbability(mlProbability),
    context: ML_CONTEXT_NOTICE
  };
}

// ---------- Full handoff model ----------

// Compile every section of the Shift Handoff Card from the live session
// state. Pure function: same input always produces the same output.
export function buildShiftHandoffModel(state = {}) {
  const redFlags = state.redFlags || null;
  const urgentState = state.urgentState || null;
  const thermalRisk = state.thermalRisk || null;
  const logEntries = state.logEntries || [];
  const generatedAt = state.generatedAt || null;
  const demoData = Boolean(state.demoData);
  // P1 #5 (v16): per-entry provenance. When the log holds personal
  // observations (provenance 'user'), the scenario-wide "DEMO DATA, NOT A
  // PATIENT" stamp must not cover them. The stamp becomes a mixed-context
  // notice that names both populations explicitly.
  const hasUserEntries = Boolean(state.hasUserEntries) ||
    logEntries.some((e) => e && e.provenance === 'user');
  const hasDemoEntries = Boolean(state.hasDemoEntries) ||
    logEntries.some((e) => e && e.provenance === 'demo');
  const mlProbability = Number.isFinite(state.mlProbability) ? state.mlProbability : null;
  const checklistMask = Number.isInteger(state.checklistMask) ? state.checklistMask : 0;
  const timelineCycle = Number.isInteger(state.timelineCycle) ? state.timelineCycle : 1;

  const safety = handoffSafetyBanner({
    redFlags,
    urgentState,
    logEntries,
    acknowledgedAt: state.acknowledgedAt,
    now: Number.isFinite(state.now)
      ? state.now
      : Date.parse(state.generatedAt) || Date.now()
  });
  const regimen = handoffRegimenInfo({ thermalRisk });
  const tempLog = handoffTemperatureLog({
    logEntries,
    now: state.now,
    acknowledgedAt: state.acknowledgedAt,
    compact: Boolean(state.printCompact)
  });
  const mlNote = handoffMlNote({ redFlags, urgentState, mlProbability });

  // Build the readiness checklist summary for the handoff. The context comes
  // from the thermal risk input when available.
  const thermalInput = (thermalRisk && thermalRisk.input) || {};
  const readiness = buildReadinessModel(checklistMask, {
    tempF: thermalInput.tempF,
    windMph: thermalInput.windMph,
    regimen: thermalInput.regimen,
    cycleDay: thermalInput.cycleDay,
    contacts: thermalInput.contacts
  });

  // Build the cumulative neuropathy timeline summary for the handoff.
  const cycleTimeline = buildCycleTimelineModel({
    activeCycle: timelineCycle,
    regimen: thermalInput.regimen,
    demoData
  });

  // Also surface any logged urgent entries across the whole log (not just
  // 24h) so the handoff never contradicts the log, separated into active,
  // acknowledged, and historical statuses recalculated at build time (P1 #9).
  const allLoggedUrgent = loggedUrgentEntries(logEntries);
  const classifyNow = Number.isFinite(state.now)
    ? state.now
    : Date.parse(state.generatedAt) || Date.now();
  const classified = classifyLogEntries(logEntries, state.acknowledgedAt, classifyNow);
  const activeUrgent = classified.active;
  const acknowledgedUrgent = classified.acknowledged;
  const historicalUrgent = classified.historical;

  // P1 #5 (v16): provenance-aware demo stamp. Three cases:
  //   - demo scenario + only demo entries: full "DEMO DATA, NOT A PATIENT"
  //   - demo scenario + any personal (user) entries: mixed-context notice
  //     that separates the two populations, never a blanket demo stamp
  //   - custom scenario: no demo stamp at all
  let demoStamp = null;
  if (demoData && hasUserEntries) {
    demoStamp =
      'MIXED CONTEXT: scenario settings are demo preset data. Log entries marked "your entry" are personal observations, not demo data.';
  } else if (demoData) {
    demoStamp = DEMO_DATA_STAMP;
  }

  return {
    title: HANDOFF_TITLE,
    generatedAt,
    generatedAtDisplay: generatedAt ? formatLocalTime(generatedAt) : '',
    demoData,
    hasUserEntries,
    hasDemoEntries,
    demoDataStamp: demoStamp,
    // P1 F-3: compact print mode renders notes as a single ellipsized inline
    // line (no line break) so a long note cannot add wrapped lines to a row.
    compact: Boolean(state.printCompact),
    safety,
    regimen,
    tempLog,
    readiness,
    cycleTimeline,
    allLoggedUrgentCount: allLoggedUrgent.length,
    activeUrgentCount: activeUrgent.length,
    acknowledgedUrgentCount: acknowledgedUrgent.length,
    historicalUrgentCount: historicalUrgent.length,
    questions: HANDOFF_QUESTIONS,
    writeInLines: HANDOFF_WRITE_IN_LINES,
    mlNote,
    boundary: BOUNDARY_SHORT,
    feverThreshold: FEVER_THRESHOLD_F + ' F (' + FEVER_THRESHOLD_C + ' C)'
  };
}

// ---------- Plain text export ----------

// Safe plain-text rendering of the Shift Handoff Card. Pure textContent:
// no HTML, no markup, no script. Safe for clipboard copy and .txt download.
export function buildShiftHandoffText(state = {}) {
  const model = buildShiftHandoffModel(state);
  const lines = [];

  lines.push(model.title);
  lines.push('Generated: ' + model.generatedAtDisplay);
  if (model.demoData) {
    lines.push(model.demoDataStamp);
  }
  lines.push('');

  // Safety banner
  lines.push('=== SAFETY STATUS ===');
  lines.push(model.safety.banner);
  if (model.safety.reasons.length > 0) {
    lines.push('Reasons: ' + model.safety.reasons.join('; '));
  }
  lines.push(model.safety.guidance);
  if (model.safety.source === 'log' && model.safety.latestEntry) {
    const entry = model.safety.latestEntry;
    const tempText =
      entry.tempF === null || entry.tempF === undefined
        ? 'No temperature recorded'
        : entry.tempF + ' F';
    lines.push(
      'Logged emergency: ' + formatLocalTime(entry.timestamp) + ', ' + tempText + ', ' +
      (entry.symptom || 'symptom not recorded')
    );
  }
  lines.push('');

  // Regimen
  lines.push('=== ACTIVE REGIMEN AND CYCLE DAY ===');
  lines.push('Regimen: ' + model.regimen.label);
  lines.push('Cycle day: ' + model.regimen.cycleDay + ' of cycle ' + model.regimen.cycleCount);
  if (model.regimen.oxaliplatinAcute) {
    lines.push('OXALIPLATIN ACUTE WINDOW (days 1 to 5): cold avoidance required.');
    for (const guidance of model.regimen.coldGuidance) {
      lines.push('  - ' + guidance);
    }
  }
  if (model.regimen.floorApplied && model.regimen.floorReason) {
    lines.push('Floor applied: ' + model.regimen.floorReason);
  }
  lines.push('');

  // Temperature log
  lines.push('=== LAST 24H TEMPERATURE AND SYMPTOM LOG ===');
  if (!model.tempLog.hasEntries) {
    lines.push('No log entries in the last 24 hours.');
  } else {
    for (const entry of model.tempLog.entries) {
      let line = entry.displayTime + ' | ' + entry.tempText + ' | ' + entry.symptom;
      if (entry.note) {
        line += ' | Note: ' + entry.note;
        if (entry.unreadNote) {
          line += ' (not read by this app)';
        }
      }
      // The triage flag is independent of the note assessment (P1 #10): a
      // note never overwrites an urgent flag with "not assessed".
      if (entry.flagged) {
        line += ' | FLAGGED: ' + entry.triageFlag;
        if (entry.status === 'acknowledged') {
          line += ' (acknowledged: care team contacted)';
        }
      }
      if (entry.noteAssessment === 'not assessed') {
        line += ' | note assessment: not assessed';
      }
      // P1 #5 (v16): per-entry origin label.
      const originText =
        entry.provenance === 'demo'
          ? 'demo preset example'
          : entry.provenance === 'user'
            ? 'your entry'
            : 'entry';
      line += ' | origin: ' + originText;
      lines.push(line);
    }
    if (!model.tempLog.hasRecordedTemp) {
      lines.push('No temperature recorded in the last 24 hours.');
    }
  }
  if (model.activeUrgentCount > 0) {
    lines.push(
      'Warning: ' + model.activeUrgentCount + ' ACTIVE unacknowledged urgent log ' +
      (model.activeUrgentCount === 1 ? 'entry exists' : 'entries exist') +
      ' in the last 24 hours.'
    );
  }
  if (model.acknowledgedUrgentCount > 0 || model.historicalUrgentCount > 0) {
    lines.push(
      'For reference: ' + model.acknowledgedUrgentCount + ' acknowledged and ' +
      model.historicalUrgentCount + ' historical (older than 24h) urgent ' +
      (model.acknowledgedUrgentCount + model.historicalUrgentCount === 1 ? 'entry' : 'entries') +
      '; no current call instruction.'
    );
  }
  lines.push('');

  // Readiness checklist
  lines.push('=== HOME COLD-SAFETY READINESS CHECKLIST ===');
  lines.push('Readiness: ' + model.readiness.badge);
  for (const zone of model.readiness.zones) {
    lines.push(zone.label + ': ' + zone.checkedCount + '/' + zone.totalCount);
    for (const item of zone.items) {
      lines.push('  [' + (item.checked ? 'x' : ' ') + '] ' + item.label);
    }
  }
  if (model.readiness.topSwaps.length > 0) {
    lines.push('Top unaddressed swaps for today:');
    for (const swap of model.readiness.topSwaps) {
      lines.push('  - ' + swap.zoneLabel + ': ' + swap.label);
    }
  }
  lines.push(model.readiness.notice);
  lines.push('');

  // Cycle timeline
  lines.push('=== CUMULATIVE NEUROPATHY TIMELINE (CYCLES 1-12) ===');
  lines.push('Active cycle: ' + model.cycleTimeline.activeCycle + ' of 12 (' + model.cycleTimeline.activePhase.label + ')');
  if (model.cycleTimeline.isOxaliplatin) {
    lines.push('Acute cold-window intensity: ' + model.cycleTimeline.cycles[model.cycleTimeline.activeCycle - 1].acuteIntensity + ' of 100 (Days 1-5 after each infusion).');
    lines.push('Cumulative neuropathy awareness: ' + model.cycleTimeline.cycles[model.cycleTimeline.activeCycle - 1].cumulativeAwareness + ' of 100 (rises sharply past Cycles 6-8).');
  } else {
    lines.push(model.cycleTimeline.nonOxaliplatinDisclosure);
  }
  lines.push('Questions to ask the oncology team at the next visit:');
  for (const q of model.cycleTimeline.questions) {
    lines.push('  - ' + q);
  }
  lines.push(model.cycleTimeline.disclaimer + '.');
  lines.push(model.cycleTimeline.notice);
  lines.push('');

  // ML note
  lines.push('=== ML DEMO NOTE ===');
  lines.push(model.mlNote.hidden ? model.mlNote.text : 'Estimated risk: ' + model.mlNote.text);
  // The concise synthetic-model limitations travel with any percentage
  // (P1 #15).
  lines.push('Model limitations: ' + model.mlNote.context);
  lines.push('');

  // Questions
  lines.push('=== QUESTIONS FOR THE ONCOLOGY TEAM ===');
  for (const q of model.questions) {
    lines.push('[ ] ' + q);
  }
  lines.push('');

  // Write-in lines
  lines.push('=== WRITE-IN ===');
  for (const label of model.writeInLines) {
    lines.push(label + ': _______________________________________________');
  }
  lines.push('');

  // Footer
  lines.push('=== EDUCATIONAL PLANNING DISCLAIMER ===');
  lines.push(model.boundary);
  lines.push('Fever threshold: ' + model.feverThreshold);

  return lines.join('\n') + '\n';
}

// ---------- HTML rendering (live preview and print) ----------

// HTML rendering of the Shift Handoff Card for the live preview panel.
// Every dynamic value is escaped via escapeHtml. The print stylesheet in
// styles.css formats this onto one ink-friendly page.
export function buildShiftHandoffHtml(state = {}) {
  const model = buildShiftHandoffModel(state);
  const parts = [];

  // Class only, never a duplicate id: the live preview and the print area
  // both render this markup (P2 duplicate-ID fix).
  parts.push('<div class="handoff-card">');

  // Title
  parts.push('<h2 class="handoff-title">' + escapeHtml(model.title) + '</h2>');
  parts.push('<p class="handoff-generated">Generated: ' + escapeHtml(model.generatedAtDisplay) + '</p>');
  if (model.demoData) {
    parts.push('<p class="handoff-demo-stamp"><strong>' + escapeHtml(model.demoDataStamp) + '</strong></p>');
  }

  // Safety banner
  const safetyClass = model.safety.urgent
    ? model.safety.tier === '911'
      ? 'handoff-safety handoff-safety-911'
      : model.safety.tier === 'hypothermia'
        ? 'handoff-safety handoff-safety-hypothermia'
        : 'handoff-safety handoff-safety-oncology'
    : model.safety.tier === 'monitor'
      ? 'handoff-safety handoff-safety-monitor'
      : 'handoff-safety handoff-safety-clear';
  parts.push('<div class="' + safetyClass + '" role="' + (model.safety.urgent ? 'alert' : 'status') + '">');
  parts.push('<p class="handoff-safety-banner"><strong>' + escapeHtml(model.safety.banner) + '</strong></p>');
  if (model.safety.reasons.length > 0) {
    parts.push('<p class="handoff-safety-reasons">Reasons: ' + escapeHtml(model.safety.reasons.join('; ')) + '</p>');
  }
  parts.push('<p class="handoff-safety-guidance">' + escapeHtml(model.safety.guidance) + '</p>');
  if (model.safety.source === 'log' && model.safety.latestEntry) {
    const entry = model.safety.latestEntry;
    const tempText =
      entry.tempF === null || entry.tempF === undefined
        ? 'No temperature recorded'
        : escapeHtml(entry.tempF) + ' F';
    parts.push(
      '<p class="handoff-safety-logged">Logged emergency within 24h: ' +
      escapeHtml(formatLocalTime(entry.timestamp)) + ', ' + tempText + ', ' +
      escapeHtml(entry.symptom || 'symptom not recorded') + '</p>'
    );
  }
  parts.push('</div>');

  // The educational boundary and fever threshold sit directly under the
  // safety banner so urgent instructions and disclaimers stay on page 1
  // while long logs paginate to page 2 (P1 #25).
  parts.push('<p class="handoff-boundary handoff-boundary-top"><strong>Educational planning disclaimer:</strong> ' + escapeHtml(model.boundary) + '</p>');
  parts.push('<p class="handoff-threshold handoff-threshold-top">Fever threshold: ' + escapeHtml(model.feverThreshold) + '</p>');

  // Regimen
  parts.push('<section class="handoff-section">');
  parts.push('<h3>Active Regimen and Cycle Day</h3>');
  parts.push('<dl class="handoff-facts">');
  parts.push('<div><dt>Regimen</dt><dd>' + escapeHtml(model.regimen.label) + '</dd></div>');
  parts.push(
    '<div><dt>Cycle</dt><dd>Day ' + escapeHtml(model.regimen.cycleDay) +
    ' of cycle ' + escapeHtml(model.regimen.cycleCount) + '</dd></div>'
  );
  parts.push('</dl>');
  if (model.regimen.oxaliplatinAcute) {
    parts.push('<div class="handoff-cold-callout">');
    parts.push('<p><strong>Oxaliplatin acute window (cycle days 1 to 5):</strong> cold avoidance required.</p>');
    parts.push('<ul>');
    for (const guidance of model.regimen.coldGuidance) {
      parts.push('<li>' + escapeHtml(guidance) + '</li>');
    }
    parts.push('</ul>');
    parts.push('</div>');
  }
  if (model.regimen.floorApplied && model.regimen.floorReason) {
    parts.push('<p class="handoff-floor">' + escapeHtml(model.regimen.floorReason) + '</p>');
  }
  parts.push('</section>');

  // Temperature log. This section is allowed to break across print pages so
  // overflow rows paginate cleanly to page 2 (P1 #25).
  parts.push('<section class="handoff-section handoff-section-log">');
  parts.push('<h3>Last 24h Temperature and Symptom Log</h3>');
  if (!model.tempLog.hasEntries) {
    parts.push('<p class="handoff-empty">No log entries in the last 24 hours.</p>');
  } else {
    parts.push('<table class="handoff-log-table">');
    parts.push('<tr><th>Time</th><th>Temperature</th><th>Symptom</th><th>Triage flag</th><th>Note assessment</th><th>Origin</th></tr>');
    for (const entry of model.tempLog.entries) {
      const rowClass = entry.flagged ? ' class="handoff-log-flagged"' : '';
      const flagText = entry.flagged
        ? entry.triageFlag + (entry.status === 'acknowledged' ? ' (acknowledged)' : '')
        : entry.triageFlag;
      // P1 #5 (v16): per-entry origin label so a personal observation is
      // never covered by a scenario-wide demo stamp.
      const originText =
        entry.provenance === 'demo'
          ? 'demo preset example'
          : entry.provenance === 'user'
            ? 'your entry'
            : 'entry';
      parts.push(
        '<tr' + rowClass + '><td>' + escapeHtml(entry.displayTime) + '</td><td>' +
        escapeHtml(entry.tempText) + '</td><td>' + escapeHtml(entry.symptom) +
        (entry.note
          ? model.compact
            ? '<span class="handoff-unread handoff-unread-compact"> · Note: ' + escapeHtml(entry.note) +
              (entry.unreadNote ? ' (not read)' : '') + '</span>'
            : '<br><span class="handoff-unread">Note: ' + escapeHtml(entry.note) +
              (entry.unreadNote ? ' (not read by this app)' : '') + '</span>'
          : '') +
        '</td><td>' + escapeHtml(flagText) + '</td><td>' + escapeHtml(entry.noteAssessment) +
        '</td><td>' + escapeHtml(originText) + '</td></tr>'
      );
    }
    parts.push('</table>');
    // P1 F-3: truthful indicator when compact print mode omitted older rows so
    // a heavy shift still fits one page. The full set stays in CSV/JSON.
    if (model.tempLog.omittedCount > 0) {
      parts.push(
        '<p class="handoff-empty"><strong>+ ' +
        escapeHtml(model.tempLog.omittedCount) +
        ' earlier ' +
        (model.tempLog.omittedCount === 1 ? 'check' : 'checks') +
        ' in the CSV/JSON export</strong></p>'
      );
    }
    if (!model.tempLog.hasRecordedTemp) {
      parts.push('<p class="handoff-empty"><strong>No temperature recorded</strong> in the last 24 hours.</p>');
    }
  }
  if (model.activeUrgentCount > 0) {
    parts.push(
      '<p class="handoff-safety-logged"><strong>Warning:</strong> ' +
      escapeHtml(model.activeUrgentCount) + ' ACTIVE unacknowledged urgent log ' +
      (model.activeUrgentCount === 1 ? 'entry exists' : 'entries exist') +
      ' in the last 24 hours.</p>'
    );
  }
  if (model.acknowledgedUrgentCount > 0 || model.historicalUrgentCount > 0) {
    parts.push(
      '<p class="handoff-safety-logged">For reference: ' +
      escapeHtml(model.acknowledgedUrgentCount) + ' acknowledged and ' +
      escapeHtml(model.historicalUrgentCount) + ' historical (older than 24h) urgent ' +
      (model.acknowledgedUrgentCount + model.historicalUrgentCount === 1 ? 'entry' : 'entries') +
      '; no current call instruction.</p>'
    );
  }
  parts.push('</section>');

  // Readiness checklist
  parts.push('<section class="handoff-section">');
  parts.push('<h3>Home Cold-Safety Readiness Checklist</h3>');
  parts.push('<p class="handoff-readiness-badge"><strong>' + escapeHtml(model.readiness.badge) + '</strong></p>');
  for (const zone of model.readiness.zones) {
    parts.push('<div class="handoff-readiness-zone">');
    parts.push('<p class="handoff-readiness-zone-label"><strong>' + escapeHtml(zone.label) + '</strong> (' + escapeHtml(zone.checkedCount) + '/' + escapeHtml(zone.totalCount) + ')</p>');
    parts.push('<ul class="handoff-readiness-items">');
    for (const item of zone.items) {
      // Visible accessible checked/unchecked indicators (P1 #27): the
      // marker reads [x] or [ ] in both HTML and print, with a screen-reader
      // label, instead of an empty span distinguished only by a data attribute.
      parts.push(
        '<li><span class="handoff-checkbox" role="img" aria-label="' +
        (item.checked ? 'checked' : 'not checked') + '">' +
        (item.checked ? '[x]' : '[ ]') +
        '</span> ' + escapeHtml(item.label) + '</li>'
      );
    }
    parts.push('</ul>');
    parts.push('</div>');
  }
  if (model.readiness.topSwaps.length > 0) {
    parts.push('<p class="handoff-readiness-swaps"><strong>Top unaddressed swaps for today:</strong></p>');
    parts.push('<ul class="handoff-readiness-swaps-list">');
    for (const swap of model.readiness.topSwaps) {
      parts.push('<li>' + escapeHtml(swap.zoneLabel) + ': ' + escapeHtml(swap.label) + '</li>');
    }
    parts.push('</ul>');
  }
  parts.push('<p class="handoff-readiness-notice">' + escapeHtml(model.readiness.notice) + '</p>');
  parts.push('</section>');

  // Cycle timeline
  parts.push('<section class="handoff-section">');
  parts.push('<h3>Cumulative Neuropathy Timeline (Cycles 1-12)</h3>');
  parts.push(
    '<p class="handoff-timeline-active"><strong>Active cycle:</strong> ' +
    escapeHtml(model.cycleTimeline.activeCycle) + ' of 12 (' +
    escapeHtml(model.cycleTimeline.activePhase.label) + ')</p>'
  );
  if (model.cycleTimeline.isOxaliplatin) {
    const activeEntry = model.cycleTimeline.cycles[model.cycleTimeline.activeCycle - 1];
    parts.push('<dl class="handoff-facts">');
    parts.push('<div><dt>Acute cold-window intensity</dt><dd>' + escapeHtml(activeEntry.acuteIntensity) + ' of 100 (Days 1-5 after each infusion)</dd></div>');
    parts.push('<div><dt>Cumulative neuropathy awareness</dt><dd>' + escapeHtml(activeEntry.cumulativeAwareness) + ' of 100 (rises sharply past Cycles 6-8)</dd></div>');
    parts.push('</dl>');
  } else {
    parts.push('<p class="handoff-timeline-disclosure">' + escapeHtml(model.cycleTimeline.nonOxaliplatinDisclosure) + '</p>');
  }
  parts.push('<p class="handoff-timeline-questions-label"><strong>Questions to ask the oncology team at the next visit:</strong></p>');
  parts.push('<ul class="handoff-timeline-questions">');
  for (const q of model.cycleTimeline.questions) {
    parts.push('<li>' + escapeHtml(q) + '</li>');
  }
  parts.push('</ul>');
  parts.push('<p class="handoff-timeline-disclaimer">' + escapeHtml(model.cycleTimeline.disclaimer) + '.</p>');
  parts.push('<p class="handoff-readiness-notice">' + escapeHtml(model.cycleTimeline.notice) + '</p>');
  parts.push('</section>');

  // ML note
  parts.push('<section class="handoff-section">');
  parts.push('<h3>ML Demo Note</h3>');
  parts.push(
    '<p class="handoff-ml">' +
    (model.mlNote.hidden
      ? escapeHtml(model.mlNote.text)
      : 'Estimated risk: <strong>' + escapeHtml(model.mlNote.text) + '</strong>') +
    '</p>'
  );
  // The concise synthetic-model limitations travel with any percentage
  // (P1 #15).
  parts.push('<p class="handoff-ml-context">Model limitations: ' + escapeHtml(model.mlNote.context) + '</p>');
  parts.push('</section>');

  // Questions
  parts.push('<section class="handoff-section">');
  parts.push('<h3>Questions for the Oncology Team</h3>');
  parts.push('<ul class="handoff-questions">');
  for (const q of model.questions) {
    parts.push('<li><span class="handoff-checkbox" role="img" aria-label="not checked">[ ]</span> ' + escapeHtml(q) + '</li>');
  }
  parts.push('</ul>');
  parts.push('</section>');

  // Write-in lines
  parts.push('<section class="handoff-section">');
  parts.push('<h3>Write-In</h3>');
  parts.push('<dl class="handoff-writein">');
  for (const label of model.writeInLines) {
    parts.push(
      '<div><dt>' + escapeHtml(label) + '</dt>' +
      '<dd class="handoff-writein-line" aria-label="' + escapeHtml(label) + ' blank line"></dd></div>'
    );
  }
  parts.push('</dl>');
  parts.push('</section>');

  // Footer disclaimer
  parts.push('<footer class="handoff-footer">');
  parts.push('<p class="handoff-boundary"><strong>Educational planning disclaimer:</strong> ' + escapeHtml(model.boundary) + '</p>');
  parts.push('<p class="handoff-threshold">Fever threshold: ' + escapeHtml(model.feverThreshold) + '</p>');
  parts.push('</footer>');

  parts.push('</div>');

  return parts.join('\n');
}
