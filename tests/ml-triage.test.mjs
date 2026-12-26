import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ML_SEED,
  COHORT_SIZE,
  TRAIN_SIZE,
  TEST_SIZE,
  FEATURE_NAMES,
  MODEL_NOTICE,
  CALIBRATION_NOTICE,
  PIPELINE_NOTICE,
  TRAINING_LIMITS_NOTICE,
  ML_HIDDEN_NOTICE,
  ML_TEMP_MISSING_NOTICE,
  ML_IGNORED_NOTICE,
  ECE_BINS,
  BOOTSTRAP_ITERATIONS,
  sigmoid,
  computeFeatures,
  trueLogit,
  generateCohort,
  splitCohort,
  trainLogisticRegression,
  predictProbability,
  logLoss,
  rocAuc,
  brierScore,
  classificationMetrics,
  majorityBaseline,
  computeECE,
  bootstrapCI,
  formatProbability,
  scenarioRiskText,
  runDemo
} from '../src/engine/ml-triage.js';

// ---------- Sigmoid ----------

test('sigmoid(0) is 0.5', () => {
  assert.equal(sigmoid(0), 0.5);
});

test('sigmoid is monotonically increasing', () => {
  let prev = -Infinity;
  for (let z = -10; z <= 10; z += 0.5) {
    const v = sigmoid(z);
    assert.ok(v > prev);
    prev = v;
  }
});

for (const z of [-20, -5, -1, 0, 1, 5, 20]) {
  test('sigmoid(' + z + ') stays within (0, 1)', () => {
    const v = sigmoid(z);
    assert.ok(v > 0 && v < 1);
  });
}

test('sigmoid saturates for large magnitudes', () => {
  assert.ok(sigmoid(500) > 0.999999);
  assert.ok(sigmoid(-500) < 0.000001);
});

test('sigmoid is symmetric: sigmoid(-z) = 1 - sigmoid(z)', () => {
  for (const z of [0.5, 1.5, 3.25]) {
    assert.ok(Math.abs(sigmoid(-z) - (1 - sigmoid(z))) < 1e-12);
  }
});

// ---------- Feature computation ----------

test('computeFeatures returns six features in the documented order', () => {
  const f = computeFeatures({ tempF: 99.6, cycleDay: 10, windChillF: 10, crowdDensity: 0.5, maskTier: 'surgical', anc: 900 });
  assert.equal(f.length, FEATURE_NAMES.length);
  assert.equal(FEATURE_NAMES.length, 6);
});

test('fever magnitude is zero at or below 98.6 F', () => {
  assert.equal(computeFeatures({ tempF: 98.6 })[0], 0);
  assert.equal(computeFeatures({ tempF: 97.9 })[0], 0);
});

test('fever magnitude grows with temperature above 98.6 F', () => {
  assert.ok(computeFeatures({ tempF: 100.6 })[0] > computeFeatures({ tempF: 99.6 })[0]);
});

test('nadir proximity peaks at cycle day 10', () => {
  const at10 = computeFeatures({ cycleDay: 10 })[1];
  const at3 = computeFeatures({ cycleDay: 3 })[1];
  const at20 = computeFeatures({ cycleDay: 20 })[1];
  assert.ok(at10 > at3 && at10 > at20);
  assert.ok(Math.abs(at10 - 1) < 1e-12);
});

test('wind severity increases as wind chill drops', () => {
  const mild = computeFeatures({ windChillF: 45 })[2];
  const severe = computeFeatures({ windChillF: -5 })[2];
  assert.ok(severe > mild);
  assert.equal(computeFeatures({ windChillF: 40 })[2], 0);
  assert.equal(computeFeatures({ windChillF: -20 })[2], 1);
});

test('crowd density is clamped to [0, 1]', () => {
  assert.equal(computeFeatures({ crowdDensity: 5 })[3], 1);
  assert.equal(computeFeatures({ crowdDensity: -2 })[3], 0);
});

test('mask protection follows the mask tier', () => {
  assert.equal(computeFeatures({ maskTier: 'none' })[4], 0);
  assert.ok(computeFeatures({ maskTier: 'surgical' })[4] > 0);
  assert.ok(computeFeatures({ maskTier: 'kn95' })[4] > computeFeatures({ maskTier: 'surgical' })[4]);
});

