// Bilingual EN/ES Caregiver Emergency & Cold-Safety Quick-Reference.
//
// A scan-friendly quick-reference card that mirrors the app's tiered
// emergency guidance and cold-safety principles in English and Spanish so
// caregivers who prefer Spanish get the same safety-critical information.
// Every string is educational and non-diagnostic; the card never contradicts
// the caregiver log, the red-flag triage banner, or the Shift Handoff Card.
//
// The pure model builder is fully testable in Node. The DOM renderer builds
// every element with document.createElement and textContent: zero unsafe
// markup injection. The print HTML builder escapes every dynamic value.
//
// EDUCATIONAL ONLY. OncoWarmth is not a medical device and never replaces
// an oncology care team.

import {
  FEVER_THRESHOLD_F,
  FEVER_THRESHOLD_C,
  GUIDANCE_911,
  GUIDANCE_FEVER,
  EMERGENCY_911_FLAGS,
  RED_FLAG_DEFS
} from './neutropenia.js';
import { OXALIPLATIN_ACUTE_MAX_DAY, normalizeRegimen, clampCycleDay } from './thermal-risk.js';
import { BOUNDARY_SHORT, DEMO_DATA_STAMP, escapeHtml } from './export.js';

export const QUICK_REF_LANG_KEY = 'oncowarmth-quick-ref-lang';
export const QUICK_REF_LANGS = ['en', 'es'];
export const QUICK_REF_DEFAULT_LANG = 'en';

// Bilingual demo stamp for the Spanish card: the shared English stamp plus a
// clear Spanish translation alongside it.
export const DEMO_DATA_STAMP_ES =
  DEMO_DATA_STAMP + ' / DATOS DE DEMOSTRACIÓN, NO ES UN PACIENTE';

// Normalize any input to a supported language code. Unknown or missing
// values fall back to English.
export function normalizeLang(lang) {
  return QUICK_REF_LANGS.includes(lang) ? lang : QUICK_REF_DEFAULT_LANG;
}

// ---------- Bilingual content ----------

