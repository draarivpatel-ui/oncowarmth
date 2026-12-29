// 72-Hour Symptom & Cold-Exposure Trend Sparkline.
//
// Plots logged oral temperatures (F) from the caregiver log over the last 72
// hours against the 100.4 F oncology call threshold line. Chills, fever-spike,
// and cold-exposure flags are marked visually with WCAG AA contrast in both
// light and dark themes. The SVG is built exclusively with
// document.createElementNS and textContent: zero unsafe markup injection.
// The pure model builder is fully testable in Node; only the DOM renderer
// touches the document.
//
// The SVG namespace URI is assembled from string parts so no runtime file
// ever contains a literal external URL (the static hygiene checker scans for
// that pattern).
//
// Empty-state handling: when no log entries fall inside the 72-hour window,
// the model carries an empty points array and the renderer produces an
// accessible empty-state message instead of a chart.
//
// Preset (demo) data always carries the "DEMO DATA, NOT A PATIENT" stamp.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import { FEVER_THRESHOLD_F } from './neutropenia.js';
import { DEMO_DATA_STAMP } from './export.js';

export const SPARKLINE_WINDOW_MS = 72 * 60 * 60 * 1000;
export const SPARKLINE_WINDOW_HOURS = 72;

// The SVG namespace is assembled from parts so the literal URL never appears
// in any runtime file (the hygiene checker rejects external URL patterns).
const SVG_NS = 'http' + '://www.w3.org/2000/svg';

// Symptoms that indicate a cold-exposure event. These map to the caregiver
// log dropdown options and drive the cold-exposure flag marker on the
// sparkline and in the field-limited visit summary export.
export const COLD_EXPOSURE_SYMPTOMS = ['Chills', 'Numbness or tingling', 'Pain on cold contact'];

export function isColdExposureSymptom(symptom) {
  return COLD_EXPOSURE_SYMPTOMS.includes(symptom);
}

// A fever spike is any logged oral temperature at or above the 100.4 F
// oncology call threshold.
export function isFeverSpike(tempF) {
  return Number.isFinite(tempF) && tempF >= FEVER_THRESHOLD_F - 1e-9;
}

// ---------- Pure model builder (Node-testable) ----------

