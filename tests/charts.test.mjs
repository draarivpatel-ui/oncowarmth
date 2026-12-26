import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleLinear, linePath, round2, buildLineChart, buildCycleRibbon } from '../src/charts.js';

// ---------- scaleLinear ----------

test('scaleLinear maps domain endpoints to range endpoints', () => {
  const s = scaleLinear(0, 100, 0, 500);
  assert.equal(s(0), 0);
  assert.equal(s(100), 500);
});

test('scaleLinear maps the midpoint', () => {
  const s = scaleLinear(0, 100, 0, 500);
  assert.equal(s(50), 250);
});

test('scaleLinear supports reversed ranges', () => {
  const s = scaleLinear(0, 10, 100, 0);
  assert.equal(s(0), 100);
  assert.equal(s(10), 0);
  assert.equal(s(5), 50);
});

test('scaleLinear supports negative domains', () => {
  const s = scaleLinear(-20, 20, 0, 40);
  assert.equal(s(-20), 0);
  assert.equal(s(0), 20);
  assert.equal(s(20), 40);
});

test('scaleLinear with an empty domain returns the range midpoint', () => {
  const s = scaleLinear(5, 5, 0, 100);
  assert.equal(s(5), 50);
  assert.equal(s(999), 50);
});

test('scaleLinear extrapolates linearly outside the domain', () => {
  const s = scaleLinear(0, 10, 0, 100);
  assert.equal(s(20), 200);
  assert.equal(s(-10), -100);
});

// ---------- linePath ----------

test('linePath of a single point is a move command', () => {
  assert.equal(linePath([{ x: 10, y: 20 }]), 'M10 20');
});

test('linePath of multiple points chains move and line commands', () => {
  assert.equal(
    linePath([
      { x: 0, y: 0 },
      { x: 10, y: 5 },
      { x: 20, y: 0 }
    ]),
    'M0 0 L10 5 L20 0'
  );
});

test('linePath of no points is an empty string', () => {
  assert.equal(linePath([]), '');
  assert.equal(linePath(null), '');
});

test('linePath rounds coordinates to two decimals', () => {
  assert.equal(linePath([{ x: 1.005, y: 2.999 }]), 'M1 3');
});

test('round2 rounds to two decimals', () => {
  assert.equal(round2(1.234), 1.23);
  assert.equal(round2(1.235), 1.24);
  assert.equal(round2(-2.676), -2.68);
});

// ---------- buildLineChart ----------

const BASIC_CONFIG = {
  width: 400,
  height: 200,
  title: 'Test chart',
  xLabel: 'X axis',
  yLabel: 'Y axis',
  xDomain: [0, 10],
  yDomain: [0, 100],
  series: [
    {
      name: 'Series A',
      color: '#123456',
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 50 },
        { x: 10, y: 100 }
      ]
    }
  ]
};

test('buildLineChart returns an svg element string', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.endsWith('</svg>'));
});

test('buildLineChart includes width and height attributes', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  assert.ok(svg.includes('width="400"'));
  assert.ok(svg.includes('height="200"'));
});

test('buildLineChart includes an accessible title and aria label', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes('aria-label="Test chart"'));
  assert.ok(svg.includes('<title>Test chart</title>'));
});

test('buildLineChart renders a path per series', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  assert.ok(svg.includes('<path'));
  assert.ok(svg.includes('stroke="#123456"'));
});

test('buildLineChart renders circle markers for each point', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  const circles = svg.match(/<circle/g) || [];
  assert.equal(circles.length, 3);
});

test('buildLineChart renders axis labels', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  assert.ok(svg.includes('X axis'));
  assert.ok(svg.includes('Y axis'));
});

test('buildLineChart renders a legend entry per series', () => {
  const svg = buildLineChart(BASIC_CONFIG);
  assert.ok(svg.includes('Series A'));
});

test('buildLineChart supports a secondary right axis', () => {
  const svg = buildLineChart({
    ...BASIC_CONFIG,
    y2Domain: [0, 1],
    y2Label: 'Right axis',
    series: [
      BASIC_CONFIG.series[0],
      {
        name: 'Series B',
        color: '#654321',
        axis: 'right',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 1 }
        ]
      }
    ]
  });
  assert.ok(svg.includes('Right axis'));
  assert.ok(svg.includes('Series B'));
  const paths = svg.match(/<path/g) || [];
  assert.equal(paths.length, 2);
});

test('buildLineChart supports dashed series', () => {
  const svg = buildLineChart({
    ...BASIC_CONFIG,
    series: [{ ...BASIC_CONFIG.series[0], dashed: true }]
  });
  assert.ok(svg.includes('stroke-dasharray'));
});

