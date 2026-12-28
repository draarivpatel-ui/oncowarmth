// Pure SVG chart helpers. Everything here returns strings or numbers so the
// module is testable in Node without a DOM. Text is always escaped.

import { escapeHtml } from './engine/export.js';

export function scaleLinear(domainMin, domainMax, rangeMin, rangeMax) {
  const dSpan = domainMax - domainMin;
  const rSpan = rangeMax - rangeMin;
  return function scale(value) {
    if (dSpan === 0) {
      return rangeMin + rSpan / 2;
    }
    return rangeMin + ((value - domainMin) / dSpan) * rSpan;
  };
}

export function round2(value) {
  return Math.round(value * 100) / 100;
}

export function linePath(points) {
  if (!points || points.length === 0) {
    return '';
  }
  return points
    .map((p, i) => (i === 0 ? 'M' : 'L') + round2(p.x) + ' ' + round2(p.y))
    .join(' ');
}

// Tick values on round steps (1, 2, 2.5, or 5 times a power of ten) that fall
// inside the domain, so gridlines carry numbers a tired reader can scan.
function niceTicks(min, max, count) {
  if (max <= min) {
    return [min];
  }
  const rough = (max - min) / Math.max(count - 1, 1);
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough - 1e-9);
  const ticks = [];
  for (let i = Math.ceil(min / step - 1e-9); i * step <= max + 1e-9; i++) {
    ticks.push(round2(i * step));
  }
  return ticks;
}

function formatTick(value) {
  return typeof value === 'number' && Math.abs(value) >= 1000
    ? String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : value;
}

// Theme-aware paint. Each value falls back to the light theme color so an
// exported or standalone SVG still renders correctly.
const PAINT = {
  ink: 'var(--ink, #2d1f2a)',
  muted: 'var(--ink-muted, #64525d)',
  grid: 'var(--rule, #e4d8d0)',
  axis: 'var(--rule-strong, #94828b)',
  surface: 'var(--surface, #fffdfb)'
};

function textEl(x, y, content, size, options = {}) {
  return (
    '<text x="' + round2(x) + '" y="' + round2(y) + '" text-anchor="' + (options.anchor || 'start') +
    '" font-size="' + round2(size) + '" fill="' + (options.fill || PAINT.ink) + '"' +
    (options.weight ? ' font-weight="' + options.weight + '"' : '') +
    (options.transform ? ' transform="' + options.transform + '"' : '') +
    '>' + escapeHtml(content) + '</text>'
  );
}

function lineEl(x1, y1, x2, y2, stroke, extra = '') {
  return (
    '<line x1="' + round2(x1) + '" y1="' + round2(y1) + '" x2="' + round2(x2) + '" y2="' + round2(y2) +
    '" stroke="' + stroke + '" stroke-width="1"' + extra + '/>'
  );
}

function rectEl(x, y, w, h, fill, extra = '') {
  return (
    '<rect x="' + round2(x) + '" y="' + round2(y) + '" width="' + round2(Math.max(w, 0)) + '" height="' +
    round2(Math.max(h, 0)) + '" fill="' + fill + '"' + extra + '/>'
  );
}