// Each content group carries an English and a Spanish string. The Spanish
// translations are plain-language caregiver facing, use consistent Spanish
// orthography with proper diacritics, and avoid idioms that could be misread
// in a high-stress moment. No em dashes or en dashes appear in any string.
//
// Red-flag item copy is keyed by RED_FLAG_DEFS key (flagItems) rather than
// stored as fixed tier lists. The model builder derives the 911 and oncology
// tiers directly from EMERGENCY_911_FLAGS and RED_FLAG_DEFS, so the card can
// never drift from the triage engine: a flag added to RED_FLAG_DEFS appears
// on the card automatically.
export const QUICK_REFERENCE_CONTENT = {
  en: {
    title: 'Caregiver Quick Reference',
    langLabel: 'English',
    switchLabel: 'Ver en español',
    emergencyHeading: 'Emergency: when to call',
    call911Heading: 'Call 911 first, then the oncology team',
    callOncologyHeading: 'Call the oncology line now',
    flagItems: {
      fever: 'Fever of 100.4 F (38.0 C) or higher',
      shakingChills: 'Shaking chills or rigors',
      shortnessOfBreath: 'Trouble breathing or shortness of breath',
      confusion: 'New confusion or unusual drowsiness',
      persistentVomiting: 'Persistent vomiting or unable to keep fluids down',
      chestPain: 'Chest pain or pressure',
      bleeding: 'Bleeding that will not stop, or black or bloody stool'
    },
    feverReducerWarning: 'Do not take acetaminophen, ibuprofen, or aspirin before calling. Fever reducers can mask a fever.',
    coldSafetyHeading: 'Cold safety today',
    oxaliplatinAcuteHeading: 'Oxaliplatin acute window (cycle days 1 to 5)',
    oxaliplatinAcuteItems: [
      'Avoid cold drinks and iced beverages, even if you feel fine',
      'Keep perishable food refrigerated until preparation; use insulated handling and ask your care team about safe food preparation',
      'Protect bare metal contact with gloves or a cloth barrier'
    ],
    generalColdHeading: 'Everyday cold safety',
    generalColdItems: [
      'Keep warm or room-temperature drinks within reach',
      'Pre-warm the car cabin on cold mornings',
      'Use warm water for handwashing',
      'Keep a warm blanket and extra layers nearby in the evening'
    ],
    nonOxaliplatinNote: 'Cold-sensitivity guidance on this card is tailored to oxaliplatin. If the regimen is not oxaliplatin, follow your care team\'s specific instructions.',
    // Real localized instructions for the print call sheet (P2): the print
    // line carries actual emergency actions, not just a language marker.
    printEmergencyLine:
      'Call 911 first for trouble breathing, new confusion, chest pain, or bleeding; call the oncology line now for fever 100.4 F (38.0 C) or higher, shaking chills, or persistent vomiting. Do not take fever reducers before calling',
    printAcuteLine:
      'acute window days 1 to 5: avoid cold drinks and keep perishable food refrigerated until preparation',
    boundaryHeading: 'Educational use only',
    boundaryText: BOUNDARY_SHORT,
    feverThresholdLabel: 'Fever threshold',
    demoStamp: DEMO_DATA_STAMP,
    footerNote: 'This card is a quick reference, not a diagnosis. When in doubt, call your oncology care team.'
  },
  es: {
    title: 'Referencia Rápida para el Cuidador',
    langLabel: 'Español',
    switchLabel: 'View in English',
    emergencyHeading: 'Emergencia: cuándo llamar',
    call911Heading: 'Llame al 911 primero, luego al equipo de oncología',
    callOncologyHeading: 'Llame a la línea de oncología ahora',
    flagItems: {
      fever: 'Fiebre de 100.4 F (38.0 C) o más',
      shakingChills: 'Escalofríos intensos o temblores',
      shortnessOfBreath: 'Dificultad para respirar o falta de aire',
      confusion: 'Confusión nueva o somnolencia inusual',
      persistentVomiting: 'Vómitos persistentes o incapacidad para retener líquidos',
      chestPain: 'Dolor o presión en el pecho',
      bleeding: 'Sangrado que no se detiene, o heces negras o con sangre'
    },
    feverReducerWarning: 'No tome acetaminofén, ibuprofeno ni aspirina antes de llamar. Los reductores de fiebre pueden ocultar la fiebre.',
    coldSafetyHeading: 'Seguridad ante el frío hoy',
    oxaliplatinAcuteHeading: 'Ventana aguda de oxaliplatino (días 1 a 5 del ciclo)',
    oxaliplatinAcuteItems: [
      'Evite bebidas frías y con hielo, incluso si se siente bien',
      'Mantenga los alimentos perecederos refrigerados hasta la preparación; use guantes aislantes y consulte a su equipo de atención sobre la preparación segura de alimentos',
      'Proteja el contacto con metal desnudo con guantes o un paño'
    ],
    generalColdHeading: 'Seguridad cotidiana ante el frío',
    generalColdItems: [
      'Mantenga bebidas calientes o a temperatura ambiente al alcance',
      'Caliente el habitáculo del carro en mañanas frías',
      'Use agua tibia para lavarse las manos',
      'Tenga una manta caliente y capas extra cerca en la noche'
    ],
    nonOxaliplatinNote: 'La guía de sensibilidad al frío en esta tarjeta es para oxaliplatino. Si el régimen no es oxaliplatino, siga las instrucciones específicas de su equipo de atención.',
    printEmergencyLine:
      'Llame al 911 primero ante dificultad para respirar, confusión nueva, dolor de pecho o sangrado; llame a la línea de oncología ahora si hay fiebre de 100.4 F (38.0 C) o más, escalofríos intensos o vómitos persistentes. No tome reductores de fiebre antes de llamar',
    printAcuteLine:
      'ventana aguda días 1 a 5: evite bebidas frías y mantenga los alimentos perecederos refrigerados hasta la preparación',
    boundaryHeading: 'Solo para uso educativo',
    boundaryText: 'Solo uso educativo. No es un dispositivo médico ni una herramienta de diagnóstico. Nunca reemplaza a su equipo de oncología.',
    feverThresholdLabel: 'Umbral de fiebre',
    demoStamp: DEMO_DATA_STAMP_ES,
    footerNote: 'Esta tarjeta es una referencia rápida, no un diagnóstico. Si tiene dudas, llame a su equipo de oncología.'
  }
};

