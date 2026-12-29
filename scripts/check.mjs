// Static check script for OncoWarmth. Run with: npm run check
// Verifies syntax, hygiene constraints, required files, and ES module
// named-import integrity. Exits non-zero if any check fails.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, relative, dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Patterns are assembled from parts so this script never literally contains
// the forbidden strings it scans for.
const FORBIDDEN_RANDOM = 'Math' + '.random';
const FORBIDDEN_PATH = '/User' + 's/';
const EM_DASH = '\u2014';
const EN_DASH = '\u2013';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('PASS ' + name + (detail ? ' (' + detail + ')' : ''));
  } else {
    failed++;
    failures.push(name + (detail ? ': ' + detail : ''));
    console.log('FAIL ' + name + (detail ? ' (' + detail + ')' : ''));
  }
}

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

const allFiles = walk(ROOT).map((f) => relative(ROOT, f));
const readRoot = (rel) => readFileSync(join(ROOT, rel), 'utf8');

// ---------- 1. Required files ----------

const REQUIRED = [
  'index.html',
  'styles.css',
  'sw.js',
  'manifest.webmanifest',
  '.nojekyll',
  'LICENSE',
  'README.md',
  'DEVPOST_SUBMISSION_PACK.md',
  'package.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'src/app.js',
  'src/caregiver-view.js',
  'src/charts.js',
  'src/storage.js',
  'src/trajectory-view.js',
  'src/engine/prng.js',
  'src/engine/thermal-risk.js',
  'src/engine/temperature.js',
  'src/engine/neutropenia.js',
  'src/engine/ml-triage.js',
  'src/engine/presets.js',
  'src/engine/export.js',
  'src/engine/handoff.js',
  'src/engine/share-link.js',
  'src/engine/seven-day-strip.js',
  'src/engine/readiness-checklist.js',
  'src/engine/cycle-timeline.js',
  'src/engine/trend-sparkline.js',
  'src/engine/visit-export.js',
  'src/engine/quick-reference.js',
  'src/engine/trajectory-drill.js',
  'scripts/check.mjs'
];

for (const rel of REQUIRED) {
  check('required file exists: ' + rel, allFiles.includes(rel));
}

// ---------- 2. Syntax check on all JS/MJS ----------

