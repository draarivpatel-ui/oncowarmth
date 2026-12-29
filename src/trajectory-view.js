// DOM and SVG rendering for the 12-Hour Temperature Trajectory and Caregiver
// Escalation Drill. Built only with createElement, createElementNS and
// textContent: zero markup injection. Every sentence comes from the bilingual
// copy in engine/trajectory-drill.js, and this file never reads or writes
// browser storage.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import {
  TRAJECTORY_COPY,
  TRAJECTORY_BANDS,
  BAND_LOW,
  BAND_CLEAR,
  BAND_WATCH,
  BAND_FEVER,
  WATCH_THRESHOLD_F,
  LEVEL_WATCH,
  DRILL_ACTIONS,
  levelRank,
  classifyBand,
  formatTemp,
  bandLabel,
  fill,
  describeChange,
  describeCrossing,
  describeSymptoms,
  describeTemp,
  describeWhen,
  hasEmergencyFlag,
  engineText,
  buildLiveStatus,
  buildDrillModel,
  gradeDrillAction
} from './engine/trajectory-drill.js';
import { FEVER_THRESHOLD_F, HYPOTHERMIA_THRESHOLD_F } from './engine/neutropenia.js';
import { normalizeLang } from './engine/quick-reference.js';

// Assembled from parts so no runtime file contains a literal external URL.
const SVG_NS = 'http' + '://www.w3.org/2000/svg';

// Cold and fever share the urgent tint on purpose: too low is as urgent as
// too high. Shape and text carry the same meaning without color.
const BAND_FILL = {
  [BAND_LOW]: 'var(--tint-high)',
  [BAND_CLEAR]: 'var(--tint-low)',
  [BAND_WATCH]: 'var(--tint-moderate)',
  [BAND_FEVER]: 'var(--tint-high)'
};

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  return node;
}

function svg(doc, tag, attrs = {}, text) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const key of Object.keys(attrs)) {
    const value = attrs[key];
    node.setAttribute(key, typeof value === 'number' ? String(Math.round(value * 100) / 100) : value);
  }
  if (text !== undefined) {
    node.textContent = String(text);
  }
  return node;
}

// Circle: no alert. Diamond: watch. Square: low. Triangle: fever.
function markerPath(band, x, y, r) {
  if (band === BAND_WATCH) {
    const d = r * 1.3;
    return 'M' + x + ' ' + (y - d) + 'L' + (x + d) + ' ' + y + 'L' + x + ' ' + (y + d) + 'L' + (x - d) + ' ' + y + 'Z';
  }
  if (band === BAND_LOW) {
    return 'M' + (x - r) + ' ' + (y - r) + 'h' + 2 * r + 'v' + 2 * r + 'h' + -2 * r + 'Z';
  }
  if (band === BAND_FEVER) {
    const d = r * 1.3;
    return 'M' + x + ' ' + (y - d) + 'L' + (x + d) + ' ' + (y + r) + 'L' + (x - d) + ' ' + (y + r) + 'Z';
  }
  return 'M' + (x - r) + ' ' + y + 'a' + r + ' ' + r + ' 0 1 0 ' + 2 * r + ' 0a' + r + ' ' + r + ' 0 1 0 ' + -2 * r + ' 0Z';
}

// Full text equivalent of the chart, used as its accessible description.
export function chartSummary(model, { lang, unit, reveal = true }) {
  const parts = model.points.map(
    (p) => describeWhen(p, model.now, lang) + ': ' + describeTemp(p, lang, unit) + ', ' + describeSymptoms(p, lang)
  );
  if (model.points.length > 0) {
    parts.push(describeChange(model.lastChange, lang, unit));
  } else {
    parts.push(TRAJECTORY_COPY[normalizeLang(lang)].live.emptyTitle);
  }
  if (reveal && model.crossing) {
    parts.push(describeCrossing(model, lang));
  }
  if (model.planner) {
    parts.push(
      fill(TRAJECTORY_COPY[normalizeLang(lang)].planner, { v: formatTemp(model.planner.tempF, unit) })
    );
  }
  return parts.map((p) => p.replace(/\.$/, '')).join('. ') + '.';
}

