// Tests for the Bilingual EN/ES Caregiver Emergency & Cold-Safety
// Quick-Reference engine. Covers language normalization, model building
// across regimens and cycle days, bilingual content completeness, tier
// derivation directly from the neutropenia triage engine constants
// (EMERGENCY_911_FLAGS and RED_FLAG_DEFS), the language toggle label
// contract, Spanish orthography consistency, print HTML escaping safety,
// print line generation, DOM renderer safety, and the safety invariants
// (educational boundary in both languages, bilingual demo stamp, no em/en
// dashes, non-diagnostic framing).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QUICK_REF_LANG_KEY,
  QUICK_REF_LANGS,
  QUICK_REF_DEFAULT_LANG,
  QUICK_REFERENCE_CONTENT,
  DEMO_DATA_STAMP_ES,
  normalizeLang,
  quickRefToggleLabel,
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

// Recursively collect every string inside a content value (strings, arrays,
// and nested maps such as flagItems).
function collectStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      collectStrings(value[key], out);
    }
  }
  return out;
}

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

// ---------- Language toggle label contract ----------

test('toggle label shows the OTHER language in both states', () => {
  // While the card shows English, the button invites a switch to Spanish.
  assert.equal(quickRefToggleLabel('en'), 'Ver en español');
  assert.equal(quickRefToggleLabel('en'), QUICK_REFERENCE_CONTENT.en.switchLabel);
  // While the card shows Spanish, the button invites a switch to English.
  assert.equal(quickRefToggleLabel('es'), 'View in English');
  assert.equal(quickRefToggleLabel('es'), QUICK_REFERENCE_CONTENT.es.switchLabel);
  // The two states never show the same label.
  assert.notEqual(quickRefToggleLabel('en'), quickRefToggleLabel('es'));
});

test('toggle label normalizes unknown languages to the English-state label', () => {
  assert.equal(quickRefToggleLabel('fr'), quickRefToggleLabel('en'));
  assert.equal(quickRefToggleLabel(undefined), 'Ver en español');
});

test('EN-state toggle label is Spanish text and ES-state label is English text', () => {
  assert.ok(QUICK_REFERENCE_CONTENT.en.switchLabel.includes('español'));
  assert.ok(QUICK_REFERENCE_CONTENT.es.switchLabel.includes('English'));
});

// ---------- Bilingual content completeness ----------

