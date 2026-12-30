import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  round1,
  fahrenheitToCelsius,
  celsiusToFahrenheit,
  mphToKmh,
  nwsWindChillF,
  windChillF,
  windChillC,
  acuteSensitivity,
  baselineSensitivity,
  coldSensitivity,
  sensitivityComponents,
  REGIMENS,
  normalizeRegimen,
  regimenLabel,
  GENERAL_COLD_COMFORT,
  OXALIPLATIN_ACUTE_MAX_DAY,
  MODERATE_FLOOR,
  CONTACT_FACTORS,
  contactShockRisk,
  severityBand,
  computeThermalRisk,
  protectionActions,
  diurnalTempF,
  build24HourCurve,
  BOUNDARY_SHORT
} from '../src/engine/thermal-risk.js';

// Independent reimplementation of the NWS formula for cross-checking.
function referenceWindChillF(t, v) {
  const p = Math.pow(v, 0.16);
  return 35.74 + 0.6215 * t - 35.75 * p + 0.4275 * t * p;
}

// ---------- Unit conversion ----------

test('fahrenheitToCelsius known values', () => {
  assert.equal(fahrenheitToCelsius(32), 0);
  assert.equal(fahrenheitToCelsius(212), 100);
  assert.equal(fahrenheitToCelsius(-40), -40);
  assert.ok(Math.abs(fahrenheitToCelsius(98.6) - 37) < 1e-9);
});

test('celsiusToFahrenheit known values', () => {
  assert.equal(celsiusToFahrenheit(0), 32);
  assert.equal(celsiusToFahrenheit(100), 212);
  assert.equal(celsiusToFahrenheit(-40), -40);
  assert.ok(Math.abs(celsiusToFahrenheit(38) - 100.4) < 1e-9);
});

for (const f of [-40, -10, 0, 32, 50, 68, 98.6, 212]) {
  test('F to C to F round trip for ' + f + ' F', () => {
    assert.ok(Math.abs(celsiusToFahrenheit(fahrenheitToCelsius(f)) - f) < 1e-9);
  });
}

test('mphToKmh conversion', () => {
  assert.ok(Math.abs(mphToKmh(1) - 1.609344) < 1e-12);
  assert.ok(Math.abs(mphToKmh(60) - 96.56064) < 1e-9);
});

test('clamp bounds values', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(50, 0, 10), 10);
});

test('round1 rounds to one decimal', () => {
  assert.equal(round1(1.24), 1.2);
  assert.equal(round1(1.25), 1.3);
  assert.equal(round1(-2.26), -2.3);
});

// ---------- NWS wind chill formula ----------

const GRID_TEMPS = [50, 40, 30, 20, 10, 0, -10, -20];
const GRID_WINDS = [3, 5, 10, 15, 20, 25, 30, 40];

for (const t of GRID_TEMPS) {
  for (const v of GRID_WINDS) {
    test('nwsWindChillF matches reference formula at ' + t + ' F, ' + v + ' mph', () => {
      assert.ok(Math.abs(nwsWindChillF(t, v) - referenceWindChillF(t, v)) < 1e-9);
    });
  }
}

test('NWS chart value: 30 F at 15 mph is about 19 F', () => {
  assert.ok(Math.abs(nwsWindChillF(30, 15) - 19) < 1);
});

test('NWS chart value: 20 F at 20 mph is about 4 F', () => {
  assert.ok(Math.abs(nwsWindChillF(20, 20) - 4) < 1.5);
});

test('NWS chart value: 0 F at 25 mph is about -24 F', () => {
  assert.ok(Math.abs(nwsWindChillF(0, 25) - -24) < 1.5);
});

test('wind chill at or below air temperature inside the NWS domain', () => {
  for (const t of GRID_TEMPS) {
    for (const v of GRID_WINDS) {
      assert.ok(nwsWindChillF(t, v) <= t + 1e-9, 'wc ' + nwsWindChillF(t, v) + ' > t ' + t);
    }
  }
});

// ---------- Continuous transition outside the domain ----------

for (const t of GRID_TEMPS) {
  for (const v of GRID_WINDS) {
    test('windChillF equals raw NWS inside domain at ' + t + ' F, ' + v + ' mph', () => {
      assert.ok(Math.abs(windChillF(t, v) - nwsWindChillF(t, v)) < 1e-9);
    });
  }
}

test('windChillF returns air temperature for calm wind', () => {
  assert.equal(windChillF(30, 0), 30);
  assert.equal(windChillF(30, 0.5), 30);
  assert.equal(windChillF(30, 1), 30);
});

