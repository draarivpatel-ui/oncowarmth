import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve, dirname } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readRoot = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const DISCLOSURE = 'AI coding tools wrote most of the code and tests.';

// ---------- v19.6: mandatory visible AI disclosure in the site footer ----------

test('v19.6: index.html contains the exact AI disclosure sentence', () => {
  const html = readRoot('index.html');
  assert.ok(html.includes(DISCLOSURE));
});

test('v19.6: the AI disclosure sentence is a visible paragraph inside the site footer', () => {
  const html = readRoot('index.html');
  const footer = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/);
  assert.ok(footer, 'index.html keeps a <footer class="site-footer"> block');
  assert.ok(footer[0].includes(`<p>${DISCLOSURE}</p>`));
});

test('v19.6: print CSS hides the site footer so caregiver sheets stay one page', () => {
  const css = readRoot('styles.css');
  const printStart = css.indexOf('@media print');
  assert.ok(printStart !== -1, 'styles.css keeps an @media print block');
  const printBlock = css.slice(printStart);
  assert.match(printBlock, /body > \*:not\(#print-area\) \{\s*display: none !important;/);
});

test('v19.6: sw.js caches the shell as oncowarmth-v19.6-shell', () => {
  const sw = readRoot('sw.js');
  assert.ok(sw.includes("const CACHE_NAME = 'oncowarmth-v19.6-shell'"));
  assert.ok(!sw.includes('oncowarmth-v19.5-shell'));
});