const REQUIRED_CONTENT_KEYS = [
  'title',
  'langLabel',
  'switchLabel',
  'emergencyHeading',
  'call911Heading',
  'callOncologyHeading',
  'flagItems',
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

test('flagItems covers every RED_FLAG_DEFS key in both languages', () => {
  for (const lang of QUICK_REF_LANGS) {
    const flagItems = QUICK_REFERENCE_CONTENT[lang].flagItems;
    assert.ok(flagItems && typeof flagItems === 'object', lang + ' flagItems should be a map');
    for (const def of RED_FLAG_DEFS) {
      const copy = flagItems[def.key];
      assert.equal(
        typeof copy,
        'string',
        lang + ' flagItems missing string for red flag: ' + def.key
      );
      assert.ok(copy.length > 0, lang + ' flagItems empty for red flag: ' + def.key);
    }
  }
});

test('flagItems has no keys outside RED_FLAG_DEFS in either language', () => {
  const defKeys = RED_FLAG_DEFS.map((d) => d.key).sort();
  for (const lang of QUICK_REF_LANGS) {
    const itemKeys = Object.keys(QUICK_REFERENCE_CONTENT[lang].flagItems).sort();
    assert.deepEqual(itemKeys, defKeys, lang + ' flagItems keys drifted from RED_FLAG_DEFS');
  }
});

test('no content string in either language contains an em dash or en dash', () => {
  for (const lang of QUICK_REF_LANGS) {
    const strings = collectStrings(QUICK_REFERENCE_CONTENT[lang]);
    for (const s of strings) {
      assert.ok(!s.includes('\u2014'), lang + ' content contains an em dash: ' + s);
      assert.ok(!s.includes('\u2013'), lang + ' content contains an en dash: ' + s);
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

test('demo stamp is bilingual: English stamp shared, Spanish adds a translation', () => {
  assert.equal(QUICK_REFERENCE_CONTENT.en.demoStamp, DEMO_DATA_STAMP);
  assert.equal(QUICK_REFERENCE_CONTENT.es.demoStamp, DEMO_DATA_STAMP_ES);
  assert.ok(QUICK_REFERENCE_CONTENT.es.demoStamp.startsWith(DEMO_DATA_STAMP));
  assert.ok(QUICK_REFERENCE_CONTENT.es.demoStamp.includes('DATOS DE DEMOSTRACIÓN'));
  assert.ok(QUICK_REFERENCE_CONTENT.es.demoStamp.includes('NO ES UN PACIENTE'));
});

// ---------- Spanish orthography consistency ----------

test('Spanish content uses consistent diacritics with no unaccented variants', () => {
  // Common Spanish words that require diacritics. Any unaccented appearance
  // as a whole word in the Spanish content is an orthography defect.
  const unaccented = [
    'espanol', 'Espanol', 'Rapida', 'rapida', 'oncologia', 'frio', 'frios',
    'frias', 'medico', 'diagnostico', 'guia', 'regimen', 'atencion',
    'especificas', 'presion', 'Confusion', 'confusion', 'linea', 'dias',
    'mananas', 'habitaculo', 'pano', 'cuando', 'acetaminofen', 'Escalofrios',
    'escalofrios', 'Vomitos', 'vomitos', 'liquidos', 'demostracion',
    'Demostracion', 'mas'
  ];
  const strings = collectStrings(QUICK_REFERENCE_CONTENT.es);
  for (const s of strings) {
    for (const word of unaccented) {
      const re = new RegExp('\\b' + word + '\\b');
      assert.ok(!re.test(s), 'es content uses unaccented "' + word + '": ' + s);
    }
  }
});

test('Spanish content carries the expected accented forms', () => {
  const es = QUICK_REFERENCE_CONTENT.es;
  assert.ok(es.title.includes('Rápida'));
  assert.equal(es.langLabel, 'Español');
  assert.ok(es.emergencyHeading.includes('cuándo'));
  assert.ok(es.call911Heading.includes('oncología'));
  assert.ok(es.callOncologyHeading.includes('línea'));
  assert.ok(es.flagItems.fever.includes('más'));
  assert.ok(es.flagItems.shakingChills.includes('Escalofríos'));
  assert.ok(es.flagItems.confusion.includes('Confusión'));
  assert.ok(es.flagItems.persistentVomiting.includes('Vómitos'));
  assert.ok(es.flagItems.persistentVomiting.includes('líquidos'));
  assert.ok(es.flagItems.chestPain.includes('presión'));
  assert.ok(es.feverReducerWarning.includes('acetaminofén'));
  assert.ok(es.coldSafetyHeading.includes('frío'));
  assert.ok(es.oxaliplatinAcuteHeading.includes('días'));
  assert.ok(es.nonOxaliplatinNote.includes('guía'));
  assert.ok(es.nonOxaliplatinNote.includes('régimen'));
  assert.ok(es.nonOxaliplatinNote.includes('específicas'));
  assert.ok(es.nonOxaliplatinNote.includes('atención'));
  assert.ok(es.boundaryText.includes('médico'));
  assert.ok(es.boundaryText.includes('diagnóstico'));
  assert.ok(es.footerNote.includes('rápida'));
  assert.ok(es.demoStamp.includes('DEMOSTRACIÓN'));
  assert.ok(QUICK_REFERENCE_CONTENT.en.switchLabel.includes('español'));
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

test('demo data flag propagates the language-appropriate demo stamp', () => {
  const enModel = buildQuickReferenceModel({ lang: 'en', demoData: true });
  assert.equal(enModel.demoData, true);
  assert.equal(enModel.demoDataStamp, DEMO_DATA_STAMP);
  const esModel = buildQuickReferenceModel({ lang: 'es', demoData: true });
  assert.equal(esModel.demoDataStamp, DEMO_DATA_STAMP_ES);
  assert.ok(esModel.demoDataStamp.includes(DEMO_DATA_STAMP));
  assert.ok(esModel.demoDataStamp.includes('DATOS DE DEMOSTRACIÓN'));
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

// ---------- Tier derivation from the triage engine (drift protection) ----------

test('model derives the 911 tier directly from EMERGENCY_911_FLAGS', () => {
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang });
    assert.deepEqual(model.call911Keys, EMERGENCY_911_FLAGS);
    assert.equal(model.call911Items.length, EMERGENCY_911_FLAGS.length);
    for (let i = 0; i < EMERGENCY_911_FLAGS.length; i++) {
      assert.equal(
        model.call911Items[i],
        QUICK_REFERENCE_CONTENT[lang].flagItems[EMERGENCY_911_FLAGS[i]],
        lang + ' 911 tier item ' + i + ' should mirror the engine flag order'
      );
    }
  }
});

test('model derives the oncology tier from the remaining RED_FLAG_DEFS keys', () => {
  const expectedOncologyKeys = RED_FLAG_DEFS.map((d) => d.key).filter(
    (key) => !EMERGENCY_911_FLAGS.includes(key)
  );
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang });
    assert.deepEqual(model.callOncologyKeys, expectedOncologyKeys);
    assert.equal(model.callOncologyItems.length, expectedOncologyKeys.length);
    for (let i = 0; i < expectedOncologyKeys.length; i++) {
      assert.equal(
        model.callOncologyItems[i],
        QUICK_REFERENCE_CONTENT[lang].flagItems[expectedOncologyKeys[i]]
      );
    }
  }
});

test('all seven red flags are covered across the two tiers', () => {
  const defKeys = RED_FLAG_DEFS.map((d) => d.key).sort();
  assert.equal(defKeys.length, 7);
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang });
    const covered = [...model.call911Keys, ...model.callOncologyKeys].sort();
    assert.deepEqual(covered, defKeys, lang + ' tiers must cover every RED_FLAG_DEFS key');
    // No flag appears in both tiers.
    for (const key of model.call911Keys) {
      assert.ok(!model.callOncologyKeys.includes(key), lang + ' duplicate tier key: ' + key);
    }
  }
});

