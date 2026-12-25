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

function niceTicks(min, max, count) {
  if (max <= min) {
    return [min];
  }
  const step = (max - min) / (count - 1);
  const ticks = [];
  for (let i = 0; i < count; i++) {
    ticks.push(round2(min + step * i));
  }
  return ticks;
}

// Build a multi-series line chart as an SVG string, with optional secondary
// right-hand y axis for dual-unit timelines.
// config: {
//   width, height, title, xLabel, yLabel, y2Label,
//   xDomain: [min, max], yDomain: [min, max], y2Domain: [min, max] (optional),
//   xTicks: [...], yTicks: [...], y2Ticks: [...],
//   series: [{ name, color, points: [{x, y}], dashed?, axis?: 'left' | 'right' }]
// }
export function buildLineChart(config) {
  const width = config.width || 640;
  const height = config.height || 300;
  const hasRight = Boolean(config.y2Domain);
  const pad = { left: 52, right: hasRight ? 56 : 16, top: 30, bottom: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xScale = scaleLinear(config.xDomain[0], config.xDomain[1], pad.left, pad.left + plotW);
  const yScale = scaleLinear(config.yDomain[0], config.yDomain[1], pad.top + plotH, pad.top);
  const y2Scale = hasRight
    ? scaleLinear(config.y2Domain[0], config.y2Domain[1], pad.top + plotH, pad.top)
    : null;

  const parts = [];
  parts.push(
    '<svg viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height +
      '" role="img" aria-label="' + escapeHtml(config.title || 'chart') + '">'
  );
  parts.push('<title>' + escapeHtml(config.title || 'chart') + '</title>');

  // Left grid and axis ticks.
  const yTicks = config.yTicks || niceTicks(config.yDomain[0], config.yDomain[1], 5);
  for (const t of yTicks) {
    const y = yScale(t);
    parts.push(
      '<line x1="' + pad.left + '" y1="' + round2(y) + '" x2="' + (pad.left + plotW) + '" y2="' + round2(y) +
        '" stroke="#e3d5c8" stroke-width="1"/>'
    );
    parts.push(
      '<text x="' + (pad.left - 8) + '" y="' + round2(y + 4) + '" text-anchor="end" font-size="11" fill="#6b5d52">' +
        escapeHtml(t) +
        '</text>'
    );
  }

  // Right axis ticks.
  if (hasRight) {
    const y2Ticks = config.y2Ticks || niceTicks(config.y2Domain[0], config.y2Domain[1], 5);
    for (const t of y2Ticks) {
      const y = y2Scale(t);
      parts.push(
        '<text x="' + (pad.left + plotW + 8) + '" y="' + round2(y + 4) + '" text-anchor="start" font-size="11" fill="#6b5d52">' +
          escapeHtml(t) +
          '</text>'
      );
    }
  }

  const xTicks = config.xTicks || niceTicks(config.xDomain[0], config.xDomain[1], 6);
  for (const t of xTicks) {
    const x = xScale(t);
    parts.push(
      '<text x="' + round2(x) + '" y="' + (pad.top + plotH + 18) + '" text-anchor="middle" font-size="11" fill="#6b5d52">' +
        escapeHtml(t) +
        '</text>'
    );
  }
  parts.push(
    '<line x1="' + pad.left + '" y1="' + (pad.top + plotH) + '" x2="' + (pad.left + plotW) + '" y2="' + (pad.top + plotH) +
      '" stroke="#6b5d52" stroke-width="1"/>'
  );
  parts.push(
    '<line x1="' + pad.left + '" y1="' + pad.top + '" x2="' + pad.left + '" y2="' + (pad.top + plotH) +
      '" stroke="#6b5d52" stroke-width="1"/>'
  );
  if (hasRight) {
    parts.push(
      '<line x1="' + (pad.left + plotW) + '" y1="' + pad.top + '" x2="' + (pad.left + plotW) + '" y2="' + (pad.top + plotH) +
        '" stroke="#6b5d52" stroke-width="1"/>'
    );
  }

  // Axis labels.
  if (config.xLabel) {
    parts.push(
      '<text x="' + (pad.left + plotW / 2) + '" y="' + (height - 6) + '" text-anchor="middle" font-size="12" fill="#3a2e28">' +
        escapeHtml(config.xLabel) +
        '</text>'
    );
  }
  if (config.yLabel) {
    parts.push(
      '<text x="14" y="' + (pad.top + plotH / 2) + '" text-anchor="middle" font-size="12" fill="#3a2e28" transform="rotate(-90 14 ' +
        round2(pad.top + plotH / 2) + ')">' +
        escapeHtml(config.yLabel) +
        '</text>'
    );
  }
  if (hasRight && config.y2Label) {
    parts.push(
      '<text x="' + (width - 12) + '" y="' + (pad.top + plotH / 2) + '" text-anchor="middle" font-size="12" fill="#3a2e28" transform="rotate(90 ' +
        (width - 12) + ' ' + round2(pad.top + plotH / 2) + ')">' +
        escapeHtml(config.y2Label) +
        '</text>'
    );
  }

  // Series.
  for (const series of config.series || []) {
    const scale = series.axis === 'right' && y2Scale ? y2Scale : yScale;
    const pts = series.points.map((p) => ({ x: xScale(p.x), y: scale(p.y) }));
    parts.push(
      '<path d="' + linePath(pts) + '" fill="none" stroke="' + escapeHtml(series.color) + '" stroke-width="2.5"' +
        (series.dashed ? ' stroke-dasharray="6 4"' : '') + '/>'
    );
    for (const p of pts) {
      parts.push(
        '<circle cx="' + round2(p.x) + '" cy="' + round2(p.y) + '" r="3" fill="' + escapeHtml(series.color) + '"/>'
      );
    }
  }

  // Legend.
  let legendX = pad.left;
  for (const series of config.series || []) {
    parts.push(
      '<rect x="' + legendX + '" y="8" width="12" height="4" fill="' + escapeHtml(series.color) + '"/>'
    );
    parts.push(
      '<text x="' + (legendX + 16) + '" y="14" font-size="11" fill="#3a2e28">' + escapeHtml(series.name) + '</text>'
    );
    legendX += 16 + series.name.length * 6.5 + 18;
  }

  parts.push('</svg>');
  return parts.join('');
}