// Label for the language toggle button. The button always displays the label
// of the language it switches TO: while the card shows English the button
// reads "Ver en español", and while the card shows Spanish it reads
// "View in English".
export function quickRefToggleLabel(lang) {
  return QUICK_REFERENCE_CONTENT[normalizeLang(lang)].switchLabel;
}

// ---------- Pure model builder ----------

// Build the quick-reference model for a given language and scenario context.
// Pure function: same input always produces the same output.
// config: {
//   lang: 'en' | 'es',
//   regimen: string,        raw regimen value from the planner
//   cycleDay: number,       current cycle day
//   demoData: boolean       whether preset demo data is active
// }
export function buildQuickReferenceModel(config = {}) {
  const lang = normalizeLang(config.lang);
  const content = QUICK_REFERENCE_CONTENT[lang];
  const regimen = normalizeRegimen(config.regimen);
  // Invalid cycle days (for example 0) clamp to day 1 consistently with the
  // thermal engine and the handoff (P1 #7).
  const cycleDay = clampCycleDay(config.cycleDay);
  const demoData = Boolean(config.demoData);

  const isOxaliplatin = regimen === 'oxaliplatin';
  const oxaliplatinAcute =
    isOxaliplatin && cycleDay >= 1 && cycleDay <= OXALIPLATIN_ACUTE_MAX_DAY;

  // Tier derivation straight from the neutropenia triage engine. The 911
  // tier lists exactly EMERGENCY_911_FLAGS, in engine order, and the
  // oncology tier lists every remaining RED_FLAG_DEFS key, so all seven red
  // flags stay covered and the card can never drift from the triage logic.
  const flagText = (key) => {
    const copy = content.flagItems[key];
    if (typeof copy === 'string' && copy.length > 0) {
      return copy;
    }
    // Defensive fallback so a missing translation can never render as
    // undefined: fall back to the engine's own label for that flag.
    const def = RED_FLAG_DEFS.find((d) => d.key === key);
    return def ? def.label : key;
  };
  const call911Keys = EMERGENCY_911_FLAGS.slice();
  const callOncologyKeys = RED_FLAG_DEFS.map((d) => d.key).filter(
    (key) => !EMERGENCY_911_FLAGS.includes(key)
  );

  return {
    lang,
    content,
    regimen,
    cycleDay,
    isOxaliplatin,
    oxaliplatinAcute,
    showOxaliplatinAcute: oxaliplatinAcute,
    showNonOxaliplatinNote: !isOxaliplatin,
    demoData,
    demoDataStamp: demoData ? content.demoStamp : null,
    feverThreshold: FEVER_THRESHOLD_F + ' F (' + FEVER_THRESHOLD_C + ' C)',
    guidance911: GUIDANCE_911,
    guidanceFever: GUIDANCE_FEVER,
    call911Keys,
    callOncologyKeys,
    call911Items: call911Keys.map(flagText),
    callOncologyItems: callOncologyKeys.map(flagText)
  };
}

// ---------- DOM renderer (browser only, createElement + textContent, zero unsafe markup) ----------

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

function buildList(doc, items, className) {
  const ul = el(doc, 'ul', className);
  for (const item of items) {
    const li = el(doc, 'li', null, item);
    ul.appendChild(li);
  }
  return ul;
}