test('windChillF returns air temperature for warm weather', () => {
  assert.equal(windChillF(70, 20), 70);
  assert.equal(windChillF(55, 20), 55);
  assert.equal(windChillF(60, 5), 60);
});

test('windChillF is continuous across the 50 F boundary', () => {
  const below = windChillF(50, 15);
  const above = windChillF(50.0001, 15);
  assert.ok(Math.abs(below - above) < 0.01);
});

test('windChillF is continuous across the 3 mph boundary', () => {
  const below = windChillF(30, 2.9999);
  const above = windChillF(30, 3.0001);
  assert.ok(Math.abs(below - above) < 0.01);
});

test('windChillF is continuous across the 55 F boundary', () => {
  const below = windChillF(54.9999, 15);
  const above = windChillF(55.0001, 15);
  assert.ok(Math.abs(below - above) < 0.01);
});

test('windChillF never exceeds air temperature', () => {
  for (const t of [-20, 0, 20, 35, 50, 65, 80]) {
    for (const v of [0, 2, 3, 10, 25, 50]) {
      assert.ok(windChillF(t, v) <= t + 1e-9);
    }
  }
});

test('windChillC converts the F result', () => {
  assert.ok(Math.abs(windChillC(30, 15) - fahrenheitToCelsius(windChillF(30, 15))) < 1e-9);
});

// ---------- Monotonicity of wind chill ----------

for (const v of GRID_WINDS) {
  test('wind chill decreases as temperature drops at ' + v + ' mph', () => {
    const temps = [50, 40, 30, 20, 10, 0, -10, -20];
    for (let i = 1; i < temps.length; i++) {
      assert.ok(
        windChillF(temps[i], v) < windChillF(temps[i - 1], v),
        'expected strict decrease at ' + temps[i] + ' F'
      );
    }
  });
}

for (const t of [50, 30, 10, 0, -10]) {
  test('wind chill decreases as wind rises at ' + t + ' F', () => {
    const winds = [3, 5, 10, 15, 20, 25, 30, 40];
    for (let i = 1; i < winds.length; i++) {
      assert.ok(
        windChillF(t, winds[i]) < windChillF(t, winds[i - 1]),
        'expected strict decrease at ' + winds[i] + ' mph'
      );
    }
  });
}

// ---------- Sensitivity curves ----------

test('acute sensitivity peaks on day 3', () => {
  let maxDay = 1;
  let maxVal = -1;
  for (let d = 1; d <= 14; d++) {
    const v = acuteSensitivity(d);
    if (v > maxVal) {
      maxVal = v;
      maxDay = d;
    }
  }
  assert.equal(maxDay, 3);
  assert.ok(Math.abs(maxVal - 1) < 1e-12);
});

for (const d of [1, 2, 3, 4, 5]) {
  test('acute sensitivity on day ' + d + ' exceeds day 10 value (peak window days 1-5)', () => {
    assert.ok(acuteSensitivity(d) > acuteSensitivity(10));
  });
}

test('acute sensitivity tapers monotonically from day 5 to day 14', () => {
  for (let d = 5; d < 14; d++) {
    assert.ok(acuteSensitivity(d + 1) < acuteSensitivity(d));
  }
});

test('acute sensitivity is near zero by day 14', () => {
  assert.ok(acuteSensitivity(14) < 0.001);
});

test('acute sensitivity is symmetric around day 3', () => {
  assert.ok(Math.abs(acuteSensitivity(1) - acuteSensitivity(5)) < 1e-12);
  assert.ok(Math.abs(acuteSensitivity(2) - acuteSensitivity(4)) < 1e-12);
});

test('baseline sensitivity is zero for cycle 1', () => {
  assert.equal(baselineSensitivity(1), 0);
});

for (let c = 2; c <= 5; c++) {
  test('baseline sensitivity increases at cycle ' + c, () => {
    assert.ok(baselineSensitivity(c) > baselineSensitivity(c - 1));
  });
}

for (let c = 6; c <= 8; c++) {
  test('baseline sensitivity stays capped at cycle ' + c, () => {
    assert.equal(baselineSensitivity(c), 0.6);
    assert.ok(baselineSensitivity(c) >= baselineSensitivity(c - 1));
  });
}

test('baseline sensitivity caps at 0.6', () => {
  assert.equal(baselineSensitivity(100), 0.6);
  assert.equal(baselineSensitivity(5), 0.6);
});

for (let d = 1; d <= 14; d += 1) {
  for (const c of [1, 4, 8]) {
    test('coldSensitivity within [0,1] at day ' + d + ' cycle ' + c, () => {
      const v = coldSensitivity(d, c);
      assert.ok(v >= 0 && v <= 1);
    });
  }
}