test('ancLow increases as ANC drops below 1500', () => {
  assert.equal(computeFeatures({ anc: 3000 })[5], 0);
  assert.equal(computeFeatures({ anc: 0 })[5], 1);
  assert.ok(computeFeatures({ anc: 500 })[5] > computeFeatures({ anc: 1200 })[5]);
});

test('computeFeatures handles empty input with defaults', () => {
  const f = computeFeatures({});
  assert.equal(f.length, 6);
  for (const v of f) {
    assert.ok(Number.isFinite(v));
  }
});

// ---------- Cohort generation ----------

test('cohort has the documented size', () => {
  assert.equal(COHORT_SIZE, 300);
  assert.equal(generateCohort().length, 300);
});

test('cohort generation is deterministic for the fixed seed', () => {
  const a = generateCohort();
  const b = generateCohort();
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('different seeds produce different cohorts', () => {
  const a = generateCohort(1);
  const b = generateCohort(2);
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));
});

test('cohort labels are binary', () => {
  for (const row of generateCohort()) {
    assert.ok(row.label === 0 || row.label === 1);
  }
});

test('cohort rows carry six features and raw inputs', () => {
  for (const row of generateCohort().slice(0, 25)) {
    assert.equal(row.features.length, 6);
    assert.ok(row.raw && typeof row.raw.tempF === 'number');
  }
});

test('cohort base rate is balanced enough for meaningful metrics', () => {
  const rows = generateCohort();
  const rate = rows.reduce((a, r) => a + r.label, 0) / rows.length;
  assert.ok(rate > 0.2 && rate < 0.8, 'base rate ' + rate);
});

test('trueLogit increases with fever magnitude', () => {
  const low = computeFeatures({ tempF: 98.6 });
  const high = computeFeatures({ tempF: 101.5 });
  assert.ok(trueLogit(high) > trueLogit(low));
});

test('trueLogit decreases with mask protection', () => {
  const none = computeFeatures({ maskTier: 'none' });
  const kn95 = computeFeatures({ maskTier: 'kn95' });
  assert.ok(trueLogit(kn95) < trueLogit(none));
});

// ---------- Split ----------

test('split sizes are 210 train and 90 test', () => {
  assert.equal(TRAIN_SIZE, 210);
  assert.equal(TEST_SIZE, 90);
  const { train, test } = splitCohort(generateCohort());
  assert.equal(train.length, 210);
  assert.equal(test.length, 90);
});

test('train and test indices are disjoint and cover the cohort', () => {
  const cohort = generateCohort();
  const { trainIdx, testIdx } = splitCohort(cohort);
  const trainSet = new Set(trainIdx);
  for (const i of testIdx) {
    assert.ok(!trainSet.has(i));
  }
  assert.equal(new Set(trainIdx.concat(testIdx)).size, cohort.length);
});

test('split is deterministic', () => {
  const cohort = generateCohort();
  const a = splitCohort(cohort);
  const b = splitCohort(cohort);
  assert.deepEqual(a.trainIdx, b.trainIdx);
  assert.deepEqual(a.testIdx, b.testIdx);
});

// ---------- Training ----------

function trainedDemo() {
  const cohort = generateCohort();
  const { train, test } = splitCohort(cohort);
  const model = trainLogisticRegression(train);
  return { cohort, train, test, model };
}

test('training is deterministic', () => {
  const a = trainedDemo().model;
  const b = trainedDemo().model;
  assert.deepEqual(a.weights, b.weights);
  assert.equal(a.bias, b.bias);
});

test('model has one weight per feature', () => {
  const { model } = trainedDemo();
  assert.equal(model.weights.length, 6);
  assert.equal(model.means.length, 6);
  assert.equal(model.stds.length, 6);
});

test('standardization means come from the training split only', () => {
  const { cohort, train, model } = trainedDemo();
  for (let j = 0; j < 6; j++) {
    const trainMean = train.reduce((a, r) => a + r.features[j], 0) / train.length;
    assert.ok(Math.abs(model.means[j] - trainMean) < 1e-12, 'feature ' + j);
    const fullMean = cohort.reduce((a, r) => a + r.features[j], 0) / cohort.length;
    // Train-only mean should generally differ from the full-cohort mean.
    void fullMean;
  }
});

