// Tests for the Bilingual EN/ES Caregiver Emergency & Cold-Safety
// Quick-Reference engine. Covers language normalization, model building
// across regimens and cycle days, bilingual content completeness, consistency
// with the neutropenia triage engine, print HTML escaping safety, print line
// generation, DOM renderer safety, and the safety invariants (educational
// boundary in both languages, demo stamp, no em/en dashes, non-diagnostic
// framing).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QUICK_REF_LANG_KEY,
  QUICK_REF_LANGS,
  QUICK_REF_DEFAULT_LANG,
  QUICK_REFERENCE_CONTENT,
  normalizeLang,
  buildQuickReferenceModel,
  buildQuickReferencePrintHtml,
  buildQuickReferencePrintLine,
  renderQuickReferenceDom
} from '../src/engine/quick-reference.js';
import {
  FEVER_THRESHOLD_F,
  FEVER_THRESHOLD_C,
  EMERGENCY_911_FLAGS,
  RED_FLAG_DEFS,
  GUIDANCE_911,
  GUIDANCE_FEVER
} from '../src/engine/neutropenia.js';
import { OXALIPLATIN_ACUTE_MAX_DAY } from '../src/engine/thermal-risk.js';
import { DEMO_DATA_STAMP, BOUNDARY_SHORT } from '../src/engine/export.js';

// ---------- Language normalization ----------

test('normalizeLang returns en for English', () => {
  assert.equal(normalizeLang('en'), 'en');
});

test('normalizeLang returns es for Spanish', () => {
  assert.equal(normalizeLang('es'), 'es');
});

test('normalizeLang falls back to en for unknown or missing values', () => {
  assert.equal(normalizeLang('fr'), 'en');
  assert.equal(normalizeLang(''), 'en');
  assert.equal(normalizeLang(null), 'en');
  assert.equal(normalizeLang(undefined), 'en');
  assert.equal(normalizeLang(42), 'en');
  assert.equal(normalizeLang({}), 'en');
});

test('QUICK_REF_LANGS contains exactly en and es', () => {
  assert.deepEqual(QUICK_REF_LANGS, ['en', 'es']);
});

test('QUICK_REF_DEFAULT_LANG is en', () => {
  assert.equal(QUICK_REF_DEFAULT_LANG, 'en');
});

test('QUICK_REF_LANG_KEY is a stable storage key string', () => {
  assert.equal(typeof QUICK_REF_LANG_KEY, 'string');
  assert.ok(QUICK_REF_LANG_KEY.length > 0);
  assert.ok(QUICK_REF_LANG_KEY.startsWith('oncowarmth-'));
});

// ---------- Bilingual content completeness ----------

const REQUIRED_CONTENT_KEYS = [
  'title',
  'langLabel',
  'switchLabel',
  'emergencyHeading',
  'call911Heading',
  'call911Items',
  'callOncologyHeading',
  'callOncologyItems',
  'feverReducerWarning',
  'coldSafetyHeading',
  'oxaliplatinAcuteHeading',
  'oxaliplatinAcuteItems',
  'generalColdHeading',
  'generalColdItems',
  'nonOxaliplatinNote',
  'boundaryHeading',
  'boundaryText',
  'feverThresholdLabel',
  'demoStamp',
  'footerNote'
];

test('both languages define every required content key', () => {
  for (const lang of QUICK_REF_LANGS) {
    const content = QUICK_REFERENCE_CONTENT[lang];
    assert.ok(content, 'missing content for ' + lang);
    for (const key of REQUIRED_CONTENT_KEYS) {
      assert.ok(
        content[key] !== undefined && content[key] !== null,
        lang + ' missing key: ' + key
      );
    }
  }
});

test('call911Items is a non-empty array in both languages', () => {
  for (const lang of QUICK_REF_LANGS) {
    const items = QUICK_REFERENCE_CONTENT[lang].call911Items;
    assert.ok(Array.isArray(items), lang + ' call911Items should be an array');
    assert.ok(items.length >= 4, lang + ' should list at least 4 call-911 items');
  }
});

test('callOncologyItems is a non-empty array in both languages', () => {
  for (const lang of QUICK_REF_LANGS) {
    const items = QUICK_REFERENCE_CONTENT[lang].callOncologyItems;
    assert.ok(Array.isArray(items), lang + ' callOncologyItems should be an array');
    assert.ok(items.length >= 2, lang + ' should list at least 2 oncology-line items');
  }
});

