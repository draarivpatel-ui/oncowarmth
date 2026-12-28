// Interactive Multi-Cycle Oxaliplatin Cumulative Neuropathy & Infusion-Prep
// Timeline (Cycles 1-12).
//
// Oxaliplatin neurotoxicity has TWO distinct phases that patients often
// confuse:
//   1. Acute cold-triggered neurotoxicity peaking Days 1-5 after each
//      infusion (cold dysesthesia: pain or tingling on touching cold items,
//      swallowing cold liquids, or breathing cold air).
//   2. Cumulative sensory peripheral neuropathy (tingling/numbness persisting
//      between cycles) that rises sharply past Cycles 6-8 per published
//      CIPN literature (N08CB / ASCO guidance already cited by OncoWarmth).
//
// This module is a pure deterministic planning aid. Every curve is an
// educational reference trajectory stamped "Educational reference curve, not
// a personal clinical prediction". Nothing here prescribes dose changes,
// dose delays, or any medical action; every question prompt is phrased as
// something to ASK the oncology care team.
//
// Regimen gating: the cumulative oxaliplatin curve applies ONLY to
// oxaliplatin-containing regimens. Selecting a non-oxaliplatin regimen
// surfaces an explicit honesty disclosure.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { clamp, acuteSensitivity, baselineSensitivity, normalizeRegimen } from './thermal-risk.js';
import { escapeHtml, DEMO_DATA_STAMP } from './export.js';

export const CYCLE_MIN = 1;
export const CYCLE_MAX = 12;

export const CURVE_DISCLAIMER =
  'Educational reference curve, not a personal clinical prediction';

export const NON_OXALIPLATIN_DISCLOSURE =
  'This cumulative neuropathy curve applies specifically to oxaliplatin-containing regimens (such as FOLFOX). The selected regimen does not include oxaliplatin, so this curve may not reflect your experience. Ask your oncology care team about neuropathy risks specific to your regimen.';

export const TIMELINE_NOTICE =
  'A non-diagnostic educational planning aid. It does not prescribe medical action, dose changes, or dose delays. Always follow your oncology care team\'s guidance.';

// ---------- Cycle phase groupings ----------

export const CYCLE_PHASES = [
  { id: 'early', label: 'Cycle 1-3 Early', min: 1, max: 3 },
  { id: 'mid', label: 'Cycle 4-6 Mid', min: 4, max: 6 },
  { id: 'watch', label: 'Cycle 7-9 Cumulative Watch', min: 7, max: 9 },
  { id: 'late', label: 'Cycle 10-12 Late', min: 10, max: 12 }
];

export function clampCycle(cycle) {
  const n = Number.isFinite(cycle) ? Math.floor(cycle) : 1;
  return clamp(n, CYCLE_MIN, CYCLE_MAX);
}

export function phaseForCycle(cycle) {
  const c = clampCycle(cycle);
  for (const phase of CYCLE_PHASES) {
    if (c >= phase.min && c <= phase.max) {
      return phase;
    }
  }
  return CYCLE_PHASES[0];
}

// ---------- Educational reference curves ----------

// Acute cold-trigger window intensity for a given cycle (0..1).
// The acute Days 1-5 cold-dysesthesia peak recurs after every infusion; the
// cumulative baseline sensitivity adds a slowly rising floor across cycles.
// Educational heuristic built on the same acuteSensitivity/baselineSensitivity
// model used by the Thermal Trigger Risk Index.
export function acuteWindowIntensity(cycle) {
  const c = clampCycle(cycle);
  const acute = acuteSensitivity(3); // per-infusion acute peak, ~1.0
  const baseline = baselineSensitivity(c); // 0.15 per cycle beyond first, cap 0.6
  return clamp((acute + baseline) / 1.6, 0, 1);
}

// Cumulative persistent sensory neuropathy awareness (0..1).
// Educational reference sigmoid centered near cycle 7-8, reflecting the
// published pattern that persistent between-cycle tingling/numbness rises
// sharply past Cycles 6-8. Not fitted to patient data.
export function cumulativeNeuropathyAwareness(cycle) {
  const c = clampCycle(cycle);
  const x = c - 7.5;
  return clamp(1 / (1 + Math.exp(-0.8 * x)), 0, 1);
}

// ---------- Oncologist visit question prompts ----------