test('coldSensitivity increases with cycle count on the same day', () => {
  for (let d = 1; d <= 14; d++) {
    assert.ok(coldSensitivity(d, 6) >= coldSensitivity(d, 1));
  }
});

test('coldSensitivity on day 3 exceeds day 14 for the same cycle count', () => {
  assert.ok(coldSensitivity(3, 4) > coldSensitivity(14, 4));
});

// ---------- Contact shock ----------

test('contactShockRisk is zero with no contacts', () => {
  const r = contactShockRisk({});
  assert.equal(r.score, 0);
  assert.deepEqual(r.active, []);
});

test('contactShockRisk sums to 1 with all contacts active', () => {
  const r = contactShockRisk({ icedDrink: true, refrigeratedItem: true, bareMetal: true });
  assert.ok(Math.abs(r.score - 1) < 1e-12);
  assert.equal(r.active.length, 3);
});

for (const key of Object.keys(CONTACT_FACTORS)) {
  test('contact factor ' + key + ' contributes its weight', () => {
    const contacts = {};
    contacts[key] = true;
    const r = contactShockRisk(contacts);
    assert.ok(Math.abs(r.score - CONTACT_FACTORS[key].weight) < 1e-12);
    assert.deepEqual(r.active, [key]);
  });
}

test('contact factor weights sum to 1', () => {
  const sum = Object.values(CONTACT_FACTORS).reduce((a, f) => a + f.weight, 0);
  assert.ok(Math.abs(sum - 1) < 1e-12);
});

test('contactShockRisk ignores null contacts', () => {
  assert.equal(contactShockRisk(null).score, 0);
});

test('contactShockRisk ignores unknown keys', () => {
  const r = contactShockRisk({ unknownThing: true });
  assert.equal(r.score, 0);
  assert.deepEqual(r.active, []);
});

// ---------- Severity bands ----------

test('severityBand boundaries', () => {
  assert.equal(severityBand(0), 'Low');
  assert.equal(severityBand(24.9), 'Low');
  assert.equal(severityBand(25), 'Moderate');
  assert.equal(severityBand(49.9), 'Moderate');
  assert.equal(severityBand(50), 'Elevated');
  assert.equal(severityBand(74.9), 'Elevated');
  assert.equal(severityBand(75), 'High');
  assert.equal(severityBand(100), 'High');
});

test('severityBand clamps out-of-range scores', () => {
  assert.equal(severityBand(-10), 'Low');
  assert.equal(severityBand(500), 'High');
});

// ---------- Risk index ----------

const BASE_INPUT = {
  tempF: 30,
  windMph: 10,
  cycleDay: 3,
  cycleCount: 2,
  exposureMinutes: 30,
  contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: false }
};

function withInput(overrides) {
  return Object.assign({}, BASE_INPUT, overrides, {
    contacts: Object.assign({}, BASE_INPUT.contacts, overrides.contacts || {})
  });
}

test('computeThermalRisk returns all expected fields', () => {
  const r = computeThermalRisk(BASE_INPUT);
  for (const key of ['score', 'band', 'windChillF', 'windChillC', 'tempC', 'components', 'actions', 'sensitivity', 'contact', 'input']) {
    assert.ok(key in r, 'missing key ' + key);
  }
});

const RISK_GRID = [];
for (const t of [-10, 10, 28, 40, 55, 70]) {
  for (const v of [0, 5, 15, 30]) {
    for (const d of [1, 3, 10, 14]) {
      for (const c of [1, 4, 8]) {
        RISK_GRID.push({ tempF: t, windMph: v, cycleDay: d, cycleCount: c });
      }
    }
  }
}

for (const combo of RISK_GRID) {
  test(
    'risk score within [0,100] at temp ' + combo.tempF + ' wind ' + combo.windMph +
      ' day ' + combo.cycleDay + ' cycle ' + combo.cycleCount,
    () => {
      const r = computeThermalRisk(withInput(combo));
      assert.ok(r.score >= 0 && r.score <= 100, 'score ' + r.score);
      assert.ok(['Low', 'Moderate', 'Elevated', 'High'].includes(r.band));
    }
  );
}

test('component points sum to the total score', () => {
  for (const combo of RISK_GRID.slice(0, 40)) {
    const r = computeThermalRisk(withInput(combo));
    const c = r.components;
    const sum = c.windChill.points + c.sensitivity.points + c.contact.points + c.airway.points;
    assert.ok(Math.abs(sum - r.score) < 0.25, 'sum ' + sum + ' vs score ' + r.score);
  }
});