// Build a multi-series line chart as an SVG string. Two units can share one
// plot with a secondary right-hand axis, or (stacked: true) sit in two aligned
// panels over a shared x axis, which is easier to read.
// config: {
//   width, height, fontSize, title, xLabel, yLabel, y2Label, stacked,
//   xDomain: [min, max], yDomain: [min, max], y2Domain: [min, max] (optional),
//   xTicks: [...], yTicks: [...], y2Ticks: [...],
//   bands: [{ from, to, fill, label?, axis? }]   horizontal y ranges,
//   xBands: [{ from, to, fill, label? }]         vertical x ranges,
//   marker: { x }                                highlighted x position,
//   series: [{ name, color, points: [{x, y}], dashed?, area?, axis?: 'left' | 'right' }]
// }
export function buildLineChart(config) {
  const width = config.width || 640;
  const height = config.height || 300;
  const font = config.fontSize || 12;
  const allSeries = config.series || [];
  const bands = config.bands || [];
  const hasRight = Boolean(config.y2Domain);
  const stacked = Boolean(config.stacked) && hasRight;
  const hasBandLabels = bands.some((b) => b.label);

  // Legend rows wrap so entries never run off a narrow chart.
  const legend = [];
  let legendRows = 0;
  if (!stacked) {
    let lx = font * 0.5;
    legendRows = allSeries.length > 0 ? 1 : 0;
    for (const series of allSeries) {
      const entryW = font * 2.4 + series.name.length * font * 0.56 + font * 1.4;
      if (lx > font && lx + entryW > width) {
        lx = font * 0.5;
        legendRows++;
      }
      legend.push({ series, x: lx, row: legendRows - 1 });
      lx += entryW;
    }
  }

  const pad = {
    left: font * (stacked ? 3.6 : 4.8),
    right: hasBandLabels ? font * 5.4 : hasRight && !stacked ? font * 4.8 : font * 1.2,
    top: stacked ? 0 : font * 0.9 + legendRows * font * 1.7,
    bottom: font * 3.8
  };
  const plotW = width - pad.left - pad.right;
  const plotRight = pad.left + plotW;
  const xScale = scaleLinear(config.xDomain[0], config.xDomain[1], pad.left, plotRight);

  // One panel holding everything, or one panel per axis when stacked.
  const panels = [];
  if (stacked) {
    const header = font * 2.3;
    const gap = font * 0.9;
    const panelH = (height - pad.bottom - header * 2 - gap) / 2;
    panels.push({ axis: 'left', top: header, height: panelH, label: config.yLabel });
    panels.push({ axis: 'right', top: header * 2 + gap + panelH, height: panelH, label: config.y2Label });
  } else {
    panels.push({ axis: 'both', top: pad.top, height: height - pad.top - pad.bottom });
  }
  const plotTop = panels[0].top;
  const plotBottom = panels[panels.length - 1].top + panels[panels.length - 1].height;
  const axisOf = (item) => (item.axis === 'right' && hasRight ? 'right' : 'left');
  const domainFor = (axis) => (axis === 'right' ? config.y2Domain : config.yDomain);
  const ticksFor = (axis) =>
    (axis === 'right' ? config.y2Ticks : config.yTicks) ||
    niceTicks(domainFor(axis)[0], domainFor(axis)[1], 5);

  const parts = [];
  parts.push(
    '<svg viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height +
      '" role="img" aria-label="' + escapeHtml(config.title || 'chart') + '">'
  );
  parts.push('<title>' + escapeHtml(config.title || 'chart') + '</title>');

  for (const panel of panels) {
    const bottom = panel.top + panel.height;
    const mainAxis = panel.axis === 'right' ? 'right' : 'left';
    const scaleFor = (axis) => {
      const d = domainFor(axis);
      return scaleLinear(d[0], d[1], bottom, panel.top);
    };
    const mainScale = scaleFor(mainAxis);
    const inPanel = (item) => panel.axis === 'both' || axisOf(item) === panel.axis;
    const panelSeries = allSeries.filter(inPanel);

    // Fills sit underneath the grid.
    for (const band of bands.filter(inPanel)) {
      const scale = scaleFor(axisOf(band));
      const d = domainFor(axisOf(band));
      const hi = scale(Math.min(band.to, d[1]));
      const lo = scale(Math.max(band.from, d[0]));
      if (lo - hi <= 0) {
        continue;
      }
      parts.push(rectEl(pad.left, hi, plotW, lo - hi, band.fill));
      if (band.label && lo - hi >= font) {
        parts.push(textEl(plotRight + font * 0.6, (hi + lo) / 2 + font * 0.35, band.label, font * 0.92, { fill: PAINT.muted }));
      }
    }
    for (const band of config.xBands || []) {
      const x1 = xScale(Math.max(band.from, config.xDomain[0]));
      const x2 = xScale(Math.min(band.to, config.xDomain[1]));
      parts.push(rectEl(x1, panel.top, x2 - x1, panel.height, band.fill));
      if (band.label && panel === panels[0]) {
        parts.push(textEl((x1 + x2) / 2, panel.top + font * 2.3, band.label, font * 0.92, { anchor: 'middle' }));
      }
    }

    // Horizontal grid and left tick labels.
    for (const t of ticksFor(mainAxis)) {
      const y = mainScale(t);
      parts.push(lineEl(pad.left, y, plotRight, y, PAINT.grid));
      parts.push(textEl(pad.left - font * 0.6, y + font * 0.35, formatTick(t), font * 0.92, { anchor: 'end', fill: PAINT.muted }));
    }
    parts.push(lineEl(pad.left, bottom, plotRight, bottom, PAINT.axis));

    // Shared-plot secondary axis.
    if (panel.axis === 'both' && hasRight) {
      const y2Scale = scaleFor('right');
      for (const t of ticksFor('right')) {
        const y = y2Scale(t);
        parts.push(lineEl(plotRight, y, plotRight + 4, y, PAINT.axis));
        parts.push(textEl(plotRight + font * 0.7, y + font * 0.35, formatTick(t), font * 0.92, { fill: PAINT.muted }));
      }
    }

    // Stacked panels are named in place, so no separate legend is needed.
    // The in-place swatch mirrors the series stroke pattern (dashed series
    // get a dashed swatch) so the encoding never relies on color alone.
    if (stacked && panel.label) {
      const first = panelSeries[0];
      if (first && first.dashed) {
        parts.push(
          lineEl(1, panel.top - font * 1.29, 1 + font * 1.2, panel.top - font * 1.29, escapeHtml(first.color), ' stroke-width="3" stroke-dasharray="4 3"')
        );
      } else {
        const swatch = first ? escapeHtml(first.color) : PAINT.axis;
        parts.push(rectEl(1, panel.top - font * 1.45, font * 1.2, font * 0.32, swatch, ' rx="2"'));
      }
      parts.push(textEl(font * 1.8, panel.top - font * 0.95, panel.label, font, { weight: 600 }));
    }

    if (config.marker) {
      const mx = xScale(config.marker.x);
      parts.push(lineEl(mx, panel.top, mx, bottom, PAINT.ink, ' stroke-dasharray="2 3"'));
    }

    for (const series of panelSeries) {
      const scale = scaleFor(axisOf(series));
      const color = escapeHtml(series.color);
      // Points with a non-finite y are GAPS (P1 #5): a missing temperature is
      // never coerced to 0. Gaps break the line path into segments and are
      // skipped for markers, so the chart preserves missing measurements
      // cleanly instead of drawing a false rise from zero.
      const mapped = series.points.map((p) =>
        Number.isFinite(p.y) ? { x: xScale(p.x), y: scale(p.y), raw: p } : null
      );
      const pts = mapped.filter((p) => p !== null);
      if (series.area && pts.length > 1) {
        const corners = [{ x: pts[0].x, y: bottom }, ...pts, { x: pts[pts.length - 1].x, y: bottom }];
        parts.push(
          '<polygon points="' + corners.map((p) => round2(p.x) + ',' + round2(p.y)).join(' ') +
            '" fill="' + color + '" fill-opacity="0.14"/>'
        );
      }
      // Build the line path segment by segment, breaking at gaps.
      let pathD = '';
      let segment = [];
      const flushSegment = () => {
        if (segment.length > 0) {
          pathD += (pathD === '' ? '' : ' ') + linePath(segment);
          segment = [];
        }
      };
      for (const p of mapped) {
        if (p === null) {
          flushSegment();
        } else {
          segment.push(p);
        }
      }
      flushSegment();
      parts.push(
        '<path d="' + pathD + '" fill="none" stroke="' + color +
          '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"' +
          (series.dashed ? ' stroke-dasharray="7 5"' : '') + '/>'
      );
      for (const p of pts) {
        const current = config.marker && config.marker.x === p.raw.x;
        // The transparent stroke widens the hover target for the native tooltip.
        parts.push(
          '<circle cx="' + round2(p.x) + '" cy="' + round2(p.y) + '" r="' + (current ? 5.5 : 2.75) +
            '" fill="' + color + '" stroke="' + (current ? PAINT.surface : 'transparent') + '" stroke-width="' +
            (current ? 2 : 12) + '"><title>' +
            escapeHtml(series.name + ': ' + p.raw.y + ' (' + (config.xLabel || 'x') + ' ' + p.raw.x + ')') +
            '</title></circle>'
        );
      }
    }
  }

  // Shared x axis. A marker replaces its own tick with a filled badge.
  const tickY = plotBottom + font * 1.45;
  const markerX = config.marker ? xScale(config.marker.x) : null;
  for (const t of config.xTicks || niceTicks(config.xDomain[0], config.xDomain[1], 6)) {
    const x = xScale(t);
    if (markerX !== null && Math.abs(x - markerX) < font * 1.7) {
      continue;
    }
    parts.push(textEl(x, tickY, t, font * 0.92, { anchor: 'middle', fill: PAINT.muted }));
  }
  if (markerX !== null) {
    parts.push(rectEl(markerX - font * 0.95, tickY - font * 1.05, font * 1.9, font * 1.45, PAINT.ink, ' rx="' + round2(font * 0.5) + '"'));
    parts.push(textEl(markerX, tickY, config.marker.x, font * 0.92, { anchor: 'middle', fill: PAINT.surface, weight: 700 }));
  }

  if (config.xLabel) {
    parts.push(textEl(pad.left + plotW / 2, height - font * 0.5, config.xLabel, font, { anchor: 'middle' }));
  }
  const midY = round2((plotTop + plotBottom) / 2);
  if (!stacked && config.yLabel) {
    const x = round2(font);
    parts.push(textEl(x, midY, config.yLabel, font, { anchor: 'middle', transform: 'rotate(-90 ' + x + ' ' + midY + ')' }));
  }
  if (!stacked && hasRight && config.y2Label) {
    const x = round2(width - font);
    parts.push(textEl(x, midY, config.y2Label, font, { anchor: 'middle', transform: 'rotate(90 ' + x + ' ' + midY + ')' }));
  }

  for (const entry of legend) {
    const y = font * 1.2 + entry.row * font * 1.7;
    parts.push(
      '<line x1="' + round2(entry.x) + '" y1="' + round2(y - font * 0.3) + '" x2="' + round2(entry.x + font * 1.8) +
        '" y2="' + round2(y - font * 0.3) + '" stroke="' + escapeHtml(entry.series.color) + '" stroke-width="3"' +
        (entry.series.dashed ? ' stroke-dasharray="6 3"' : '') + '/>'
    );
    parts.push(textEl(entry.x + font * 2.4, y, entry.series.name, font));
  }

  parts.push('</svg>');
  return parts.join('');
}

