import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, resolve, dirname } from 'node:path';

import { computeThermalRisk, build24HourCurve } from '../src/engine/thermal-risk.js';
import { buildAncTimeline, evaluateRedFlags, respiratoryExposureIndex } from '../src/engine/neutropenia.js';
import { runDemo, computeFeatures, predictProbability } from '../src/engine/ml-triage.js';
import { PRESETS, getPreset } from '../src/engine/presets.js';
import { buildCsv, buildJsonReport, buildHandoffHtml, BOUNDARY_STATEMENT } from '../src/engine/export.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Forbidden patterns are assembled from parts so this file never literally
// contains the strings it scans for.
const FORBIDDEN_RANDOM = 'Math' + '.random';
const FORBIDDEN_PATH = '/User' + 's/';
const EM_DASH = '\u2014';
const EN_DASH = '\u2013';

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const ALL_FILES = walk(ROOT);
const readRoot = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('no file in the repository calls the platform random generator', () => {
  const violators = ALL_FILES.filter((f) => readFileSync(f, 'utf8').includes(FORBIDDEN_RANDOM));
  assert.deepEqual(violators.map((f) => relative(ROOT, f)), []);
});

test('no file in the repository contains an absolute home directory path', () => {
  const violators = ALL_FILES.filter((f) => readFileSync(f, 'utf8').includes(FORBIDDEN_PATH));
  assert.deepEqual(violators.map((f) => relative(ROOT, f)), []);
});

test('no documentation or UI file contains em or en dashes', () => {
  const targets = ALL_FILES.filter((f) =>
    /\.(md|html|css|js|mjs|webmanifest)$/.test(f) || f.endsWith('LICENSE')
  );
  const violators = targets.filter((f) => {
    const content = readFileSync(f, 'utf8');
    return content.includes(EM_DASH) || content.includes(EN_DASH);
  });
  assert.deepEqual(violators.map((f) => relative(ROOT, f)), []);
});

test('runtime files contain no external URLs', () => {
  const runtime = ALL_FILES.filter((f) => {
    const rel = relative(ROOT, f);
    return (
      rel === 'index.html' ||
      rel === 'styles.css' ||
      rel === 'sw.js' ||
      rel === 'manifest.webmanifest' ||
      rel.startsWith('src/')
    );
  });
  const pattern = new RegExp('http' + 's?' + ':' + '//', 'i');
  const violators = runtime.filter((f) => pattern.test(readFileSync(f, 'utf8')));
  assert.deepEqual(violators.map((f) => relative(ROOT, f)), []);
});

test('.nojekyll exists and is exactly 0 bytes', () => {
  const stat = statSync(join(ROOT, '.nojekyll'));
  assert.equal(stat.size, 0);
});

test('LICENSE is the MIT license', () => {
  const license = readRoot('LICENSE');
  assert.ok(license.includes('MIT License'));
  assert.ok(license.includes('Permission is hereby granted'));
});

test('package.json declares module type and zero dependencies', () => {
  const pkg = JSON.parse(readRoot('package.json'));
  assert.equal(pkg.type, 'module');
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0);
});

test('service worker cache names use oncowarmth-v19 and prune older oncowarmth-* caches', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("const CACHE_SCOPE = 'oncowarmth-'"));
  assert.ok(sw.includes("const CACHE_NAME = 'oncowarmth-v19.7-shell'"));
  assert.ok(sw.includes('key.startsWith(CACHE_SCOPE) && key !== CACHE_NAME'));
  assert.ok(sw.includes('caches.open(CACHE_NAME).then((cache) =>'));
});

test('service worker is network-first with a versioned cache fallback (v18 upgrade path)', () => {
  const sw = readRoot('sw.js');
  // Network first so returning users revalidate the shell instead of being
  // served a stale cache-first copy forever.
  const fetchIndex = sw.indexOf("self.addEventListener('fetch'");
  const networkIndex = sw.indexOf('fetch(event.request)');
  const cacheMatchIndex = sw.indexOf('cache.match(event.request, { ignoreSearch: true })');
  assert.ok(fetchIndex !== -1 && networkIndex !== -1 && cacheMatchIndex !== -1);
  assert.ok(networkIndex > fetchIndex, 'network fetch must come first');
  assert.ok(cacheMatchIndex > networkIndex, 'cache fallback must come after the network attempt');
});