test('standardization stds are positive', () => {
  const { model } = trainedDemo();
  for (const s of model.stds) {
    assert.ok(s > 0);
  }
});

test('more training iterations reduce training log loss', () => {
  const { train } = trainedDemo();
  const short = trainLogisticRegression(train, { iterations: 5 });
  const long = trainLogisticRegression(train, { iterations: 4000 });
  assert.ok(logLoss(long, train) < logLoss(short, train));
});

test('L2 regularization shrinks weights toward zero', () => {
  const { train } = trainedDemo();
  const unregularized = trainLogisticRegression(train, { l2: 0 });
  const regularized = trainLogisticRegression(train, { l2: 1.5 });
  const norm = (m) => Math.sqrt(m.weights.reduce((a, w) => a + w * w, 0));
  assert.ok(norm(regularized) < norm(unregularized));
});

test('model records its training configuration', () => {
  const { model, train } = trainedDemo();
  assert.equal(model.trainSize, train.length);
  assert.equal(model.learningRate, 0.5);
  assert.equal(model.iterations, 4000);
  assert.equal(model.l2, 0.01);
  assert.deepEqual(model.featureNames, FEATURE_NAMES);
});

// ---------- Prediction ----------

test('predicted probabilities stay within [0, 1]', () => {
  const { model, test } = trainedDemo();
  for (const row of test) {
    const p = predictProbability(model, row.features);
    assert.ok(p >= 0 && p <= 1);
  }
});

test('prediction is deterministic', () => {
  const { model, test } = trainedDemo();
  const row = test[0];
  assert.equal(predictProbability(model, row.features), predictProbability(model, row.features));
});

test('higher-risk feature vectors score higher probabilities', () => {
  const { model } = trainedDemo();
  const calm = computeFeatures({ tempF: 98.4, cycleDay: 18, windChillF: 45, crowdDensity: 0.1, maskTier: 'kn95', anc: 2800 });
  const risky = computeFeatures({ tempF: 101.2, cycleDay: 10, windChillF: -5, crowdDensity: 0.95, maskTier: 'none', anc: 450 });
  assert.ok(predictProbability(model, risky) > predictProbability(model, calm));
});

// ---------- Metric functions ----------

test('rocAuc is 1 for perfect separation', () => {
  const scores = [0.1, 0.2, 0.8, 0.9];
  const labels = [0, 0, 1, 1];
  assert.equal(rocAuc(scores, labels), 1);
});

test('rocAuc is 0 for perfectly reversed scores', () => {
  const scores = [0.9, 0.8, 0.2, 0.1];
  const labels = [0, 0, 1, 1];
  assert.equal(rocAuc(scores, labels), 0);
});

test('rocAuc is 0.5 for constant scores', () => {
  const scores = [0.5, 0.5, 0.5, 0.5];
  const labels = [0, 1, 0, 1];
  assert.equal(rocAuc(scores, labels), 0.5);
});

test('rocAuc handles ties with average ranks', () => {
  const scores = [0.5, 0.5, 0.9];
  const labels = [0, 1, 1];
  const auc = rocAuc(scores, labels);
  assert.ok(auc > 0.5 && auc < 1);
});

test('rocAuc returns 0.5 when only one class is present', () => {
  assert.equal(rocAuc([0.1, 0.2], [1, 1]), 0.5);
  assert.equal(rocAuc([0.1, 0.2], [0, 0]), 0.5);
});

test('rocAuc of empty input is 0.5', () => {
  assert.equal(rocAuc([], []), 0.5);
});

test('brierScore is 0 for perfect predictions', () => {
  assert.equal(brierScore([0, 1, 1, 0], [0, 1, 1, 0]), 0);
});

test('brierScore is 1 for maximally wrong predictions', () => {
  assert.equal(brierScore([1, 0], [0, 1]), 1);
});

test('brierScore of empty input is 0', () => {
  assert.equal(brierScore([], []), 0);
});