// Plain-language questions to bring to the pre-infusion visit, grouped by
// cycle phase. Every prompt is phrased as something to ASK the care team.
// Nothing here prescribes dose changes, dose delays, or any medical action.
export const VISIT_QUESTIONS = {
  early: [
    'What cold-triggered symptoms should I expect in the first few days after each infusion?',
    'Which daily tasks like buttoning shirts or handling cold items might become harder?',
    'Who should I call if I notice new tingling or numbness between visits?'
  ],
  mid: [
    'Have my cold sensitivities changed since my first few cycles?',
    'Is any numbness or tingling persisting between infusions rather than fading?',
    'What warning signs mean I should call before my next scheduled visit?'
  ],
  watch: [
    'Is the numbness or tingling persisting between cycles, and should we talk about it?',
    'Are fine motor tasks like buttoning shirts or writing becoming harder?',
    'Can we review my cumulative dose and what it means for nerve health?',
    'What signs would tell my care team it is time to discuss adjusting the plan?'
  ],
  late: [
    'How should we monitor my nerve symptoms as treatment continues?',
    'What can I do at home to manage persistent tingling or numbness?',
    'Which warning signs mean I should call between scheduled visits?',
    'What should I expect if treatment continues beyond this cycle?'
  ]
};

export function visitQuestionsForCycle(cycle) {
  const phase = phaseForCycle(cycle);
  return VISIT_QUESTIONS[phase.id] || VISIT_QUESTIONS.early;
}

// ---------- Full timeline model ----------

// Build the complete 12-cycle timeline model. Pure function: same inputs
// always produce the same output.
// config: { activeCycle, regimen, demoData }
export function buildCycleTimelineModel(config) {
  const cfg = config || {};
  const activeCycle = clampCycle(cfg.activeCycle);
  const regimen = normalizeRegimen(cfg.regimen);
  const demoData = Boolean(cfg.demoData);
  const isOxaliplatin = regimen === 'oxaliplatin';

  const cycles = [];
  for (let c = CYCLE_MIN; c <= CYCLE_MAX; c++) {
    const phase = phaseForCycle(c);
    cycles.push({
      cycle: c,
      phaseId: phase.id,
      phaseLabel: phase.label,
      isActive: c === activeCycle,
      acuteIntensity: Math.round(acuteWindowIntensity(c) * 100),
      cumulativeAwareness: Math.round(cumulativeNeuropathyAwareness(c) * 100)
    });
  }

  const activePhase = phaseForCycle(activeCycle);

  return {
    cycles,
    activeCycle,
    activePhase,
    regimen,
    isOxaliplatin,
    questions: visitQuestionsForCycle(activeCycle),
    disclaimer: CURVE_DISCLAIMER,
    nonOxaliplatinDisclosure: isOxaliplatin ? null : NON_OXALIPLATIN_DISCLOSURE,
    notice: TIMELINE_NOTICE,
    demoData,
    demoDataStamp: demoData ? DEMO_DATA_STAMP : null
  };
}

// ---------- SVG curve builder ----------

// Theme-aware paint with light-theme fallbacks (same approach as
// seven-day-strip.js and charts.js).
const PAINT = {
  ink: 'var(--ink, #2d1f2a)',
  muted: 'var(--ink-muted, #64525d)',
  surface: 'var(--surface, #fffdfb)',
  axis: 'var(--rule-strong, #94828b)',
  grid: 'var(--rule, #e4d8d0)',
  acute: 'var(--series-cold, #b8481c)',
  cumulative: 'var(--series-blood, #83306a)',
  window: 'var(--tint-window, #f3e6ee)',
  stampText: 'var(--text-high, #7d1234)',
  stampBg: 'var(--tint-high, #f5d9e0)',
  stampBorder: 'var(--alert, #8f1534)',
  activeBg: 'var(--plum-fill, #6b2a4e)',
  activeText: 'var(--on-plum, #fffaf7)'
};

function round2(value) {
  return Math.round(value * 100) / 100;
}