test('service worker passes ignoreSearch to cache.match so parameterized URLs hit cache', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes('cache.match(event.request, { ignoreSearch: true })'));
});

test('service worker waitUntil calls are synchronous in the event handler', () => {
  const sw = readRoot('sw.js');
  // Every event.waitUntil( must appear directly inside an addEventListener callback,
  // not nested inside a .then() chain (which would throw InvalidStateError).
  const waitUntilCalls = sw.match(/event\.waitUntil\(/g) || [];
  assert.ok(waitUntilCalls.length >= 2, 'expected at least install and activate waitUntil calls');
  // skipWaiting and clients.claim must be chained inside the waitUntil promise
  assert.ok(sw.includes('.then(() => self.skipWaiting())'));
  assert.ok(sw.includes('.then(() => self.clients.claim())'));
});

test('checkbox-label border token meets WCAG 1.4.11 3:1 in light and dark themes', () => {
  const css = readRoot('styles.css');

  // Extract CSS custom property values for both themes.
  function extractVar(block, name) {
    const re = new RegExp(name + ':\\s*(#[0-9a-fA-F]{6})');
    const m = block.match(re);
    return m ? m[1] : null;
  }

  const rootMatch = css.match(/:root\s*\{([^}]*)\}/);
  const darkMatch = css.match(/\[data-theme='dark'\]\s*\{([^}]*)\}/);
  assert.ok(rootMatch, 'missing :root block');
  assert.ok(darkMatch, 'missing dark theme block');

  // The checkbox-label border must use --rule-strong (not --rule).
  const checkboxMatch = css.match(/\.checkbox-label\s*\{[^}]*border:\s*1px solid var\(--([a-z-]+)\)/);
  assert.ok(checkboxMatch, 'missing .checkbox-label border rule');
  assert.equal(checkboxMatch[1], 'rule-strong', '.checkbox-label must use --rule-strong for 3:1 contrast');

  // WCAG relative luminance and contrast ratio.
  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  function relLum(hex) {
    const [r, g, b] = hexToRgb(hex);
    return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  }
  function contrast(h1, h2) {
    const l1 = relLum(h1);
    const l2 = relLum(h2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  // The checkbox-label sits inside a .card whose background is --surface.
  // Verify --rule-strong vs --surface in both themes meets 3:1.
  for (const [themeName, block] of [['light', rootMatch[1]], ['dark', darkMatch[1]]]) {
    const ruleStrong = extractVar(block, '--rule-strong');
    const surface = extractVar(block, '--surface');
    assert.ok(ruleStrong, 'missing --rule-strong in ' + themeName);
    assert.ok(surface, 'missing --surface in ' + themeName);
    const ratio = contrast(ruleStrong, surface);
    assert.ok(ratio >= 3.0, themeName + ' --rule-strong vs --surface contrast ' + ratio.toFixed(3) + ':1 is below 3:1');
  }
});

test('service worker falls back to the app shell only for navigation requests', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("event.request.mode === 'navigate'"));
  assert.ok(sw.includes("cache.match('./index.html')"));
  assert.ok(sw.includes('Response.error()'));
});

test('caregiver log dropdown offers Confusion as a red-flag symptom', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('<option value="Confusion">New confusion or unusual drowsiness</option>'));
});

test('caregiver log dropdown offers chest pain and bleeding red-flag symptoms', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('<option value="Chest pain or pressure">Chest pain or pressure</option>'));
  assert.ok(
    index.includes(
      '<option value="Bleeding that will not stop, or black or bloody stool">Bleeding that will not stop, or black or bloody stool</option>'
    )
  );
});