// Render the quick-reference card as a live DOM element built entirely with
// createElement and textContent. Returns the root <div> element.
// model: output of buildQuickReferenceModel
// doc: the document to build against (defaults to global document)
export function renderQuickReferenceDom(model, doc) {
  const documentRef = doc || (typeof document !== 'undefined' ? document : null);
  if (!documentRef) {
    throw new Error('renderQuickReferenceDom requires a document');
  }
  const c = model.content;
  const root = el(documentRef, 'div', 'quick-ref-card');
  // Language of parts (P2): the card declares its actual language so screen
  // readers switch pronunciation for the Spanish card.
  root.setAttribute('lang', model.lang);

  // Header row: title and language switch button
  const header = el(documentRef, 'div', 'quick-ref-header');
  const title = el(documentRef, 'h3', 'quick-ref-title', c.title);
  header.appendChild(title);
  root.appendChild(header);

  // Demo stamp when preset data is active
  if (model.demoData && model.demoDataStamp) {
    const stamp = el(documentRef, 'p', 'quick-ref-demo-stamp');
    const strong = el(documentRef, 'strong', null, model.demoDataStamp);
    stamp.appendChild(strong);
    root.appendChild(stamp);
  }

  // Emergency section. Both tier lists come from the model, which derives
  // them from EMERGENCY_911_FLAGS and RED_FLAG_DEFS.
  const emergencySection = el(documentRef, 'section', 'quick-ref-section quick-ref-emergency');
  emergencySection.appendChild(el(documentRef, 'h4', 'quick-ref-heading', c.emergencyHeading));

  // 911 tier
  const tier911 = el(documentRef, 'div', 'quick-ref-tier quick-ref-tier-911');
  tier911.appendChild(el(documentRef, 'p', 'quick-ref-tier-heading', c.call911Heading));
  tier911.appendChild(buildList(documentRef, model.call911Items, 'quick-ref-list'));
  emergencySection.appendChild(tier911);

  // Oncology line tier
  const tierOnc = el(documentRef, 'div', 'quick-ref-tier quick-ref-tier-oncology');
  tierOnc.appendChild(el(documentRef, 'p', 'quick-ref-tier-heading', c.callOncologyHeading));
  tierOnc.appendChild(buildList(documentRef, model.callOncologyItems, 'quick-ref-list'));
  tierOnc.appendChild(el(documentRef, 'p', 'quick-ref-fever-warning', c.feverReducerWarning));
  emergencySection.appendChild(tierOnc);

  root.appendChild(emergencySection);

  // Cold safety section
  const coldSection = el(documentRef, 'section', 'quick-ref-section quick-ref-cold');
  coldSection.appendChild(el(documentRef, 'h4', 'quick-ref-heading', c.coldSafetyHeading));

  if (model.showOxaliplatinAcute) {
    const acute = el(documentRef, 'div', 'quick-ref-tier quick-ref-tier-acute');
    acute.appendChild(el(documentRef, 'p', 'quick-ref-tier-heading', c.oxaliplatinAcuteHeading));
    acute.appendChild(buildList(documentRef, c.oxaliplatinAcuteItems, 'quick-ref-list'));
    coldSection.appendChild(acute);
  }

  if (model.showNonOxaliplatinNote) {
    coldSection.appendChild(el(documentRef, 'p', 'quick-ref-non-ox-note', c.nonOxaliplatinNote));
  }

  const general = el(documentRef, 'div', 'quick-ref-tier quick-ref-tier-general');
  general.appendChild(el(documentRef, 'p', 'quick-ref-tier-heading', c.generalColdHeading));
  general.appendChild(buildList(documentRef, c.generalColdItems, 'quick-ref-list'));
  coldSection.appendChild(general);

  root.appendChild(coldSection);

  // Footer: fever threshold, boundary, footer note
  const footer = el(documentRef, 'footer', 'quick-ref-footer');
  footer.appendChild(
    el(documentRef, 'p', 'quick-ref-threshold', c.feverThresholdLabel + ': ' + model.feverThreshold)
  );
  const boundary = el(documentRef, 'p', 'quick-ref-boundary');
  boundary.appendChild(el(documentRef, 'strong', null, c.boundaryHeading + '. '));
  boundary.appendChild(documentRef.createTextNode(c.boundaryText));
  footer.appendChild(boundary);
  footer.appendChild(el(documentRef, 'p', 'quick-ref-footer-note', c.footerNote));
  root.appendChild(footer);

  return root;
}

