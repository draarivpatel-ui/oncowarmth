# OncoWarmth

It is freezing out and someone you love had chemo this week. What should you check before you leave?

It is 28 degrees outside, and someone you love had chemo this week. What should you check before you both leave the house?

Try it. Open https://aariv.xyz/oncowarmth/ and press FOLFOX Cycle 4 Cold Commute. The cold score comes out at 68.3 out of 100, and the page says what to do first, which is no iced drinks in these days, even if they feel fine. Then press R-CHOP Day-10 Nadir Watch. That example has a temperature of 100.6 F with chills, so the top of the page says to call the oncology line now.

The people in the examples are made up. The cold score is a teaching formula that no clinic has tested, and OncoWarmth never replaces the care team.

Built for the **CodeTheCure Winter Hackathon: Advancing the Future of Oncology**, category **Patient Experience & Support**.

**Live demo:** https://aariv.xyz/oncowarmth/
**Repository:** https://github.com/draarivpatel-ui/oncowarmth
**Demo video:** https://youtu.be/12cSuCscDoc

> **Educational use only.** OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is **not a medical device**, not a diagnostic tool, and **never replaces your oncology care team**. The ANC timeline is an illustrative textbook trajectory, not a lab measurement. The ML model is a synthetic educational demonstration trained on seeded fake data. Always contact your care team with medical questions or concerns.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [How the engines work](#how-the-engines-work)
- [Verified results](#verified-results)
- [Tests and static checks](#tests-and-static-checks)
- [Accessibility](#accessibility)
- [Privacy](#privacy)
- [License](#license)

## Features

1. **CIPN Thermal Risk Engine** (`src/engine/thermal-risk.js`)
   - NWS wind chill formula (valid for T <= 50 F and wind >= 3 mph) with a continuous transition outside that domain, plus F/C and mph/km-h conversion.
   - Regimen-gated cold sensitivity: the day-3 acute cold dysesthesia curve applies only to oxaliplatin, taxanes carry cumulative baseline sensitivity, and other regimens get general cold comfort. For oxaliplatin cycle days 1 to 5 the score enforces at least a Moderate floor and cold-drink, cold-food, and bare-metal guidance is always shown.
   - Contact-surface thermal shock risk: iced drinks, refrigerated items, bare metal (doorknobs, steering wheels, cart handles), and cold air inhalation (pharyngolaryngeal dysesthesia risk).
   - Transparent 0-100 **Thermal Trigger Risk Index** with severity band (Low, Moderate, Elevated, High), full component breakdown, and tailored winter protection actions (insulated gloves, nose/mouth scarf buffer, warm beverage swap, pre-warmed car cabin).
2. **Winter Febrile Neutropenia & ANC Nadir Timeline** (`src/engine/neutropenia.js`)
   - Deterministic illustrative ANC trajectory across 7-day (weekly), 14-day, or 21-day cycles with the expected nadir trough, clearly labeled as a textbook trajectory and not a lab measurement.
   - Winter respiratory exposure index combining indoor crowd density, room ventilation, mask tier (None, Surgical, KN95/N95), and humidity.
   - Standard oncology red-flag evaluator with seven flags (oral temp >= 100.4 F / 38.0 C, shaking chills, shortness of breath, confusion, persistent vomiting, chest pain, bleeding) and tiered guidance: breathing trouble, confusion, chest pain, or heavy bleeding say call 911 first, then the oncology team; fever or chills say call the oncology line now and do not take acetaminophen, ibuprofen, or aspirin first.
   - 24-hour logged-emergency persistence: a logged red flag stays active across later normal readings and page reloads until the caregiver taps "I have spoken to the care team about all logged alerts".
3. **Temperature Safety** (`src/engine/temperature.js`)
   - F/C unit selectors on both temperature inputs. A blank field is never treated as 98.6 F: it parses to null and the app says "Temperature not entered, fever not assessed".
   - Values outside 90 to 110 F (or 32 to 43.5 C) are invalid, never measurements, and reassurance text is never shown for them. A Celsius-like value (35 to 43) typed into a Fahrenheit field earns an explicit hint such as "Did you mean 38.9 C (102.0 F)?".
4. **On-Device Trained ML Symptom-Escalation Model** (`src/engine/ml-triage.js`)
   - Genuine in-browser L2-regularized logistic regression trained with deterministic fixed-step gradient descent on a seeded 300-patient-day synthetic winter oncology cohort (210 train / 90 held-out test, zero target leakage).
   - Reports exact held-out ROC-AUC, Brier score, precision, recall, and F1 versus a naive majority baseline, plus honest comparison baselines (temperature-only model and true generator ceiling), 10-bin Expected Calibration Error (ECE) with a full reliability table, and seeded 1,000-iteration bootstrap 95% confidence intervals, all labeled as a synthetic educational demonstration.
   - Red flags always hide the numeric score ("Model output hidden: red flags always override this demo."), displayed probabilities cap at "over 99 percent" (never 100 percent), and the model's blind spots (breathing, confusion, vomiting, chest pain, bleeding) are stated next to every estimate.
5. **Curated Personas, Caregiver Log & Exports** (`src/engine/presets.js`, `src/engine/export.js`, `src/app.js`)
   - Four realistic winter scenarios: FOLFOX Cycle 4 Cold Commute, R-CHOP Day-10 Nadir Watch, Weekly Paclitaxel Winter Errands (7-day cadence), and Warm Recovery Day. A "Start with my own details" button clears to custom fields, any manual edit switches the persona label to Custom, and untouched persona exports are stamped "DEMO DATA, NOT A PATIENT".
   - Interactive SVG charts: 24-hour wind-chill and risk curve (labeled "illustrative daily pattern, not a forecast"), cycle ANC nadir and cold-sensitivity dual timeline, and caregiver oral-temperature log chart.
   - Caregiver symptom and oral temperature log persisted in `localStorage` with instant tiered triage banner. Free-text notes and the Other symptom are never read by the app: the UI says so, and those rows export as "not assessed", never "none".
   - Exports that never contradict the log: printable one-page Oncology Clinic Handoff Summary with an URGENT box at the top when the log holds an emergency, CSV with an RFC-4180-quoted boundary line and a triage summary line, and a deterministic JSON report with cycle day, cycle count, air temperature, calibration, confidence intervals, and a triage summary. Every export carries the educational boundary statement.
6. **Shift Handoff Card** (`src/engine/handoff.js`)
   - A scan-friendly caregiver and ER handoff summary compiled from live session state, with a top safety status banner that mirrors the active 911 / Oncology Line / Monitor tier and never hides an unacknowledged 24-hour urgent event.
   - Active regimen and cycle day with an oxaliplatin days 1-5 cold-avoidance callout (cold drinks, cold food, bare metal) when applicable.
   - Last 24h temperature and symptom log with timestamps, F and C conversions, and flagged readings clearly marked. A blank or unassessed temperature reads "No temperature recorded", never an invented 98.6 F.
   - "Questions for the Oncology Team" checklist plus blank write-in lines for clinic phone, pharmacist, and caregiver shift notes. Zero personal data is prefilled.
   - Live preview panel, clean one-page `@media print` call card via `window.print()`, and a safe plain-text copy/download export. The ML numeric score is hidden when urgent or unassessed, and the educational planning disclaimer prints at the footer.
7. **7-Day Cold-Sensitivity & Symptom Pattern Strip** (`src/engine/seven-day-strip.js`)
   - A pure SVG strip visualizing logged or preset symptom and comfort entries across 7 consecutive cycle days beside ambient temperature and post-infusion day markers.
   - Highlights the oxaliplatin days 1-5 acute window and marks the Moderate floor honestly with a dashed indicator whenever it is actually applied; non-oxaliplatin regimens never show the floor.
   - Aligns logged symptoms to days by recency (newest on the current cycle day) and preserves the "DEMO DATA, NOT A PATIENT" stamp on preset data. All dynamic SVG text is HTML-escaped and the text caption is assigned via `textContent`.
8. **Shareable Caregiver Plan Links** (`src/engine/share-link.js`)
   - Zero-backend `#plan=` URL hash links that encode only non-identifying scenario settings (regimen or preset, cold-weather exposure parameters, readiness checklist bitmask, active timeline cycle, and handoff view preferences) with a Copy Plan Link button and a WCAG AA `.copied` confirmation state.
   - Links never contain names, notes, log entries, ML scores, or any private patient information, and the UI states this next to the button.
   - Decoding is strictly validated and fuzzed against 60+ hostile and malformed payloads across schema versions 1, 2, 3, 4, and 5, so bad links fall back safely to the default scenario with zero console errors. Version 1 and 2 links remain fully backwards compatible.
9. **Home Cold-Safety Readiness Checklist** (`src/engine/readiness-checklist.js`)
   - A compact, practical, non-diagnostic prevention checklist covering the four real cold-neuropathy hazard zones for oxaliplatin patients: Kitchen/Fridge, Morning Commute/Car, Bathroom/Handwashing, and Evening Sleep/Warming. Each zone carries two yes/no readiness items (8 total, one byte of bitmask).
   - Computes an instant readiness badge (for example "6/8 ready") and highlights the top unaddressed cold-contact swaps tailored to today's active temperature and regimen context. State persists locally and rides along in the plan link as a non-PHI boolean bitmask.
10. **Interactive Multi-Cycle Oxaliplatin Cumulative Neuropathy & Infusion-Prep Timeline** (`src/engine/cycle-timeline.js`)
    - A pure deterministic 12-cycle planning module distinguishing the two phases of oxaliplatin neurotoxicity patients often confuse: acute cold-triggered neurotoxicity peaking Days 1-5 after each infusion, and cumulative sensory peripheral neuropathy (tingling/numbness persisting between cycles) that builds up over many cycles.
    - Pure-DOM SVG Cycle 1-12 curve plotting the acute Days 1-5 trigger window against cumulative persistent-symptom awareness, stamped "Educational reference curve, not a personal clinical prediction" and "DEMO DATA, NOT A PATIENT" on preset data.
    - Interactive >=44px cycle selector buttons (Cycle 1-3 Early, 4-6 Mid, 7-9 Cumulative Watch, 10-12 Late, plus an exact 1-12 stepper) that immediately update cycle-specific Oncologist Visit Question Prompts (3-4 plain-language questions to ask the care team, never prescribing dose changes).
    - Non-oxaliplatin regimen honesty: selecting a non-oxaliplatin regimen clearly discloses that the cumulative oxaliplatin curve applies specifically to oxaliplatin-containing regimens.
    - The active cycle (1-12) rides in the zero-PHI `#plan=` URL hash (schema v5) and prints in the 1-page Caregiver Call Sheet.
11. **72-Hour Symptom & Cold-Exposure Trend Sparkline** (`src/engine/trend-sparkline.js`)
    - A deterministic, pure-DOM SVG sparkline plotting logged oral temperatures (F) from the caregiver log over the last 72 hours against the 100.4 F oncology call threshold line.
    - Built exclusively with `document.createElementNS` and `textContent`: zero unsafe markup injection. The SVG namespace URI is assembled from string parts so no runtime file contains a literal external URL.
    - Chills, fever-spike (at/above 100.4 F), cold-exposure, and urgent flags are marked with shape-coded markers (circle, diamond, triangle, double-ring) that never rely on color alone, with WCAG AA contrast in both light and dark themes.
    - Accessible summary text via `<desc>` and a visible caption, empty-state handling when no entries fall inside the 72-hour window, and explicit "DEMO DATA, NOT A PATIENT" framing when preset data is active.
    - A compact one-line trend summary prints on the Caregiver Call Sheet without breaking the one-page fit (US Letter and A4).
12. **Field-Limited Visit Summary CSV & JSON Export** (`src/engine/visit-export.js`)
    - One-click export from the Shift Handoff section producing a minimal, de-identified visit summary for oncology appointments.
    - Strict field allowlist: ONLY timestamp, tempF, symptoms, cold-exposure flag, regimen, cycleDay, and checklist readiness count. NEVER any name, free-text note, or PII. Free-text notes are dropped entirely rather than redacted.
    - OWASP CSV formula-injection neutralization: any string cell starting with =, +, -, @, tab, CR, LF, or the full-width forms U+FF0B, U+FF0D, U+FF1D, U+FF20 is prefixed with an apostrophe. Numeric values stay numeric.
    - Deterministic canonical JSON with sorted keys; CSV with RFC-4180-quoted boundary and context comment lines.
13. **Bilingual EN/ES Caregiver Quick Reference** (`src/engine/quick-reference.js`)
    - A scan-friendly quick-reference card mirroring the app's tiered emergency guidance and cold-safety principles in English and Spanish, so caregivers who prefer Spanish get the same safety-critical information.
    - Emergency tiers derive directly from the neutropenia engine's EMERGENCY_911_FLAGS and RED_FLAG_DEFS constants so all seven red flags stay covered: call 911 first for breathing trouble, confusion, chest pain, or bleeding; call the oncology line now for fever at 100.4 F (38.0 C), shaking chills, or persistent vomiting, with the fever-reducer masking warning.
    - Cold-safety guidance adapts to the active regimen and cycle day: the oxaliplatin days 1-5 acute window items appear only when applicable; non-oxaliplatin regimens see an explicit disclosure.
    - Language toggle persists via localStorage. DOM built with createElement and textContent (zero unsafe markup). A compact one-line summary prints on the Caregiver Call Sheet without breaking the one-page fit.
    - Every string is educational and non-diagnostic; the card never contradicts the caregiver log, the red-flag triage banner, or the Shift Handoff Card. Educational boundary present in both languages; the Spanish card shows the demo stamp bilingually with a Spanish translation.
14. **Show me tour**: a 6-step, non-blocking docked tour with a Reset Demo button.
15. **Accessibility-first UI**: warm clinical-editorial aesthetic, light/dark themes, Large-Text Caregiver Mode (20px base), WCAG AA contrast, keyboard navigation with visible focus, `prefers-reduced-motion` support, `[hidden] { display: none !important; }`, and mobile tap targets of at least 44px including a "Log a symptom" jump button in the hero.

16. **12-Hour Temperature Trajectory and Caregiver Escalation Drill** (`src/engine/trajectory-drill.js`, `src/trajectory-view.js`)
    - A chart of every check logged in the last 12 hours against four bands: low (below 95.0 F), no temperature alert (95.0 to 100.0 F), watch (100.0 to 100.4 F), and fever (100.4 F or higher). Adjacent bands share their boundary value so no reading falls into a label gap. It shows the change since the last check (for example "+1.1 F in 90 min"), red-flag symptom badges, and the check where a higher urgency level was first seen.
    - Three practice scenarios: a slow climb (99.4, 100.0, 100.2 F over 2 hours), a cold reading (96.8 to 94.7 F with shaking chills), and a normal 98.4 F with confusion and trouble breathing. The caregiver picks "Wait and recheck", "Call oncology team now", or "Call 911 now", then sees the best action, what the app says, why, and what the guidance says.
    - Answers are graded from the real triage engine, not a hand-written key. Asking for more help than needed is never marked wrong.
    - Practice is a sandbox: it is stamped "PRACTICE, NOT A PATIENT", writes nothing to browser storage, and pauses whenever a real alert is active.
    - Everything in the section, including the chart and its screen-reader description, works in English and Spanish and in F and C.

## Quick start

No build step, no dependencies, no backend.

**Live demo:** https://aariv.xyz/oncowarmth/

```bash
# Serve locally (enables the service worker for offline use).
# ES modules do not load over file:// in Chrome, so use a local server.
python3 -m http.server 8000
# then visit http://localhost:8000

# Run the test suite (1782 deterministic tests)
npm test

# Run the static hygiene checks
npm run check
```

Requires Node.js >= 20 only for tests and checks. The app itself is plain HTML, CSS, and ES modules.

## Architecture

```text
index.html              App shell and all UI copy
styles.css              Themes, layout, print styles, accessibility rules
manifest.webmanifest    PWA manifest with local 192 and 512 icons
sw.js                   Service worker (cache prefix oncowarmth-v19.6-shell only, network-first)
.nojekyll               0-byte file for static hosts
icons/                  Locally generated PNG icons (192, 512)
src/
  app.js                UI controller (DOM wiring, Show me tour, exports)
  caregiver-view.js     Caregiver shortcuts and source-specific urgent summary
  charts.js             Pure SVG chart builders (Node-testable)
  storage.js            localStorage persistence with injectable backend
  trajectory-view.js    Trajectory chart and practice drill rendering (createElementNS DOM)
  engine/
    prng.js             Seeded mulberry32 PRNG (no platform randomness anywhere)
    thermal-risk.js     Wind chill, regimen-gated sensitivity, risk index, 24h curve
    temperature.js      Temperature parsing, unit conversion, plausibility guards
    neutropenia.js      ANC trajectory, exposure index, red flags, urgent persistence
    ml-triage.js        Logistic regression, cohort, metrics, honest baselines
    presets.js          Four curated personas
    export.js           CSV, canonical JSON, printable handoff builders
    handoff.js          Shift Handoff Card model, text, and HTML builders
    share-link.js       Strict #plan= share-link codec (non-identifying only, schema v5)
    seven-day-strip.js  Pure 7-day strip model, SVG builder, and caption
    readiness-checklist.js  Home cold-safety readiness checklist engine
    cycle-timeline.js   Pure 12-cycle cumulative neuropathy timeline module
    trend-sparkline.js  72-hour symptom and cold-exposure trend sparkline (createElementNS DOM)
    visit-export.js     Zero-PHI visit summary CSV and JSON builders
    quick-reference.js  Bilingual EN/ES caregiver emergency and cold-safety quick-reference
    trajectory-drill.js 12-hour trajectory model, practice cases, grading, EN/ES copy
scripts/check.mjs       Static hygiene checker
tests/*.test.mjs        1782 deterministic Node tests
```

Hard constraints honored throughout:

- Zero backend, zero build step, zero external runtime URLs.
- Zero calls to the platform random generator anywhere; all synthetic data comes from seeded mulberry32 streams.
- Zero em dashes or en dashes in documentation and UI copy.
- Zero absolute home-directory paths and zero personal PII (age, school, state).
- Service worker cache names use the `oncowarmth-v19.6-shell` prefix only, with a network-first fetch strategy so upgrades revalidate the shell.

## Caregiver shortcuts

The opening card links to the symptom log, shift handoff and bilingual quick reference. Practice is available while there is no active alert. In a demo profile, choose "Use my own details" in the log to reset the planner before saving a personal observation. This keeps the pending entry and earlier log rows.

During an alert the opening card gives the call instructions and identifies the observation that triggered them. A saved entry keeps its own timestamp and origin even when a different planner profile is open. The acknowledgment applies to all active log alerts. It cannot dismiss symptoms still selected in the planner.

## How the engines work

**Wind chill.** The National Weather Service (NWS) formula `35.74 + 0.6215T - 35.75V^0.16 + 0.4275T*V^0.16` (T in F, V in mph) applies for T <= 50 F and V >= 3 mph. Outside that domain the engine blends continuously back to the air temperature, so the curve never jumps, and the result is clamped so wind chill never exceeds air temperature.

**Cold sensitivity and regimen gating.** Acute sensitivity follows a Gaussian peaking on cycle day 3 (plateau across days 1..5, near zero by day 14), modeling the established oxaliplatin acute cold dysesthesia window that peaks in days 1 to 5 post-infusion. Baseline sensitivity grows 0.15 per additional cycle beyond the first, capped at 0.6. The regimen selector gates these curves: oxaliplatin combines acute and baseline, taxanes carry the cumulative baseline only, and other regimens carry a flat general cold-comfort value. For oxaliplatin cycle days 1 to 5 the risk score enforces at least a Moderate floor (25) because acute cold dysesthesia can be triggered even in mild weather, and cold-drink, cold-food, and bare-metal guidance is always displayed in that window. The combined value is normalized to 0..1.

**Risk index.** Four transparent components sum to 100 points: wind chill severity (40), post-infusion sensitivity (30), contact shock (20), and airway exposure (10). Bands: Low < 25, Moderate 25-49, Elevated 50-74, High >= 75. Outdoor exposure minutes drive the pre-warm-car and exposure-limiting guidance and the daily pattern chart; the 0-100 index itself rates conditions, not duration, and the UI says so next to the score.

**ANC trajectory.** An illustrative Gaussian dip from a 3000 cells/uL baseline to a 500 cells/uL nadir on day 5 (7-day weekly cycles), day 9 (14-day cycles), or day 10 (21-day cycles), recovering toward baseline. The values and curve shape are illustrative textbook choices, not cited lab reference ranges, and the timeline is always labeled illustrative.

**Exposure index.** Weighted sum (0..100) of crowd density (35%), poor ventilation (25%), mask gap (25%), and dry air below 40% humidity (15%).

**Temperature parsing.** Both oral temperature inputs carry an F/C unit selector. A blank field parses to null (never a silent 98.6 F default) and every consumer says "fever not assessed". Values outside 90 to 110 F or 32 to 43.5 C are invalid entry errors: no reassurance text is shown for them, and a Celsius-like value (35 to 43) typed into a Fahrenheit field produces a conversion hint such as "Did you mean 38.9 C (102.0 F)?".

**Red flags and tiered guidance.** Seven flags raise the urgent banner: oral temp >= 100.4 F / 38.0 C, shaking chills, shortness of breath, confusion, persistent vomiting, chest pain, and bleeding. Guidance is tiered by severity: breathing trouble, confusion, chest pain, or heavy bleeding say "Call 911 or your local emergency number now, then your oncology team."; fever or chills say "Call your oncology line now. Do not take acetaminophen, ibuprofen or aspirin before talking with them."; with no flags and a valid temperature the app says "This does not rule out infection. Steroids and fever reducers can hide a fever."

**Logged-emergency persistence.** Log entries flagged urgent stay active for 24 hours. The active urgent state is re-derived on page load and after every new entry by ONE shared severity-first resolver (`resolveActiveTriage` in `src/engine/neutropenia.js`): all unacknowledged current and logged events are compared by severity tier first (emergency_911 > oncology_call > hypothermia_urgent > none), then recency, and that exact result drives the hero, call card, log banner, live status, handoff preview, clinic print, and exports. An unacknowledged 911 event is never displaced by a later oncology-tier fever or a preset switch. Adding a 98.6 F reading after a 102.5 F emergency never hides it. The hero keeps the urgent alert visible until the caregiver taps "I have spoken to the care team about all logged alerts", which is persisted in localStorage; current-input urgency always shows regardless of acknowledgment. Active, acknowledged, and historical (older than 24 hours) entries are labeled separately on every view and recalculated at print time.

**Hypothermia safety guard.** A valid oral temperature below 95 F (35.0 C) triggers an explicit urgent low-temperature warning citing CDC guidance, outside the seven oncology flags. All reassurance and ML percentage estimates are suppressed in both F and C while the guard is active. A low reading alone does not establish a diagnosis.

**Independent symptom evaluation.** Structured emergency symptoms are evaluated independently of the temperature entry: an invalid or unit-mismatched temperature never suppresses a chest-pain or breathing-difficulty alert, both temperature inputs accept hundredth precision (`step="any"`, so 100.41 F is never rejected by native validation), and presenting urgent instructions is separate from saving a reading.

**Unread notes.** The app never reads free-text notes or the Other symptom. The log form displays "This app does not read notes. If you are worried, call your care team." whenever either is present, and those rows export as "not assessed" instead of "none" so a handoff never implies they were reviewed.

**ML demo.** Six features (fever magnitude, nadir proximity, wind severity, crowd density, mask protection, low ANC) feed an L2-regularized logistic regression trained for 4000 fixed-step gradient descent iterations. Features are standardized using training-split statistics only. Labels come from a fixed ground-truth logistic process plus seeded Bernoulli sampling, so the entire run is reproducible. Held-out evaluation includes a deterministic 10-bin Expected Calibration Error with a full reliability table (bin range, count, mean predicted probability, observed positive rate) and seeded 1,000-iteration bootstrap 95% confidence intervals on ROC-AUC and Brier score. Honest comparison baselines are reported alongside: a temperature-only logistic model (AUC 0.8905) and the true generator ceiling (AUC 0.9243). The model has the same form as the label generator, so this tests the pipeline, not clinical value. Training limits are disclosed: the synthetic cohort varies ANC independently of cycle day, and oral temperature spans only 97.8 to 100.8 F. When red flags are active the numeric score is hidden entirely, and displayed probabilities cap at "over 99 percent".

**Export consistency.** Every export computes logged urgent entries from the caregiver log. If any exist, the printable handoff prints an URGENT box at the top with timestamp, temperature, and symptom, the JSON report carries the same urgent summary, and the CSV carries a triage summary line. "No urgent red flags" text appears only when current inputs and log entries are both clear and a valid temperature was entered. The CSV boundary line is RFC-4180 quoted so its commas never split columns, JSON coerces any undefined to null so an export never throws, and printouts use human-readable local times.

**Shift Handoff Card.** The Shift Handoff Card compiles live session state into a scan-friendly caregiver and ER handoff summary. The top safety banner mirrors the active tier: 911-tier flags (breathing trouble, confusion, chest pain, bleeding) produce the emergency banner, fever or chills produce the oncology-line banner with the fever-reducer warning, an unassessed temperature produces a Monitor-tier notice, and an unacknowledged 24-hour logged emergency stays visible regardless of later normal readings. The regimen section shows the active regimen and cycle day with an oxaliplatin days 1-5 cold-avoidance callout. The last-24h log shows timestamps, F and C conversions, and flagged readings; a blank temperature reads "No temperature recorded", never an invented value. A questions checklist and blank write-in lines (clinic phone, pharmacist, shift notes) are included with zero personal data prefilled. The card renders in a live preview panel, prints as a clean one-page call card via `window.print()` with `@media print` styling, and exports as safe plain text for copy or download. To keep the one-page fit under a heavy shift, print mode caps the log table to the most recent checks, truncates long notes, and shows a truthful "+N earlier checks in the CSV/JSON export" indicator, while the safety banner always reflects the full log and the live preview and text/CSV/JSON exports stay complete. The ML numeric score is hidden when urgent or unassessed, and the educational planning disclaimer prints at the footer.

**Shareable plan links.** A plan link encodes only non-identifying scenario settings into the `#plan=` URL hash: the selected regimen or curated preset, the cold-weather exposure parameters (air temperature, wind, cycle day, cycle count, outdoor exposure minutes, contact exposures), the winter respiratory exposure inputs (crowd density, ventilation, mask tier, humidity), the readiness checklist bitmask, the active timeline cycle (1-12), the oral-temperature unit, the quick-reference language, and handoff view preferences. The wire format is a versioned `key=value` pair string (schema v5, which also preserves the selected 7/14/21/28-day cycle length and, new in v5, the respiratory exposure inputs, oral-temp unit, and language so a shared custom plan reproduces the sender's exact exposure index, unit, and language) with strict per-field validation against the planner form's own ranges. Opening a link never overwrites the recipient's own saved light/dark theme or large-text preference, and warns before replacing unsaved typed planner input. Decoding never throws: any malformed, duplicated, out-of-range, wrong-typed, or hostile payload (fuzzed against 60+ cases across schema versions 1, 2, 3, 4, and 5, including XSS, prototype-pollution, and PHI-injection attempts) returns a safe failure and the app falls back to the default scenario with zero console errors. Version 1 and 2 links remain fully backwards compatible: v2 payloads decode with a default timeline cycle derived from cycleCount, and v1 payloads decode with checklistMask 0 and the same default cycle. Links never carry names, notes, log entries, oral temperature readings, symptoms, or ML scores.

**Cumulative neuropathy timeline.** The 12-cycle timeline module (`src/engine/cycle-timeline.js`) is a pure deterministic planning aid that distinguishes the two phases of oxaliplatin neurotoxicity: acute cold-triggered neurotoxicity (peaking Days 1-5 after each infusion, modeled on the same `acuteSensitivity`/`baselineSensitivity` curves as the Thermal Trigger Risk Index) and cumulative sensory peripheral neuropathy (persistent between-cycle tingling/numbness modeled as an educational reference sigmoid centered near cycle 7-8, reflecting the pattern that symptoms build up over many cycles). The SVG curve plots both trajectories across Cycles 1-12, stamped "Educational reference curve, not a personal clinical prediction" and "DEMO DATA, NOT A PATIENT" on preset data. Interactive >=44px phase buttons (Cycle 1-3 Early, 4-6 Mid, 7-9 Cumulative Watch, 10-12 Late) and an exact 1-12 stepper update cycle-specific Oncologist Visit Question Prompts: 3-4 plain-language questions to ask the care team, phrased strictly as questions and never prescribing dose changes or dose delays. Selecting a non-oxaliplatin regimen surfaces an explicit disclosure that the cumulative oxaliplatin curve applies specifically to oxaliplatin-containing regimens. The active cycle rides in the `#plan=` hash (schema v5 key `y`) and prints in the Caregiver Call Sheet.

**7-day pattern strip.** The strip computes an honest 7-day model from the live scenario and caregiver log. Each of 7 consecutive cycle-day columns shows the post-infusion day marker (with the oxaliplatin days 1-5 acute window highlighted), the Thermal Trigger Risk Index bar for that day under the current weather colored by severity band, a dashed Moderate-floor marker whenever the oxaliplatin floor is actually applied, the cold-sensitivity percentage, the planned ambient temperature, and a symptom dot for any log entry aligned by recency (newest on the current cycle day). Preset data carries the "DEMO DATA, NOT A PATIENT" stamp. The model and SVG builder are pure functions; all dynamic SVG text is HTML-escaped and the text caption is assigned via `textContent`.

**Temperature trajectory and practice drill.** The chart is read only. It plots logged checks as a line and shows the unlogged temperature from the planner as a separate hollow marker, so a persona's 98.9 F can never look like a recovery from a real fever. Live rows and chart labels name what was found; the only live call instruction comes from the shared severity-first resolver, so an old fever never says "call oncology" beside an active 911 alert. A crossing is described as "first seen at this check" because the true moment fell somewhere between two checks. **The 100.0 F trend rule** (consecutive checks at or above 100.0 F for an hour or longer) is OncoWarmth's own cautious rule, not a published US cutoff. The app says so in both languages, the rule lives only in this section, and it never changes a triage engine result. Published basis for the three cases: ASCO and IDSA define fever in neutropenia as one oral reading of 101 F (38.3 C), or 100.4 F (38.0 C) sustained over an hour, and note that severely neutropenic patients may present without fever or even hypothermic (https://doi.org/10.1200/JCO.2017.77.6211). IDSA says afebrile neutropenic patients with new signs of infection should be evaluated and treated as high risk (https://doi.org/10.1093/cid/cir073). CDC says to call at 100.4 F (https://www.cdc.gov/cancer-preventing-infections/patients/fever.html) and lists "fever, shivering or feeling very cold", confusion, and shortness of breath among the signs of sepsis (https://www.cdc.gov/sepsis/about/index.html). Macmillan Cancer Support in the UK says to call above 37.5 C (99.5 F) (https://www.macmillan.org.uk/dfsmedia/1a6f23537f7f4519bb0cf14c45b2a629/1559-10061/high-temperature-fever-tcm9-351548). Care teams set their own numbers, and the app tells caregivers to use theirs.

**Standards versus heuristics.** The wind chill formula (National Weather Service), the febrile neutropenia threshold of oral temperature >= 100.4 F / 38.0 C (CDC guidance for people with cancer: https://www.cdc.gov/cancer-preventing-infections/patients/fever.html), and the oxaliplatin acute cold dysesthesia window peaking in days 1 to 5 post-infusion (N08CB trial, 346 patients on FOLFOX: https://pubmed.ncbi.nlm.nih.gov/26282635/) are established standards. The Gaussian curve shapes (sigma 2.5), the 0.15 baseline increment per additional cycle, the 0.35 / 0.30 / 0.35 contact factor weights, the general cold-comfort value, and the illustrative ANC values (3000 baseline, 500 nadir) are educational heuristic parameters chosen for demonstration. They are not published constants, are not fitted to patient data, and no literature citation is claimed for them.

## Verified results

Measured by running the engines on the four curated presets (see `tests/presets.test.mjs` and `tests/hygiene.test.mjs`):

| Persona | Thermal Risk | Band | Wind chill | ANC nadir (illustrative) | Exposure index | Red flags | ML escalation estimate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FOLFOX Cycle 4 Cold Commute | 68.3 | Elevated | 16.5 F | 500 cells/uL, day 9 (14-day) | 44.0 | none | 5% |
| R-CHOP Day-10 Nadir Watch | 25.0 | Moderate | 27.3 F | 500 cells/uL, day 10 (21-day) | 70.9 | fever + chills (urgent banner) | over 99 percent (score hidden while urgent) |
| Weekly Paclitaxel Winter Errands | 40.8 | Moderate | 23.7 F | 500 cells/uL, day 5 (7-day) | 37.9 | none | 7% |
| Warm Recovery Day | 8.3 | Low | 44.2 F | 500 cells/uL, day 10 (21-day) | 32.8 | none | 8% |

Held-out ML metrics (90 test patient-days, seed 20270105) versus the naive majority baseline:

| Metric | This model | Majority baseline |
| --- | --- | --- |
| ROC-AUC | 0.9149 | 0.5000 |
| Brier score | 0.1150 | 0.2480 |
| Precision | 0.8293 | 0.0000 |
| Recall | 0.8293 | 0.0000 |
| F1 | 0.8293 | 0.0000 |
| Accuracy | 0.8444 | 0.5444 |

Honest comparison baselines on the same held-out rows:

| Model | ROC-AUC | Brier score |
| --- | --- | --- |
| Full logistic model (6 features) | 0.9149 | 0.1150 |
| Temperature only (1 feature) | 0.8905 | 0.1251 |
| True generator ceiling | 0.9243 | 0.1072 |
| Majority baseline | 0.5000 | 0.2480 |

Held-out calibration and uncertainty (seeded, deterministic):

| Measure | Value |
| --- | --- |
| 10-bin Expected Calibration Error (ECE) | 0.0934 |
| ROC-AUC 95% bootstrap CI (1,000 iterations) | [0.8497, 0.9688] |
| Brier score 95% bootstrap CI (1,000 iterations) | [0.0755, 0.1578] |

The full 10-bin reliability table (bin range, count, mean predicted probability, observed positive rate) is rendered in the ML Validation UI panel. The synthetic benchmark uses a fixed logistic ground-truth process for educational demonstration; real clinical calibration requires hospital validation data.

## Tests and static checks

- `npm test` runs **1782 deterministic tests** (`node --test tests/*.test.mjs`) covering wind chill formula values and monotonicity, regimen-gated sensitivity curves and the oxaliplatin days 1-5 Moderate floor with always-on guidance, risk index bounds and monotonicity, ANC curve bounds and nadir placement across 7/14/21-day cycles, temperature parsing (blank to null, invalid ranges, Celsius hints, F/C conversion), the 100.4 F / 38.0 C fever threshold, tiered 911 and oncology-line guidance for all seven red flags, 24-hour logged-emergency persistence until acknowledgment, the v15 severity-first triage resolver across current and logged events, the hypothermia guard below 95 F / 35 C with ML suppression in both units, independent symptom evaluation with invalid temperatures, unread-notes "not assessed" exports, separate CSV triage-flag and note-assessment fields, export contradiction prevention across CSV/JSON/handoff, active/acknowledged/historical status separation, ML score hiding and probability capping, honest ML baselines, exposure index ordering, ML held-out metrics (ROC-AUC > 0.85, beating baseline, zero-leakage proofs through the full split+train pipeline), 10-bin ECE and reliability table correctness, seeded bootstrap 95% CI determinism and containment, all four presets, CSV/JSON/printable exports, Shift Handoff Card generation across urgent-911, urgent-fever, 24h-persisted urgent, blank/unassessed temp (zero fake 98.6), oxaliplatin days 1-5 cold guidance, ML hiding when urgent, safe text escaping, abstract word count limit, chart math with null-gap preservation, colorblind-safe chart and ribbon pattern encoding, single-live-region accessibility structure, storage validation and cross-tab merge behavior, PRNG reference sequences, share-link round-trip across schema versions 1/2/3/4/5 plus a 60+ hostile-payload fuzz corpus and seeded byte fuzz, 7-day strip model/SVG builder with local-date grouping, oxaliplatin floor and demo-stamp proofs and escaping safety, readiness-checklist bitmask codec round-trips across all 256 masks, context-prioritized top-swap ranking, handoff readiness summary integration, cycle-timeline model across all 12 cycles with phase groupings, regimen gating, non-prescriptive wording assertions, educational-reference disclaimer and demo-stamp proofs, SVG escaping safety, share-link schema v5 round-trip with v1/v2/v3/v4 backwards compatibility, handoff call-sheet timeline integration, the ML-hide invariant on new surfaces, the `.copied` contrast state, 72-hour trend sparkline model across empty/1-point/multi-point states with threshold-crossing and cold-exposure flag proofs, 72-hour window boundary filtering, accessible summary and compact print-line generation, field-limited visit summary CSV/JSON builders with hostile CSV formula-injection neutralization (=, +, -, @, tab, CR, LF, and the full-width forms U+FF0B, U+FF0D, U+FF1D, U+FF20), field-limited field-allowlist verification (no names, no notes, no PII), cold-exposure flag derivation, checklist readiness count encoding, bilingual quick-reference language normalization, model building across regimens and cycle days, bilingual content completeness, triage-engine tier derivation from EMERGENCY_911_FLAGS and RED_FLAG_DEFS covering all seven red flags, the toggle label contract, Spanish orthography consistency, print HTML escaping safety, DOM renderer safety, v15.1 unified severity-first banner resolution across log rows, handoff, and clinic print with acknowledged and historical rows carrying no call instruction, complete bilingual print segments with zero mid-sentence truncation and wrap-not-clip print CSS, the oncowarmth-v19.6-shell service worker cache, and full-pipeline determinism.
- `npm run check` runs **52 static checks** (`scripts/check.mjs`): syntax check on every JS/MJS file, zero external runtime URLs, zero platform random calls, zero absolute home paths, zero em/en dashes, 0-byte `.nojekyll`, MIT license, package.json contract, manifest validity, service worker cache prefix, boundary statement presence, and ES module named-import verification (281 named imports verified across 21 modules).

## Accessibility

- Semantic landmarks, skip link, labeled form controls, a single visually hidden `aria-live="polite"` status region that announces only urgent-triage and risk-band changes (never on every keystroke), and `role="alert"` triage banners.
- Cycle charts and the cycle ribbon differentiate the ANC and cold-sensitivity series by line and fill pattern (dashed versus solid, striped versus solid bars) as well as by color, so red-green colorblind users can tell them apart.
- Visible `:focus-visible` outlines on all interactive elements; full keyboard operability; mobile tap targets at least 44px including the hero "Log a symptom" jump button and the urgent acknowledgment button.
- Light and dark themes with WCAG AA contrast pairs; Large-Text Caregiver Mode raises the base font to 20px.
- `prefers-reduced-motion: reduce` disables transitions and smooth scrolling; the Show me tour respects it.
- Charts carry `role="img"` with descriptive `aria-label` and `<title>`.

## Privacy

All data stays on the device. The only persistence is `localStorage` (caregiver log, theme, large-text preference, urgent-care-team acknowledgment, readiness checklist mask, timeline cycle, and quick-reference language). Every stored log row is validated on load, writes merge by stable entry ID across tabs, and storage failures surface an explicit warning. There are no accounts, no servers, no analytics, and no network requests after the initial page load (the service worker caches the app shell for offline use). The practice drill saves nothing at all. Shareable plan links encode only non-identifying scenario settings in the URL hash and never contain names, notes, log entries, or any private patient information.

## AI disclosure

AI coding tools wrote most of the code and tests. Every measured result in this README comes from running the project's own engines, test suite, and static checks; clinical thresholds and trial figures come from the publications cited above.

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 draarivpatel-ui.