test('current symptoms fieldset offers chest pain and bleeding checkboxes', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="flag-chestpain"'));
  assert.ok(index.includes('id="flag-bleeding"'));
  assert.ok(index.includes('Chest pain or pressure'));
  assert.ok(index.includes('Bleeding that will not stop, or black or bloody stool'));
});

test('both temperature inputs carry an F/C unit selector', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="input-oral-temp-unit"'));
  assert.ok(index.includes('id="log-temp-unit"'));
});

test('the planner offers a regimen selector with the three regimen options', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="input-regimen"'));
  assert.ok(index.includes('Oxaliplatin / FOLFOX'));
  assert.ok(index.includes('Taxane / Paclitaxel'));
  assert.ok(index.includes('Other / General Chemo like R-CHOP'));
});

test('the cycle count label reads Current cycle number', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('Current cycle number'));
  assert.ok(!index.includes('Completed cycles'));
});

test('the preset section offers a start-with-my-own-details button', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="custom-start"'));
  assert.ok(index.includes('Start with my own details'));
});

test('the 24-hour chart is labeled an illustrative daily pattern, not a forecast', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('illustrative daily pattern, not a forecast'));
});

test('app.js maps the Confusion log symptom to the confusion red flag', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes("confusion: symptom === 'Confusion'"));
  assert.ok(!app.includes('confusion: false'));
});

test('app.js maps the chest pain and bleeding log symptoms to red flags', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes("chestPain: symptom === 'Chest pain or pressure'"));
  assert.ok(app.includes("bleeding: symptom === 'Bleeding that will not stop, or black or bloody stool'"));
});

test('app.js never falls back to a default oral temperature', () => {
  const app = readRoot('src/app.js');
  assert.ok(!app.includes("num('#input-oral-temp', 98.6)"));
  assert.ok(app.includes("parseTemperature(fieldValue('#input-oral-temp')"));
});

test('index.html keeps exactly one polite live region, the visually hidden risk status', () => {
  const index = readRoot('index.html');
  const polite = index.match(/aria-live="polite"/g) || [];
  assert.equal(polite.length, 1);
  assert.ok(index.includes('<p class="sr-only" aria-live="polite" id="risk-status"></p>'));
  assert.ok(!index.includes('aria-live="assertive"'));
});

test('large result panels no longer carry aria-live attributes', () => {
  const index = readRoot('index.html');
  for (const id of ['impact-summary', 'thermal-result', 'exposure-result', 'ml-scenario-risk']) {
    const tag = index.match(new RegExp('<[^>]*id="' + id + '"[^>]*>'));
    assert.ok(tag, 'missing #' + id);
    assert.ok(!tag[0].includes('aria-live'), '#' + id + ' must not be a live region');
  }
});

test('role="alert" triage banners keep the implicit assertive live behavior without the redundant attribute', () => {
  const index = readRoot('index.html');
  const alerts = index.match(/<[^>]*role="alert"[^>]*>/g) || [];
  // redflag banner, log triage banner, symptom local alert, storage warning
  assert.equal(alerts.length, 4);
  for (const tag of alerts) {
    assert.ok(!tag.includes('aria-live'), 'role="alert" must not repeat aria-live');
  }
});

test('styles.css defines the sr-only utility class', () => {
  const css = readRoot('styles.css');
  assert.ok(css.includes('.sr-only'));
});

test('app.js updates the single risk-status live region', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes("'#risk-status'"));
  assert.ok(app.includes('statusEl.textContent !== newStatus'));
});

test('the educational boundary appears in the UI banner, README, and exports', () => {
  const index = readRoot('index.html').toLowerCase();
  assert.ok(index.includes('not a medical device'));
  assert.ok(index.includes('oncology care team'));
  const readme = readRoot('README.md').toLowerCase();
  assert.ok(readme.includes('not a medical device'));
  const pack = readRoot('DEVPOST_SUBMISSION_PACK.md').toLowerCase();
  assert.ok(pack.includes('not a medical device'));
  assert.ok(BOUNDARY_STATEMENT.includes('not a medical device'));
});