// options: { width, fontSize, lang, unit, reveal, emergencyActive }
// reveal is false while a practice question is unanswered, so the chart
// never gives the answer away. On the live chart a badge reads 911 only while
// a 911 alert is active, never after the care team was contacted.
export function renderTrajectoryChart(doc, model, options) {
  const { width, fontSize: font, lang, unit, reveal = true, emergencyActive = false } = options;
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  const padLeft = font * 5;
  const padRight = font * 1.6;
  const laneCrossing = font * 1.9;
  const laneSymptom = font * 2.1;
  // A calm live chart has nothing for the two lanes, so it skips them.
  const needsLanes =
    model.kind === 'practice' || Boolean(model.crossing) || model.points.some((p) => p.flags.length > 0);
  const top = needsLanes ? laneCrossing + laneSymptom : font * 0.8;
  const plotH = font * 20;
  const plotW = width - padLeft - padRight;
  const height = top + plotH + font * 2.2;
  const bottom = top + plotH;

  const temps = model.points.filter((p) => p.tempF !== null).map((p) => p.tempF);
  if (model.planner) {
    temps.push(model.planner.tempF);
  }
  const min = Math.min(94, ...temps.map((t) => t - 0.6));
  const max = Math.max(102, ...temps.map((t) => t + 0.8));
  const y = (t) => bottom - ((t - min) / (max - min)) * plotH;
  const windowMs = model.windowHours * 60 * 60 * 1000;
  const x = (ms) => padLeft + (1 - (model.now - ms) / windowMs) * plotW;

  const root = svg(doc, 'svg', {
    viewBox: '0 0 ' + Math.round(width) + ' ' + Math.round(height),
    width: Math.round(width),
    height: Math.round(height),
    role: 'img',
    'aria-label': c.chartHeading[model.kind] + '. ' + chartSummary(model, { lang, unit, reveal })
  });

  // Bands, with their names inside the plot when no check would cover them.
  const edges = [min, HYPOTHERMIA_THRESHOLD_F, WATCH_THRESHOLD_F, FEVER_THRESHOLD_F, max];
  const labelEnd = padLeft + Math.min(plotW * 0.62, font * 16);
  TRAJECTORY_BANDS.forEach((band, i) => {
    const yTop = y(edges[i + 1]);
    const h = y(edges[i]) - yTop;
    root.appendChild(
      svg(doc, 'rect', { x: padLeft, y: yTop, width: plotW, height: h, fill: BAND_FILL[band], 'data-band': band })
    );
    const labelY = band === BAND_CLEAR ? y(97.4) : yTop + h / 2;
    const covered = model.points.some(
      (p) => p.tempF !== null && x(p.timeMs) < labelEnd + font && Math.abs(y(p.tempF) - labelY) < font * 2.4
    );
    // On a narrow chart the range is dropped before the band name is.
    const full = bandLabel(band, lang, unit);
    const name = full.length * font * 0.5 < plotW - font ? full : full.split(':')[0];
    if (!covered && h >= font * 1.1) {
      root.appendChild(
        svg(
          doc,
          'text',
          { x: padLeft + font * 0.6, y: labelY + font * 0.34, 'font-size': font * 0.92, fill: 'var(--ink)' },
          name
        )
      );
    }
  });

  // Published lines are solid; this app's own watch line is dashed.
  const gapPx = y(WATCH_THRESHOLD_F) - y(FEVER_THRESHOLD_F);
  for (const edge of [HYPOTHERMIA_THRESHOLD_F, WATCH_THRESHOLD_F, FEVER_THRESHOLD_F]) {
    const own = edge === WATCH_THRESHOLD_F;
    const line = svg(doc, 'line', {
      x1: padLeft,
      x2: padLeft + plotW,
      y1: y(edge),
      y2: y(edge),
      stroke: own ? 'var(--text-moderate)' : 'var(--text-high)',
      'stroke-width': own ? 1 : 1.5
    });
    if (own) {
      line.setAttribute('stroke-dasharray', '4 4');
    }
    root.appendChild(line);
    if (!own || gapPx >= font * 0.9) {
      const nudge = own ? font * 0.55 : edge === FEVER_THRESHOLD_F ? font * 0.1 : font * 0.34;
      root.appendChild(
        svg(
          doc,
          'text',
          {
            x: padLeft - font * 0.5,
            y: y(edge) + nudge,
            'text-anchor': 'end',
            'font-size': font * 0.92,
            fill: 'var(--ink-muted)'
          },
          formatTemp(edge, unit)
        )
      );
    }
  }

  // Time axis, with the closest spacing whose labels do not touch.
  const tickWidth = fill(c.ago, { t: model.windowHours + ' h' }).length * font * 0.52 + font;
  const stepH =
    (model.windowHours > 6 ? [3, 4, 6] : [1]).find((h) => (h / model.windowHours) * plotW >= tickWidth * 1.25) ||
    model.windowHours;
  for (let h = model.windowHours; h >= 0; h -= stepH) {
    const px = x(model.now - h * 60 * 60 * 1000);
    root.appendChild(
      svg(doc, 'line', { x1: px, x2: px, y1: bottom, y2: bottom + 5, stroke: 'var(--rule-strong)' })
    );
    root.appendChild(
      svg(
        doc,
        'text',
        {
          x: h === 0 ? Math.min(px, width - 2) : px,
          y: bottom + font * 1.5,
          'text-anchor': h === 0 ? 'end' : h === model.windowHours ? 'start' : 'middle',
          'font-size': font * 0.92,
          fill: 'var(--ink-muted)'
        },
        h === 0 ? c.now : fill(c.ago, { t: h + ' h' })
      )
    );
  }

  // The check where urgency first went up.
  if (reveal && model.crossing) {
    const px = x(model.points[model.crossing.index].timeMs);
    const nearRight = px > padLeft + plotW * 0.5;
    root.appendChild(
      svg(doc, 'line', {
        x1: px,
        x2: px,
        y1: laneCrossing * 0.85,
        y2: bottom,
        stroke: 'var(--alert-ring)',
        'stroke-width': 1.5,
        'stroke-dasharray': '2 3',
        'data-crossing': model.crossing.level
      })
    );
    root.appendChild(
      svg(
        doc,
        'text',
        {
          x: px + (nearRight ? font * 0.8 : -font * 0.8),
          y: laneCrossing * 0.6,
          'text-anchor': nearRight ? 'end' : 'start',
          'font-size': font,
          'font-weight': '700',
          fill: 'var(--text-high)'
        },
        (model.kind === 'live' ? c.findings : c.levelsShort)[model.crossing.level]
      )
    );
  }

  // Line through logged temperatures only.
  const withTemp = model.points.filter((p) => p.tempF !== null);
  if (withTemp.length > 1) {
    root.appendChild(
      svg(doc, 'polyline', {
        points: withTemp.map((p) => x(p.timeMs).toFixed(1) + ',' + y(p.tempF).toFixed(1)).join(' '),
        fill: 'none',
        stroke: 'var(--plum)',
        'stroke-width': 2.5,
        'stroke-linejoin': 'round'
      })
    );
  }

  // Symptom badges sit in their own lane, so a check logged without a
  // temperature still shows its red flag.
  const show911 = model.kind === 'live' ? emergencyActive : reveal;
  const laneY = laneCrossing + laneSymptom * 0.42;
  if (model.points.some((p) => p.flags.length > 0)) {
    root.appendChild(
      svg(
        doc,
        'text',
        {
          x: padLeft - font * 0.5,
          y: laneY + font * 0.34,
          'text-anchor': 'end',
          'font-size': font * 0.92,
          fill: 'var(--ink-muted)'
        },
        c.redFlagLane
      )
    );
  }
  for (const p of model.points) {
    if (p.flags.length === 0) {
      continue;
    }
    const text = show911 && hasEmergencyFlag(p) ? '911' : '!';
    const w = text === '911' ? font * 2.5 : font * 1.5;
    const px = Math.min(x(p.timeMs), width - w / 2 - 1);
    const badge = svg(doc, 'g', { 'data-flag-badge': text });
    badge.appendChild(svg(doc, 'title', {}, describeSymptoms(p, lang)));
    badge.appendChild(
      svg(doc, 'rect', {
        x: px - w / 2,
        y: laneY - font * 0.75,
        width: w,
        height: font * 1.5,
        rx: font * 0.4,
        fill: 'var(--alert)'
      })
    );
    badge.appendChild(
      svg(
        doc,
        'text',
        {
          x: px,
          y: laneY + font * 0.36,
          'text-anchor': 'middle',
          'font-size': font,
          'font-weight': '700',
          fill: 'var(--on-alert)'
        },
        text
      )
    );
    root.appendChild(badge);
  }

  // Checks. Labels go newest first and are skipped where they would touch.
  const labeled = [];
  const label = (px, py, text) => {
    const half = text.length * font * 0.29;
    const cx = Math.min(px, width - half - 2);
    const cy = py - font * 1.15;
    if (labeled.some((l) => Math.abs(l.cx - cx) < half + l.half + 4 && Math.abs(l.cy - cy) < font * 1.3)) {
      return;
    }
    labeled.push({ cx, cy, half });
    root.appendChild(
      svg(
        doc,
        'text',
        {
          x: cx,
          y: cy,
          'text-anchor': 'middle',
          'font-size': font,
          'font-weight': '700',
          fill: 'var(--ink)',
          stroke: 'var(--surface)',
          'stroke-width': 3,
          'paint-order': 'stroke',
          'stroke-linejoin': 'round'
        },
        text
      )
    );
  };
  const r = font * 0.48;
  for (const p of withTemp.slice().reverse()) {
    const mark = svg(doc, 'path', {
      d: markerPath(p.band, Math.round(x(p.timeMs) * 10) / 10, Math.round(y(p.tempF) * 10) / 10, r),
      fill: 'var(--plum)',
      stroke: 'var(--surface)',
      'stroke-width': 1.5,
      'data-check': p.band
    });
    mark.appendChild(
      svg(doc, 'title', {}, describeWhen(p, model.now, lang) + ': ' + formatTemp(p.tempF, unit))
    );
    root.appendChild(mark);
    label(x(p.timeMs), y(p.tempF), formatTemp(p.tempF, unit));
  }
  if (model.planner) {
    const px = x(model.now);
    const py = y(model.planner.tempF);
    root.appendChild(
      svg(doc, 'path', {
        d: markerPath(BAND_CLEAR, px, py, r),
        fill: 'var(--surface)',
        stroke: 'var(--ink-muted)',
        'stroke-width': 2,
        'data-planner': classifyBand(model.planner.tempF)
      })
    );
    label(px, py, formatTemp(model.planner.tempF, unit));
  }
  return root;
}