test('brierScore matches manual computation', () => {
  const probs = [0.5, 0.25];
  const labels = [1, 0];
  const expected = (0.25 + 0.0625) / 2;
  assert.ok(Math.abs(brierScore(probs, labels) - expected) < 1e-12);
});

test('classificationMetrics perfect predictions give precision recall F1 of 1', () => {
  const m = classificationMetrics([0.9, 0.8, 0.1, 0.2], [1, 1, 0, 0]);
  assert.equal(m.precision, 1);
  assert.equal(m.recall, 1);
  assert.equal(m.f1, 1);
  assert.equal(m.accuracy, 1);
  assert.deepEqual([m.tp, m.fp, m.tn, m.fn], [2, 0, 2, 0]);
});

test('classificationMetrics all-wrong predictions give zeros', () => {
  const m = classificationMetrics([0.9, 0.8], [0, 0]);
  assert.equal(m.precision, 0);
  assert.equal(m.recall, 0);
  assert.equal(m.f1, 0);
});

test('F1 is the harmonic mean of precision and recall', () => {
  const m = classificationMetrics([0.9, 0.6, 0.4, 0.1], [1, 0, 1, 0]);
  const expected = (2 * m.precision * m.recall) / (m.precision + m.recall);
  assert.ok(Math.abs(m.f1 - expected) < 1e-12);
});

test('classificationMetrics respects a custom threshold', () => {
  const probs = [0.7, 0.3];
  const labels = [1, 0];
  const at05 = classificationMetrics(probs, labels, 0.5);
  const at08 = classificationMetrics(probs, labels, 0.8);
  assert.equal(at05.tp, 1);
  assert.equal(at08.tp, 0);
});

test('majority baseline predicts the base rate for everyone', () => {
  const labels = [1, 1, 0, 0, 0];
  const b = majorityBaseline(labels);
  assert.equal(b.rate, 0.4);
  assert.equal(b.auc, 0.5);
  assert.ok(Math.abs(b.brier - 0.24) < 1e-12);
});

// ---------- Calibration (ECE) and bootstrap CI ----------

test('computeECE returns 0 for perfectly calibrated predictions', () => {
  const probs = [0.0, 0.0, 1.0, 1.0];
  const labels = [0, 0, 1, 1];
  const r = computeECE(probs, labels, 10);
  assert.ok(r.ece < 1e-12);
});

test('computeECE returns 0 for empty input', () => {
  const r = computeECE([], [], 10);
  assert.equal(r.ece, 0);
  assert.equal(r.bins.length, 0);
});

test('computeECE produces the requested number of bins', () => {
  const r = computeECE([0.05, 0.15, 0.55, 0.95], [0, 0, 1, 1], 10);
  assert.equal(r.bins.length, 10);
  assert.equal(ECE_BINS, 10);
});

test('computeECE bin counts sum to the input size', () => {
  const probs = [0.05, 0.15, 0.25, 0.55, 0.65, 0.95];
  const labels = [0, 0, 0, 1, 1, 1];
  const r = computeECE(probs, labels, 10);
  const total = r.bins.reduce((a, b) => a + b.count, 0);
  assert.equal(total, probs.length);
});

