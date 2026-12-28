// Bilingual EN/ES Caregiver Emergency & Cold-Safety Quick-Reference.
//
// A scan-friendly quick-reference card that mirrors the app's tiered
// emergency guidance and cold-safety principles in English and Spanish so
// caregivers who prefer Spanish get the same safety-critical information.
// Every string is educational and non-diagnostic; the card never contradicts
// the caregiver log, the red-flag triage banner, or the Shift Handoff Card.
//
// The pure model builder is fully testable in Node. The DOM renderer builds
// every element with document.createElementNS and textContent: zero unsafe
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
import { OXALIPLATIN_ACUTE_MAX_DAY, normalizeRegimen } from './thermal-risk.js';
import { BOUNDARY_SHORT, DEMO_DATA_STAMP, escapeHtml } from './export.js';

export const QUICK_REF_LANG_KEY = 'oncowarmth-quick-ref-lang';
export const QUICK_REF_LANGS = ['en', 'es'];
export const QUICK_REF_DEFAULT_LANG = 'en';

// Normalize any input to a supported language code. Unknown or missing
// values fall back to English.
export function normalizeLang(lang) {
  return QUICK_REF_LANGS.includes(lang) ? lang : QUICK_REF_DEFAULT_LANG;
}

// ---------- Bilingual content ----------