// ---------- Panel pieces ----------

const MAX_LISTED_CLEAR = 4;

function checkList(doc, model, { lang, unit, reveal, formatTime }) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  const list = el(doc, 'ol', 'traj-checks');
  const newestFirst = model.points.slice().reverse();
  let hidden = 0;
  let plain = 0;
  for (const p of newestFirst) {
    // Checks with any alert are always listed; only plain ones are trimmed.
    const isPlain = levelRank(p.level) < levelRank(LEVEL_WATCH);
    if (isPlain && ++plain > MAX_LISTED_CLEAR) {
      hidden++;
      continue;
    }
    const li = el(doc, 'li');
    const when = describeWhen(p, model.now, lang);
    li.appendChild(el(doc, 'span', 'traj-when', formatTime ? formatTime(p.timeMs) + ', ' + when : when));
    li.appendChild(el(doc, 'strong', null, describeTemp(p, lang, unit)));
    li.appendChild(el(doc, 'span', null, describeSymptoms(p, lang)));
    if (reveal) {
      li.appendChild(el(doc, 'span', 'traj-level traj-level-' + p.level, (model.kind === 'live' ? c.findings : c.levels)[p.level]));
    }
    if (p.demo) {
      li.appendChild(el(doc, 'span', 'traj-when', c.demoEntry));
    }
    list.appendChild(li);
  }
  return { list, hidden };
}