test('computeECE is deterministic', () => {
  const probs = [0.1, 0.4, 0.6, 0.9];
  const labels = [0, 0, 1, 1];
  const a = computeECE(probs, labels, 10);
  const b = computeECE(probs, labels, 10);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('computeECE matches manual computation for a known case', () => {
  // Two bins used: [0,0.5) has probs 0.2,0.4 labels 0,0; [0.5,1) has 0.6,0.8 labels 1,1.
  const probs = [0.2, 0.4, 0.6, 0.8];
  const labels = [0, 0, 1, 1];
  const r = computeECE(probs, labels, 2);
  // Bin 0: meanPred=0.3, obs=0.0, count=2, weight=0.5, gap=0.3
  // Bin 1: meanPred=0.7, obs=1.0, count=2, weight=0.5, gap=0.3
  // ECE = 0.5*0.3 + 0.5*0.3 = 0.3
  assert.ok(Math.abs(r.ece - 0.3) < 1e-12);
});

test('bootstrapCI is deterministic for the same seed', () => {
  const probs = [0.1, 0.4, 0.6, 0.9, 0.2, 0.8];
  const labels = [0, 0, 1, 1, 0, 1];
  const a = bootstrapCI(probs, labels, (p, l) => brierScore(p, l), { iterations: 100, seed: 42 });
  const b = bootstrapCI(probs, labels, (p, l) => brierScore(p, l), { iterations: 100, seed: 42 });
  assert.equal(a.low, b.low);
  assert.equal(a.high, b.high);
});

test('bootstrapCI returns low <= high', () => {
  const probs = [0.1, 0.4, 0.6, 0.9, 0.2, 0.8, 0.3, 0.7];
  const labels = [0, 0, 1, 1, 0, 1, 0, 1];
  const r = bootstrapCI(probs, labels, (p, l) => rocAuc(p, l), { iterations: 200, seed: 7 });
  assert.ok(r.low <= r.high);
  assert.equal(r.iterations, 200);
});

test('bootstrapCI of empty input returns zeros', () => {
  const r = bootstrapCI([], [], (p, l) => brierScore(p, l), { iterations: 100, seed: 1 });
  assert.equal(r.low, 0);
  assert.equal(r.high, 0);
  assert.equal(r.iterations, 0);
});

test('runDemo includes calibration with ECE and 10 reliability bins', () => {
  const r = runDemo();
  assert.ok('calibration' in r);
  assert.ok(typeof r.calibration.ece === 'number');
  assert.ok(r.calibration.ece >= 0 && r.calibration.ece <= 1);
  assert.equal(r.calibration.bins.length, 10);
  for (const bin of r.calibration.bins) {
    assert.ok('lo' in bin && 'hi' in bin && 'count' in bin);
    assert.ok('meanPred' in bin && 'observedRate' in bin);
  }
});

test('runDemo includes 95% bootstrap CIs on held-out ROC-AUC and Brier', () => {
  const r = runDemo();
  assert.ok('confidence' in r);
  assert.ok(r.confidence.auc.low <= r.confidence.auc.high);
  assert.ok(r.confidence.brier.low <= r.confidence.brier.high);
  assert.equal(r.confidence.auc.iterations, BOOTSTRAP_ITERATIONS);
  assert.equal(r.confidence.brier.iterations, BOOTSTRAP_ITERATIONS);
  assert.equal(BOOTSTRAP_ITERATIONS, 1000);
  // The point estimate should fall inside its bootstrap CI.
  assert.ok(r.metrics.auc >= r.confidence.auc.low && r.metrics.auc <= r.confidence.auc.high);
  assert.ok(r.metrics.brier >= r.confidence.brier.low && r.metrics.brier <= r.confidence.brier.high);
});

test('runDemo calibration and confidence are deterministic', () => {
  const a = runDemo();
  const b = runDemo();
  assert.equal(JSON.stringify(a.calibration), JSON.stringify(b.calibration));
  assert.equal(JSON.stringify(a.confidence), JSON.stringify(b.confidence));
});

test('runDemo carries the calibration transparency notice', () => {
  const r = runDemo();
  assert.equal(r.calibrationNotice, CALIBRATION_NOTICE);
  assert.ok(CALIBRATION_NOTICE.toLowerCase().includes('logistic'));
  assert.ok(CALIBRATION_NOTICE.toLowerCase().includes('hospital'));
});

// ---------- Full demo run ----------

test('runDemo reports the documented split sizes', () => {
  const r = runDemo();
  assert.equal(r.cohortSize, 300);
  assert.equal(r.trainSize, 210);
  assert.equal(r.testSize, 90);
  assert.equal(r.seed, ML_SEED);
});

test('held-out ROC-AUC exceeds 0.85', () => {
  const r = runDemo();
  assert.ok(r.metrics.auc > 0.85, 'auc ' + r.metrics.auc);
});

test('held-out ROC-AUC beats the majority baseline', () => {
  const r = runDemo();
  assert.ok(r.metrics.auc > r.baseline.auc);
  assert.equal(r.baseline.auc, 0.5);
});

test('held-out Brier score beats the majority baseline', () => {
  const r = runDemo();
  assert.ok(r.metrics.brier < r.baseline.brier, r.metrics.brier + ' !< ' + r.baseline.brier);
});

test('held-out precision, recall, and F1 are within [0, 1]', () => {
  const r = runDemo();
  for (const key of ['precision', 'recall', 'f1', 'accuracy']) {
    assert.ok(r.metrics[key] >= 0 && r.metrics[key] <= 1, key + '=' + r.metrics[key]);
  }
});

test('held-out F1 is consistent with precision and recall', () => {
  const r = runDemo();
  const m = r.metrics;
  const expected = (2 * m.precision * m.recall) / (m.precision + m.recall);
  assert.ok(Math.abs(m.f1 - expected) < 0.001);
});

test('runDemo is fully deterministic', () => {
  const a = runDemo();
  const b = runDemo();
  assert.equal(JSON.stringify(a.metrics), JSON.stringify(b.metrics));
  assert.equal(JSON.stringify(a.model.weights), JSON.stringify(b.model.weights));
  assert.equal(JSON.stringify(a.baseline), JSON.stringify(b.baseline));
});

test('zero target leakage: flipping held-out labels in the full cohort leaves the pipeline model bit-identical', () => {
  const cohort = generateCohort();
  const { testIdx } = splitCohort(cohort);
  const testSet = new Set(testIdx);
  const baseline = runDemo();

  // Mutate every held-out row label in a copy of the FULL cohort, then run
  // the actual split+train pipeline on the mutated cohort.
  const mutated = cohort.map((row, i) =>
    testSet.has(i) ? { ...row, label: row.label === 1 ? 0 : 1 } : row
  );
  const { train: mutatedTrain } = splitCohort(mutated);
  const mutatedModel = trainLogisticRegression(mutatedTrain);

  assert.deepEqual(mutatedModel.weights, baseline.model.weights);
  assert.equal(mutatedModel.bias, baseline.model.bias);
  assert.deepEqual(mutatedModel.means, baseline.model.means);
  assert.deepEqual(mutatedModel.stds, baseline.model.stds);
});

test('zero target leakage: model means equal train-only column means, not full-cohort means', () => {
  const cohort = generateCohort();
  const { train } = splitCohort(cohort);
  const model = trainLogisticRegression(train);
  let differsSomewhere = false;
  for (let j = 0; j < 6; j++) {
    const trainMean = train.reduce((a, r) => a + r.features[j], 0) / train.length;
    const fullMean = cohort.reduce((a, r) => a + r.features[j], 0) / cohort.length;
    assert.ok(Math.abs(model.means[j] - trainMean) < 1e-12);
    if (Math.abs(trainMean - fullMean) > 1e-9) {
      differsSomewhere = true;
    }
  }
  assert.ok(differsSomewhere, 'train and full means should differ for at least one feature');
});

test('zero target leakage: corrupting held-out features in the full cohort leaves columnStats bit-identical', () => {
  const cohort = generateCohort();
  const { testIdx } = splitCohort(cohort);
  const testSet = new Set(testIdx);
  const baseline = runDemo();

  // Corrupt every held-out row feature vector in a copy of the FULL cohort,
  // then run the actual split+train pipeline on the mutated cohort.
  const mutated = cohort.map((row, i) =>
    testSet.has(i) ? { ...row, features: row.features.map(() => 999) } : row
  );
  const { train: mutatedTrain } = splitCohort(mutated);
  const mutatedModel = trainLogisticRegression(mutatedTrain);

  assert.deepEqual(mutatedModel.means, baseline.model.means);
  assert.deepEqual(mutatedModel.stds, baseline.model.stds);
  assert.deepEqual(mutatedModel.weights, baseline.model.weights);
  assert.equal(mutatedModel.bias, baseline.model.bias);
});

test('demo notice labels the model as a synthetic educational demonstration', () => {
  const r = runDemo();
  assert.equal(r.notice, MODEL_NOTICE);
  assert.ok(MODEL_NOTICE.toLowerCase().includes('synthetic'));
  assert.ok(MODEL_NOTICE.toLowerCase().includes('not'));
});

test('demo metrics include all required keys', () => {
  const r = runDemo();
  for (const key of ['auc', 'brier', 'precision', 'recall', 'f1', 'accuracy']) {
    assert.ok(key in r.metrics, 'missing metric ' + key);
    assert.ok(key in r.baseline, 'missing baseline ' + key);
  }
});

test('model weights have the expected sign pattern from the ground truth', () => {
  const r = runDemo();
  const w = r.model.weights;
  assert.ok(w[0] > 0, 'fever weight should be positive');
  assert.ok(w[1] > 0, 'nadir proximity weight should be positive');
  assert.ok(w[2] > 0, 'wind severity weight should be positive');
  assert.ok(w[3] > 0, 'crowd weight should be positive');
  assert.ok(w[4] < 0, 'mask protection weight should be negative');
  assert.ok(w[5] > 0, 'ancLow weight should be positive');
});

// ---------- Display safety and honest baselines ----------

test('formatProbability never displays 100 percent', () => {
  assert.equal(formatProbability(0.9999), 'over 99 percent');
  assert.equal(formatProbability(0.996), 'over 99 percent');
  assert.equal(formatProbability(1), 'over 99 percent');
  assert.equal(formatProbability(0.94), '94 percent');
  assert.equal(formatProbability(0.5), '50 percent');
  assert.equal(formatProbability(NaN), 'not available');
});

test('scenarioRiskText hides the numeric score when red flags are active', () => {
  const r = scenarioRiskText({ probability: 0.42, urgent: true, tempAssessed: true });
  assert.equal(r.hidden, true);
  assert.equal(r.text, ML_HIDDEN_NOTICE);
});

test('scenarioRiskText hides the numeric score when temperature is not assessed', () => {
  const r = scenarioRiskText({ probability: 0.42, urgent: false, tempAssessed: false });
  assert.equal(r.hidden, true);
  assert.equal(r.text, ML_TEMP_MISSING_NOTICE);
});

test('scenarioRiskText shows a capped percentage otherwise', () => {
  const r = scenarioRiskText({ probability: 0.997, urgent: false, tempAssessed: true });
  assert.equal(r.hidden, false);
  assert.equal(r.text, 'over 99 percent');
  const low = scenarioRiskText({ probability: 0.054, urgent: false, tempAssessed: true });
  assert.equal(low.text, '5 percent');
});

test('the ignored-flags notice names every red flag the model cannot see', () => {
  for (const word of ['breathing', 'confusion', 'vomiting', 'chest pain', 'bleeding']) {
    assert.ok(ML_IGNORED_NOTICE.includes(word), 'missing ' + word);
  }
});

test('the pipeline notice states the model tests the pipeline, not clinical value', () => {
  assert.ok(PIPELINE_NOTICE.includes('same form as the label generator'));
  assert.ok(PIPELINE_NOTICE.includes('tests the pipeline, not clinical value'));
});

test('the training limits notice discloses ANC-vs-cycle-day and temperature range', () => {
  assert.ok(TRAINING_LIMITS_NOTICE.includes('ANC'));
  assert.ok(TRAINING_LIMITS_NOTICE.includes('cycle day'));
  assert.ok(TRAINING_LIMITS_NOTICE.includes('97.8 to 100.8 F'));
});

test('runDemo reports temperature-only and generator-ceiling baselines', () => {
  const r = runDemo();
  assert.ok(r.baselines && r.baselines.temperatureOnly && r.baselines.generatorCeiling);
  assert.ok(r.baselines.temperatureOnly.auc > 0.5);
  assert.ok(r.baselines.temperatureOnly.auc < r.metrics.auc, 'full model should beat temperature only');
  assert.ok(r.baselines.generatorCeiling.auc >= r.metrics.auc, 'ceiling should bound the model');
  assert.ok(r.baselines.generatorCeiling.auc <= 1);
});

test('runDemo baselines are deterministic', () => {
  const a = runDemo();
  const b = runDemo();
  assert.deepEqual(a.baselines, b.baselines);
});

test('runDemo carries the pipeline and training-limits notices', () => {
  const r = runDemo();
  assert.equal(r.pipelineNotice, PIPELINE_NOTICE);
  assert.equal(r.trainingLimitsNotice, TRAINING_LIMITS_NOTICE);
});