test('no content string in either language contains an em dash or en dash', () => {
  for (const lang of QUICK_REF_LANGS) {
    const content = QUICK_REFERENCE_CONTENT[lang];
    for (const key of Object.keys(content)) {
      const value = content[key];
      const strings = Array.isArray(value) ? value : [value];
      for (const s of strings) {
        if (typeof s !== 'string') continue;
        assert.ok(!s.includes('\u2014'), lang + '.' + key + ' contains an em dash');
        assert.ok(!s.includes('\u2013'), lang + '.' + key + ' contains an en dash');
      }
    }
  }
});

test('English boundary text matches the shared BOUNDARY_SHORT constant', () => {
  assert.equal(QUICK_REFERENCE_CONTENT.en.boundaryText, BOUNDARY_SHORT);
});

test('both languages carry an educational boundary mentioning oncology care team', () => {
  for (const lang of QUICK_REF_LANGS) {
    const text = QUICK_REFERENCE_CONTENT[lang].boundaryText.toLowerCase();
    assert.ok(
      text.includes('oncology') || text.includes('oncolog'),
      lang + ' boundary should reference oncology'
    );
  }
});

test('both languages include a fever-reducer masking warning', () => {
  for (const lang of QUICK_REF_LANGS) {
    const warning = QUICK_REFERENCE_CONTENT[lang].feverReducerWarning.toLowerCase();
    assert.ok(
      warning.includes('acetaminophen') || warning.includes('acetaminof'),
      lang + ' warning should mention acetaminophen'
    );
  }
});

test('demo stamp is the shared DEMO_DATA_STAMP in both languages', () => {
  for (const lang of QUICK_REF_LANGS) {
    assert.equal(QUICK_REFERENCE_CONTENT[lang].demoStamp, DEMO_DATA_STAMP);
  }
});

// ---------- Model building ----------

test('buildQuickReferenceModel defaults to English with safe defaults', () => {
  const model = buildQuickReferenceModel();
  assert.equal(model.lang, 'en');
  assert.equal(model.regimen, 'oxaliplatin');
  assert.equal(model.cycleDay, 1);
  assert.equal(model.demoData, false);
  assert.equal(model.demoDataStamp, null);
});

test('buildQuickReferenceModel respects the es language', () => {
  const model = buildQuickReferenceModel({ lang: 'es' });
  assert.equal(model.lang, 'es');
  assert.equal(model.content.title, QUICK_REFERENCE_CONTENT.es.title);
});

test('buildQuickReferenceModel normalizes unknown languages to en', () => {
  const model = buildQuickReferenceModel({ lang: 'de' });
  assert.equal(model.lang, 'en');
});

test('oxaliplatin cycle day 1 to 5 triggers the acute window', () => {
  for (let day = 1; day <= OXALIPLATIN_ACUTE_MAX_DAY; day++) {
    const model = buildQuickReferenceModel({
      lang: 'en',
      regimen: 'oxaliplatin',
      cycleDay: day
    });
    assert.equal(model.oxaliplatinAcute, true, 'day ' + day + ' should be acute');
    assert.equal(model.showOxaliplatinAcute, true);
    assert.equal(model.showNonOxaliplatinNote, false);
  }
});

test('oxaliplatin cycle day past the acute window does not show acute guidance', () => {
  const model = buildQuickReferenceModel({
    lang: 'en',
    regimen: 'oxaliplatin',
    cycleDay: OXALIPLATIN_ACUTE_MAX_DAY + 1
  });
  assert.equal(model.oxaliplatinAcute, false);
  assert.equal(model.showOxaliplatinAcute, false);
  assert.equal(model.showNonOxaliplatinNote, false);
});

test('non-oxaliplatin regimens show the non-oxaliplatin disclosure', () => {
  for (const regimen of ['taxane', 'other']) {
    const model = buildQuickReferenceModel({ lang: 'en', regimen, cycleDay: 3 });
    assert.equal(model.isOxaliplatin, false);
    assert.equal(model.oxaliplatinAcute, false);
    assert.equal(model.showOxaliplatinAcute, false);
    assert.equal(model.showNonOxaliplatinNote, true);
  }
});

test('demo data flag propagates the demo stamp', () => {
  const model = buildQuickReferenceModel({ lang: 'en', demoData: true });
  assert.equal(model.demoData, true);
  assert.equal(model.demoDataStamp, DEMO_DATA_STAMP);
});

test('non-demo mode carries a null demo stamp', () => {
  const model = buildQuickReferenceModel({ lang: 'en', demoData: false });
  assert.equal(model.demoDataStamp, null);
});