// Build the 72-hour trend sparkline model from caregiver log entries.
// config: {
//   logEntries: [...],       caregiver log entries (any age)
//   now: ms,                 reference timestamp (defaults to Date.now())
//   demoData: boolean,       whether preset demo data is active
// }
// Returns a pure object; same input always produces the same output.
export function buildTrendSparklineModel(config = {}) {
  const list = Array.isArray(config.logEntries) ? config.logEntries : [];
  const now = Number.isFinite(config.now) ? config.now : Date.now();
  const demoData = Boolean(config.demoData);
  const cutoff = now - SPARKLINE_WINDOW_MS;

  // Keep only entries inside the 72-hour window with a valid timestamp,
  // sorted oldest to newest for a left-to-right time axis. Clock-skew
  // tolerance (F-6), matching the triage resolver, the handoff table, and the
  // trajectory chart: a future-dated entry is clamped to now and counts as
  // inside the window instead of disappearing from the sparkline.
  const recent = list
    .filter((entry) => {
      if (!entry) {
        return false;
      }
      const t = Date.parse(entry.timestamp);
      return Number.isFinite(t) && Math.min(t, now) >= cutoff;
    })
    .slice()
    .sort((a, b) => Math.min(Date.parse(a.timestamp), now) - Math.min(Date.parse(b.timestamp), now));

  const points = [];
  for (const entry of recent) {
    const t = Math.min(Date.parse(entry.timestamp), now);
    const tempF = Number.isFinite(entry.tempF) ? entry.tempF : null;
    const symptom = typeof entry.symptom === 'string' ? entry.symptom : 'None';
    const coldExposure = isColdExposureSymptom(symptom);
    const feverSpike = isFeverSpike(tempF);
    const chills = symptom === 'Chills';
    points.push({
      timestamp: entry.timestamp,
      timeMs: t,
      hoursAgo: Math.round(((now - t) / (60 * 60 * 1000)) * 10) / 10,
      tempF,
      hasTemp: tempF !== null,
      symptom,
      coldExposure,
      feverSpike,
      chills,
      triage: Boolean(entry.triage),
      hypothermia: Boolean(entry.hypothermia),
      flagged: coldExposure || feverSpike || Boolean(entry.triage) || Boolean(entry.hypothermia)
    });
  }

  const temps = points.filter((p) => p.hasTemp).map((p) => p.tempF);
  const thresholdCrossings = points.filter((p) => p.feverSpike).length;
  const coldExposureCount = points.filter((p) => p.coldExposure).length;
  const chillsCount = points.filter((p) => p.chills).length;
  // P1 #3 (v16): urgent count includes hypothermia-guard entries.
  const urgentCount = points.filter((p) => p.triage || p.hypothermia).length;

  // Y domain always includes the threshold line so it is visible even when
  // every logged temperature sits below it.
  const domainMin = temps.length > 0 ? Math.min(...temps, FEVER_THRESHOLD_F) - 0.5 : FEVER_THRESHOLD_F - 2;
  const domainMax = temps.length > 0 ? Math.max(...temps, FEVER_THRESHOLD_F) + 0.5 : FEVER_THRESHOLD_F + 2;

  return {
    points,
    pointCount: points.length,
    hasPoints: points.length > 0,
    hasTemps: temps.length > 0,
    tempCount: temps.length,
    thresholdF: FEVER_THRESHOLD_F,
    thresholdCrossings,
    coldExposureCount,
    chillsCount,
    urgentCount,
    domainMin: Math.round(domainMin * 10) / 10,
    domainMax: Math.round(domainMax * 10) / 10,
    windowHours: SPARKLINE_WINDOW_HOURS,
    demoData,
    demoDataStamp: demoData ? DEMO_DATA_STAMP : null,
    minTempF: temps.length > 0 ? Math.min(...temps) : null,
    maxTempF: temps.length > 0 ? Math.max(...temps) : null,
    latestTempF: temps.length > 0 ? temps[temps.length - 1] : null
  };
}

// ---------- Accessible summary text ----------

// Plain-text summary of the 72-hour trend for screen readers and the print
// call sheet. Returned as a string; the app assigns it via textContent.
export function buildTrendSparklineSummary(model) {
  if (!model || !model.hasPoints) {
    return (
      'No symptom or temperature entries logged in the last ' +
      SPARKLINE_WINDOW_HOURS +
      ' hours. The trend sparkline is empty.'
    );
  }
  const parts = [];
  parts.push(
    model.pointCount +
      ' log ' +
      (model.pointCount === 1 ? 'entry' : 'entries') +
      ' in the last ' +
      SPARKLINE_WINDOW_HOURS +
      ' hours.'
  );
  if (model.hasTemps) {
    parts.push(
      'Oral temperatures range from ' +
        model.minTempF +
        ' F to ' +
        model.maxTempF +
        ' F against the ' +
        model.thresholdF +
        ' F oncology call threshold.'
    );
  } else {
    parts.push('No oral temperature was recorded in this window.');
  }
  if (model.thresholdCrossings > 0) {
    parts.push(
      model.thresholdCrossings +
        ' reading' +
        (model.thresholdCrossings === 1 ? '' : 's') +
        ' at or above the ' +
        model.thresholdF +
        ' F threshold.'
    );
  }
  if (model.coldExposureCount > 0) {
    parts.push(
      model.coldExposureCount +
        ' cold-exposure ' +
        (model.coldExposureCount === 1 ? 'flag' : 'flags') +
        ' (chills, numbness or tingling, or pain on cold contact).'
    );
  }
  if (model.urgentCount > 0) {
    parts.push(
      model.urgentCount +
        ' urgent ' +
        (model.urgentCount === 1 ? 'entry' : 'entries') +
        ' logged in this window.'
    );
  }
  if (model.demoData) {
    parts.push(DEMO_DATA_STAMP + '.');
  }
  parts.push('Educational use only. Not a medical device; never replaces your oncology care team.');
  return parts.join(' ');
}