// Semicircular 0 to 100 gauge. Every severity band shows as a pale track, and
// the scored portion is painted in the solid tone of the band it passes through.
// config: { score, band, title, bands: [{ band, min, max }] }
export function buildRiskGauge(config) {
  const cx = 130;
  const cy = 128;
  const radius = 98;
  const score = Math.min(100, Math.max(0, Number(config.score) || 0));
  const at = (value, r) => {
    const angle = Math.PI * (1 - value / 100);
    return { x: round2(cx + r * Math.cos(angle)), y: round2(cy - r * Math.sin(angle)) };
  };
  const arc = (from, to, stroke) => {
    const a = at(from, radius);
    const b = at(to, radius);
    return (
      '<path d="M' + a.x + ' ' + a.y + ' A' + radius + ' ' + radius + ' 0 0 1 ' + b.x + ' ' + b.y +
      '" fill="none" stroke="' + stroke + '" stroke-width="20"/>'
    );
  };
  const gap = 0.6;
  const parts = [
    '<svg class="gauge" viewBox="0 0 260 150" role="img" aria-label="' +
      escapeHtml(config.title + ': ' + config.score + ' out of 100, ' + config.band) + '">'
  ];
  for (const entry of config.bands) {
    const from = entry.min + (entry.min > 0 ? gap : 0);
    const to = Math.min(entry.max, 100) - (entry.max < 100 ? gap : 0);
    const tone = String(entry.band).toLowerCase();
    parts.push(arc(from, to, 'var(--tint-' + tone + ')'));
    if (score > from) {
      parts.push(arc(from, Math.min(score, to), 'var(--tone-' + tone + ')'));
    }
    if (entry.min > 0) {
      const label = at(entry.min, radius + 20);
      parts.push(textEl(label.x, label.y + 4, entry.min, 12, { anchor: 'middle', fill: PAINT.muted }));
    }
  }
  const tip = at(score, radius);
  parts.push(
    '<circle cx="' + tip.x + '" cy="' + tip.y + '" r="12" fill="' + PAINT.surface + '" stroke="' + PAINT.ink + '" stroke-width="4"/>'
  );
  parts.push('<text class="gauge-score" x="' + cx + '" y="' + (cy - 14) + '" text-anchor="middle" font-size="56" fill="' + PAINT.ink + '">' + escapeHtml(config.score) + '</text>');
  parts.push(textEl(cx, cy + 8, 'out of 100', 14, { anchor: 'middle', fill: PAINT.muted }));
  parts.push('</svg>');
  return parts.join('');
}