test('fever threshold string includes both F and C values', () => {
  const model = buildQuickReferenceModel({ lang: 'en' });
  assert.ok(model.feverThreshold.includes(String(FEVER_THRESHOLD_F)));
  assert.ok(model.feverThreshold.includes(String(FEVER_THRESHOLD_C)));
});

test('model carries the tiered guidance strings from the neutropenia engine', () => {
  const model = buildQuickReferenceModel({ lang: 'en' });
  assert.equal(model.guidance911, GUIDANCE_911);
  assert.equal(model.guidanceFever, GUIDANCE_FEVER);
});

test('emergency 911 labels mirror the neutropenia EMERGENCY_911_FLAGS', () => {
  const model = buildQuickReferenceModel({ lang: 'en' });
  assert.equal(model.emergency911Labels.length, EMERGENCY_911_FLAGS.length);
  for (let i = 0; i < EMERGENCY_911_FLAGS.length; i++) {
    const key = EMERGENCY_911_FLAGS[i];
    const def = RED_FLAG_DEFS.find((d) => d.key === key);
    assert.equal(model.emergency911Labels[i], def.label);
  }
});

test('model is deterministic: same input produces deeply equal output', () => {
  const config = { lang: 'es', regimen: 'oxaliplatin', cycleDay: 3, demoData: true };
  const a = buildQuickReferenceModel(config);
  const b = buildQuickReferenceModel(config);
  assert.deepEqual(a, b);
});

// ---------- Print HTML builder ----------

test('print HTML includes the title in the active language', () => {
  const enModel = buildQuickReferenceModel({ lang: 'en' });
  const esModel = buildQuickReferenceModel({ lang: 'es' });
  assert.ok(buildQuickReferencePrintHtml(enModel).includes(QUICK_REFERENCE_CONTENT.en.title));
  assert.ok(buildQuickReferencePrintHtml(esModel).includes(QUICK_REFERENCE_CONTENT.es.title));
});

test('print HTML includes the demo stamp only in demo mode', () => {
  const demo = buildQuickReferenceModel({ lang: 'en', demoData: true });
  const noDemo = buildQuickReferenceModel({ lang: 'en', demoData: false });
  assert.ok(buildQuickReferencePrintHtml(demo).includes(DEMO_DATA_STAMP));
  assert.ok(!buildQuickReferencePrintHtml(noDemo).includes(DEMO_DATA_STAMP));
});

test('print HTML includes the oxaliplatin acute items only in the acute window', () => {
  const acute = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 3 });
  const notAcute = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 10 });
  const acuteHtml = buildQuickReferencePrintHtml(acute);
  const notAcuteHtml = buildQuickReferencePrintHtml(notAcute);
  assert.ok(acuteHtml.includes(QUICK_REFERENCE_CONTENT.en.oxaliplatinAcuteHeading));
  assert.ok(!notAcuteHtml.includes(QUICK_REFERENCE_CONTENT.en.oxaliplatinAcuteHeading));
});

test('print HTML includes the non-oxaliplatin note for non-oxaliplatin regimens', () => {
  const model = buildQuickReferenceModel({ lang: 'en', regimen: 'taxane', cycleDay: 3 });
  const html = buildQuickReferencePrintHtml(model);
  // The note contains an apostrophe which escapeHtml encodes as &#39;,
  // so check for a distinctive substring without apostrophes.
  assert.ok(html.includes('tailored to oxaliplatin'));
  assert.ok(html.includes('quick-ref-print-note'));
});

test('print HTML escapes HTML special characters in dynamic content', () => {
  // Build a model, then tamper with the content to inject a hostile string.
  const model = buildQuickReferenceModel({ lang: 'en' });
  model.content.title = '<script>alert(1)</script>';
  const html = buildQuickReferencePrintHtml(model);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('print HTML contains no em dash or en dash', () => {
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang, regimen: 'oxaliplatin', cycleDay: 3, demoData: true });
    const html = buildQuickReferencePrintHtml(model);
    assert.ok(!html.includes('\u2014'), lang + ' print HTML has an em dash');
    assert.ok(!html.includes('\u2013'), lang + ' print HTML has an en dash');
  }
});

test('print HTML includes the educational boundary', () => {
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang });
    const html = buildQuickReferencePrintHtml(model);
    assert.ok(html.includes(QUICK_REFERENCE_CONTENT[lang].boundaryText));
  }
});