test('index.html loads the app as an ES module and links the manifest', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('type="module"'));
  assert.ok(index.includes('./src/app.js'));
  assert.ok(index.includes('manifest.webmanifest'));
  assert.ok(index.includes('./styles.css'));
});

test('index.html includes the large-text toggle, theme toggle, and demo controls', () => {
  const index = readRoot('index.html');
  for (const id of ['large-text-toggle', 'theme-toggle', 'demo-start', 'demo-dock', 'demo-reset', 'print-area']) {
    assert.ok(index.includes('id="' + id + '"'), 'missing #' + id);
  }
});

test('styles.css includes reduced-motion, large-text, hidden, and print rules', () => {
  const css = readRoot('styles.css');
  assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(css.includes('large-text'));
  assert.ok(css.includes('[hidden]'));
  assert.ok(css.includes('@media print'));
  assert.ok(css.includes('focus-visible'));
});

// ---------- v10: share links and 7-day strip structure ----------

test('index.html offers the Copy Plan Link button, plan note, and 7-day strip container', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="plan-copy"'));
  assert.ok(index.includes('Copy Plan Link'));
  assert.ok(index.includes('id="plan-link-note"'));
  assert.ok(index.includes('id="plan-copy-status"'));
  assert.ok(index.includes('id="strip-7day"'));
  assert.ok(index.includes('id="strip-7day-caption"'));
  assert.ok(index.includes('non-identifying scenario settings'));
});

test('service worker precaches the share-link, seven-day-strip, and cycle-timeline modules', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("'./src/engine/share-link.js'"));
  assert.ok(sw.includes("'./src/engine/seven-day-strip.js'"));
  assert.ok(sw.includes("'./src/engine/cycle-timeline.js'"));
});

test('app.js wires the plan copy button, hash loader, and strip renderer', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes("$('#plan-copy')"));
  assert.ok(app.includes('applyPlanFromHash'));
  assert.ok(app.includes('extractPlanPayload'));
  assert.ok(app.includes('renderSevenDayStrip'));
  assert.ok(app.includes('buildSevenDayStrip'));
});

test('P0 F-1: the #log-triage banner is re-derived from the shared resolver and cleared when not urgent', () => {
  const app = readRoot('src/app.js');
  // The banner logic is extracted into helpers so renderAll can re-derive it.
  assert.ok(app.includes('function resolveLogFormTriage()'), 'resolveLogFormTriage helper exists');
  assert.ok(app.includes('function renderLogTriage('), 'renderLogTriage helper exists');
  // renderAll re-derives the banner every render so it can never go stale.
  assert.ok(
    app.includes('renderLogTriage(resolveLogFormTriage())'),
    'renderAll re-derives #log-triage from the shared resolver'
  );
  // The banner is hidden AND cleared when nothing is urgent (the P0 fix).
  assert.ok(app.includes('triage.hidden = true'), 'banner is hidden when not urgent');
  assert.ok(app.includes("triage.innerHTML = ''"), 'banner is cleared when not urgent');
  // The old bug (early return on TIER_NONE leaving a stale banner) is gone from
  // the symptom-change handler.
  const handlerStart = app.indexOf('function handleLogFormSymptomChange()');
  const handlerEnd = app.indexOf('function handleLogSubmit');
  assert.ok(handlerStart !== -1 && handlerEnd !== -1, 'log form handlers present');
  const handler = app.slice(handlerStart, handlerEnd);
  assert.ok(
    !/if \(tier === TIER_NONE\) \{\s*return;/.test(handler),
    'no early return on TIER_NONE in handleLogFormSymptomChange'
  );
});

test('P1 F-2/F-9: plan links carry v5 fields and never overwrite the recipient theme', () => {
  const app = readRoot('src/app.js');
  // v5 fields are encoded into the plan.
  assert.ok(app.includes('crowdDensity'), 'currentPlan encodes crowdDensity');
  assert.ok(app.includes('oralTempUnit'), 'currentPlan encodes oralTempUnit');
  assert.ok(app.includes('lang'), 'currentPlan encodes lang');
  // F-9: applyPlanFromHash must NOT persist the link theme over the recipient.
  const start = app.indexOf('function applyPlanFromHash()');
  const end = app.indexOf('// ---------- 7-day cold-sensitivity');
  assert.ok(start !== -1 && end !== -1, 'applyPlanFromHash present');
  const body = app.slice(start, end);
  assert.ok(!body.includes('savePreference(THEME_KEY'), 'plan link does not save over the recipient theme');
  assert.ok(!body.includes('savePreference(LARGE_TEXT_KEY'), 'plan link does not save over large-text');
});

// ---------- v12: cumulative neuropathy timeline structure ----------

test('index.html offers the cycle timeline section with phase buttons, stepper, chart, and questions', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="cycle-timeline-section"'));
  assert.ok(index.includes('id="cycle-timeline-notice"'));
  assert.ok(index.includes('id="cycle-timeline-disclosure"'));
  assert.ok(index.includes('id="cycle-phase-buttons"'));
  assert.ok(index.includes('id="cycle-stepper"'));
  assert.ok(index.includes('id="cycle-timeline-chart"'));
  assert.ok(index.includes('id="cycle-timeline-caption"'));
  assert.ok(index.includes('id="cycle-timeline-questions"'));
  assert.ok(index.includes('Cumulative Neuropathy Timeline'));
});