// ---------- Print HTML builder ----------

// Build a print-safe HTML string for the quick-reference card. Every dynamic
// value passes through escapeHtml. Designed to append compactly to the
// Caregiver Call Sheet without pushing it past one page.
export function buildQuickReferencePrintHtml(model) {
  const c = model.content;
  const parts = [];

  parts.push('<div class="quick-ref-print">');
  parts.push('<h3 class="quick-ref-print-title">' + escapeHtml(c.title) + '</h3>');

  if (model.demoData && model.demoDataStamp) {
    parts.push('<p class="quick-ref-print-stamp"><strong>' + escapeHtml(model.demoDataStamp) + '</strong></p>');
  }

  // Emergency: compact two-tier layout, derived from the engine constants.
  parts.push('<div class="quick-ref-print-emergency">');
  parts.push('<p class="quick-ref-print-heading"><strong>' + escapeHtml(c.emergencyHeading) + '</strong></p>');
  parts.push('<p class="quick-ref-print-tier"><strong>' + escapeHtml(c.call911Heading) + ':</strong> ' +
    escapeHtml(model.call911Items.join('; ')) + '</p>');
  parts.push('<p class="quick-ref-print-tier"><strong>' + escapeHtml(c.callOncologyHeading) + ':</strong> ' +
    escapeHtml(model.callOncologyItems.join('; ')) + '</p>');
  parts.push('<p class="quick-ref-print-warning">' + escapeHtml(c.feverReducerWarning) + '</p>');
  parts.push('</div>');

  // Cold safety: compact
  parts.push('<div class="quick-ref-print-cold">');
  parts.push('<p class="quick-ref-print-heading"><strong>' + escapeHtml(c.coldSafetyHeading) + '</strong></p>');
  if (model.showOxaliplatinAcute) {
    parts.push('<p class="quick-ref-print-tier"><strong>' + escapeHtml(c.oxaliplatinAcuteHeading) + ':</strong> ' +
      escapeHtml(c.oxaliplatinAcuteItems.join('; ')) + '</p>');
  }
  if (model.showNonOxaliplatinNote) {
    parts.push('<p class="quick-ref-print-note">' + escapeHtml(c.nonOxaliplatinNote) + '</p>');
  }
  parts.push('<p class="quick-ref-print-tier"><strong>' + escapeHtml(c.generalColdHeading) + ':</strong> ' +
    escapeHtml(c.generalColdItems.join('; ')) + '</p>');
  parts.push('</div>');

  // Footer
  parts.push('<p class="quick-ref-print-footer">' +
    escapeHtml(c.feverThresholdLabel) + ': ' + escapeHtml(model.feverThreshold) + '. ' +
    escapeHtml(c.boundaryText) + '</p>');

  parts.push('</div>');
  return parts.join('\n');
}

// Compact print summary segments for the call sheet, one complete
// instruction per segment (v15.1 P1). Each segment is a full sentence in the
// active language, so the print layout wraps whole segments and the Spanish
// emergency instructions can never be cut mid-instruction on US Letter or
// A4. Carries REAL localized emergency instructions (P2), not just a
// language marker, plus the acute-window line when applicable and the demo
// stamp.
export function buildQuickReferencePrintSegments(model) {
  const c = model.content;
  const langTag = model.lang === 'es' ? 'ES' : 'EN';
  const segments = ['Quick ref ' + langTag + ': ' + c.printEmergencyLine + '.'];
  if (model.showOxaliplatinAcute) {
    segments.push(c.printAcuteLine + '.');
  }
  if (model.demoData && model.demoDataStamp) {
    segments.push(model.demoDataStamp);
  }
  return segments;
}

// Single-string form of the print summary, kept for callers that render the
// whole summary as one string. Built from the same complete segments and
// always ends with sentence punctuation.
export function buildQuickReferencePrintLine(model) {
  const joined = buildQuickReferencePrintSegments(model).join(' ');
  return /[.!?]$/.test(joined) ? joined : joined + '.';
}