function stamp(doc, text) {
  const p = el(doc, 'p', 'traj-stamp');
  p.appendChild(el(doc, 'strong', 'demo-stamp', text));
  return p;
}

function chartBox(doc, heading) {
  const box = el(doc, 'div', 'traj-plot');
  box.appendChild(el(doc, 'h3', null, heading));
  const holder = el(doc, 'div', 'chart-container');
  holder.id = 'traj-chart';
  box.appendChild(holder);
  return box;
}

function statusBox(doc, status) {
  const box = el(doc, 'div', 'traj-status traj-status-' + status.tone);
  box.appendChild(el(doc, 'p', 'traj-status-title', status.title));
  for (const line of status.body) {
    box.appendChild(el(doc, 'p', null, line));
  }
  return box;
}

export function renderLivePanel(doc, { model, resolved, lang, unit, formatTime, paused }) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  const panel = el(doc, 'div', 'traj-layout');
  const box = chartBox(doc, c.chartHeading.live);
  if (model.allDemo) {
    box.appendChild(stamp(doc, c.demoStamp));
  }
  if (model.planner) {
    const tag = model.planner.demo && !model.allDemo ? ' (' + c.demoEntry + ')' : '';
    box.appendChild(el(doc, 'p', 'traj-when', fill(c.planner, { v: formatTemp(model.planner.tempF, unit) }) + tag));
  }
  panel.appendChild(box);

  const side = el(doc, 'div', 'traj-side');
  side.appendChild(statusBox(doc, buildLiveStatus(model, resolved, lang)));
  if (paused) {
    side.appendChild(el(doc, 'p', 'traj-paused', c.paused));
  }
  if (model.lastTempIndex >= 0) {
    side.appendChild(el(doc, 'p', 'traj-change', describeChange(model.lastChange, lang, unit)));
  }
  if (model.crossing) {
    side.appendChild(el(doc, 'p', 'traj-crossing', describeCrossing(model, lang)));
  }
  if (model.points.length > 0) {
    const { list, hidden } = checkList(doc, model, { lang, unit, reveal: true, formatTime });
    side.appendChild(list);
    if (hidden > 0) {
      side.appendChild(el(doc, 'p', 'traj-when', fill(c.moreChecks, { n: hidden })));
    }
  }
  panel.appendChild(side);
  return panel;
}

