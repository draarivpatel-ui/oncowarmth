// On-device trained ML symptom-escalation risk model.
//
// A genuine in-browser L2-regularized logistic regression trained with
// deterministic fixed-step gradient descent on a seeded 300-patient-day
// synthetic winter oncology cohort (210 train / 90 held-out test split,
// zero target leakage: all preprocessing statistics come from the training
// split only).
//
// The UI reports exact held-out ROC-AUC, Brier score, precision, recall,
// and F1 against a naive majority baseline. This is a synthetic educational
// demonstration model, not a clinical instrument.

import { mulberry32, shuffle } from './prng.js';
import { clamp } from './thermal-risk.js';
import { maskTierInfo } from './neutropenia.js';

export const ML_SEED = 20270105;
export const COHORT_SIZE = 300;
export const TRAIN_SIZE = 210;
export const TEST_SIZE = 90;
export const FEATURE_NAMES = [
  'feverMagnitude',
  'nadirProximity',
  'windSeverity',
  'crowdDensity',
  'maskProtection',
  'ancLow'
];

export const MODEL_NOTICE =
  'Synthetic educational demonstration model trained on-device in your browser. Not trained on real patient data. Not a clinical instrument.';

export const CALIBRATION_NOTICE =
  'The synthetic benchmark uses a fixed logistic ground-truth process for educational demonstration. Real clinical calibration requires hospital validation data.';

// Honest disclosure notices required alongside every model output.
export const PIPELINE_NOTICE =
  'The model has the same form as the label generator, so this tests the pipeline, not clinical value.';
export const TRAINING_LIMITS_NOTICE =
  'Training limits: the synthetic cohort varies ANC independently of cycle day, and oral temperature spans only 97.8 to 100.8 F, so the model learns nothing about real ANC-vs-cycle-day relationships or temperatures outside that range.';
export const ML_HIDDEN_NOTICE = 'Model output hidden: red flags always override this demo.';
export const ML_TEMP_MISSING_NOTICE = 'Model output hidden: temperature not entered, fever not assessed.';
export const ML_TEMP_INVALID_NOTICE =
  'Model output hidden: temperature entry invalid (outside the valid range), fever not assessed. This is different from a temperature that was never entered.';
export const ML_HYPOTHERMIA_NOTICE =
  'Model output hidden: body temperature below 95 F (35 C) needs urgent medical attention, not a percentage.';
export const ML_INPUT_MISSING_NOTICE =
  'Model output hidden: enter a valid air temperature, wind speed, and cycle day so the estimate uses real inputs instead of silent defaults.';
// Concise synthetic-model limitations that must travel with any displayed
// percentage (P1 #15): no outcome, no horizon, seeded fake data, and the
// ignored symptoms are stated next to the number.
export const ML_CONTEXT_NOTICE =
  'Synthetic demo model trained on seeded fake data; no real outcome or time horizon is defined; it ignores breathing, confusion, vomiting, chest pain, and bleeding. Red flags always override it.';
export const ML_IGNORED_NOTICE =
  'This model ignores breathing, confusion, vomiting, chest pain, and bleeding. Red flags always override it.';

// Display cap: a probability is never shown as "100 percent". Anything that
// would round to 100 reads "over 99 percent".
export function formatProbability(p) {
  if (!Number.isFinite(p)) {
    return 'not available';
  }
  const rounded = Math.round(p * 100);
  if (rounded >= 100) {
    return 'over 99 percent';
  }
  return rounded + ' percent';
}

