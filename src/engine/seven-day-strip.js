// 7-day cold-sensitivity and symptom pattern strip (pure SVG builder).
//
// Computes an honest 7-day model from the live scenario and the caregiver
// log, then renders it as a pure SVG string. Every dynamic value passes
// through escapeHtml, so no user text ever reaches markup unescaped (the
// same safe pattern as charts.js; the SVG namespace is never written as a
// literal URL because runtime files must stay free of external URLs).
//
// Each of the 7 consecutive cycle-day columns shows:
//   - the post-infusion cycle day marker, with the oxaliplatin acute window
//     (days 1 to 5) highlighted when the regimen is oxaliplatin,
//   - the Thermal Trigger Risk Index bar for that day under the current
//     weather, colored by severity band, with an honest dashed "Moderate
//     floor" marker whenever the oxaliplatin days 1-5 floor is applied,
//   - the cold-sensitivity percentage for that day,
//   - the planned ambient air temperature,
//   - a symptom dot for any caregiver log entry grouped to that column by
//     ACTUAL LOCAL DATE (highest severity retained per day, multiple
//     readings marked with a ring and count).
//
// Preset (demo) data always carries the "DEMO DATA, NOT A PATIENT" stamp.
// Log entries are grouped by local calendar date; the caption says so.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import {
  computeThermalRisk,
  coldSensitivity,
  normalizeRegimen,
  OXALIPLATIN_ACUTE_MAX_DAY,
  MODERATE_FLOOR
} from './thermal-risk.js';
import { cycleLengthValue } from './neutropenia.js';
import { escapeHtml, DEMO_DATA_STAMP } from './export.js';

export const STRIP_DAY_COUNT = 7;
export const STRIP_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const STRIP_DAY_MS = 24 * 60 * 60 * 1000;