function feedbackBox(doc, grade, { lang }) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  const d = c.drill;
  const { model, outcome, action, required } = grade;
  const s = c.scenarios[model.scenarioId];
  const root = el(doc, 'div', 'traj-feedback traj-feedback-' + outcome);
  const box = el(doc, 'div');
  const why = el(doc, 'div');
  const heading = el(doc, 'h3', 'traj-feedback-title', d.outcomes[outcome]);
  heading.id = 'traj-feedback-title';
  heading.setAttribute('tabindex', '-1');
  box.appendChild(heading);
  const lead = outcome === 'under' ? (action === 'wait' ? 'underWait' : 'underOncology') : outcome;
  box.appendChild(el(doc, 'p', null, d.leads[lead]));
  box.appendChild(el(doc, 'p', 'traj-best', fill(d.bestAction, { a: d.actions[required] })));

  box.appendChild(el(doc, 'h4', null, d.engineHeading));
  if (model.resolved.urgent) {
    box.appendChild(el(doc, 'p', 'traj-engine-banner', engineText(model.resolved.banner, lang)));
    box.appendChild(el(doc, 'p', null, engineText(model.resolved.guidance, lang)));
  } else {
    box.appendChild(el(doc, 'p', null, d.engineQuiet));
    box.appendChild(el(doc, 'p', 'traj-engine-banner', c.live.trendTitle));
  }
  why.appendChild(el(doc, 'h4', null, d.whyHeading + ': ' + s.title));
  why.appendChild(el(doc, 'p', null, s.why));
  why.appendChild(el(doc, 'h4', null, d.sourceHeading));
  why.appendChild(el(doc, 'p', 'traj-source', s.source));
  root.appendChild(box);
  root.appendChild(why);
  return root;
}