// Scenario risk display decision. Red flags always hide the numeric score,
// the hypothermia guard hides it, an invalid entry is distinguished from an
// omitted one, and an unassessed temperature hides it too, so the model never
// contradicts the triage banner or implies a fever was ruled out.
export function scenarioRiskText({
  probability,
  urgent = false,
  tempAssessed = true,
  tempInvalid = false,
  hypothermia = false
} = {}) {
  if (urgent) {
    return { hidden: true, text: ML_HIDDEN_NOTICE };
  }
  if (hypothermia) {
    return { hidden: true, text: ML_HYPOTHERMIA_NOTICE };
  }
  if (tempInvalid) {
    return { hidden: true, text: ML_TEMP_INVALID_NOTICE };
  }
  if (!tempAssessed) {
    return { hidden: true, text: ML_TEMP_MISSING_NOTICE };
  }
  return { hidden: false, text: formatProbability(probability) };
};

export const ECE_BINS = 10;
export const BOOTSTRAP_ITERATIONS = 1000;

export function sigmoid(z) {
  return 1 / (1 + Math.exp(-z));
}

// Feature vector from raw scenario values.
// raw: { tempF (oral), cycleDay, windChillF, crowdDensity, maskTier, anc }
export function computeFeatures(raw) {
  const fever = Math.max(0, (Number.isFinite(raw.tempF) ? raw.tempF : 98.6) - 98.6);
  const day = Number.isFinite(raw.cycleDay) ? raw.cycleDay : 1;
  const nadirProximity = Math.exp(-((day - 10) * (day - 10)) / 18);
  const wcF = Number.isFinite(raw.windChillF) ? raw.windChillF : 40;
  const windSeverity = clamp((40 - wcF) / 60, 0, 1);
  const crowdDensity = clamp(Number.isFinite(raw.crowdDensity) ? raw.crowdDensity : 0, 0, 1);
  const maskProtection = maskTierInfo(raw.maskTier).protection;
  const anc = Number.isFinite(raw.anc) ? raw.anc : 3000;
  const ancLow = clamp((1500 - anc) / 1500, 0, 1);
  return [fever, nadirProximity, windSeverity, crowdDensity, maskProtection, ancLow];
}

// Ground-truth label process for the synthetic cohort (fixed coefficients).
const TRUE_COEFFICIENTS = {
  intercept: -4.6,
  feverMagnitude: 3.2,
  nadirProximity: 2.6,
  windSeverity: 1.8,
  crowdDensity: 1.6,
  maskProtection: -2.2,
  ancLow: 2.3
};

export function trueLogit(features) {
  const c = TRUE_COEFFICIENTS;
  return (
    c.intercept +
    c.feverMagnitude * features[0] +
    c.nadirProximity * features[1] +
    c.windSeverity * features[2] +
    c.crowdDensity * features[3] +
    c.maskProtection * features[4] +
    c.ancLow * features[5]
  );
}

// Seeded 300-patient-day synthetic winter oncology cohort.
export function generateCohort(seed = ML_SEED, size = COHORT_SIZE) {
  const rng = mulberry32(seed);
  const rows = [];
  for (let i = 0; i < size; i++) {
    const tempF = 97.8 + rng() * 3.0; // 97.8 .. 100.8 F oral
    const cycleDay = 1 + Math.floor(rng() * 21); // 1..21
    const windChillF = -10 + rng() * 60; // -10 .. 50 F
    const crowdDensity = rng();
    const maskRoll = rng();
    const maskTier = maskRoll < 0.4 ? 'none' : maskRoll < 0.8 ? 'surgical' : 'kn95';
    const anc = 400 + rng() * 2600; // 400 .. 3000 cells/uL
    const raw = { tempF, cycleDay, windChillF, crowdDensity, maskTier, anc };
    const features = computeFeatures(raw);
    const p = sigmoid(trueLogit(features));
    const label = rng() < p ? 1 : 0;
    rows.push({ id: i, raw, features, label });
  }
  return rows;
}

// Deterministic seeded train/test split (210 train / 90 held-out test).
export function splitCohort(cohort, seed = ML_SEED, trainSize = TRAIN_SIZE) {
  const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const indices = shuffle(rng, cohort.map((_, i) => i));
  const trainIdx = indices.slice(0, trainSize);
  const testIdx = indices.slice(trainSize);
  return {
    train: trainIdx.map((i) => cohort[i]),
    test: testIdx.map((i) => cohort[i]),
    trainIdx,
    testIdx
  };
}