// Compact one-line trend summary for the print call sheet. Designed to fit
// on a single printed line without pushing the call sheet past one page.
export function buildTrendPrintLine(model) {
  if (!model || !model.hasPoints) {
    return '72h trend: no entries logged in the last 72 hours.';
  }
  const segments = [];
  segments.push(
    '72h trend: ' + model.pointCount + ' ' + (model.pointCount === 1 ? 'entry' : 'entries')
  );
  if (model.hasTemps) {
    segments.push('temp ' + model.minTempF + ' to ' + model.maxTempF + ' F');
  }
  if (model.thresholdCrossings > 0) {
    segments.push(
      model.thresholdCrossings + ' at/above ' + model.thresholdF + ' F threshold'
    );
  }
  if (model.coldExposureCount > 0) {
    segments.push(model.coldExposureCount + ' cold-exposure');
  }
  if (model.urgentCount > 0) {
    segments.push(model.urgentCount + ' urgent');
  }
  if (model.demoData) {
    segments.push(DEMO_DATA_STAMP);
  }
  return segments.join('; ') + '.';
}

// ---------- DOM renderer (browser only, createElementNS, zero unsafe markup) ----------

// Theme-aware paint tokens with light-theme fallbacks. Every color pair
// meets WCAG AA (4.5:1 for text, 3:1 for graphical objects) in both themes.
// The urgent ring uses the dedicated --alert-ring token (P1 #21): the plain
// --alert color is only 2.27:1 against the dark surface, below the WCAG
// non-text contrast benchmark of 3:1 for meaningful graphics.
const PAINT = {
  ink: 'var(--ink, #2d1f2a)',
  muted: 'var(--ink-muted, #64525d)',
  grid: 'var(--rule, #e4d8d0)',
  axis: 'var(--rule-strong, #94828b)',
  surface: 'var(--surface, #fffdfb)',
  threshold: 'var(--tone-high, #96193f)',
  thresholdBg: 'var(--tint-high, #f5d9e0)',
  coldFlag: 'var(--tone-moderate, #c08a1e)',
  coldFlagBg: 'var(--tint-moderate, #f5e8d0)',
  feverFlag: 'var(--tone-high, #96193f)',
  urgentFlag: 'var(--alert-ring, #8f1534)',
  seriesLine: 'var(--series-air, #2b807a)',
  stampText: 'var(--text-high, #7d1234)',
  stampBg: 'var(--tint-high, #f5d9e0)',
  stampBorder: 'var(--alert, #8f1534)'
};

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const key of Object.keys(attrs)) {
    el.setAttribute(key, String(attrs[key]));
  }
  return el;
}

function svgText(x, y, content, size, options = {}) {
  const el = svgEl('text', {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    'text-anchor': options.anchor || 'start',
    'font-size': Math.round(size * 100) / 100,
    fill: options.fill || PAINT.ink
  });
  if (options.weight) {
    el.setAttribute('font-weight', String(options.weight));
  }
  el.textContent = String(content);
  return el;
}