test('persistentVomiting is in the oncology call tier in both languages', () => {
  const enModel = buildQuickReferenceModel({ lang: 'en' });
  const esModel = buildQuickReferenceModel({ lang: 'es' });
  assert.ok(enModel.callOncologyKeys.includes('persistentVomiting'));
  assert.ok(esModel.callOncologyKeys.includes('persistentVomiting'));
  assert.ok(!enModel.call911Keys.includes('persistentVomiting'));
  assert.ok(!esModel.call911Keys.includes('persistentVomiting'));
  const enItem = enModel.callOncologyItems[enModel.callOncologyKeys.indexOf('persistentVomiting')];
  const esItem = esModel.callOncologyItems[esModel.callOncologyKeys.indexOf('persistentVomiting')];
  assert.ok(enItem.includes('Persistent vomiting'));
  assert.ok(enItem.includes('keep fluids down'));
  assert.ok(esItem.includes('Vómitos persistentes'));
  assert.ok(esItem.includes('líquidos'));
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

test('print HTML includes the bilingual demo stamp for Spanish demo mode', () => {
  const esDemo = buildQuickReferenceModel({ lang: 'es', demoData: true });
  const html = buildQuickReferencePrintHtml(esDemo);
  assert.ok(html.includes(DEMO_DATA_STAMP));
  assert.ok(html.includes('DATOS DE DEMOSTRACIÓN'));
});

test('print HTML emergency tiers cover all seven red flags in both languages', () => {
  for (const lang of QUICK_REF_LANGS) {
    const model = buildQuickReferenceModel({ lang, regimen: 'oxaliplatin', cycleDay: 3 });
    const html = buildQuickReferencePrintHtml(model);
    for (const def of RED_FLAG_DEFS) {
      const copy = QUICK_REFERENCE_CONTENT[lang].flagItems[def.key];
      assert.ok(
        html.includes(copy),
        lang + ' print HTML missing red flag copy: ' + def.key
      );
    }
  }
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

test('print line carries the bilingual demo stamp in Spanish demo mode', () => {
  const model = buildQuickReferenceModel({ lang: 'es', demoData: true });
  const line = buildQuickReferencePrintLine(model);
  assert.ok(line.includes(DEMO_DATA_STAMP));
  assert.ok(line.includes('DATOS DE DEMOSTRACIÓN'));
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

function findByClass(node, cls) {
  if (node.className && node.className.includes(cls)) return node;
  for (const child of node.children || []) {
    const found = findByClass(child, cls);
    if (found) return found;
  }
  return null;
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
  const stamp = findByClass(root, 'quick-ref-demo-stamp');
  assert.ok(stamp, 'demo stamp element should exist in demo mode');
});

test('renderQuickReferenceDom renders the derived 911 and oncology tier lists', () => {
  for (const lang of QUICK_REF_LANGS) {
    const doc = makeMockDocument();
    const model = buildQuickReferenceModel({ lang, regimen: 'oxaliplatin', cycleDay: 3 });
    const root = renderQuickReferenceDom(model, doc);
    const tier911 = findByClass(root, 'quick-ref-tier-911');
    const tierOnc = findByClass(root, 'quick-ref-tier-oncology');
    assert.ok(tier911, lang + ' 911 tier should exist');
    assert.ok(tierOnc, lang + ' oncology tier should exist');
    const list911 = findByClass(tier911, 'quick-ref-list');
    const listOnc = findByClass(tierOnc, 'quick-ref-list');
    const items911 = list911.children.map((li) => li.textContent);
    const itemsOnc = listOnc.children.map((li) => li.textContent);
    assert.deepEqual(items911, model.call911Items, lang + ' rendered 911 list must match the derived model');
    assert.deepEqual(itemsOnc, model.callOncologyItems, lang + ' rendered oncology list must match the derived model');
  }
});

test('renderQuickReferenceDom Spanish demo stamp is bilingual', () => {
  const doc = makeMockDocument();
  const model = buildQuickReferenceModel({ lang: 'es', demoData: true });
  const root = renderQuickReferenceDom(model, doc);
  const stamp = findByClass(root, 'quick-ref-demo-stamp');
  assert.ok(stamp, 'demo stamp element should exist in demo mode');
  const strong = stamp.children[0];
  assert.ok(strong.textContent.includes(DEMO_DATA_STAMP));
  assert.ok(strong.textContent.includes('DATOS DE DEMOSTRACIÓN'));
});

// ---------- Safety invariants ----------

test('quick-reference content never contains a numeric ML score', () => {
  for (const lang of QUICK_REF_LANGS) {
    const strings = collectStrings(QUICK_REFERENCE_CONTENT[lang]);
    for (const s of strings) {
      assert.ok(!/\b\d{1,3}%/.test(s), lang + ' content contains a percentage score: ' + s);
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