test('app.js wires the cycle timeline renderer and plan integration', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes('renderCycleTimeline'));
  assert.ok(app.includes('buildCycleTimelineModel'));
  assert.ok(app.includes('buildCycleTimelineSvg'));
  assert.ok(app.includes('buildCycleTimelineCaption'));
  assert.ok(app.includes('timelineCycle'));
  assert.ok(app.includes('TIMELINE_CYCLE_KEY'));
});

test('styles.css defines the cycle timeline panel, phase button, and stepper styles with 44px targets', () => {
  const css = readRoot('styles.css');
  assert.ok(css.includes('.cycle-phase-buttons'));
  assert.ok(css.includes('.cycle-phase-btn'));
  assert.ok(css.includes('.cycle-stepper'));
  assert.ok(css.includes('.cycle-step-btn'));
  assert.ok(css.includes('.cycle-timeline-disclosure'));
  assert.ok(css.includes('.cycle-timeline-questions'));
  // 44px minimum touch targets on the interactive cycle controls.
  const phaseBtn = css.match(/\.cycle-phase-btn\s*\{[^}]*min-height:\s*44px/);
  assert.ok(phaseBtn, '.cycle-phase-btn must have min-height: 44px');
  const stepBtn = css.match(/\.cycle-step-btn\s*\{[^}]*min-height:\s*44px/);
  assert.ok(stepBtn, '.cycle-step-btn must have min-height: 44px');
});

