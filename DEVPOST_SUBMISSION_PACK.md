# OncoWarmth - Devpost Submission Pack

- **Hackathon:** CodeTheCure Winter Hackathon: Advancing the Future of Oncology
- **Category:** Patient Experience & Support
- **Track:** High School
- **Submission deadline:** January 6, 2027, 12:00 AM EST
- **Hackathon page:** https://codethecure-winter-hackathon.devpost.com/
- **Live demo:** https://aariv.xyz/oncowarmth/
- **Repository:** https://github.com/draarivpatel-ui/oncowarmth
- **Demo video:** https://youtu.be/2Zu-pgc82-s
- **Project type:** Zero-backend, offline-first web application (plain HTML/CSS/ES modules, no build step, no runtime dependencies)
- **License:** MIT

> **Educational boundary.** OncoWarmth is an educational self-tracking and winter-comfort planning companion. It is not a medical device, not a diagnostic tool, and never replaces an oncology care team. The ANC timeline is an illustrative textbook trajectory, not a lab measurement. The ML model is a synthetic educational demonstration trained on seeded fake data, not real patients.

## Project Description Abstract (293 words, limit 300)

OncoWarmth is a zero-backend, offline-first web companion that helps people undergoing chemotherapy plan winter days safely and communicate clearly with their care teams. Cold-induced peripheral neuropathy is a well-documented side effect of oxaliplatin, platinum, and taxane regimens: cold air, iced drinks, and bare metal can trigger painful symptoms in the days after infusion. Winter also brings respiratory infection risk when chemotherapy-driven neutrophil counts reach their nadir. OncoWarmth addresses both problems in one accessible, privacy-preserving tool that runs entirely on the patient's device.

The app computes a transparent 0-100 Thermal Trigger Risk Index from the National Weather Service wind chill formula, a post-infusion cold-sensitivity curve that peaks on cycle days 1-5 and rises with cumulative cycles, and contact-surface shock factors. It pairs this with an illustrative ANC nadir timeline, a winter respiratory exposure index combining crowd, ventilation, mask tier, and humidity, and a standard red-flag evaluator that raises an urgent triage banner at 100.4 F or 38.0 C. A genuine logistic regression trains in the browser on a seeded 300-patient-day synthetic cohort and reports held-out ROC-AUC 0.9149, Brier score 0.1150, precision 0.8293, recall 0.8293, and F1 0.8293 against a majority baseline. It also reports a 10-bin Expected Calibration Error of 0.0934 and seeded 1,000-iteration bootstrap 95% confidence intervals (ROC-AUC 0.8497 to 0.9688, Brier 0.0755 to 0.1578), all labeled as a synthetic educational demonstration using logistic ground truth.

Four personas, interactive SVG charts, a caregiver symptom log persisted in localStorage, a six-step Show me tour, light and dark themes, a large-text caregiver mode, and printable clinic handoff, CSV, and JSON exports complete the tool. 927 deterministic tests and a static hygiene checker verify every claim. OncoWarmth is an educational self-tracking and winter-comfort planning companion, not a medical device, and never replaces an oncology care team.

(Word count verified by whitespace tokenization: 293 words.)

## The problem

1. **Cold-induced peripheral neuropathy (CIPN).** Oxaliplatin, other platinum agents, and taxanes commonly cause cold-triggered pain and dysesthesia. Acute cold hyperalgesia peaks in the first days after infusion, and cumulative cycles raise baseline sensitivity. Patients routinely report pain from cold air, iced drinks, refrigerated items, and bare metal surfaces in winter.
2. **Febrile neutropenia in winter.** Chemotherapy drives absolute neutrophil counts to a nadir roughly 7-14 days after each cycle, exactly when winter respiratory viruses circulate. Fever (100.4 F / 38.0 C) with neutropenia is a medical emergency requiring immediate triage.
3. **Fragmented guidance.** Patients receive verbal warnings but few tools to plan concrete winter days (commutes, errands, clinic visits) or to organize symptom observations for their care team.

## The solution

OncoWarmth combines both risks into one calm, accessible, fully on-device companion:

- A **Thermal Trigger Risk Index** (0-100) with a transparent four-component breakdown (wind chill 40 pts, post-infusion sensitivity 30 pts, contact shock 20 pts, airway exposure 10 pts), severity band, and tailored protection actions.
- An **illustrative ANC nadir timeline** paired with cold sensitivity on a dual-axis chart, a **winter respiratory exposure index** (crowd, ventilation, mask tier, humidity), and a **red-flag evaluator** that raises a "Call Oncology Triage Line Now" banner at 100.4 F / 38.0 C or any standard red flag.
- An **on-device trained logistic regression** that reports its own held-out performance (ROC-AUC, Brier, precision, recall, F1) against a majority baseline, plus 10-bin Expected Calibration Error with a reliability table and seeded bootstrap 95% confidence intervals, honestly labeled as a synthetic educational demonstration using logistic ground truth.
- **Four curated personas**, three interactive SVG charts, a **caregiver log** persisted in localStorage, a **6-step docked Show me tour**, light/dark themes, a **large-text caregiver mode**, and **printable handoff, CSV, and JSON exports** that all repeat the educational boundary.

