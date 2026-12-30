# OncoWarmth - Devpost Submission Pack

- **Hackathon:** CodeTheCure Winter Hackathon: Advancing the Future of Oncology
- **Category:** Patient Experience & Support
- **Submission deadline:** Tuesday, January 5, 2027, 11:00 PM CST / Wednesday, January 6, 2027, 12:00 AM ET (midnight Eastern at the START of Wednesday, January 6)
- **Hackathon page:** https://codethecure-winter-hackathon.devpost.com/
- **Live demo:** https://aariv.xyz/oncowarmth/
- **Repository:** https://github.com/draarivpatel-ui/oncowarmth
- **Demo video:** https://youtu.be/5BP2ecMrh1E
- **Project type:** Zero-backend, offline-first web application (plain HTML/CSS/ES modules, no build step, no runtime dependencies)
- **License:** MIT

> **Educational boundary.** OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is not a medical device, not a diagnostic tool, and never replaces an oncology care team. The ANC timeline is an illustrative textbook trajectory, not a lab measurement. The ML model is a synthetic educational demonstration trained on seeded fake data, not real patients.

(Word count verified by whitespace tokenization: 297 words for the abstract body below, within the 300-word limit. This annotation sits above the abstract section and is not part of the paste-able abstract block.)

## Project Description Abstract (limit 300 words)

OncoWarmth is a zero-backend, offline-first web companion that helps people undergoing chemotherapy plan winter days safely and communicate clearly with their care teams. In a 346-patient FOLFOX trial, 71% reported sensitivity to touching cold items and 71% to swallowing them during cycle 1, with acute symptoms peaking at day 3. Winter also brings respiratory infection risk when chemotherapy-driven neutrophil counts reach their nadir. OncoWarmth addresses both in one accessible, privacy-preserving tool that runs entirely on the patient's device.

The app computes a transparent 0-100 Thermal Trigger Risk Index from the National Weather Service wind chill formula, a regimen-gated post-infusion cold-sensitivity curve peaking on cycle days 1-5 for oxaliplatin, and contact-surface shock factors. It pairs this with an illustrative ANC nadir timeline, a winter respiratory exposure index, and a seven-flag red-flag evaluator with tiered 911 and oncology-line guidance that raises an urgent banner at 100.4 F or 38.0 C. A genuine logistic regression trains in the browser on a seeded 300-patient-day synthetic cohort and reports held-out ROC-AUC 0.9149, Brier score 0.1150, precision 0.8293, recall 0.8293, and F1 0.8293 against majority, temperature-only (0.8905), and generator-ceiling (0.9243) baselines, plus 10-bin Expected Calibration Error and bootstrap confidence intervals, all labeled a synthetic educational demonstration.

Four personas, interactive SVG charts, a 7-day symptom pattern strip, an interactive 12-cycle cumulative neuropathy timeline with cycle-specific oncologist visit questions, a home cold-safety readiness checklist, zero-backend shareable plan links, a caregiver symptom log with 24-hour emergency persistence, a 72-hour symptom and cold-exposure trend sparkline, a three-case bilingual escalation drill, a field-limited visit summary export, a Shift Handoff Card, and printable exports that never contradict the log complete the tool. 1778 automated tests and static checks cover triage, exports, and presentation. OncoWarmth is an educational companion, not a medical device, and never replaces an oncology care team.

## The problem

1. **Chemotherapy-induced peripheral neuropathy (CIPN), including oxaliplatin cold dysesthesia.** Oxaliplatin, other platinum agents, and taxanes commonly cause cold-triggered pain and dysesthesia. In the 346-patient N08CB FOLFOX trial, 71% of patients reported sensitivity to touching cold items and 71% to swallowing them during cycle 1, with acute symptoms peaking at day 3. Acute cold hyperalgesia peaks in the first days after infusion, and cumulative cycles raise baseline sensitivity. Patients routinely report pain from cold air, iced drinks, refrigerated items, and bare metal surfaces in winter.
2. **Febrile neutropenia in winter.** Chemotherapy drives absolute neutrophil counts to a nadir roughly 7-14 days after each cycle, exactly when winter respiratory viruses circulate. Fever (100.4 F / 38.0 C) with neutropenia is a medical emergency requiring immediate triage, and fever reducers such as acetaminophen can mask it.
3. **Fragmented guidance.** Patients receive verbal warnings but few tools to plan concrete winter days (commutes, errands, clinic visits) or to organize symptom observations for their care team.