test('component maxima sum to 100', () => {
  const r = computeThermalRisk(BASE_INPUT);
  const c = r.components;
  assert.equal(c.windChill.max + c.sensitivity.max + c.contact.max + c.airway.max, 100);
});

// Monotonicity in air temperature is tested on cycle day 10, outside the
// oxaliplatin days 1-5 Moderate floor, so the raw index is what moves.
for (const t of [50, 40, 30, 20, 10, 0]) {
  test('risk increases as temperature drops from ' + (t + 10) + ' to ' + t + ' F', () => {
    const warmer = computeThermalRisk(withInput({ tempF: t + 10, cycleDay: 10 }));
    const colder = computeThermalRisk(withInput({ tempF: t, cycleDay: 10 }));
    assert.ok(colder.score > warmer.score, colder.score + ' !> ' + warmer.score);
  });
}

for (const v of [5, 10, 15, 20, 30]) {
  test('risk increases as wind rises to ' + v + ' mph', () => {
    const calmer = computeThermalRisk(withInput({ windMph: Math.max(v - 5, 0) }));
    const windier = computeThermalRisk(withInput({ windMph: v }));
    assert.ok(windier.score >= calmer.score);
  });
}

for (const c of [2, 3, 4, 6, 8]) {
  test('risk increases with cycle count at cycle ' + c, () => {
    const fewer = computeThermalRisk(withInput({ cycleCount: c - 1 }));
    const more = computeThermalRisk(withInput({ cycleCount: c }));
    assert.ok(more.score >= fewer.score);
  });
}

test('risk on day 3 exceeds risk on day 14 for identical conditions', () => {
  const peak = computeThermalRisk(withInput({ cycleDay: 3 }));
  const late = computeThermalRisk(withInput({ cycleDay: 14 }));
  assert.ok(peak.score > late.score);
});

test('each active contact increases the risk score', () => {
  const base = computeThermalRisk(withInput({}));
  for (const key of ['icedDrink', 'refrigeratedItem', 'bareMetal', 'coldAirInhalation']) {
    const contacts = {};
    contacts[key] = true;
    const r = computeThermalRisk(withInput({ contacts }));
    assert.ok(r.score > base.score, key + ' did not increase score');
  }
});

test('all contacts active produces a higher score than none', () => {
  const none = computeThermalRisk(withInput({}));
  const all = computeThermalRisk(
    withInput({ contacts: { icedDrink: true, refrigeratedItem: true, bareMetal: true, coldAirInhalation: true } })
  );
  assert.ok(all.score > none.score);
});

test('extreme cold high cycle produces High band', () => {
  const r = computeThermalRisk(
    withInput({
      tempF: -15,
      windMph: 35,
      cycleDay: 3,
      cycleCount: 8,
      contacts: { icedDrink: true, refrigeratedItem: true, bareMetal: true, coldAirInhalation: true }
    })
  );
  assert.equal(r.band, 'High');
  assert.ok(r.score >= 75);
});

test('mild warm low cycle produces Low band', () => {
  const r = computeThermalRisk(
    withInput({ tempF: 55, windMph: 2, cycleDay: 14, cycleCount: 1, exposureMinutes: 5 })
  );
  assert.equal(r.band, 'Low');
  assert.ok(r.score < 25);
});

test('wind chill fields are consistent with the wind chill function', () => {
  const r = computeThermalRisk(withInput({ tempF: 28, windMph: 15 }));
  assert.ok(Math.abs(r.windChillF - Math.round(windChillF(28, 15) * 10) / 10) < 1e-9);
  assert.ok(Math.abs(r.windChillC - Math.round(fahrenheitToCelsius(windChillF(28, 15)) * 10) / 10) < 1e-9);
});