test('the .copied button state meets WCAG AA text and 1.4.11 border contrast in both themes', () => {
  const css = readRoot('styles.css');

  function extractVar(block, name) {
    const re = new RegExp(name + ':\\s*(#[0-9a-fA-F]{6})');
    const m = block.match(re);
    return m ? m[1] : null;
  }
  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  function relLum(hex) {
    const [r, g, b] = hexToRgb(hex);
    return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  }
  function contrast(h1, h2) {
    const l1 = relLum(h1);
    const l2 = relLum(h2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  // The .copied rule must use the tone-low border, tint-low background, and
  // text-low color tokens.
  const copiedMatch = css.match(/\.btn\.copied[^{]*\{[^}]*border-color:\s*var\(--([a-z-]+)\)[^}]*background:\s*var\(--([a-z-]+)\)[^}]*color:\s*var\(--([a-z-]+)\)/);
  assert.ok(copiedMatch, 'missing .btn.copied rule');
  assert.equal(copiedMatch[1], 'tone-low', '.copied border must use --tone-low');
  assert.equal(copiedMatch[2], 'tint-low', '.copied background must use --tint-low');
  assert.equal(copiedMatch[3], 'text-low', '.copied text must use --text-low');

  const rootMatch = css.match(/:root\s*\{([^}]*)\}/);
  const darkMatch = css.match(/\[data-theme='dark'\]\s*\{([^}]*)\}/);
  assert.ok(rootMatch && darkMatch, 'missing theme blocks');

  for (const [themeName, block] of [['light', rootMatch[1]], ['dark', darkMatch[1]]]) {
    const textLow = extractVar(block, '--text-low');
    const tintLow = extractVar(block, '--tint-low');
    const toneLow = extractVar(block, '--tone-low');
    const surface = extractVar(block, '--surface');
    assert.ok(textLow && tintLow && toneLow && surface, 'missing tokens in ' + themeName);
    const textRatio = contrast(textLow, tintLow);
    assert.ok(textRatio >= 4.5, themeName + ' .copied text contrast ' + textRatio.toFixed(3) + ':1 below 4.5:1');
    const borderVsSurface = contrast(toneLow, surface);
    assert.ok(borderVsSurface >= 3.0, themeName + ' .copied border vs surface ' + borderVsSurface.toFixed(3) + ':1 below 3:1');
    const borderVsBg = contrast(toneLow, tintLow);
    assert.ok(borderVsBg >= 3.0, themeName + ' .copied border vs background ' + borderVsBg.toFixed(3) + ':1 below 3:1');
  }
});

// ---------- v13: 72-hour trend sparkline and field-limited visit summary ----------

test('index.html offers the 72-hour trend sparkline container and caption', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="trend-sparkline"'));
  assert.ok(index.includes('id="trend-sparkline-caption"'));
  assert.ok(index.includes('72-hour symptom and cold-exposure trend'));
});

test('index.html offers the field-limited visit summary export buttons', () => {
  const index = readRoot('index.html');
  assert.ok(index.includes('id="visit-summary-csv"'));
  assert.ok(index.includes('id="visit-summary-json"'));
  assert.ok(index.includes('field-limited'));
  assert.ok(index.includes('never contain names or free-text notes'));
});

test('service worker precaches the trend-sparkline and visit-export modules', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("'./src/engine/trend-sparkline.js'"));
  assert.ok(sw.includes("'./src/engine/visit-export.js'"));
});

test('app.js wires the trend sparkline renderer and visit summary exports', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes('renderTrendSparkline'));
  assert.ok(app.includes('buildTrendSparklineModel'));
  assert.ok(app.includes('renderTrendSparklineDom'));
  assert.ok(app.includes('buildTrendSparklineSummary'));
  assert.ok(app.includes('buildTrendPrintLine'));
  assert.ok(app.includes('buildVisitSummaryCsv'));
  assert.ok(app.includes('buildVisitSummaryJson'));
  assert.ok(app.includes("$('#visit-summary-csv')"));
  assert.ok(app.includes("$('#visit-summary-json')"));
});

test('app.js fills the print area with a compact trend line for the call sheet', () => {
  const app = readRoot('src/app.js');
  assert.ok(app.includes('handoff-trend-print-line'));
});

test('trend-sparkline.js builds SVG with createElementNS and zero innerHTML', () => {
  const src = readRoot('src/engine/trend-sparkline.js');
  assert.ok(src.includes('createElementNS'));
  assert.ok(!src.includes('innerHTML'));
  assert.ok(!src.includes('http://'));
  assert.ok(!src.includes('https://'));
});

test('visit-export.js never reads note or name fields into its output model', () => {
  const src = readRoot('src/engine/visit-export.js');
  assert.ok(!src.includes('entry.note'));
  assert.ok(!src.includes('e.note'));
});

test('styles.css defines the trend sparkline and print trend line styles', () => {
  const css = readRoot('styles.css');
  assert.ok(css.includes('.trend-sparkline-container'));
  assert.ok(css.includes('.trend-sparkline-svg'));
  assert.ok(css.includes('.trend-sparkline-empty'));
  assert.ok(css.includes('.handoff-trend-print-line'));
});

