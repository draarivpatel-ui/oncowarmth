// The resolver owns priority. The card only presents its winning observation.
import { DEMO_DATA_STAMP, entryProvenance, escapeHtml, formatLocalTime } from './engine/export.js';
import { tierGuidance } from './engine/neutropenia.js';

export function caregiverLinks(urgent) {
  return '<nav class="hero-actions" aria-label="Caregiver tools">' +
    '<a class="btn btn-primary" href="#log-section" id="log-jump">Log a symptom</a>' +
    '<a class="btn" href="#handoff-section">Shift handoff</a>' +
    '<a class="btn" href="#quick-ref-section">Quick reference</a>' +
    (urgent ? '' : '<a class="btn" href="#trajectory-section" id="practice-jump">Practice a call</a>') +
    '</nav>';
}

export function urgentCard(resolved, planner, demoPlanner) {
  if (!resolved.urgent) return '';
  const entry = resolved.winningEntry;
  const origin = entry ? entryProvenance(entry) : demoPlanner ? 'demo' : 'user';
  const source = entry
    ? (origin === 'user' ? 'Your log' : origin === 'demo' ? 'Demo log' : 'Saved log') +
      ' at ' + formatLocalTime(entry.timestamp)
    : demoPlanner ? 'Demo planner' : 'Current planner';
  const reading = entry || planner;
  const temperature = Number.isFinite(reading.tempF)
    ? reading.tempF + ' F'
    : reading.tempInvalid ? 'Invalid temperature' : 'Temperature not entered';
  const reasons = resolved.reasons.length ? resolved.reasons.join(', ')
    : entry && entry.symptom && entry.symptom !== 'None' ? entry.symptom : '';
  const others = resolved.activeEntries.filter(item => item !== entry);
  const personal = others.some(item => entryProvenance(item) === 'user');
  const otherAlert = others.length
    ? (personal ? 'Your log' : 'The log') + ' has ' + others.length + ' more active ' +
      (others.length === 1 ? 'alert.' : 'alerts.')
    : '';

  return '<div class="impact-action">' +
    '<p>' + escapeHtml(resolved.guidance || tierGuidance(resolved.tier)) + '</p>' +
    '<p class="impact-secondary"><strong>' + escapeHtml(source) + '</strong><br>' +
    escapeHtml(temperature) + (reasons ? ' &bull; ' + escapeHtml(reasons) : '') + '</p>' +
    (origin === 'demo' ? '<p class="impact-secondary">' + DEMO_DATA_STAMP + '</p>' : '') +
    (otherAlert ? '<p class="impact-secondary">' + otherAlert + ' Review all alerts in the log.</p>' : '') +
    (resolved.logUrgent
      ? '<button type="button" id="urgent-ack" class="btn urgent-ack">I have spoken to the care team about all logged alerts</button>'
      : '') +
    '</div>' + caregiverLinks(true);
}