// Start of the local calendar day for a timestamp (local timezone).
export function localDayStart(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// Whole local calendar days between two timestamps (positive when `a` is
// before `b`). Used to group log observations by ACTUAL local date (P1 #8)
// instead of relabeling same-minute rows as consecutive days.
export function localDayOffset(fromMs, toMs) {
  return Math.round((localDayStart(toMs) - localDayStart(fromMs)) / STRIP_DAY_MS);
}

// Symptom severity tiers for the strip dot: 0 = no entry or "None",
// 1 = noted non-urgent symptom, 2 = urgent safety event (triage flag or
// hypothermia guard). P1 #3 (v16): a hypothermia entry renders at severity 2
// like any other urgent safety event, never severity 0.
export function symptomSeverity(entry) {
  if (!entry) {
    return 0;
  }
  if (entry.triage || entry.hypothermia) {
    return 2;
  }
  const symptom = entry.symptom;
  if (!symptom || symptom === 'None') {
    return 0;
  }
  return 1;
}

const SEVERITY_FILL = [
  'var(--tone-low, #2b807a)',
  'var(--tone-moderate, #c08a1e)',
  'var(--tone-high, #96193f)'
];

const SEVERITY_LABEL = ['no logged symptom', 'logged symptom', 'urgent logged entry'];

// Theme-aware paint with light-theme fallbacks (same approach as charts.js).
const PAINT = {
  ink: 'var(--ink, #2d1f2a)',
  muted: 'var(--ink-muted, #64525d)',
  surface: 'var(--surface, #fffdfb)',
  axis: 'var(--rule-strong, #94828b)',
  window: 'var(--tint-window, #f3e6ee)',
  stampText: 'var(--text-high, #7d1234)',
  stampBg: 'var(--tint-high, #f5d9e0)',
  stampBorder: 'var(--alert, #8f1534)'
};

function bandFill(band) {
  return 'var(--tone-' + String(band).toLowerCase() + ', #64525d)';
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function textEl(x, y, content, size, options = {}) {
  return (
    '<text x="' + round2(x) + '" y="' + round2(y) + '" text-anchor="' + (options.anchor || 'middle') +
    '" font-size="' + round2(size) + '" fill="' + (options.fill || PAINT.ink) + '"' +
    (options.weight ? ' font-weight="' + options.weight + '"' : '') +
    '>' + escapeHtml(content) + '</text>'
  );
}

function rectEl(x, y, w, h, fill, extra = '') {
  return (
    '<rect x="' + round2(x) + '" y="' + round2(y) + '" width="' + round2(Math.max(w, 0)) +
    '" height="' + round2(Math.max(h, 0)) + '" fill="' + fill + '"' + extra + '/>'
  );
}

function lineEl(x1, y1, x2, y2, stroke, extra = '') {
  return (
    '<line x1="' + round2(x1) + '" y1="' + round2(y1) + '" x2="' + round2(x2) + '" y2="' + round2(y2) +
    '" stroke="' + stroke + '" stroke-width="1"' + extra + '/>'
  );
}

// Build the pure 7-day model. config: {
//   cycleDay, cycleLength, cycleCount, regimen,
//   thermalInput: { tempF, windMph, exposureMinutes, contacts },
//   logEntries: [...], now: ms, demoData: boolean
// }
export function buildSevenDayModel(config) {
  const cfg = config || {};
  const cycleLength = cycleLengthValue(cfg.cycleLength);
  const cycleCount = Number.isFinite(cfg.cycleCount) ? cfg.cycleCount : 1;
  const regimen = normalizeRegimen(cfg.regimen);
  const rawToday = Math.round(Number.isFinite(cfg.cycleDay) ? cfg.cycleDay : 1);
  const today = Math.min(Math.max(rawToday, 1), cycleLength);
  const thermalInput = cfg.thermalInput || {};
  const logEntries = Array.isArray(cfg.logEntries) ? cfg.logEntries : [];
  const now = Number.isFinite(cfg.now) ? cfg.now : Date.now();
  const demoData = Boolean(cfg.demoData);

  // 7 consecutive cycle days ending at today, shifted back to fit the cycle.
  let startDay = Math.max(1, today - (STRIP_DAY_COUNT - 1));
  if (startDay + STRIP_DAY_COUNT - 1 > cycleLength) {
    startDay = Math.max(1, cycleLength - STRIP_DAY_COUNT + 1);
  }

  const days = [];
  for (let i = 0; i < STRIP_DAY_COUNT; i++) {
    const day = startDay + i;
    const risk = computeThermalRisk({
      tempF: thermalInput.tempF,
      windMph: thermalInput.windMph,
      cycleDay: day,
      cycleCount,
      exposureMinutes: thermalInput.exposureMinutes,
      regimen,
      contacts: thermalInput.contacts || {}
    });
    const sensitivity = coldSensitivity(day, cycleCount, regimen);
    const acuteWindow = regimen === 'oxaliplatin' && day >= 1 && day <= OXALIPLATIN_ACUTE_MAX_DAY;
    days.push({
      cycleDay: day,
      isToday: day === today,
      acuteWindow,
      score: risk.score,
      band: risk.band,
      floorApplied: Boolean(risk.floor && risk.floor.applied),
      sensitivityPct: Math.round(sensitivity * 100),
      tempF: risk.input.tempF,
      windChillF: risk.windChillF,
      hasLog: false,
      symptom: null,
      severity: 0,
      triage: false,
      readingCount: 0
    });
  }

  // Align log entries to columns by ACTUAL LOCAL DATE (P1 #8): an entry maps
// to the column whose local calendar date matches the entry's local date
// (today's column = the current cycle day, each earlier column = one local
// day earlier). Multiple readings on the same local date land on the SAME
// column: the highest severity is retained and the reading count is marked,
// so three same-minute rows are never relabeled as days 1, 2, and 3, and a
// lone week-old entry never appears as today's observation.
  const recent = logEntries
    .filter((entry) => {
      if (!entry) {
        return false;
      }
      const t = Date.parse(entry.timestamp);
      return Number.isFinite(t) && t <= now && now - t < STRIP_WEEK_MS;
    })
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const todayIndex = days.findIndex((d) => d.isToday);
  for (const entry of recent) {
    const t = Date.parse(entry.timestamp);
    const offset = localDayOffset(t, now);
    const col = todayIndex - offset;
    if (col < 0 || col >= days.length) {
      continue;
    }
    const day = days[col];
    const severity = symptomSeverity(entry);
    day.hasLog = true;
    day.readingCount += 1;
    // Retain the highest severity on the day; ties keep the most recent
    // (entries are processed oldest to newest).
    if (severity >= day.severity) {
      day.symptom = entry.symptom || 'None';
      day.severity = severity;
      day.triage = Boolean(entry.triage || entry.hypothermia);
    }
  }

  return {
    days,
    startDay,
    endDay: days.length > 0 ? days[days.length - 1].cycleDay : startDay,
    today,
    regimen,
    cycleLength,
    oxaliplatinWindow: regimen === 'oxaliplatin',
    demoData,
    tempF: days.length > 0 ? days[0].tempF : null,
    windChillF: days.length > 0 ? days[0].windChillF : null,
    hasAnyLog: days.some((d) => d.hasLog),
    floorDays: days.filter((d) => d.floorApplied).map((d) => d.cycleDay)
  };
}

// Render the model as a pure SVG string. options: { width, height, fontSize,
// title }. All dynamic text is escaped. Layout guarantees (P1 #19-#21):
//   - the demo stamp is capped to the plot width and its text scales down,
//     so it never starts outside the box on narrow screens,
//   - the Moderate floor is ONE shared dashed line with a single keyed label
//     in the top band, never per-column text overprinting the score,
//   - narrow columns drop the "Day" prefix and the per-column "sensitivity"
//     word, and one shared axis title sits below the strip.
export function buildSevenDayStrip(model, options = {}) {
  const width = options.width || 680;
  const font = options.fontSize || 12;
  const days = model.days || [];
  const title = options.title || '7-day cold-sensitivity and symptom pattern strip';

  const padLeft = font * 1.2;
  const padRight = font * 1.2;
  const padTop = font * 3.4; // room for the key/stamp row
  const padBottom = font * 6.0; // room for sensitivity, dot, count marker, and shared title
  const plotW = width - padLeft - padRight;
  const colW = days.length > 0 ? plotW / days.length : plotW;
  const narrow = colW < font * 4.2;
  const barAreaTop = padTop + font * 3.4; // below day badge and temp label
  const barAreaBottom = padTop + font * 3.4 + font * 9.5;
  const barMaxH = barAreaBottom - barAreaTop;
  const height = barAreaBottom + padBottom;

  const parts = [];
  parts.push(
    '<svg viewBox="0 0 ' + width + ' ' + round2(height) + '" width="' + width + '" height="' + round2(height) +
    '" role="img" aria-label="' + escapeHtml(title) + '">'
  );
  parts.push('<title>' + escapeHtml(title) + '</title>');

  // Single keyed floor marker label, top-left band (only when the floor is
  // actually applied on at least one day).
  const anyFloor = days.some((d) => d.floorApplied);
  if (anyFloor) {
    parts.push(
      textEl(padLeft, font * 1.2, 'Dashed line = Moderate floor ' + MODERATE_FLOOR, font * 0.78,
        { anchor: 'start', fill: PAINT.muted, weight: 600 })
    );
  }

  // Demo-data stamp (preset data only), top-right, capped to the plot width.
  if (model.demoData) {
    const maxStampW = Math.max(font * 8, width - padLeft - padRight - (anyFloor ? font * 16 : 0));
    const stampW = Math.min(font * 21, maxStampW);
    const stampX = width - padRight - stampW;
    const stampFont = Math.min(font * 0.95, (stampW - font * 0.8) / (DEMO_DATA_STAMP.length * 0.62));
    parts.push(
      rectEl(stampX, font * 0.4, stampW, font * 1.9, PAINT.stampBg,
        ' rx="' + round2(font * 0.5) + '" stroke="' + PAINT.stampBorder + '" stroke-width="1"')
    );
    parts.push(
      textEl(stampX + stampW / 2, font * 1.75, DEMO_DATA_STAMP, stampFont,
        { fill: PAINT.stampText, weight: 700 })
    );
  }

  // ONE shared Moderate-floor dashed line across the whole plot.
  const floorY = barAreaBottom - (MODERATE_FLOOR / 100) * barMaxH;
  if (anyFloor) {
    parts.push(lineEl(padLeft, floorY, width - padRight, floorY, PAINT.ink,
      ' stroke-dasharray="4 3" stroke-width="1.5"'));
  }

  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const cx = padLeft + colW * i + colW / 2;
    const colX = padLeft + colW * i;
    const readingText = d.readingCount > 1 ? ', ' + d.readingCount + ' readings' : '';
    const colLabel =
      'Cycle day ' + d.cycleDay + (d.isToday ? ' (today)' : '') +
      '. Risk ' + d.score + ' out of 100, ' + d.band + ' band' +
      (d.floorApplied ? ', Moderate floor applied' : '') +
      '. Cold sensitivity ' + d.sensitivityPct + ' percent' +
      '. Air ' + d.tempF + ' F' +
      (d.hasLog ? '. Logged: ' + d.symptom + ' (' + SEVERITY_LABEL[d.severity] + ')' + readingText : '. No logged entry');

    parts.push('<g>');
    parts.push('<title>' + escapeHtml(colLabel) + '</title>');

    // Acute-window column highlight (oxaliplatin days 1 to 5).
    if (d.acuteWindow) {
      parts.push(rectEl(colX + 1, padTop - font * 0.6, colW - 2, barAreaBottom - padTop + font * 1.2,
        PAINT.window, ' rx="' + round2(font * 0.4) + '"'));
    }

    // Cycle day badge. Narrow columns drop the "Day" prefix so captions
    // never collide.
    const badgeW = colW - font * 0.8;
    const badgeFill = d.isToday ? 'var(--plum-fill, #6b2a4e)' : 'var(--sunken, #f4ece6)';
    const badgeText = d.isToday ? 'var(--on-plum, #fffaf7)' : PAINT.ink;
    parts.push(rectEl(cx - badgeW / 2, padTop, badgeW, font * 1.7, badgeFill,
      ' rx="' + round2(font * 0.5) + '"'));
    parts.push(textEl(cx, padTop + font * 1.25, narrow ? String(d.cycleDay) : 'Day ' + d.cycleDay, font * 0.95,
      { fill: badgeText, weight: d.isToday ? 700 : 600 }));

    // Acute-window tag (dropped on narrow columns; the highlight remains).
    if (d.acuteWindow && !narrow) {
      parts.push(textEl(cx, padTop + font * 3.0, 'acute', font * 0.8, { fill: PAINT.muted, weight: 600 }));
    }

    // Planned ambient air temperature label.
    parts.push(textEl(cx, padTop + font * (d.acuteWindow && !narrow ? 4.4 : 3.0), d.tempF + ' F', font * 0.85,
      { fill: PAINT.muted }));

    // Risk bar (0-100 index) growing up from the baseline.
    const barH = Math.max(0, Math.min(1, d.score / 100)) * barMaxH;
    const barW = Math.min(colW * 0.52, font * 3.2);
    const barX = cx - barW / 2;
    const barY = barAreaBottom - barH;
    parts.push(lineEl(colX + font * 0.3, barAreaBottom, colX + colW - font * 0.3, barAreaBottom, PAINT.axis));
    parts.push(rectEl(barX, barY, barW, barH, bandFill(d.band), ' rx="' + round2(font * 0.25) + '"'));
    parts.push(
      '<title>' + escapeHtml('Day ' + d.cycleDay + ' risk ' + d.score + ' of 100 (' + d.band + ')') + '</title>'
    );

    // Score label above the bar. The shared floor line never carries text,
    // so the score stays readable even when it equals the floor value.
    parts.push(textEl(cx, barY - font * 0.4, String(d.score), font * 0.9, { weight: 700 }));

    // Cold-sensitivity percentage under the baseline (one shared axis title
    // below the strip names this row; no per-column word to collide).
    parts.push(textEl(cx, barAreaBottom + font * 1.5, d.sensitivityPct + '%', font * 0.85,
      { fill: PAINT.muted }));

    // Symptom dot for logged entries grouped by local date. Multiple
    // readings on the same date get a ring and a count marker.
    const dotY = barAreaBottom + font * 3.1;
    if (d.hasLog) {
      parts.push(
        '<circle cx="' + round2(cx) + '" cy="' + round2(dotY) + '" r="' + round2(font * 0.42) +
        '" fill="' + SEVERITY_FILL[d.severity] + '" stroke="' + PAINT.surface + '" stroke-width="1.5">' +
        '<title>' + escapeHtml('Day ' + d.cycleDay + ' logged: ' + d.symptom + readingText) + '</title></circle>'
      );
      if (d.readingCount > 1) {
        parts.push(
          '<circle cx="' + round2(cx) + '" cy="' + round2(dotY) + '" r="' + round2(font * 0.72) +
          '" fill="none" stroke="' + SEVERITY_FILL[d.severity] + '" stroke-width="1.5"/>'
        );
        parts.push(textEl(cx + font * 0.95, dotY + font * 0.3, 'x' + d.readingCount, font * 0.7,
          { anchor: 'start', fill: PAINT.muted, weight: 700 }));
      }
    } else {
      parts.push(
        '<circle cx="' + round2(cx) + '" cy="' + round2(dotY) + '" r="' + round2(font * 0.42) +
        '" fill="none" stroke="' + PAINT.axis + '" stroke-width="1" stroke-dasharray="2 2">' +
        '<title>' + escapeHtml('Day ' + d.cycleDay + ': no logged entry') + '</title></circle>'
      );
    }

    parts.push('</g>');
  }

  // One shared axis title below the strip, in its own band clear of the
  // symptom dots and reading-count markers.
  parts.push(
    textEl(padLeft, height - font * 0.5,
      'Bars: risk 0-100. Row below bars: cold sensitivity %. Dots: logged symptoms by local date (ring = multiple readings).',
      font * 0.72, { anchor: 'start', fill: PAINT.muted })
  );

  parts.push('</svg>');
  return parts.join('');
}

// Plain-text caption describing the strip honestly for screen readers and
// print. Returned as a string; the app assigns it via textContent.
export function buildSevenDayCaption(model) {
  const days = model.days || [];
  if (days.length === 0) {
    return '';
  }
  const lines = [];
  lines.push(
    'Cycle days ' + model.startDay + ' to ' + model.endDay + ' for the ' +
    (model.regimen === 'oxaliplatin' ? 'oxaliplatin' : model.regimen === 'taxane' ? 'taxane' : 'general') +
    ' scenario. Bars show the 0 to 100 Thermal Trigger Risk Index per day under the planned weather.'
  );
  if (model.oxaliplatinWindow) {
    const acuteDays = days.filter((d) => d.acuteWindow).map((d) => d.cycleDay);
    if (acuteDays.length > 0) {
      lines.push(
        'Oxaliplatin acute window highlighted on days ' + acuteDays.join(', ') + '.'
      );
    }
    if (model.floorDays.length > 0) {
      lines.push(
        'Moderate floor applied on day' + (model.floorDays.length === 1 ? ' ' : 's ') +
        model.floorDays.join(', ') + ' (dashed marker).'
      );
    }
  }
  lines.push('Planned air temperature ' + model.tempF + ' F, wind chill ' + model.windChillF + ' F.');
  if (model.hasAnyLog) {
    const logged = days.filter((d) => d.hasLog);
    lines.push(
      'Logged symptoms grouped by actual local date (highest severity kept per day): ' +
      logged.map((d) => 'day ' + d.cycleDay + ' ' + d.symptom +
        (d.readingCount > 1 ? ' (' + d.readingCount + ' readings)' : '')).join('; ') + '.'
    );
  } else {
    lines.push('No caregiver log entries in the last 7 days.');
  }
  if (model.demoData) {
    lines.push(DEMO_DATA_STAMP + '. Preset scenario data, not a real patient.');
  }
  lines.push('Illustrative educational pattern only. Not a medical device; never replaces your oncology care team.');
  return lines.join(' ');
}
