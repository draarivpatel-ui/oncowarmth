import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, nextFloat, nextInt, pick, shuffle } from '../src/engine/prng.js';

// Reference values captured from the mulberry32 reference implementation.
const REFERENCE = {
  42: [0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693, 0.17481389874592423],
  0: [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197, 0.1462021479383111, 0.46732782293111086],
  123456789: [0.2577907438389957, 0.9707721115555614, 0.7853280142880976, 0.20616457983851433, 0.30307188746519387]
};

for (const seed of Object.keys(REFERENCE)) {
  test('mulberry32 seed ' + seed + ' matches reference sequence', () => {
    const rng = mulberry32(Number(seed));
    const expected = REFERENCE[seed];
    for (let i = 0; i < expected.length; i++) {
      assert.equal(rng(), expected[i]);
    }
  });
}

test('mulberry32 same seed produces identical sequences', () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  for (let i = 0; i < 50; i++) {
    assert.equal(a(), b());
  }
});

test('mulberry32 different seeds produce different sequences', () => {
  const a = mulberry32(1);
  const b = mulberry32(2);
  const seqA = [a(), a(), a()];
  const seqB = [b(), b(), b()];
  assert.notDeepEqual(seqA, seqB);
});

for (const seed of [1, 99, 123456, 987654321]) {
  test('mulberry32 seed ' + seed + ' stays within [0, 1) over 200 draws', () => {
    const rng = mulberry32(seed);
    for (let i = 0; i < 200; i++) {
      const v = rng();
      assert.ok(v >= 0 && v < 1, 'value out of range: ' + v);
    }
  });
}

test('nextFloat respects min and max bounds', () => {
  const rng = mulberry32(5);
  for (let i = 0; i < 100; i++) {
    const v = nextFloat(rng, 10, 20);
    assert.ok(v >= 10 && v <= 20);
  }
});

test('nextFloat hits exact bounds when rng returns 0', () => {
  const zeroRng = () => 0;
  assert.equal(nextFloat(zeroRng, 3, 9), 3);
});

for (const [min, max] of [[1, 6], [0, 1], [-5, 5], [10, 10]]) {
  test('nextInt stays in [' + min + ', ' + max + '] over 200 draws', () => {
    const rng = mulberry32(11);
    for (let i = 0; i < 200; i++) {
      const v = nextInt(rng, min, max);
      assert.ok(Number.isInteger(v));
      assert.ok(v >= min && v <= max);
    }
  });
}

test('nextInt with equal bounds always returns that bound', () => {
  const rng = mulberry32(3);
  for (let i = 0; i < 20; i++) {
    assert.equal(nextInt(rng, 4, 4), 4);
  }
});

test('pick returns an element of the array', () => {
  const rng = mulberry32(13);
  const items = ['a', 'b', 'c', 'd'];
  for (let i = 0; i < 50; i++) {
    assert.ok(items.includes(pick(rng, items)));
  }
});

test('pick is deterministic for a fixed seed', () => {
  const a = pick(mulberry32(17), ['x', 'y', 'z']);
  const b = pick(mulberry32(17), ['x', 'y', 'z']);
  assert.equal(a, b);
});

test('shuffle preserves all elements', () => {
  const rng = mulberry32(19);
  const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const result = shuffle(rng, items);
  assert.deepEqual(result.slice().sort((a, b) => a - b), items);
});

test('shuffle does not mutate the input array', () => {
  const rng = mulberry32(23);
  const items = [1, 2, 3, 4, 5];
  shuffle(rng, items);
  assert.deepEqual(items, [1, 2, 3, 4, 5]);
});

test('shuffle is deterministic for a fixed seed', () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(shuffle(mulberry32(29), items), shuffle(mulberry32(29), items));
});

test('shuffle of a single element is identity', () => {
  assert.deepEqual(shuffle(mulberry32(31), [42]), [42]);
});

test('shuffle of an empty array is empty', () => {
  assert.deepEqual(shuffle(mulberry32(37), []), []);
});