test('computeThermalRisk is deterministic', () => {
  const a = computeThermalRisk(withInput({ tempF: 31.5, windMph: 12.5 }));
  const b = computeThermalRisk(withInput({ tempF: 31.5, windMph: 12.5 }));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('computeThermalRisk handles missing optional fields with defaults', () => {
  const r = computeThermalRisk({});
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.equal(r.input.cycleDay, 1);
  assert.equal(r.input.cycleCount, 1);
});

test('computeThermalRisk clamps negative wind to zero', () => {
  const r = computeThermalRisk(withInput({ windMph: -5 }));
  assert.equal(r.input.windMph, 0);
});

// ---------- Protection actions ----------

test('protectionActions always returns at least one action', () => {
  for (const combo of RISK_GRID.slice(0, 30)) {
    const r = computeThermalRisk(withInput(combo));
    assert.ok(r.actions.length >= 1);
  }
});

test('every action list ends with the educational boundary', () => {
  const r = computeThermalRisk(withInput({ tempF: 20, windMph: 20 }));
  assert.equal(r.actions[r.actions.length - 1], BOUNDARY_SHORT);
});

test('cold conditions recommend insulated gloves', () => {
  const r = computeThermalRisk(withInput({ tempF: 10, windMph: 20 }));
  assert.ok(r.actions.some((a) => a.toLowerCase().includes('insulated gloves')));
});

test('high sensitivity recommends a scarf buffer', () => {
  const r = computeThermalRisk(withInput({ cycleDay: 3, cycleCount: 6, tempF: 35, windMph: 5 }));
  assert.ok(r.actions.some((a) => a.toLowerCase().includes('scarf')));
});

test('iced drink contact recommends a beverage swap', () => {
  const r = computeThermalRisk(withInput({ contacts: { icedDrink: true } }));
  assert.ok(r.actions.some((a) => a.toLowerCase().includes('beverage')));
});

test('bare metal contact recommends a cloth barrier', () => {
  const r = computeThermalRisk(withInput({ contacts: { bareMetal: true } }));
  assert.ok(r.actions.some((a) => a.toLowerCase().includes('cloth barrier')));
});

test('refrigerated item contact recommends insulated gloves in cold aisles', () => {
  const r = computeThermalRisk(withInput({ contacts: { refrigeratedItem: true } }));
  assert.ok(r.actions.some((a) => a.toLowerCase().includes('cold aisles')));
});

test('long exposure in deep cold recommends pre-warming the car', () => {
  const r = computeThermalRisk(withInput({ tempF: 5, windMph: 20, exposureMinutes: 60 }));
  assert.ok(r.actions.some((a) => a.toLowerCase().includes('pre-warm the car')));
});

test('mild conditions fall back to general guidance plus boundary', () => {
  const r = computeThermalRisk(withInput({ tempF: 60, windMph: 1, cycleDay: 14, cycleCount: 1 }));
  assert.equal(r.actions.length, 2);
  assert.ok(r.actions[0].toLowerCase().includes('usual winter warmth'));
});

test('protectionActions is deterministic', () => {
  const a = protectionActions(computeThermalRisk(withInput({ tempF: 22 })));
  const b = protectionActions(computeThermalRisk(withInput({ tempF: 22 })));
  assert.deepEqual(a, b);
});

// ---------- 24-hour curve ----------

test('diurnalTempF is coldest around 5 AM and warmest around 5 PM', () => {
  let minHour = 0;
  let maxHour = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let h = 0; h < 24; h++) {
    const v = diurnalTempF(30, h);
    if (v < minVal) {
      minVal = v;
      minHour = h;
    }
    if (v > maxVal) {
      maxVal = v;
      maxHour = h;
    }
  }
  assert.equal(minHour, 5);
  assert.equal(maxHour, 17);
});

test('diurnalTempF stays within 8 F of the base temperature', () => {
  for (let h = 0; h < 24; h++) {
    const v = diurnalTempF(30, h);
    assert.ok(v >= 22 - 1e-9 && v <= 38 + 1e-9);
  }
});

test('build24HourCurve returns 24 hourly entries', () => {
  const curve = build24HourCurve(BASE_INPUT);
  assert.equal(curve.length, 24);
  for (let h = 0; h < 24; h++) {
    assert.equal(curve[h].hour, h);
  }
});

test('build24HourCurve entries carry temp, wind chill, risk, and band', () => {
  const curve = build24HourCurve(BASE_INPUT);
  for (const entry of curve) {
    assert.ok(Number.isFinite(entry.tempF));
    assert.ok(Number.isFinite(entry.windChillF));
    assert.ok(entry.riskScore >= 0 && entry.riskScore <= 100);
    assert.ok(['Low', 'Moderate', 'Elevated', 'High'].includes(entry.band));
  }
});

test('build24HourCurve risk varies across the day', () => {
  const curve = build24HourCurve(BASE_INPUT);
  const scores = curve.map((h) => h.riskScore);
  assert.ok(Math.max.apply(null, scores) > Math.min.apply(null, scores));
});

test('build24HourCurve is deterministic', () => {
  const a = build24HourCurve(withInput({ tempF: 33, windMph: 9 }));
  const b = build24HourCurve(withInput({ tempF: 33, windMph: 9 }));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('build24HourCurve overnight hours are riskier than afternoon hours in winter', () => {
  const curve = build24HourCurve(withInput({ tempF: 30, windMph: 12 }));
  const overnight = Math.max(curve[4].riskScore, curve[5].riskScore, curve[6].riskScore);
  const afternoon = Math.max(curve[15].riskScore, curve[16].riskScore, curve[17].riskScore);
  assert.ok(overnight > afternoon);
});

// ---------- Regimen gating ----------

test('three regimens are offered with stable ids and labels', () => {
  assert.deepEqual(REGIMENS.map((r) => r.id), ['oxaliplatin', 'taxane', 'other']);
  assert.equal(regimenLabel('oxaliplatin'), 'Oxaliplatin / FOLFOX');
  assert.equal(regimenLabel('taxane'), 'Taxane / Paclitaxel');
  assert.equal(regimenLabel('other'), 'Other / General Chemo like R-CHOP');
});

test('normalizeRegimen falls back to oxaliplatin for unknown ids', () => {
  assert.equal(normalizeRegimen('dragon'), 'oxaliplatin');
  assert.equal(normalizeRegimen(undefined), 'oxaliplatin');
  assert.equal(normalizeRegimen('taxane'), 'taxane');
});

test('the day-3 acute curve applies only to oxaliplatin', () => {
  const ox = sensitivityComponents(3, 1, 'oxaliplatin');
  const tax = sensitivityComponents(3, 1, 'taxane');
  const other = sensitivityComponents(3, 1, 'other');
  assert.ok(ox.acute > 0.99, 'oxaliplatin acute peaks on day 3');
  assert.equal(tax.acute, 0);
  assert.equal(other.acute, 0);
});

test('taxanes carry cumulative baseline only', () => {
  const c1 = sensitivityComponents(3, 1, 'taxane');
  const c8 = sensitivityComponents(3, 8, 'taxane');
  assert.equal(c1.baseline, 0);
  assert.equal(c8.baseline, 0.6);
  assert.ok(coldSensitivity(3, 8, 'taxane') > coldSensitivity(3, 1, 'taxane'));
});

test('other regimens carry the flat general cold-comfort value', () => {
  const c = sensitivityComponents(3, 5, 'other');
  assert.equal(c.acute, 0);
  assert.equal(c.baseline, GENERAL_COLD_COMFORT);
  assert.ok(Math.abs(coldSensitivity(3, 5, 'other') - GENERAL_COLD_COMFORT / 1.6) < 1e-12);
});

test('oxaliplatin day-3 sensitivity exceeds taxane and other on cycle 1', () => {
  const ox = coldSensitivity(3, 1, 'oxaliplatin');
  assert.ok(ox > coldSensitivity(3, 1, 'taxane'));
  assert.ok(ox > coldSensitivity(3, 1, 'other'));
});

test('coldSensitivity defaults to the oxaliplatin curve', () => {
  assert.equal(coldSensitivity(3, 4), coldSensitivity(3, 4, 'oxaliplatin'));
});

// ---------- Oxaliplatin days 1-5 Moderate floor ----------

const WARM_CALM = {
  tempF: 70,
  windMph: 0,
  cycleDay: 3,
  cycleCount: 1,
  exposureMinutes: 10,
  contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: false }
};

test('oxaliplatin days 1 to 5 enforce at least a Moderate floor in mild weather', () => {
  for (const day of [1, 2, 3, 4, 5]) {
    const r = computeThermalRisk({ ...WARM_CALM, cycleDay: day, regimen: 'oxaliplatin' });
    assert.equal(r.floor.applied, true, 'day ' + day);
    assert.ok(r.score >= MODERATE_FLOOR, 'day ' + day + ' score ' + r.score);
    assert.ok(r.band === 'Moderate' || r.band === 'Elevated' || r.band === 'High', 'day ' + day);
  }
});

test('the floor does not apply from day 6 onward', () => {
  const r = computeThermalRisk({ ...WARM_CALM, cycleDay: 6, regimen: 'oxaliplatin' });
  assert.equal(r.floor.applied, false);
  assert.ok(r.score < MODERATE_FLOOR);
  assert.equal(r.band, 'Low');
});

test('the floor does not apply to taxane or other regimens', () => {
  for (const regimen of ['taxane', 'other']) {
    const r = computeThermalRisk({ ...WARM_CALM, cycleDay: 3, regimen });
    assert.equal(r.floor.applied, false, regimen);
    assert.ok(r.score < MODERATE_FLOOR, regimen + ' score ' + r.score);
  }
});

test('the floor never lowers an already-high score', () => {
  const r = computeThermalRisk({
    ...WARM_CALM,
    tempF: -15,
    windMph: 35,
    cycleDay: 3,
    cycleCount: 8,
    regimen: 'oxaliplatin',
    contacts: { icedDrink: true, refrigeratedItem: true, bareMetal: true, coldAirInhalation: true }
  });
  assert.equal(r.floor.applied, false);
  assert.ok(r.score >= 75);
});

test('the floor reason names the oxaliplatin acute window', () => {
  const r = computeThermalRisk({ ...WARM_CALM, regimen: 'oxaliplatin' });
  assert.ok(r.floor.reason.includes('Oxaliplatin'));
  assert.ok(r.floor.reason.includes('days 1 to 5'));
  assert.equal(OXALIPLATIN_ACUTE_MAX_DAY, 5);
  assert.equal(MODERATE_FLOOR, 25);
});

// ---------- Always-on oxaliplatin guidance ----------

test('oxaliplatin days 1 to 5 always show cold-drink, cold-food, and bare-metal guidance', () => {
  const r = computeThermalRisk({ ...WARM_CALM, regimen: 'oxaliplatin' });
  const text = r.actions.join(' ').toLowerCase();
  assert.ok(text.includes('cold drinks'), 'cold-drink guidance missing');
  assert.ok(text.includes('perishable food'), 'cold-food guidance missing');
  assert.ok(text.includes('bare metal'), 'bare-metal guidance missing');
});

test('the always-on guidance appears even when every contact box is unticked', () => {
  const r = computeThermalRisk({ ...WARM_CALM, regimen: 'oxaliplatin' });
  assert.equal(r.input.contacts.icedDrink, false);
  assert.equal(r.input.contacts.bareMetal, false);
  assert.ok(r.actions.length >= 4, 'expected always-on guidance plus boundary');
});

test('the always-on guidance stops after day 5', () => {
  const r = computeThermalRisk({ ...WARM_CALM, cycleDay: 6, regimen: 'oxaliplatin' });
  const text = r.actions.join(' ').toLowerCase();
  assert.ok(!text.includes('oxaliplatin acute window'));
});

test('the always-on guidance does not appear for other regimens', () => {
  const r = computeThermalRisk({ ...WARM_CALM, cycleDay: 3, regimen: 'other' });
  const text = r.actions.join(' ').toLowerCase();
  assert.ok(!text.includes('oxaliplatin acute window'));
});

test('computeThermalRisk carries the regimen through to the result input', () => {
  const r = computeThermalRisk({ ...WARM_CALM, regimen: 'taxane' });
  assert.equal(r.input.regimen, 'taxane');
  assert.equal(r.sensitivity.regimen, 'taxane');
});

// ---------- P2 (v19.5): extreme finite inputs never yield NaN ----------
// Extreme finite values (1e308, Number.MAX_VALUE) overflow the raw NWS wind
// chill formula to Infinity, and 0 * Infinity then produced NaN in windChillF
// and in the risk score. windChillF now falls back to the air temperature
// whenever the raw value or the blend is non-finite, and round1 no longer
// overflows when scaling by 10.

test('windChillF stays finite for extreme finite inputs (1e308)', () => {
  const wc = windChillF(1e308, 1e308);
  assert.ok(Number.isFinite(wc), 'windChillF returned ' + wc);
  assert.equal(wc, 1e308, 'non-finite raw must fall back to the air temperature');
});

test('windChillF stays finite for Number.MAX_VALUE inputs', () => {
  const wc = windChillF(Number.MAX_VALUE, Number.MAX_VALUE);
  assert.ok(Number.isFinite(wc), 'windChillF returned ' + wc);
});

test('windChillF stays finite for extreme negative tempF with strong wind', () => {
  const wc = windChillF(-1e308, 1e308);
  assert.ok(Number.isFinite(wc), 'windChillF returned ' + wc);
});

test('windChillF keeps ordinary values exact after the finite guard', () => {
  assert.equal(windChillF(40, 10), Math.min(40, 40 + 1 * (nwsWindChillF(40, 10) - 40)));
  assert.equal(windChillF(70, 0), 70);
});

test('round1 returns extreme finite values unchanged instead of overflowing', () => {
  assert.equal(round1(1e308), 1e308);
  assert.equal(round1(Number.MAX_VALUE), Number.MAX_VALUE);
  assert.equal(round1(-1e308), -1e308);
});

test('round1 keeps ordinary one-decimal rounding after the finite guard', () => {
  assert.equal(round1(1.24), 1.2);
  assert.equal(round1(1.25), 1.3);
  assert.equal(round1(-2.26), -2.3);
  assert.equal(round1(98.66), 98.7);
});

test('computeThermalRisk never returns NaN score or windChillF for 1e308 inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: 1e308, windMph: 1e308 });
  assert.ok(Number.isFinite(r.score), 'score was ' + r.score);
  assert.ok(Number.isFinite(r.windChillF), 'windChillF was ' + r.windChillF);
  assert.ok(!Number.isNaN(r.score) && !Number.isNaN(r.windChillF));
  assert.ok(['Low', 'Moderate', 'Elevated', 'High'].includes(r.band));
});

test('computeThermalRisk never returns NaN for Number.MAX_VALUE inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: Number.MAX_VALUE, windMph: Number.MAX_VALUE });
  assert.ok(Number.isFinite(r.score), 'score was ' + r.score);
  assert.ok(Number.isFinite(r.windChillF), 'windChillF was ' + r.windChillF);
});