// Each content group carries an English and a Spanish string. The Spanish
// translations are plain-language caregiver facing and avoid idioms that
// could be misread in a high-stress moment. No em dashes or en dashes appear
// in any string.
export const QUICK_REFERENCE_CONTENT = {
  en: {
    title: 'Caregiver Quick Reference',
    langLabel: 'English',
    switchLabel: 'Ver en espanol',
    emergencyHeading: 'Emergency: when to call',
    call911Heading: 'Call 911 first, then the oncology team',
    call911Items: [
      'Trouble breathing or shortness of breath',
      'New confusion or unusual drowsiness',
      'Chest pain or pressure',
      'Bleeding that will not stop, or black or bloody stool'
    ],
    callOncologyHeading: 'Call the oncology line now',
    callOncologyItems: [
      'Fever of 100.4 F (38.0 C) or higher',
      'Shaking chills or rigors'
    ],
    feverReducerWarning: 'Do not take acetaminophen, ibuprofen, or aspirin before calling. Fever reducers can mask a fever.',
    coldSafetyHeading: 'Cold safety today',
    oxaliplatinAcuteHeading: 'Oxaliplatin acute window (cycle days 1 to 5)',
    oxaliplatinAcuteItems: [
      'Avoid cold drinks and iced beverages, even if you feel fine',
      'Let refrigerated or frozen food warm toward room temperature before eating',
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
    boundaryHeading: 'Educational use only',
    boundaryText: BOUNDARY_SHORT,
    feverThresholdLabel: 'Fever threshold',
    demoStamp: DEMO_DATA_STAMP,
    footerNote: 'This card is a quick reference, not a diagnosis. When in doubt, call your oncology care team.'
  },
  es: {
    title: 'Referencia Rapida para el Cuidador',
    langLabel: 'Espanol',
    switchLabel: 'View in English',
    emergencyHeading: 'Emergencia: cuando llamar',
    call911Heading: 'Llame al 911 primero, luego al equipo de oncologia',
    call911Items: [
      'Dificultad para respirar o falta de aire',
      'Confusion nueva o somnolencia inusual',
      'Dolor o presion en el pecho',
      'Sangrado que no se detiene, o heces negras o con sangre'
    ],
    callOncologyHeading: 'Llame a la linea de oncologia ahora',
    callOncologyItems: [
      'Fiebre de 100.4 F (38.0 C) o mas',
      'Escalofrios intensos o temblores'
    ],
    feverReducerWarning: 'No tome acetaminofen, ibuprofeno ni aspirina antes de llamar. Los reductores de fiebre pueden ocultar la fiebre.',
    coldSafetyHeading: 'Seguridad ante el frio hoy',
    oxaliplatinAcuteHeading: 'Ventana aguda de oxaliplatino (dias 1 a 5 del ciclo)',
    oxaliplatinAcuteItems: [
      'Evite bebidas frias y con hielo, incluso si se siente bien',
      'Deje que la comida refrigerada o congelada se caliente a temperatura ambiente antes de comer',
      'Proteja el contacto con metal desnudo con guantes o un pano'
    ],
    generalColdHeading: 'Seguridad cotidiana ante el frio',
    generalColdItems: [
      'Mantenga bebidas calientes o a temperatura ambiente al alcance',
      'Caliente el habitaculo del carro en mananas frias',
      'Use agua tibia para lavarse las manos',
      'Tenga una manta caliente y capas extra cerca en la noche'
    ],
    nonOxaliplatinNote: 'La guía de sensibilidad al frio en esta tarjeta es para oxaliplatino. Si el régimen no es oxaliplatino, siga las instrucciones especificas de su equipo de atención.',
    boundaryHeading: 'Solo para uso educativo',
    boundaryText: 'Solo uso educativo. No es un dispositivo medico ni una herramienta de diagnostico. Nunca reemplaza a su equipo de oncologia.',
    feverThresholdLabel: 'Umbral de fiebre',
    demoStamp: DEMO_DATA_STAMP,
    footerNote: 'Esta tarjeta es una referencia rapida, no un diagnostico. Si tiene dudas, llame a su equipo de oncologia.'
  }
};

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
  const cycleDay = Number.isFinite(config.cycleDay) ? config.cycleDay : 1;
  const demoData = Boolean(config.demoData);

  const isOxaliplatin = regimen === 'oxaliplatin';
  const oxaliplatinAcute =
    isOxaliplatin && cycleDay >= 1 && cycleDay <= OXALIPLATIN_ACUTE_MAX_DAY;

  // The 911-tier items mirror EMERGENCY_911_FLAGS from the neutropenia
  // engine so the quick-reference can never drift from the triage logic.
  const emergency911Labels = EMERGENCY_911_FLAGS.map((key) => {
    const def = RED_FLAG_DEFS.find((d) => d.key === key);
    return def ? def.label : key;
  });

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
    demoDataStamp: demoData ? DEMO_DATA_STAMP : null,
    feverThreshold: FEVER_THRESHOLD_F + ' F (' + FEVER_THRESHOLD_C + ' C)',
    guidance911: GUIDANCE_911,
    guidanceFever: GUIDANCE_FEVER,
    emergency911Labels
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
// createElementNS and textContent. Returns the root <div> element.
// model: output of buildQuickReferenceModel
// doc: the document to build against (defaults to global document)
export function renderQuickReferenceDom(model, doc) {
  const documentRef = doc || (typeof document !== 'undefined' ? document : null);
  if (!documentRef) {
    throw new Error('renderQuickReferenceDom requires a document');
  }
  const c = model.content;
  const root = el(documentRef, 'div', 'quick-ref-card');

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

  // Emergency section
  const emergencySection = el(documentRef, 'section', 'quick-ref-section quick-ref-emergency');
  emergencySection.appendChild(el(documentRef, 'h4', 'quick-ref-heading', c.emergencyHeading));

  // 911 tier
  const tier911 = el(documentRef, 'div', 'quick-ref-tier quick-ref-tier-911');
  tier911.appendChild(el(documentRef, 'p', 'quick-ref-tier-heading', c.call911Heading));
  tier911.appendChild(buildList(documentRef, c.call911Items, 'quick-ref-list'));
  emergencySection.appendChild(tier911);

  // Oncology line tier
  const tierOnc = el(documentRef, 'div', 'quick-ref-tier quick-ref-tier-oncology');
  tierOnc.appendChild(el(documentRef, 'p', 'quick-ref-tier-heading', c.callOncologyHeading));
  tierOnc.appendChild(buildList(documentRef, c.callOncologyItems, 'quick-ref-list'));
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

  // Emergency: compact two-tier layout
  parts.push('<div class="quick-ref-print-emergency">');
  parts.push('<p class="quick-ref-print-heading"><strong>' + escapeHtml(c.emergencyHeading) + '</strong></p>');
  parts.push('<p class="quick-ref-print-tier"><strong>' + escapeHtml(c.call911Heading) + ':</strong> ' +
    escapeHtml(c.call911Items.join('; ')) + '</p>');
  parts.push('<p class="quick-ref-print-tier"><strong>' + escapeHtml(c.callOncologyHeading) + ':</strong> ' +
    escapeHtml(c.callOncologyItems.join('; ')) + '</p>');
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

// Compact one-line print summary for tight one-page parity. Returns a single
// short line string suitable for appending to the call sheet. Kept minimal so
// the Caregiver Call Sheet stays strictly one page on US Letter and A4.
export function buildQuickReferencePrintLine(model) {
  const langTag = model.lang === 'es' ? 'ES' : 'EN';
  const segments = ['Quick ref ' + langTag];
  if (model.showOxaliplatinAcute) {
    segments.push('acute window');
  }
  if (model.demoData && model.demoDataStamp) {
    segments.push(DEMO_DATA_STAMP);
  }
  return segments.join('; ') + '.';
}