## The solution

OncoWarmth combines both risks into one calm, accessible, fully on-device companion:

- A **Thermal Trigger Risk Index** (0-100) with a transparent four-component breakdown (wind chill 40 pts, post-infusion sensitivity 30 pts, contact shock 20 pts, airway exposure 10 pts), severity band, and tailored protection actions. A regimen selector gates the sensitivity curves: the day-3 acute cold dysesthesia curve applies only to oxaliplatin, taxanes carry cumulative baseline sensitivity, and other regimens get general cold comfort. Oxaliplatin cycle days 1 to 5 enforce at least a Moderate floor and always show cold-drink, cold-food, and bare-metal guidance.
- An **illustrative ANC nadir timeline** (7-day, 14-day, or 21-day cycles) paired with cold sensitivity on a dual-axis chart, a **winter respiratory exposure index** (crowd, ventilation, mask tier, humidity), and a **seven-flag red-flag evaluator** with tiered guidance: breathing trouble, confusion, chest pain, or bleeding say call 911 first, then the oncology team; fever or chills say call the oncology line now and do not take fever reducers first.
- **Temperature safety**: F/C unit selectors on both temperature inputs, blank fields parse to null (never a silent 98.6 F) with "fever not assessed" messaging, out-of-range values are invalid with no reassurance, and Celsius-like entries in a Fahrenheit field earn a conversion hint.
- **24-hour logged-emergency persistence**: a logged red flag stays active across later normal readings and reloads until the caregiver taps "I have spoken to the care team about all logged alerts".
- An **on-device trained logistic regression** that reports its own held-out performance (ROC-AUC, Brier, precision, recall, F1) against majority, temperature-only, and generator-ceiling baselines, plus 10-bin Expected Calibration Error with a reliability table and seeded bootstrap 95% confidence intervals, honestly labeled as a synthetic educational demonstration using logistic ground truth. Red flags always hide the numeric score.
- **Four curated personas** with a "Start with my own details" custom mode (untouched persona exports are stamped "DEMO DATA, NOT A PATIENT"), three interactive SVG charts, a **caregiver log** persisted in localStorage that never reads free-text notes (those rows export as "not assessed"), a **Shift Handoff Card** that compiles live session state into a scan-friendly caregiver and ER handoff summary with a tiered safety banner, last-24h temperature log, oxaliplatin cold-avoidance callout, questions checklist, and blank write-in lines, a **6-step docked Show me tour**, light/dark themes, a **large-text caregiver mode**, and **printable handoff, CSV, and JSON exports** that repeat the educational boundary and never contradict the log.
- A **7-day cold-sensitivity and symptom pattern strip** (pure SVG) that visualizes logged or preset symptom and comfort entries across 7 cycle days beside ambient temperature and post-infusion day markers. It highlights the oxaliplatin days 1-5 acute window, marks the Moderate floor honestly with a dashed indicator whenever it is applied, aligns logged symptoms to days by recency, and preserves the "DEMO DATA, NOT A PATIENT" stamp on preset data. All dynamic text is HTML-escaped.
- **Zero-backend shareable caregiver plan links** (`#plan=` URL hash) that encode only non-identifying scenario settings (regimen or preset, cold-weather exposure parameters, readiness checklist bitmask, and handoff view preferences) with a Copy Plan Link button. Links never contain names, notes, log entries, or any private patient information. Decoding is strictly validated and fuzzed against 60+ hostile and malformed payloads, so bad links fall back safely to the default scenario with zero console errors.
- A **Home Cold-Safety Readiness Checklist** covering the four real cold-neuropathy hazard zones (Kitchen/Fridge, Morning Commute/Car, Bathroom/Handwashing, Evening Sleep/Warming) with 8 interactive 44px checkboxes that compute an instant readiness badge and highlight the top unaddressed cold-contact swaps tailored to today's temperature and regimen context. State persists locally and rides along in the plan link as a non-PHI boolean bitmask. The checklist summary prints cleanly in the Caregiver Call Sheet. Non-diagnostic framing throughout: it never prescribes medical action.
- An **Interactive Multi-Cycle Oxaliplatin Cumulative Neuropathy & Infusion-Prep Timeline** (Cycles 1-12) that distinguishes the two phases of oxaliplatin neurotoxicity patients often confuse: acute cold-triggered neurotoxicity peaking Days 1-5 after each infusion, and cumulative sensory peripheral neuropathy (persistent between-cycle tingling/numbness) that rises sharply past Cycles 6-8 per N08CB / ASCO literature. A pure-DOM SVG curve plots both educational reference trajectories, stamped "Educational reference curve, not a personal clinical prediction" and "DEMO DATA, NOT A PATIENT" on preset data. Interactive >=44px phase buttons (Cycle 1-3 Early, 4-6 Mid, 7-9 Cumulative Watch, 10-12 Late) and an exact 1-12 stepper update cycle-specific Oncologist Visit Question Prompts: 3-4 plain-language questions to ask the care team, never prescribing dose changes. Selecting a non-oxaliplatin regimen surfaces an explicit disclosure that the curve applies specifically to oxaliplatin-containing regimens. The active cycle rides in the zero-PHI `#plan=` hash (schema v5, backwards compatible with v1/v2/v3/v4) and prints in the 1-page Caregiver Call Sheet.
- A **72-Hour Symptom & Cold-Exposure Trend Sparkline** that plots logged oral temperatures (F) from the caregiver log over the last 72 hours against the 100.4 F oncology call threshold line. Built exclusively with `document.createElementNS` and `textContent` (zero unsafe markup injection), with shape-coded flag markers (circle for normal, diamond for cold exposure, triangle for fever spike, double-ring for urgent) that never rely on color alone and meet WCAG AA contrast in both light and dark themes. Includes accessible summary text, empty-state handling, explicit "DEMO DATA, NOT A PATIENT" framing on preset data, and a compact one-line trend summary that prints on the Caregiver Call Sheet without breaking the one-page fit.
- A **Field-Limited Visit Summary CSV & JSON Export** for oncology appointments. One click from the Shift Handoff section produces a minimal, de-identified summary containing ONLY timestamp, oral temperature, structured symptoms, cold-exposure flag, regimen, cycle day, and checklist readiness count. Names, free-text notes, and all other PII are never read or exported; notes are dropped entirely rather than redacted. CSV cells pass through OWASP formula-injection neutralization (=, +, -, @, tab, CR, LF prefixed with an apostrophe) while numeric values stay numeric. JSON output is deterministic canonical form with sorted keys.
- A **Bilingual EN/ES Caregiver Quick Reference** that mirrors the app's tiered emergency guidance and cold-safety principles in English and Spanish, so caregivers who prefer Spanish get the same safety-critical information. The emergency tiers derive directly from the neutropenia engine's EMERGENCY_911_FLAGS and RED_FLAG_DEFS constants so all seven red flags stay covered: call 911 first for breathing trouble, confusion, chest pain, or bleeding; call the oncology line now for fever at 100.4 F (38.0 C), shaking chills, or persistent vomiting, with the fever-reducer masking warning. Cold-safety guidance adapts to the active regimen and cycle day: the oxaliplatin days 1-5 acute window items appear only when applicable, and non-oxaliplatin regimens see an explicit disclosure. A language toggle persists via localStorage. The DOM is built with createElement and textContent (zero unsafe markup injection), and a compact one-line summary prints on the Caregiver Call Sheet without breaking the one-page fit. Every string is educational and non-diagnostic; the card never contradicts the caregiver log, the red-flag triage banner, or the Shift Handoff Card, and the educational boundary appears in both languages, with the demo stamp shown bilingually on the Spanish card.
- A **12-Hour Temperature Trajectory and Caregiver Escalation Drill** that turns thresholds into practice. The chart places logged checks in low, no-alert, watch, and fever bands with the change since the last check and the check where a higher urgency level was first seen. Three practice scenarios teach the calls caregivers find hardest: a slow climb that never reaches 100.4 F, a cold 94.7 F reading with shaking chills, and a normal 98.4 F with confusion and trouble breathing. Each answer is graded by the app's real triage engine and explained with ASCO, IDSA, CDC, or Macmillan Cancer Support guidance. Practice writes nothing to browser storage and pauses while a real alert is active. The 100.0 F trend rule is labeled in both languages as the app's own cautious rule, not a published cutoff. The whole section works in English and Spanish, F and C.