test('computeThermalRisk never returns NaN for extreme negative finite inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: -1e308, windMph: 1e308 });
  assert.ok(Number.isFinite(r.score), 'score was ' + r.score);
  assert.ok(Number.isFinite(r.windChillF), 'windChillF was ' + r.windChillF);
});

test('computeThermalRisk still falls back to defaults for non-finite inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: NaN, windMph: Infinity });
  assert.equal(r.input.tempF, 40);
  assert.equal(r.input.windMph, 5);
  assert.ok(Number.isFinite(r.score));
  assert.ok(Number.isFinite(r.windChillF));
});

// ---------- P2 follow-up (v19.5): extreme finite inputs never leak Infinity ----------
// (tempF - 32) * 5 overflowed to Infinity for extreme finite inputs (for
// example 1e308) even though the true Celsius result is finite, which leaked
// Infinity into windChillC and the tempC / windChillC result fields.
// fahrenheitToCelsius now recomputes in a non-overflowing order in that case
// only, so ordinary values keep their exact previous results.

test('fahrenheitToCelsius stays finite for 1e308', () => {
  const c = fahrenheitToCelsius(1e308);
  assert.ok(Number.isFinite(c), 'fahrenheitToCelsius returned ' + c);
});

test('fahrenheitToCelsius stays finite for Number.MAX_VALUE and -1e308', () => {
  assert.ok(Number.isFinite(fahrenheitToCelsius(Number.MAX_VALUE)));
  assert.ok(Number.isFinite(fahrenheitToCelsius(-1e308)));
  assert.ok(Number.isFinite(fahrenheitToCelsius(-Number.MAX_VALUE)));
});