const jsFiles = allFiles.filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));
let syntaxOk = 0;
const syntaxFailures = [];
for (const rel of jsFiles) {
  const result = spawnSync(process.execPath, ['--check', join(ROOT, rel)], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  if (result.status === 0) {
    syntaxOk++;
  } else {
    syntaxFailures.push(rel + ': ' + (result.stderr || '').split('\n')[0]);
  }
}
check(
  'syntax check on all JS/MJS files',
  syntaxFailures.length === 0,
  syntaxOk + '/' + jsFiles.length + ' ok' +
    (syntaxFailures.length ? '; failures: ' + syntaxFailures.join(' | ') : '')
);

// ---------- 3. Zero external runtime URLs ----------

const RUNTIME_FILES = allFiles.filter(
  (f) =>
    f === 'index.html' ||
    f === 'styles.css' ||
    f === 'sw.js' ||
    f === 'manifest.webmanifest' ||
    f.startsWith('src/')
);
const urlPattern = /https?:\/\//i;
const protocolRelative = /(?:src|href)\s*=\s*["']\/\//i;
const urlViolations = [];
for (const rel of RUNTIME_FILES) {
  const content = readRoot(rel);
  if (urlPattern.test(content) || protocolRelative.test(content)) {
    urlViolations.push(rel);
  }
}
check(
  'zero external runtime URLs',
  urlViolations.length === 0,
  RUNTIME_FILES.length + ' runtime files scanned' +
    (urlViolations.length ? '; violations: ' + urlViolations.join(', ') : '')
);

// ---------- 4. Zero platform random calls anywhere ----------

const randomViolations = allFiles.filter((rel) => readRoot(rel).includes(FORBIDDEN_RANDOM));
check(
  'zero ' + FORBIDDEN_RANDOM + ' calls in any file',
  randomViolations.length === 0,
  allFiles.length + ' files scanned' +
    (randomViolations.length ? '; violations: ' + randomViolations.join(', ') : '')
);

// ---------- 5. Zero absolute home paths anywhere ----------

const pathViolations = allFiles.filter((rel) => readRoot(rel).includes(FORBIDDEN_PATH));
check(
  'zero ' + FORBIDDEN_PATH + ' paths in any file',
  pathViolations.length === 0,
  allFiles.length + ' files scanned' +
    (pathViolations.length ? '; violations: ' + pathViolations.join(', ') : '')
);

// ---------- 6. Zero em/en dashes in docs and UI ----------

const DASH_SCAN_FILES = allFiles.filter(
  (f) =>
    f.endsWith('.md') ||
    f.endsWith('.html') ||
    f.endsWith('.css') ||
    f.endsWith('.js') ||
    f.endsWith('.mjs') ||
    f.endsWith('.webmanifest') ||
    f === 'LICENSE'
);
const dashViolations = [];
for (const rel of DASH_SCAN_FILES) {
  const content = readRoot(rel);
  if (content.includes(EM_DASH) || content.includes(EN_DASH)) {
    dashViolations.push(rel);
  }
}
check(
  'zero em/en dashes in docs and UI',
  dashViolations.length === 0,
  DASH_SCAN_FILES.length + ' files scanned' +
    (dashViolations.length ? '; violations: ' + dashViolations.join(', ') : '')
);

// ---------- 7. .nojekyll is present and 0 bytes ----------

let nojekyllOk = false;
let nojekyllSize = -1;
try {
  nojekyllSize = statSync(join(ROOT, '.nojekyll')).size;
  nojekyllOk = nojekyllSize === 0;
} catch (err) {
  nojekyllOk = false;
}
check('.nojekyll exists and is 0 bytes', nojekyllOk, 'size=' + nojekyllSize);

// ---------- 8. MIT LICENSE ----------

let licenseOk = false;
try {
  const license = readRoot('LICENSE');
  licenseOk =
    license.includes('MIT License') &&
    license.includes('Permission is hereby granted') &&
    license.includes('THE SOFTWARE IS PROVIDED "AS IS"');
} catch (err) {
  licenseOk = false;
}
check('LICENSE is the MIT license', licenseOk);

// ---------- 9. package.json contract ----------

let pkg = null;
try {
  pkg = JSON.parse(readRoot('package.json'));
} catch (err) {
  pkg = null;
}
check('package.json parses', pkg !== null);
if (pkg) {
  check('package.json has "type": "module"', pkg.type === 'module');
  check(
    'package.json test script',
    Boolean(pkg.scripts && pkg.scripts.test && pkg.scripts.test.includes('node --test')),
    pkg.scripts ? pkg.scripts.test : 'missing'
  );
  check(
    'package.json check script',
    Boolean(pkg.scripts && pkg.scripts.check),
    pkg.scripts ? pkg.scripts.check : 'missing'
  );
  const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
  check('package.json has zero runtime dependencies', Object.keys(deps).length === 0);
}

// ---------- 10. manifest parses ----------

let manifestOk = false;
try {
  const manifest = JSON.parse(readRoot('manifest.webmanifest'));
  manifestOk = manifest.name === 'OncoWarmth' && typeof manifest.start_url === 'string';
} catch (err) {
  manifestOk = false;
}
check('manifest.webmanifest parses with app name and start_url', manifestOk);

// ---------- 11. service worker cache prefix ----------

let swOk = false;
try {
  const sw = readRoot('sw.js');
  swOk = sw.includes('oncowarmth-v19') && sw.includes('addEventListener');
} catch (err) {
  swOk = false;
}
check('sw.js uses the oncowarmth-v19 cache prefix', swOk);

// ---------- 12. educational boundary statement presence ----------

const BOUNDARY_MARKERS = ['not a medical device', 'oncology care team'];
function hasBoundary(rel) {
  try {
    const content = readRoot(rel).toLowerCase();
    return BOUNDARY_MARKERS.every((m) => content.includes(m));
  } catch (err) {
    return false;
  }
}
check('boundary statement in index.html', hasBoundary('index.html'));
check('boundary statement in README.md', hasBoundary('README.md'));
check('boundary statement in DEVPOST_SUBMISSION_PACK.md', hasBoundary('DEVPOST_SUBMISSION_PACK.md'));
check('boundary statement in src/engine/export.js', hasBoundary('src/engine/export.js'));

// ---------- 13. ES module named-import verification ----------

function collectExports(source) {
  const names = new Set();
  const declRe = /export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g;
  let m;
  while ((m = declRe.exec(source)) !== null) {
    names.add(m[1]);
  }
  const listRe = /export\s*\{([^}]*)\}/g;
  while ((m = listRe.exec(source)) !== null) {
    for (const part of m[1].split(',')) {
      const trimmed = part.trim();
      if (!trimmed) {
        continue;
      }
      const asMatch = trimmed.match(/^[\w$]+\s+as\s+([\w$]+)$/);
      names.add(asMatch ? asMatch[1] : trimmed);
    }
  }
  return names;
}

const importRe = /import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
let importsVerified = 0;
const importFailures = [];
const moduleFiles = allFiles.filter((f) => f.startsWith('src/') && f.endsWith('.js'));
for (const rel of moduleFiles) {
  const source = readRoot(rel);
  let m;
  while ((m = importRe.exec(source)) !== null) {
    const specifiers = m[1];
    const specifier = m[2];
    if (!specifier.startsWith('.')) {
      importFailures.push(rel + ' imports non-relative module ' + specifier);
      continue;
    }
    const targetRel = relative(ROOT, resolve(dirname(join(ROOT, rel)), specifier));
    let targetSource;
    try {
      targetSource = readRoot(targetRel);
    } catch (err) {
      importFailures.push(rel + ' imports missing file ' + specifier);
      continue;
    }
    const exported = collectExports(targetSource);
    for (const part of specifiers.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) {
        continue;
      }
      const importedName = trimmed.split(/\s+as\s+/)[0].trim();
      if (exported.has(importedName)) {
        importsVerified++;
      } else {
        importFailures.push(rel + ' imports {' + importedName + '} not exported by ' + targetRel);
      }
    }
  }
}
check(
  'ES module named imports resolve to real exports',
  importFailures.length === 0,
  importsVerified + ' named imports verified across ' + moduleFiles.length + ' modules' +
    (importFailures.length ? '; failures: ' + importFailures.join(' | ') : '')
);

// ---------- Summary ----------

console.log('');
console.log('Check summary: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total.');
if (failed > 0) {
  console.log('Failures:');
  for (const f of failures) {
    console.log('  - ' + f);
  }
  process.exit(1);
}