function columnStats(rows, dims) {
  const means = [];
  const stds = [];
  for (let j = 0; j < dims; j++) {
    let sum = 0;
    for (const row of rows) {
      sum += row.features[j];
    }
    const mean = sum / rows.length;
    let sq = 0;
    for (const row of rows) {
      const d = row.features[j] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / rows.length);
    means.push(mean);
    stds.push(std > 1e-12 ? std : 1);
  }
  return { means, stds };
}

// L2-regularized logistic regression trained with fixed-step full-batch
// gradient descent. Standardization statistics come from the training rows
// only (zero target leakage).
export function trainLogisticRegression(trainRows, options = {}) {
  const learningRate = Number.isFinite(options.learningRate) ? options.learningRate : 0.5;
  const iterations = Number.isFinite(options.iterations) ? options.iterations : 4000;
  const l2 = Number.isFinite(options.l2) ? options.l2 : 0.01;
  const dims = trainRows[0].features.length;
  const { means, stds } = columnStats(trainRows, dims);
  const X = trainRows.map((row) => row.features.map((v, j) => (v - means[j]) / stds[j]));
  const y = trainRows.map((row) => row.label);
  const n = X.length;
  const weights = new Array(dims).fill(0);
  let bias = 0;

  for (let it = 0; it < iterations; it++) {
    const gradW = new Array(dims).fill(0);
    let gradB = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < dims; j++) {
        z += weights[j] * X[i][j];
      }
      const err = sigmoid(z) - y[i];
      for (let j = 0; j < dims; j++) {
        gradW[j] += err * X[i][j];
      }
      gradB += err;
    }
    for (let j = 0; j < dims; j++) {
      weights[j] -= learningRate * (gradW[j] / n + l2 * weights[j]);
    }
    bias -= (learningRate * gradB) / n;
  }

  return {
    weights: weights.slice(),
    bias,
    means,
    stds,
    learningRate,
    iterations,
    l2,
    trainSize: n,
    featureNames: FEATURE_NAMES.slice()
  };
}

export function predictProbability(model, features) {
  let z = model.bias;
  for (let j = 0; j < model.weights.length; j++) {
    z += model.weights[j] * ((features[j] - model.means[j]) / model.stds[j]);
  }
  return sigmoid(z);
}

export function logLoss(model, rows) {
  let sum = 0;
  for (const row of rows) {
    const p = clamp(predictProbability(model, row.features), 1e-15, 1 - 1e-15);
    sum += row.label === 1 ? -Math.log(p) : -Math.log(1 - p);
  }
  return sum / rows.length;
}

// ROC-AUC via the Mann-Whitney U statistic with average ranks for ties.
export function rocAuc(scores, labels) {
  const n = scores.length;
  if (n === 0) {
    return 0.5;
  }
  const order = scores
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s - b.s || a.i - b.i);
  const ranks = new Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1].s === order[i].s) {
      j++;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      ranks[order[k].i] = avgRank;
    }
    i = j + 1;
  }
  let sumPos = 0;
  let nPos = 0;
  let nNeg = 0;
  for (let k = 0; k < n; k++) {
    if (labels[k] === 1) {
      sumPos += ranks[k];
      nPos++;
    } else {
      nNeg++;
    }
  }
  if (nPos === 0 || nNeg === 0) {
    return 0.5;
  }
  const u = sumPos - (nPos * (nPos + 1)) / 2;
  return u / (nPos * nNeg);
}

export function brierScore(probs, labels) {
  let sum = 0;
  for (let i = 0; i < probs.length; i++) {
    const d = probs[i] - labels[i];
    sum += d * d;
  }
  return probs.length === 0 ? 0 : sum / probs.length;
}