## Verified numbers

Thermal risk, ANC nadir (illustrative), exposure index, and ML escalation estimate per curated persona:

| Persona | Thermal Risk (band) | Wind chill | ANC nadir | Exposure index | Red flags | ML estimate |
| --- | --- | --- | --- | --- | --- | --- |
| FOLFOX Cycle 4 Cold Commute | 68.3 (Elevated) | 16.5 F | 500 cells/uL, day 9 | 44.0 | none | 5% |
| R-CHOP Day-10 Nadir Watch | 25.0 (Moderate) | 27.3 F | 500 cells/uL, day 10 | 70.9 | fever + chills, urgent | hidden while urgent (over 99 percent cap) |
| Weekly Paclitaxel Winter Errands | 40.8 (Moderate) | 23.7 F | 500 cells/uL, day 5 (7-day) | 37.9 | none | 7% |
| Warm Recovery Day | 8.3 (Low) | 44.2 F | 500 cells/uL, day 10 | 32.8 | none | 8% |

Held-out ML performance (90 test patient-days, 210 train, seed 20270105, zero target leakage):

| Metric | Model | Majority baseline |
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

The full 10-bin reliability table (bin range, count, mean predicted probability, observed positive rate) is rendered in the ML Validation UI panel. The synthetic benchmark uses a fixed logistic ground-truth process for educational demonstration; the model has the same form as the label generator, so this tests the pipeline, not clinical value. Training limits are disclosed: the cohort varies ANC independently of cycle day and oral temperature spans only 97.8 to 100.8 F. Real clinical calibration requires hospital validation data.