function textEl(x, y, content, size, options = {}) {
  return (
    '<text x="' + round2(x) + '" y="' + round2(y) + '" text-anchor="' + (options.anchor || 'middle') +
    '" font-size="' + round2(size) + '" fill="' + (options.fill || PAINT.ink) + '"' +
    (options.weight ? ' font-weight="' + options.weight + '"' : '') +
    (options.transform ? ' transform="' + options.transform + '"' : '') +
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

function circleEl(cx, cy, r, fill, extra = '') {
  return (
    '<circle cx="' + round2(cx) + '" cy="' + round2(cy) + '" r="' + round2(r) +
    '" fill="' + fill + '"' + extra + '/>'
  );
}

function pathEl(d, stroke, extra = '') {
  return (
    '<path d="' + d + '" fill="none" stroke="' + stroke +
    '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"' + extra + '/>'
  );
}

// Render the 12-cycle cumulative neuropathy and acute cold-window curve as a
// pure SVG string followed by a wrapping HTML legend (P1 #19). All dynamic
// text is escaped. Layout guarantees:
//   - the demo stamp occupies its own top band and the disclaimer sits on a
//     separate line below it, so the stamp never covers the disclaimer,
//   - the rotated y-axis label emits its transform and sits outside the
//     tick labels,
//   - the legend is HTML with flex-wrap below the SVG, so keys never clip
//     on 320/390px screens.
// model: result of buildCycleTimelineModel
// options: { width, fontSize, title }
export function buildCycleTimelineSvg(model, options = {}) {
  const width = options.width || 680;
  const font = options.fontSize || 12;
  const title = options.title || 'Cycle 1-12 cumulative neuropathy and acute cold-window curve';
  const cycles = model.cycles || [];

  const padLeft = font * 3.2;
  const padRight = font * 1.2;
  // Top band: stamp row (font * 2.3) plus a separate disclaimer line.
  const padTop = font * 6.4;
  const padBottom = font * 5.2; // room for cycle labels + x-axis title in separate bands
  const plotW = width - padLeft - padRight;
  const plotH = font * 14;
  const height = padTop + plotH + padBottom;
  const plotBottom = padTop + plotH;

  const colW = cycles.length > 0 ? plotW / cycles.length : plotW;
  const xForCycle = (c) => padLeft + colW * (c - 1) + colW / 2;
  const yForValue = (v) => plotBottom - (clamp(v, 0, 100) / 100) * plotH;

  const parts = [];
  parts.push(
    '<svg viewBox="0 0 ' + width + ' ' + round2(height) + '" width="' + width + '" height="' + round2(height) +
    '" role="img" aria-label="' + escapeHtml(title) + '">'
  );
  parts.push('<title>' + escapeHtml(title) + '</title>');

  // Demo-data stamp (preset data only), in its own top band, capped to the
  // plot width so it never starts outside the box on narrow screens.
  if (model.demoData) {
    const stampW = Math.min(font * 21, Math.max(font * 8, width - padLeft - padRight));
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

  // Disclaimer on its own line below the stamp band, never overlapped.
  parts.push(textEl(padLeft, font * 3.6, model.disclaimer, font * 0.82, { anchor: 'start', fill: PAINT.muted, weight: 600 }));

  // Horizontal gridlines at 0, 25, 50, 75, 100.
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = yForValue(tick);
    parts.push(lineEl(padLeft, y, width - padRight, y, PAINT.grid));
    parts.push(textEl(padLeft - font * 0.5, y + font * 0.35, String(tick), font * 0.85, { anchor: 'end', fill: PAINT.muted }));
  }

  // Y-axis label, rotated via an emitted transform and placed left of the
  // tick labels so it never crosses tick 50.
  const axisLabelX = font * 0.9;
  const axisLabelY = padTop + plotH / 2;
  parts.push(textEl(axisLabelX, axisLabelY, 'Awareness (0-100)', font * 0.85, {
    anchor: 'middle', fill: PAINT.muted,
    transform: 'rotate(-90 ' + round2(axisLabelX) + ' ' + round2(axisLabelY) + ')'
  }));

  // Phase background bands.
  for (const phase of CYCLE_PHASES) {
    const x1 = padLeft + colW * (phase.min - 1);
    const x2 = padLeft + colW * phase.max;
    if (phase.id === 'watch') {
      parts.push(rectEl(x1, padTop, x2 - x1, plotH, PAINT.window, ' rx="' + round2(font * 0.3) + '"'));
    }
  }

  // Active cycle highlight column.
  if (model.activeCycle >= CYCLE_MIN && model.activeCycle <= CYCLE_MAX) {
    const ax = padLeft + colW * (model.activeCycle - 1);
    parts.push(rectEl(ax + 1, padTop, colW - 2, plotH, 'var(--plum-tint, #f5e8ea)', ' rx="' + round2(font * 0.3) + '"'));
  }

  // Cumulative neuropathy awareness line (rising sigmoid).
  const cumPoints = cycles.map((c) => ({ x: xForCycle(c.cycle), y: yForValue(c.cumulativeAwareness) }));
  const cumPath = cumPoints.map((p, i) => (i === 0 ? 'M' : 'L') + round2(p.x) + ' ' + round2(p.y)).join(' ');
  parts.push(pathEl(cumPath, PAINT.cumulative));
  for (let i = 0; i < cumPoints.length; i++) {
    const c = cycles[i];
    parts.push(
      circleEl(cumPoints[i].x, cumPoints[i].y, c.isActive ? 5.5 : 3, PAINT.cumulative,
        ' stroke="' + PAINT.surface + '" stroke-width="' + (c.isActive ? 2 : 1) + '"') +
      '<title>' + escapeHtml('Cycle ' + c.cycle + ': cumulative awareness ' + c.cumulativeAwareness + ' of 100') + '</title>'
    );
  }

  // Acute cold-window intensity bars (per-cycle Days 1-5 trigger window).
  const barW = Math.min(colW * 0.5, font * 2.8);
  for (let i = 0; i < cycles.length; i++) {
    const c = cycles[i];
    const cx = xForCycle(c.cycle);
    const barH = (c.acuteIntensity / 100) * plotH;
    const barY = plotBottom - barH;
    parts.push(rectEl(cx - barW / 2, barY, barW, barH, PAINT.acute, ' rx="' + round2(font * 0.2) + '" fill-opacity="0.55"'));
    parts.push(
      '<title>' + escapeHtml('Cycle ' + c.cycle + ': acute cold-window intensity ' + c.acuteIntensity + ' of 100') + '</title>'
    );
  }

  // Cycle number labels along the bottom.
  for (let i = 0; i < cycles.length; i++) {
    const c = cycles[i];
    const cx = xForCycle(c.cycle);
    if (c.isActive) {
      const badgeW = font * 2.4;
      parts.push(rectEl(cx - badgeW / 2, plotBottom + font * 0.5, badgeW, font * 1.7, PAINT.activeBg, ' rx="' + round2(font * 0.5) + '"'));
      parts.push(textEl(cx, plotBottom + font * 1.75, String(c.cycle), font * 0.95, { fill: PAINT.activeText, weight: 700 }));
    } else {
      parts.push(textEl(cx, plotBottom + font * 1.75, String(c.cycle), font * 0.9, { fill: PAINT.muted, weight: 600 }));
    }
  }

  // X-axis label, in its own band below the cycle number labels.
  parts.push(textEl(padLeft + plotW / 2, height - font * 0.6, 'Treatment cycle', font, { fill: PAINT.muted }));

  parts.push('</svg>');

  // Wrapping HTML legend below the SVG (P1 #19): flex-wrap keeps every key
  // visible on 320/390px screens instead of clipping outside the SVG.
  parts.push(
    '<div class="chart-legend cycle-timeline-legend">' +
    '<span class="chart-legend-item"><span class="chart-legend-swatch chart-legend-swatch-bar" style="background:' +
    PAINT.acute + ';opacity:0.55"></span>Acute cold window (Days 1-5 each cycle)</span>' +
    '<span class="chart-legend-item"><span class="chart-legend-swatch chart-legend-swatch-line" style="background:' +
    PAINT.cumulative + '"></span>Cumulative persistent neuropathy awareness</span>' +
    '</div>'
  );
  return parts.join('');
}

// Plain-text caption describing the timeline honestly for screen readers and
// print. Returned as a string; the app assigns it via textContent.
export function buildCycleTimelineCaption(model) {
  const lines = [];
  lines.push(
    'Cycle ' + model.activeCycle + ' of 12 selected (' + model.activePhase.label + ').'
  );
  if (model.isOxaliplatin) {
    lines.push(
      'The curve plots two educational reference trajectories across Cycles 1 to 12: ' +
      'the acute cold-trigger window that peaks Days 1 to 5 after each oxaliplatin infusion, ' +
      'and cumulative persistent sensory neuropathy awareness that rises sharply past Cycles 6 to 8.'
    );
  } else {
    lines.push(model.nonOxaliplatinDisclosure);
  }
  lines.push(model.disclaimer + '.');
  if (model.demoData) {
    lines.push(DEMO_DATA_STAMP + '. Preset scenario data, not a real patient.');
  }
  lines.push(model.notice);
  return lines.join(' ');
}