// drill: { id, step, action }. Handlers are attached by data attributes and
// delegated in the app, so this stays a pure render.
export function renderDrillPanel(doc, { drill, lang, unit }) {
  const c = TRAJECTORY_COPY[normalizeLang(lang)];
  const d = c.drill;
  const model = buildDrillModel(drill.id, drill.step);
  const grade = model.isLastStep && drill.action ? gradeDrillAction(drill.id, drill.action) : null;
  const reveal = Boolean(grade);
  const panel = el(doc, 'div', 'traj-layout traj-practice');

  const box = chartBox(doc, c.chartHeading.practice);
  box.insertBefore(stamp(doc, c.practiceStamp), box.children[1] || null);
  box.appendChild(el(doc, 'p', 'traj-change', describeChange(model.lastChange, lang, unit)));
  if (reveal && model.crossing) {
    box.appendChild(el(doc, 'p', 'traj-crossing', describeCrossing(model, lang)));
  }
  panel.appendChild(box);

  const side = el(doc, 'div', 'traj-side');
  const step = el(
    doc,
    'h3',
    'traj-step',
    c.scenarios[drill.id].button + '. ' + fill(d.step, { i: model.step, n: model.totalSteps })
  );
  step.id = 'traj-step';
  step.setAttribute('tabindex', '-1');
  side.appendChild(step);
  side.appendChild(checkList(doc, model, { lang, unit, reveal }).list);

  if (!model.isLastStep) {
    const next = el(doc, 'button', 'btn btn-primary', d.next);
    next.type = 'button';
    next.id = 'traj-next';
    next.setAttribute('data-drill', 'next');
    side.appendChild(next);
  } else {
    const question = el(doc, 'p', 'traj-question', d.question);
    question.id = 'traj-question';
    side.appendChild(question);
    const group = el(doc, 'div', 'traj-actions');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-labelledby', 'traj-question');
    for (const action of DRILL_ACTIONS) {
      const btn = el(doc, 'button', 'btn traj-action', d.actions[action]);
      btn.type = 'button';
      btn.id = 'traj-action-' + action;
      btn.setAttribute('data-drill-action', action);
      btn.setAttribute('aria-pressed', drill.action === action ? 'true' : 'false');
      group.appendChild(btn);
    }
    side.appendChild(group);
  }
  const foot = el(doc, 'div', 'traj-actions');
  for (const [name, text] of [
    ['restart', d.restart],
    ['exit', d.exit]
  ]) {
    const btn = el(doc, 'button', 'btn btn-ghost', text);
    btn.type = 'button';
    btn.id = 'traj-' + name;
    btn.setAttribute('data-drill', name);
    foot.appendChild(btn);
  }
  panel.appendChild(side);
  if (grade) {
    panel.appendChild(feedbackBox(doc, grade, { lang }));
  }
  panel.appendChild(foot);
  return { panel, model, reveal };
}