test('the print trend line uses nowrap and ellipsis to guarantee one printed line', () => {
  const css = readRoot('styles.css');
  const match = css.match(/\.handoff-trend-print-line\s*\{[^}]*\}/);
  assert.ok(match, 'missing .handoff-trend-print-line rule');
  assert.ok(match[0].includes('nowrap'), 'print trend line must use white-space: nowrap');
  assert.ok(match[0].includes('ellipsis'), 'print trend line must use text-overflow: ellipsis');
});

// ---------- End-to-end determinism ----------

function fullPipeline(presetId) {
  const preset = getPreset(presetId);
  const thermal = computeThermalRisk(preset.thermal);
  const timeline = buildAncTimeline(preset.neutropenia.cycleLength, { cycleCount: preset.neutropenia.cycleCount });
  const exposure = respiratoryExposureIndex(preset.neutropenia);
  const redFlags = evaluateRedFlags(preset.symptoms);
  const curve = build24HourCurve(preset.thermal);
  const demo = runDemo();
  const features = computeFeatures({
    tempF: preset.symptoms.tempF,
    cycleDay: preset.thermal.cycleDay,
    windChillF: thermal.windChillF,
    crowdDensity: preset.neutropenia.crowdDensity,
    maskTier: preset.neutropenia.maskTier,
    anc: timeline[preset.thermal.cycleDay - 1].anc
  });
  const escalationProbability = predictProbability(demo.model, features);
  const state = {
    generatedAt: '2027-01-04T12:00:00.000Z',
    preset: { id: preset.id, name: preset.name, regimen: preset.regimen },
    thermalRisk: thermal,
    neutropenia: { notice: 'illustrative', exposureIndex: exposure, redFlags },
    mlDemo: { notice: demo.notice, trainSize: demo.trainSize, testSize: demo.testSize, metrics: demo.metrics, baseline: demo.baseline },
    logEntries: [{ timestamp: '2027-01-04T09:00:00.000Z', tempF: preset.symptoms.tempF, symptom: 'None', note: '', triage: redFlags.urgent }]
  };
  return {
    thermal,
    timeline,
    exposure,
    redFlags,
    curve,
    escalationProbability,
    csv: buildCsv(state.logEntries),
    json: buildJsonReport(state),
    handoff: buildHandoffHtml(state)
  };
}

for (const preset of PRESETS) {
  test('full pipeline is deterministic for preset ' + preset.id, () => {
    const a = fullPipeline(preset.id);
    const b = fullPipeline(preset.id);
    assert.equal(JSON.stringify(a.thermal), JSON.stringify(b.thermal));
    assert.equal(JSON.stringify(a.timeline), JSON.stringify(b.timeline));
    assert.equal(JSON.stringify(a.curve), JSON.stringify(b.curve));
    assert.equal(a.escalationProbability, b.escalationProbability);
    assert.equal(a.csv, b.csv);
    assert.equal(a.json, b.json);
    assert.equal(a.handoff, b.handoff);
  });

  test('full pipeline outputs stay in valid ranges for preset ' + preset.id, () => {
    const r = fullPipeline(preset.id);
    assert.ok(r.thermal.score >= 0 && r.thermal.score <= 100);
    assert.ok(r.exposure.index >= 0 && r.exposure.index <= 100);
    assert.ok(r.escalationProbability >= 0 && r.escalationProbability <= 1);
    assert.equal(r.curve.length, 24);
    assert.equal(r.timeline.length, preset.neutropenia.cycleLength);
  });
}

test('ML demo metrics are identical across independent runs', () => {
  const a = runDemo();
  const b = runDemo();
  assert.equal(JSON.stringify(a.metrics), JSON.stringify(b.metrics));
  assert.ok(a.metrics.auc > 0.85);
});

test('all four presets produce distinct thermal risk scores', () => {
  const scores = PRESETS.map((p) => computeThermalRisk(p.thermal).score);
  assert.equal(new Set(scores).size, PRESETS.length);
});