// ---------- Print line ----------

test('print line includes the language tag', () => {
  const enModel = buildQuickReferenceModel({ lang: 'en' });
  const esModel = buildQuickReferenceModel({ lang: 'es' });
  assert.ok(buildQuickReferencePrintLine(enModel).includes('EN'));
  assert.ok(buildQuickReferencePrintLine(esModel).includes('ES'));
});

test('print line notes the acute window when active', () => {
  const model = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 3 });
  const line = buildQuickReferencePrintLine(model);
  assert.ok(line.includes('acute window'));
});

test('print line omits the acute window when not active', () => {
  const model = buildQuickReferenceModel({ lang: 'en', regimen: 'oxaliplatin', cycleDay: 10 });
  const line = buildQuickReferencePrintLine(model);
  assert.ok(!line.includes('acute window'));
});

test('print line includes the demo stamp in demo mode', () => {
  const model = buildQuickReferenceModel({ lang: 'en', demoData: true });
  const line = buildQuickReferencePrintLine(model);
  assert.ok(line.includes(DEMO_DATA_STAMP));
});

test('print line ends with a period and has no em or en dashes', () => {
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang, regimen: 'oxaliplatin', cycleDay: 3, demoData: true });
    const line = buildQuickReferencePrintLine(model);
    assert.ok(line.endsWith('.'));
    assert.ok(!line.includes('\u2014'));
    assert.ok(!line.includes('\u2013'));
  }
});

// ---------- DOM renderer ----------

// Minimal DOM stub for Node testing of the renderer.
function makeMockDocument() {
  const makeElement = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      children: [],
      attributes: {},
      className: '',
      textContent: '',
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      }
    };
    return el;
  };
  return {
    createElement: makeElement,
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) })
  };
}

test('renderQuickReferenceDom returns a root div with the quick-ref-card class', () => {
  const doc = makeMockDocument();
  const model = buildQuickReferenceModel({ lang: 'en' });
  const root = renderQuickReferenceDom(model, doc);
  assert.equal(root.tagName, 'DIV');
  assert.equal(root.className, 'quick-ref-card');
});

test('renderQuickReferenceDom builds without throwing for both languages', () => {
  const doc = makeMockDocument();
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang, regimen: 'oxaliplatin', cycleDay: 3, demoData: true });
    assert.doesNotThrow(() => renderQuickReferenceDom(model, doc));
  }
});

test('renderQuickReferenceDom throws when no document is available', () => {
  const model = buildQuickReferenceModel({ lang: 'en' });
  assert.throws(() => renderQuickReferenceDom(model, null));
});

test('renderQuickReferenceDom includes the demo stamp element in demo mode', () => {
  const doc = makeMockDocument();
  const model = buildQuickReferenceModel({ lang: 'en', demoData: true });
  const root = renderQuickReferenceDom(model, doc);
  const findByClass = (node, cls) => {
    if (node.className && node.className.includes(cls)) return node;
    for (const child of node.children || []) {
      const found = findByClass(child, cls);
      if (found) return found;
    }
    return null;
  };
  const stamp = findByClass(root, 'quick-ref-demo-stamp');
  assert.ok(stamp, 'demo stamp element should exist in demo mode');
});

// ---------- Safety invariants ----------

test('quick-reference content never contains a numeric ML score', () => {
  for (const lang of QUICK_REF_LANGS) {
    const content = QUICK_REFERENCE_CONTENT[lang];
    for (const key of Object.keys(content)) {
      const value = content[key];
      const strings = Array.isArray(value) ? value : [value];
      for (const s of strings) {
        if (typeof s !== 'string') continue;
        assert.ok(!/\b\d{1,3}%/.test(s), lang + '.' + key + ' contains a percentage score');
      }
    }
  }
});

test('quick-reference footer note defers to the care team in both languages', () => {
  for (const lang of QUICK_REF_LANGS) {
    const note = QUICK_REFERENCE_CONTENT[lang].footerNote.toLowerCase();
    assert.ok(
      note.includes('oncolog') || note.includes('care team') || note.includes('equipo'),
      lang + ' footer should defer to the care team'
    );
  }
});

test('fever threshold in content matches the neutropenia engine constants', () => {
  const model = buildQuickReferenceModel({ lang: 'en' });
  assert.ok(model.feverThreshold.includes(String(FEVER_THRESHOLD_F)));
  assert.ok(model.feverThreshold.includes(String(FEVER_THRESHOLD_C)));
});