test('buildLineChart escapes HTML in titles and labels', () => {
  const svg = buildLineChart({
    ...BASIC_CONFIG,
    title: '<script>alert(1)</script>',
    xLabel: '<b>bold</b>'
  });
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(svg.includes('&lt;b&gt;bold&lt;/b&gt;'));
});

test('buildLineChart is deterministic', () => {
  assert.equal(buildLineChart(BASIC_CONFIG), buildLineChart(BASIC_CONFIG));
});

test('buildLineChart handles an empty series list', () => {
  const svg = buildLineChart({ ...BASIC_CONFIG, series: [] });
  assert.ok(svg.startsWith('<svg'));
  assert.ok(!svg.includes('<path'));
});

test('buildLineChart respects explicit tick arrays', () => {
  const svg = buildLineChart({ ...BASIC_CONFIG, xTicks: [0, 5, 10], yTicks: [0, 50, 100] });
  assert.ok(svg.includes('>5</text>'));
  assert.ok(svg.includes('>50</text>'));
});

test('buildLineChart uses default dimensions when omitted', () => {
  const svg = buildLineChart({ xDomain: [0, 1], yDomain: [0, 1], series: [] });
  assert.ok(svg.includes('width="640"'));
  assert.ok(svg.includes('height="300"'));
});

// ---------- Colorblind-safe series differentiation ----------

const STACKED_CONFIG = {
  width: 400,
  height: 300,
  title: 'Stacked test chart',
  xLabel: 'X axis',
  yLabel: 'Left panel',
  y2Label: 'Right panel',
  stacked: true,
  xDomain: [0, 10],
  yDomain: [0, 100],
  y2Domain: [0, 1],
  series: [
    {
      name: 'Series A',
      color: '#123456',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 100 }
      ]
    },
    {
      name: 'Series B',
      color: '#654321',
      axis: 'right',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 1 }
      ]
    }
  ]
};

test('stacked chart draws a dashed series path with a dash pattern', () => {
  const svg = buildLineChart({
    ...STACKED_CONFIG,
    series: [{ ...STACKED_CONFIG.series[0], dashed: true }, STACKED_CONFIG.series[1]]
  });
  assert.ok(svg.includes('stroke-dasharray="7 5"'));
});

test('stacked chart panel header mirrors a dashed series with a dashed swatch', () => {
  const svg = buildLineChart({
    ...STACKED_CONFIG,
    series: [{ ...STACKED_CONFIG.series[0], dashed: true }, STACKED_CONFIG.series[1]]
  });
  assert.ok(svg.includes('stroke-dasharray="4 3"'));
});

test('stacked chart panel header keeps a solid swatch for a solid series', () => {
  const svg = buildLineChart(STACKED_CONFIG);
  assert.ok(!svg.includes('stroke-dasharray="4 3"'));
  assert.ok(!svg.includes('stroke-dasharray="7 5"'));
});

// ---------- Cycle ribbon pattern differentiation ----------

const RIBBON_CONFIG = {
  timeline: [
    { day: 1, anc: 3000, sensitivity: 0.2 },
    { day: 2, anc: 1500, sensitivity: 0.9 },
    { day: 3, anc: 500, sensitivity: 1.0 }
  ],
  today: 2,
  baseline: 3000,
  label: 'Day 2 of this 3-day cycle'
};

test('buildCycleRibbon marks cold sensitivity bars solid and ANC bars striped', () => {
  const html = buildCycleRibbon(RIBBON_CONFIG);
  assert.ok(html.includes('ribbon-bar-solid'));
  assert.ok(html.includes('ribbon-bar-striped'));
  assert.equal(html.match(/ribbon-bar-solid/g).length, 3);
  assert.equal(html.match(/ribbon-bar-striped/g).length, 3);
});

test('buildCycleRibbon aria-label describes the solid and striped encoding', () => {
  const html = buildCycleRibbon(RIBBON_CONFIG);
  const m = html.match(/aria-label="([^"]*)"/);
  assert.ok(m, 'missing aria-label');
  assert.ok(m[1].includes('Day 2 of this 3-day cycle'));
  assert.ok(m[1].includes('solid bars'));
  assert.ok(m[1].includes('striped bars'));
  assert.ok(html.includes('role="img"'));
});

test('buildCycleRibbon escapes HTML in the label', () => {
  const html = buildCycleRibbon({ ...RIBBON_CONFIG, label: '<script>alert(1)</script>' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('buildCycleRibbon is deterministic', () => {
  assert.equal(buildCycleRibbon(RIBBON_CONFIG), buildCycleRibbon(RIBBON_CONFIG));
});