// Mirrored day-by-day cycle ribbon (HTML string): cold sensitivity rises above
// the day numbers as solid bars, the illustrative ANC drop hangs below them as
// striped bars, so the two series differ by pattern as well as by color.
// config: { timeline: [{ day, anc, sensitivity }], today, baseline, label }
export function buildCycleRibbon(config) {
  const timeline = config.timeline;
  const pct = (v) => round2(Math.min(1, Math.max(0, v)) * 100);
  const last = timeline[timeline.length - 1].day;
  const days = timeline
    .map((d, i) => {
      const classes =
        'ribbon-day' +
        (d.day === config.today ? ' is-today' : '') +
        (d.day === 1 || d.day === last || d.day % 7 === 0 ? ' is-key' : '');
      return (
        '<span class="' + classes + '" style="--i:' + i + '">' +
        '<span class="ribbon-up"><span class="ribbon-bar-solid" style="height:' + pct(d.sensitivity) + '%"></span></span>' +
        '<span class="ribbon-num">' + escapeHtml(d.day) + '</span>' +
        '<span class="ribbon-down"><span class="ribbon-bar-striped" style="height:' + pct((config.baseline - d.anc) / config.baseline) + '%"></span></span>' +
        '</span>'
      );
    })
    .join('');
  const label =
    config.label +
    ' Cold sensitivity is drawn as solid bars above the day numbers; the ANC drop is drawn as striped bars below them.';
  return '<div class="ribbon" role="img" aria-label="' + escapeHtml(label) + '">' + days + '</div>';
}