export function classificationMetrics(probs, labels, threshold = 0.5) {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < probs.length; i++) {
    const predicted = probs[i] >= threshold ? 1 : 0;
    if (predicted === 1 && labels[i] === 1) tp++;
    else if (predicted === 1 && labels[i] === 0) fp++;
    else if (predicted === 0 && labels[i] === 0) tn++;
    else fn++;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const accuracy = probs.length === 0 ? 0 : (tp + tn) / probs.length;
  return { tp, fp, tn, fn, precision, recall, f1, accuracy };
}

// Naive majority baseline: constant probability equal to the test base rate.
export function majorityBaseline(labels) {
  const rate = labels.length === 0 ? 0 : labels.reduce((a, b) => a + b, 0) / labels.length;
  const probs = labels.map(() => rate);
  return {
    rate,
    auc: rocAuc(probs, labels),
    brier: brierScore(probs, labels),
    ...classificationMetrics(probs, labels)
  };
}

// Deterministic 10-bin Expected Calibration Error (ECE) with a reliability
// table. Each bin reports its probability range, sample count, mean predicted
// probability, and observed positive rate. ECE is the weighted mean absolute
// gap between mean predicted probability and observed rate across bins.
export function computeECE(probs, labels, numBins = ECE_BINS) {
  const n = probs.length;
  if (n === 0) {
    return { ece: 0, bins: [] };
  }
  const bins = [];
  for (let b = 0; b < numBins; b++) {
    bins.push({ lo: b / numBins, hi: (b + 1) / numBins, count: 0, sumProb: 0, sumLabel: 0 });
  }
  for (let i = 0; i < n; i++) {
    const p = clamp(probs[i], 0, 1);
    const b = Math.min(Math.floor(p * numBins), numBins - 1);
    bins[b].count++;
    bins[b].sumProb += p;
    bins[b].sumLabel += labels[i];
  }
  let ece = 0;
  const table = [];
  for (const bin of bins) {
    if (bin.count === 0) {
      table.push({ lo: bin.lo, hi: bin.hi, count: 0, meanPred: 0, observedRate: 0 });
      continue;
    }
    const meanPred = bin.sumProb / bin.count;
    const observedRate = bin.sumLabel / bin.count;
    ece += (bin.count / n) * Math.abs(meanPred - observedRate);
    table.push({ lo: bin.lo, hi: bin.hi, count: bin.count, meanPred, observedRate });
  }
  return { ece, bins: table };
}

// Seeded bootstrap 95% confidence interval for a metric computed on held-out
// predictions. Resamples (probs, labels) pairs with replacement using a
// dedicated mulberry32 stream, so the interval is fully deterministic.
export function bootstrapCI(probs, labels, metricFn, options = {}) {
  const iterations = Number.isFinite(options.iterations) ? options.iterations : BOOTSTRAP_ITERATIONS;
  const seed = Number.isFinite(options.seed) ? options.seed : ML_SEED;
  const n = probs.length;
  if (n === 0 || iterations <= 0) {
    return { low: 0, high: 0, iterations: 0 };
  }
  const rng = mulberry32((seed ^ 0x85ebca6b) >>> 0);
  const values = new Array(iterations);
  for (let it = 0; it < iterations; it++) {
    const sampledProbs = new Array(n);
    const sampledLabels = new Array(n);
    for (let i = 0; i < n; i++) {
      const j = Math.floor(rng() * n);
      sampledProbs[i] = probs[j];
      sampledLabels[i] = labels[j];
    }
    values[it] = metricFn(sampledProbs, sampledLabels);
  }
  values.sort((a, b) => a - b);
  const loIdx = Math.floor(0.025 * iterations);
  const hiIdx = Math.min(Math.floor(0.975 * iterations), iterations - 1);
  return { low: values[loIdx], high: values[hiIdx], iterations };
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}