## Verified numbers

Thermal risk, ANC nadir (illustrative), exposure index, and ML escalation estimate per curated persona:

| Persona | Thermal Risk (band) | Wind chill | ANC nadir | Exposure index | Red flags | ML estimate |
| --- | --- | --- | --- | --- | --- | --- |
| FOLFOX Cycle 4 Cold Commute | 68.3 (Elevated) | 16.5 F | 500 cells/uL, day 9 | 44.0 | none | 5.4% |
| R-CHOP Day-10 Nadir Watch | 26.3 (Moderate) | 27.3 F | 500 cells/uL, day 10 | 70.9 | fever + chills, urgent | 99.7% |
| Weekly Paclitaxel Winter Errands | 54.4 (Elevated) | 23.7 F | 500 cells/uL, day 9 | 37.9 | none | 1.6% |
| Warm Recovery Day | 6.4 (Low) | 44.2 F | 500 cells/uL, day 10 | 32.8 | none | 8.4% |

Held-out ML performance (90 test patient-days, 210 train, seed 20270105, zero target leakage):

| Metric | Model | Majority baseline |
| --- | --- | --- |
| ROC-AUC | 0.9149 | 0.5000 |
| Brier score | 0.1150 | 0.2480 |
| Precision | 0.8293 | 0.0000 |
| Recall | 0.8293 | 0.0000 |
| F1 | 0.8293 | 0.0000 |
| Accuracy | 0.8444 | 0.5444 |

Held-out calibration and uncertainty (seeded, deterministic):

| Measure | Value |
| --- | --- |
| 10-bin Expected Calibration Error (ECE) | 0.0934 |
| ROC-AUC 95% bootstrap CI (1,000 iterations) | [0.8497, 0.9688] |
| Brier score 95% bootstrap CI (1,000 iterations) | [0.0755, 0.1578] |

The full 10-bin reliability table (bin range, count, mean predicted probability, observed positive rate) is rendered in the ML Validation UI panel. The synthetic benchmark uses a fixed logistic ground-truth process for educational demonstration; real clinical calibration requires hospital validation data.

Engineering verification: **927 deterministic Node tests pass** (`npm test`) and **38 static checks pass** (`npm run check`), including zero external runtime URLs, zero platform random calls (seeded mulberry32 only), zero em/en dashes in docs and UI, ES module named-import verification (43 named imports across 9 modules), and full-pipeline determinism proofs.

## How it is built

- Plain `index.html`, `styles.css`, and ES modules under `src/`; no framework, no bundler, no backend, no external runtime URLs.
- `sw.js` service worker (cache prefix `oncowarmth-v6` only) caches the app shell for offline use; `manifest.webmanifest` makes it installable.
- Engines are pure functions, which is what makes 927 deterministic tests possible: NWS wind chill with continuous out-of-domain transition, Gaussian acute sensitivity peaking day 3 with cycle-count baseline, Gaussian ANC dip, weighted exposure index, threshold red-flag evaluator, fixed-step L2 logistic regression with train-only standardization, deterministic 10-bin ECE with reliability table, and seeded 1,000-iteration bootstrap 95% confidence intervals.
- Established standards versus educational heuristics: the National Weather Service wind chill formula, the 100.4 F / 38.0 C febrile neutropenia threshold, and the oxaliplatin acute cold-neuropathy window peaking in days 1 to 5 post-infusion are established standards. The Gaussian curve shapes (sigma 2.5), the 0.15 baseline increment per additional cycle, the 0.35 / 0.30 / 0.35 contact weights, and the illustrative ANC values are educational heuristic parameters chosen for demonstration, not published constants, and no literature citation is claimed for them.
- Accessibility: semantic landmarks, skip link, a single visually hidden aria-live status region that announces only urgent-triage and risk-band changes, role=alert banners, visible focus, WCAG AA contrast in both themes, 20px large-text mode, prefers-reduced-motion support, and pattern-based (dashed versus solid, striped versus solid) series differentiation on the cycle charts for colorblind users.

## AI disclosure

This project was built with AI coding assistance under human direction. The author designed the requirements, and an AI coding agent generated the code, tests, and documentation, which the author reviewed and verified by running the full test suite and static checks. All numbers in this pack were produced by executing the project's own engines and test suite, not estimated. The ML model is trained exclusively on seeded synthetic data generated in code; no real patient data was used at any point.

## What we would do next

- Co-design with oncology nurses and patient advisors, and replace illustrative curves with care-team-approved reference ranges.
- Add optional share codes so a caregiver log can be brought to appointments without any server.
- Expand the persona library across more regimens and climates, with clinician review of every action string.
- Pursue formal accessibility auditing (screen reader pass) and localization.

## Repository layout

```text
index.html, styles.css, manifest.webmanifest, sw.js, .nojekyll, LICENSE
src/app.js, src/charts.js, src/storage.js
src/engine/{prng,thermal-risk,neutropenia,ml-triage,presets,export}.js
scripts/check.mjs
tests/*.test.mjs (927 tests)
README.md, DEVPOST_SUBMISSION_PACK.md
```