test('fahrenheitToCelsius keeps ordinary values exact after the overflow guard', () => {
  assert.equal(fahrenheitToCelsius(32), 0);
  assert.equal(fahrenheitToCelsius(212), 100);
  assert.equal(fahrenheitToCelsius(-40), -40);
  assert.ok(Math.abs(fahrenheitToCelsius(98.6) - 37) < 1e-9);
});

test('fahrenheitToCelsius still passes non-finite inputs through', () => {
  assert.ok(Number.isNaN(fahrenheitToCelsius(NaN)));
  assert.equal(fahrenheitToCelsius(Infinity), Infinity);
  assert.equal(fahrenheitToCelsius(-Infinity), -Infinity);
});

test('windChillC stays finite for extreme finite inputs', () => {
  assert.ok(Number.isFinite(windChillC(1e308, 1e308)));
  assert.ok(Number.isFinite(windChillC(Number.MAX_VALUE, Number.MAX_VALUE)));
  assert.ok(Number.isFinite(windChillC(-1e308, 1e308)));
});

test('windChillC keeps ordinary values exact after the overflow guard', () => {
  assert.ok(Math.abs(windChillC(30, 15) - fahrenheitToCelsius(windChillF(30, 15))) < 1e-9);
});

test('computeThermalRisk tempC and windChillC stay finite for 1e308 inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: 1e308, windMph: 1e308 });
  assert.ok(Number.isFinite(r.tempC), 'tempC was ' + r.tempC);
  assert.ok(Number.isFinite(r.windChillC), 'windChillC was ' + r.windChillC);
  assert.ok(Number.isFinite(r.score), 'score was ' + r.score);
});

test('computeThermalRisk tempC and windChillC stay finite for Number.MAX_VALUE inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: Number.MAX_VALUE, windMph: Number.MAX_VALUE });
  assert.ok(Number.isFinite(r.tempC), 'tempC was ' + r.tempC);
  assert.ok(Number.isFinite(r.windChillC), 'windChillC was ' + r.windChillC);
  assert.ok(Number.isFinite(r.score), 'score was ' + r.score);
});

test('computeThermalRisk tempC and windChillC stay finite for extreme negative inputs', () => {
  const r = computeThermalRisk({ ...WARM_CALM, tempF: -1e308, windMph: 1e308 });
  assert.ok(Number.isFinite(r.tempC), 'tempC was ' + r.tempC);
  assert.ok(Number.isFinite(r.windChillC), 'windChillC was ' + r.windChillC);
});