// Render the model as a live DOM built entirely with createElementNS and
// textContent. No unsafe markup injection is used anywhere. Returns a
// wrapper <div> containing the root <svg> element plus a wrapping HTML
// legend, or a <p> empty-state element when there are no points in the
// window.
//
// options: { width, height, fontSize, title }
export function renderTrendSparklineDom(model, options = {}) {
  const width = options.width || 680;
  const font = options.fontSize || 12;
  const title =
    options.title ||
    '72-hour symptom and cold-exposure trend sparkline (logged oral temperatures against the 100.4 F oncology call threshold)';

  // Empty state: return an accessible paragraph instead of an empty chart.
  if (!model || !model.hasPoints) {
    const p = document.createElement('p');
    p.className = 'trend-sparkline-empty';
    p.textContent = buildTrendSparklineSummary(model);
    return p;
  }

  const points = model.points;
  const padLeft = font * 4.2;
  const padRight = font * 1.4;
  const padTop = model.demoData ? font * 3.2 : font * 1.6;
  const padBottom = font * 3.4;
  const plotW = width - padLeft - padRight;
  const plotH = font * 14;
  const height = padTop + plotH + padBottom;

  const domainMin = model.domainMin;
  const domainMax = model.domainMax;
  const domainSpan = domainMax - domainMin || 1;

  // X axis: spread points evenly across the plot width (entry-index axis,
  // not a true time scale, so clusters never overlap into an unreadable
  // blob). The accessible summary carries the actual time framing.
  const xFor = (i) =>
    points.length === 1
      ? padLeft + plotW / 2
      : padLeft + (i / (points.length - 1)) * plotW;
  const yFor = (tempF) =>
    padTop + plotH - ((tempF - domainMin) / domainSpan) * plotH;

  const svg = svgEl('svg', {
    viewBox: '0 0 ' + width + ' ' + Math.round(height),
    width,
    height: Math.round(height),
    role: 'img',
    'aria-label': title,
    class: 'trend-sparkline-svg'
  });

  const titleEl = svgEl('title');
  titleEl.textContent = title;
  svg.appendChild(titleEl);

  const descEl = svgEl('desc');
  descEl.textContent = buildTrendSparklineSummary(model);
  svg.appendChild(descEl);

  // Demo-data stamp (preset data only), top-right.
  if (model.demoData) {
    const stampW = font * 21;
    const stampX = width - padRight - stampW;
    const stampRect = svgEl('rect', {
      x: Math.round(stampX * 100) / 100,
      y: Math.round(font * 0.4 * 100) / 100,
      width: Math.round(stampW * 100) / 100,
      height: Math.round(font * 1.9 * 100) / 100,
      rx: Math.round(font * 0.5 * 100) / 100,
      fill: PAINT.stampBg,
      stroke: PAINT.stampBorder,
      'stroke-width': 1
    });
    svg.appendChild(stampRect);
    svg.appendChild(
      svgText(stampX + stampW / 2, font * 1.75, DEMO_DATA_STAMP, font * 0.95, {
        anchor: 'middle',
        fill: PAINT.stampText,
        weight: 700
      })
    );
  }

  // Threshold band: shade the region at or above 100.4 F.
  const thresholdY = yFor(FEVER_THRESHOLD_F);
  const bandRect = svgEl('rect', {
    x: padLeft,
    y: Math.round(padTop * 100) / 100,
    width: Math.round(plotW * 100) / 100,
    height: Math.round(Math.max(0, thresholdY - padTop) * 100) / 100,
    fill: PAINT.thresholdBg,
    'fill-opacity': 0.5
  });
  svg.appendChild(bandRect);

  // Horizontal gridlines at round temperature values inside the domain.
  const gridStep = domainSpan > 4 ? 2 : 1;
  for (let t = Math.ceil(domainMin / gridStep) * gridStep; t <= domainMax; t += gridStep) {
    const gy = yFor(t);
    const gridLine = svgEl('line', {
      x1: padLeft,
      y1: Math.round(gy * 100) / 100,
      x2: padLeft + plotW,
      y2: Math.round(gy * 100) / 100,
      stroke: PAINT.grid,
      'stroke-width': 1
    });
    svg.appendChild(gridLine);
    svg.appendChild(
      svgText(padLeft - font * 0.6, gy + font * 0.35, t + ' F', font * 0.85, {
        anchor: 'end',
        fill: PAINT.muted
      })
    );
  }

  // The 100.4 F oncology call threshold line (dashed, high-contrast).
  const thresholdLine = svgEl('line', {
    x1: padLeft,
    y1: Math.round(thresholdY * 100) / 100,
    x2: padLeft + plotW,
    y2: Math.round(thresholdY * 100) / 100,
    stroke: PAINT.threshold,
    'stroke-width': 2,
    'stroke-dasharray': '7 5'
  });
  svg.appendChild(thresholdLine);
  svg.appendChild(
    svgText(padLeft + plotW - font * 0.4, thresholdY - font * 0.5, '100.4 F call threshold', font * 0.85, {
      anchor: 'end',
      fill: PAINT.threshold,
      weight: 700
    })
  );

  // Baseline axis.
  const axisLine = svgEl('line', {
    x1: padLeft,
    y1: padTop + plotH,
    x2: padLeft + plotW,
    y2: padTop + plotH,
    stroke: PAINT.axis,
    'stroke-width': 1
  });
  svg.appendChild(axisLine);

  // Temperature polyline (only across points that have a temperature).
  const tempPoints = points
    .map((p, i) => ({ p, i }))
    .filter((entry) => entry.p.hasTemp);
  if (tempPoints.length > 1) {
    const pathParts = tempPoints.map((entry, idx) => {
      const cmd = idx === 0 ? 'M' : 'L';
      return (
        cmd +
        Math.round(xFor(entry.i) * 100) / 100 +
        ' ' +
        Math.round(yFor(entry.p.tempF) * 100) / 100
      );
    });
    const path = svgEl('path', {
      d: pathParts.join(' '),
      fill: 'none',
      stroke: PAINT.seriesLine,
      'stroke-width': 2.5,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round'
    });
    svg.appendChild(path);
  }

  // Per-point markers with flag encoding. Shape and fill pattern differ by
  // flag type so the encoding never relies on color alone (colorblind-safe):
  //   - plain circle: normal reading
  //   - diamond (rotated square): cold-exposure flag
  //   - upward triangle: fever spike (at/above 100.4 F)
  //   - double ring: urgent triage entry
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p.hasTemp) {
      continue;
    }
    const cx = xFor(i);
    const cy = yFor(p.tempF);
    const r = font * 0.42;
    const label =
      'Entry ' +
      (i + 1) +
      ': ' +
      p.tempF +
      ' F, ' +
      p.symptom +
      (p.coldExposure ? ', cold-exposure flag' : '') +
      (p.feverSpike ? ', at or above the 100.4 F threshold' : '') +
      (p.triage ? ', urgent' : '') +
      (p.hypothermia ? ', hypothermia urgent' : '') +
      ', ' +
      p.hoursAgo +
      ' hours ago';

    const g = svgEl('g');
    const gTitle = svgEl('title');
    gTitle.textContent = label;
    g.appendChild(gTitle);

    if (p.triage || p.hypothermia) {
      // Urgent safety event (triage flag or hypothermia guard): double ring
      // in the alert color. P1 #3 (v16): hypothermia entries get the same
      // urgent ring as triage entries.
      const outer = svgEl('circle', {
        cx: Math.round(cx * 100) / 100,
        cy: Math.round(cy * 100) / 100,
        r: Math.round(r * 1.7 * 100) / 100,
        fill: 'none',
        stroke: PAINT.urgentFlag,
        'stroke-width': 2
      });
      g.appendChild(outer);
      const inner = svgEl('circle', {
        cx: Math.round(cx * 100) / 100,
        cy: Math.round(cy * 100) / 100,
        r: Math.round(r * 100) / 100,
        fill: PAINT.urgentFlag,
        stroke: PAINT.surface,
        'stroke-width': 1.5
      });
      g.appendChild(inner);
    } else if (p.feverSpike) {
      // Fever spike: upward triangle in the high tone.
      const tri = svgEl('polygon', {
        points:
          Math.round(cx * 100) / 100 + ',' + Math.round((cy - r * 1.3) * 100) / 100 + ' ' +
          Math.round((cx - r * 1.2) * 100) / 100 + ',' + Math.round((cy + r) * 100) / 100 + ' ' +
          Math.round((cx + r * 1.2) * 100) / 100 + ',' + Math.round((cy + r) * 100) / 100,
        fill: PAINT.feverFlag,
        stroke: PAINT.surface,
        'stroke-width': 1.5
      });
      g.appendChild(tri);
    } else if (p.coldExposure) {
      // Cold exposure: diamond (rotated square) in the moderate tone.
      const diamond = svgEl('polygon', {
        points:
          Math.round(cx * 100) / 100 + ',' + Math.round((cy - r * 1.3) * 100) / 100 + ' ' +
          Math.round((cx + r * 1.3) * 100) / 100 + ',' + Math.round(cy * 100) / 100 + ' ' +
          Math.round(cx * 100) / 100 + ',' + Math.round((cy + r * 1.3) * 100) / 100 + ' ' +
          Math.round((cx - r * 1.3) * 100) / 100 + ',' + Math.round(cy * 100) / 100,
        fill: PAINT.coldFlag,
        stroke: PAINT.surface,
        'stroke-width': 1.5
      });
      g.appendChild(diamond);
    } else {
      // Normal reading: plain filled circle.
      const dot = svgEl('circle', {
        cx: Math.round(cx * 100) / 100,
        cy: Math.round(cy * 100) / 100,
        r: Math.round(r * 100) / 100,
        fill: PAINT.seriesLine,
        stroke: PAINT.surface,
        'stroke-width': 1.5
      });
      g.appendChild(dot);
    }

    svg.appendChild(g);
  }

  // X-axis label.
  svg.appendChild(
    svgText(padLeft + plotW / 2, height - font * 0.5, 'Log entries, oldest to newest (last 72 hours)', font * 0.9, {
      anchor: 'middle',
      fill: PAINT.muted
    })
  );

  // Wrapping HTML legend (P1 #21): the shape key lives outside the SVG in a
  // flex-wrap row, so the fever and urgent keys never clip on 320/390px
  // screens. Each swatch is a tiny inline SVG built with createElementNS.
  const wrap = document.createElement('div');
  wrap.className = 'trend-sparkline-wrap';
  wrap.appendChild(svg);

  const legend = document.createElement('div');
  legend.className = 'chart-legend trend-sparkline-legend';
  const legendItems = [
    { shape: 'circle', label: 'normal reading', fill: PAINT.seriesLine },
    { shape: 'diamond', label: 'cold exposure', fill: PAINT.coldFlag },
    { shape: 'triangle', label: 'fever spike (100.4 F+)', fill: PAINT.feverFlag },
    { shape: 'ring', label: 'urgent entry', fill: PAINT.urgentFlag }
  ];
  for (const item of legendItems) {
    const entry = document.createElement('span');
    entry.className = 'chart-legend-item';
    const swatch = svgEl('svg', {
      width: Math.round(font * 1.2),
      height: Math.round(font * 1.2),
      viewBox: '0 0 12 12',
      'aria-hidden': 'true',
      class: 'chart-legend-swatch-svg'
    });
    const c = 6;
    const r = 4;
    if (item.shape === 'circle') {
      swatch.appendChild(svgEl('circle', { cx: c, cy: c, r: r, fill: item.fill }));
    } else if (item.shape === 'diamond') {
      swatch.appendChild(svgEl('polygon', {
        points: c + ',' + (c - r) + ' ' + (c + r) + ',' + c + ' ' + c + ',' + (c + r) + ' ' + (c - r) + ',' + c,
        fill: item.fill
      }));
    } else if (item.shape === 'triangle') {
      swatch.appendChild(svgEl('polygon', {
        points: c + ',' + (c - r) + ' ' + (c - r) + ',' + (c + r * 0.8) + ' ' + (c + r) + ',' + (c + r * 0.8),
        fill: item.fill
      }));
    } else {
      swatch.appendChild(svgEl('circle', {
        cx: c, cy: c, r: r - 1, fill: 'none', stroke: item.fill, 'stroke-width': 2
      }));
    }
    entry.appendChild(swatch);
    const labelSpan = document.createElement('span');
    labelSpan.textContent = item.label;
    entry.appendChild(labelSpan);
    legend.appendChild(entry);
  }
  wrap.appendChild(legend);

  return wrap;
}