Engineering verification: **1778 deterministic Node tests pass** (`npm test`) and **52 static checks pass** (`npm run check`), including zero external runtime URLs, zero platform random calls (seeded mulberry32 only), zero em/en dashes in docs and UI, ES module named-import verification (274 named imports across 20 modules), share-link round-trip across schema versions 1/2/3/4/5 plus a 60+ hostile-payload fuzz corpus, 7-day strip floor and demo-stamp proofs, readiness-checklist bitmask round-trip and context-prioritization proofs, cycle-timeline model proofs across all 12 cycles with regimen gating and non-prescriptive wording assertions, 72-hour trend sparkline model proofs across empty/1-point/multi-point states with threshold-crossing and cold-exposure flag detection, field-limited visit summary CSV/JSON builders with hostile CSV formula-injection neutralization and field-limited field-allowlist verification, bilingual quick-reference language normalization and model proofs across regimens and cycle days with triage-engine tier derivation from EMERGENCY_911_FLAGS and RED_FLAG_DEFS covering all seven red flags, toggle label contract, and Spanish orthography consistency checks, and full-pipeline determinism proofs.

## How it is built

- Plain `index.html`, `styles.css`, and ES modules under `src/`; no framework, no bundler, no backend, no external runtime URLs.
- `sw.js` service worker (cache prefix `oncowarmth-v19.5-shell` only, network-first with cache fallback) caches the app shell for offline use; `manifest.webmanifest` with locally generated 192 and 512 PNG icons makes it installable.
- Engines are pure functions, which is what makes 1778 deterministic tests possible: NWS wind chill with continuous out-of-domain transition, regimen-gated Gaussian acute sensitivity peaking day 3 with cycle-count baseline and an oxaliplatin days 1-5 Moderate floor, temperature parsing with unit guards and Celsius hints, Gaussian ANC dip across 7/14/21-day cycles, weighted exposure index, tiered seven-flag red-flag evaluator, 24-hour urgent persistence, fixed-step L2 logistic regression with train-only standardization, deterministic 10-bin ECE with reliability table, seeded 1,000-iteration bootstrap 95% confidence intervals, contradiction-free CSV/JSON/handoff exports, the Shift Handoff Card model, text, and HTML builders, a strictly-validated shareable plan-link codec (schema v5 with v1/v2/v3/v4 backwards compatibility), a pure 7-day strip model and SVG builder, a home cold-safety readiness checklist engine, a pure 12-cycle cumulative neuropathy timeline module with SVG curve builder, a 72-hour trend sparkline module with a pure model builder and a createElementNS DOM renderer (zero unsafe markup injection), a field-limited visit summary CSV/JSON export module with OWASP CSV formula-injection neutralization, a bilingual EN/ES caregiver quick-reference module with a pure model builder, a createElement and textContent DOM renderer, and a print-safe HTML builder, and a trajectory and practice drill module graded by the triage engine with no access to storage.
- Established standards versus educational heuristics: the National Weather Service wind chill formula, the 100.4 F / 38.0 C febrile neutropenia threshold (CDC: https://www.cdc.gov/cancer-preventing-infections/patients/fever.html), and the oxaliplatin acute cold-dysesthesia window peaking in days 1 to 5 post-infusion (N08CB trial: https://pubmed.ncbi.nlm.nih.gov/26282635/) are established standards. The Gaussian curve shapes (sigma 2.5), the 0.15 baseline increment per additional cycle, the 0.35 / 0.30 / 0.35 contact weights, and the illustrative ANC values are educational heuristic parameters chosen for demonstration, not published constants, and no literature citation is claimed for them.
- Accessibility: semantic landmarks, skip link, a single visually hidden aria-live status region that announces only urgent-triage and risk-band changes, role=alert banners, visible focus, WCAG AA contrast in both themes, 20px large-text mode, 44px minimum mobile tap targets, prefers-reduced-motion support, and pattern-based (dashed versus solid, striped versus solid) series differentiation on the cycle charts for colorblind users.

## AI disclosure

AI coding tools wrote most of the code and tests under Aariv's direction. All measured results in this pack were produced by executing the project's own engines and test suite, not estimated; clinical thresholds and trial figures come from the cited publications. The ML model is trained exclusively on seeded synthetic data generated in code; no real patient data was used at any point.

## What we would do next

- Co-design with oncology nurses and patient advisors, and replace illustrative curves with care-team-approved reference ranges.
- Expand the persona library across more regimens and climates, with clinician review of every action string.
- Add optional clinician-reviewed sharing of full caregiver logs (beyond the non-identifying plan links) for appointment visits.
- Pursue formal accessibility auditing (screen reader pass) and localization.

## Repository layout

```text
index.html, styles.css, manifest.webmanifest, sw.js, .nojekyll, LICENSE
icons/icon-192.png, icons/icon-512.png
src/app.js, src/caregiver-view.js, src/charts.js, src/storage.js, src/trajectory-view.js
src/engine/{prng,thermal-risk,temperature,neutropenia,ml-triage,presets,export,handoff,share-link,seven-day-strip,readiness-checklist,cycle-timeline,trend-sparkline,visit-export,quick-reference,trajectory-drill}.js
scripts/check.mjs
tests/*.test.mjs (1778 tests)
README.md, DEVPOST_SUBMISSION_PACK.md
```