// Full deterministic demo run: cohort, split, training, held-out metrics,
// 10-bin calibration (ECE + reliability table), and seeded bootstrap 95%
// confidence intervals on held-out ROC-AUC and Brier score.
export function runDemo(seed = ML_SEED) {
  const cohort = generateCohort(seed);
  const { train, test } = splitCohort(cohort, seed);
  const model = trainLogisticRegression(train);
  const testProbs = test.map((row) => predictProbability(model, row.features));
  const testLabels = test.map((row) => row.label);
  // One classificationMetrics pass; every derived number stays identical.
  const cm = classificationMetrics(testProbs, testLabels);
  const metrics = {
    auc: round4(rocAuc(testProbs, testLabels)),
    brier: round4(brierScore(testProbs, testLabels)),
    tp: cm.tp,
    fp: cm.fp,
    tn: cm.tn,
    fn: cm.fn,
    precision: round4(cm.precision),
    recall: round4(cm.recall),
    f1: round4(cm.f1),
    accuracy: round4(cm.accuracy)
  };
  const baselineRaw = majorityBaseline(testLabels);
  const baseline = {
    rate: round4(baselineRaw.rate),
    auc: round4(baselineRaw.auc),
    brier: round4(baselineRaw.brier),
    precision: round4(baselineRaw.precision),
    recall: round4(baselineRaw.recall),
    f1: round4(baselineRaw.f1),
    accuracy: round4(baselineRaw.accuracy)
  };
  const eceResult = computeECE(testProbs, testLabels, ECE_BINS);
  const calibration = {
    ece: round4(eceResult.ece),
    bins: eceResult.bins.map((b) => ({
      lo: round4(b.lo),
      hi: round4(b.hi),
      count: b.count,
      meanPred: round4(b.meanPred),
      observedRate: round4(b.observedRate)
    }))
  };
  const aucCI = bootstrapCI(testProbs, testLabels, (p, l) => rocAuc(p, l), {
    iterations: BOOTSTRAP_ITERATIONS,
    seed: (seed ^ 0x27d4eb2f) >>> 0
  });
  const brierCI = bootstrapCI(testProbs, testLabels, (p, l) => brierScore(p, l), {
    iterations: BOOTSTRAP_ITERATIONS,
    seed: (seed ^ 0x165667b1) >>> 0
  });
  const confidence = {
    auc: { low: round4(aucCI.low), high: round4(aucCI.high), iterations: aucCI.iterations },
    brier: { low: round4(brierCI.low), high: round4(brierCI.high), iterations: brierCI.iterations }
  };

  // Honest comparison baselines on the same held-out rows: a temperature-only
  // logistic model (single fever feature, same pipeline) and the true
  // generator ceiling (scores straight from the label process).
  const tempOnlyTrain = train.map((row) => ({ features: [row.features[0]], label: row.label }));
  const tempOnlyTest = test.map((row) => ({ features: [row.features[0]], label: row.label }));
  const tempOnlyModel = trainLogisticRegression(tempOnlyTrain);
  const tempOnlyProbs = tempOnlyTest.map((row) => predictProbability(tempOnlyModel, row.features));
  const temperatureOnly = {
    auc: round4(rocAuc(tempOnlyProbs, testLabels)),
    brier: round4(brierScore(tempOnlyProbs, testLabels))
  };
  const ceilingProbs = test.map((row) => sigmoid(trueLogit(row.features)));
  const generatorCeiling = {
    auc: round4(rocAuc(ceilingProbs, testLabels)),
    brier: round4(brierScore(ceilingProbs, testLabels))
  };

  return {
    seed,
    cohortSize: cohort.length,
    trainSize: train.length,
    testSize: test.length,
    model,
    metrics,
    baseline,
    baselines: { temperatureOnly, generatorCeiling },
    calibration,
    confidence,
    notice: MODEL_NOTICE,
    calibrationNotice: CALIBRATION_NOTICE,
    pipelineNotice: PIPELINE_NOTICE,
    trainingLimitsNotice: TRAINING_LIMITS_NOTICE
  };
}
