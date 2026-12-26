// Curated patient personas: four realistic winter oncology scenarios used by
// the UI, the Show me tour, and the test suite.
//
// EDUCATIONAL ONLY. These personas are fictional teaching examples. Exports
// produced from an untouched persona are stamped "DEMO DATA, NOT A PATIENT".

export const PRESETS = [
  {
    id: 'folfox-cold-commute',
    name: 'FOLFOX Cycle 4 Cold Commute',
    regimen: 'FOLFOX (oxaliplatin-based)',
    regimenId: 'oxaliplatin',
    summary:
      'Day 3 after an oxaliplatin infusion with a 28 F, 15 mph wind commute. Acute cold dysesthesia is near its peak and cumulative cycles have raised baseline sensitivity.',
    thermal: {
      tempF: 28,
      windMph: 15,
      cycleDay: 3,
      cycleCount: 4,
      exposureMinutes: 45,
      regimen: 'oxaliplatin',
      contacts: { icedDrink: true, refrigeratedItem: false, bareMetal: true, coldAirInhalation: true }
    },
    neutropenia: {
      cycleLength: 14,
      cycleCount: 4,
      crowdDensity: 0.4,
      ventilation: 0.5,
      maskTier: 'surgical',
      humidityPct: 30
    },
    symptoms: {
      tempF: 98.9,
      shakingChills: false,
      shortnessOfBreath: false,
      confusion: false,
      persistentVomiting: false,
      chestPain: false,
      bleeding: false
    }
  },
  {
    id: 'rchop-nadir-watch',
    name: 'R-CHOP Day-10 Nadir Watch',
    regimen: 'R-CHOP (rituximab, cyclophosphamide, doxorubicin, vincristine, prednisone)',
    regimenId: 'other',
    summary:
      'Cycle day 10 of a 21-day cycle with a deep expected ANC nadir, plus a crowded, poorly ventilated winter clinic waiting room. Entered symptoms include a fever, which triggers the urgent escalation banner.',
    thermal: {
      tempF: 34,
      windMph: 8,
      cycleDay: 10,
      cycleCount: 3,
      exposureMinutes: 60,
      regimen: 'other',
      contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: true }
    },
    neutropenia: {
      cycleLength: 21,
      cycleCount: 3,
      crowdDensity: 0.9,
      ventilation: 0.2,
      maskTier: 'surgical',
      humidityPct: 25
    },
    symptoms: {
      tempF: 100.6,
      shakingChills: true,
      shortnessOfBreath: false,
      confusion: false,
      persistentVomiting: false,
      chestPain: false,
      bleeding: false
    }
  },
  {
    id: 'paclitaxel-winter-errands',
    name: 'Weekly Paclitaxel Winter Errands',
    regimen: 'Weekly paclitaxel (taxane), 7-day cadence',
    regimenId: 'taxane',
    summary:
      'Week 8 of weekly paclitaxel on a 7-day cadence with cumulative peripheral neuropathy, running winter errands that include a cold grocery aisle and a bare metal cart handle. The ANC timeline shows an illustrative 7-day pattern; ask your care team for your actual nadir.',
    thermal: {
      tempF: 32,
      windMph: 10,
      cycleDay: 5,
      cycleCount: 8,
      exposureMinutes: 50,
      regimen: 'taxane',
      contacts: { icedDrink: false, refrigeratedItem: true, bareMetal: true, coldAirInhalation: false }
    },
    neutropenia: {
      cycleLength: 7,
      cycleCount: 8,
      crowdDensity: 0.6,
      ventilation: 0.6,
      maskTier: 'kn95',
      humidityPct: 35
    },
    symptoms: {
      tempF: 98.4,
      shakingChills: false,
      shortnessOfBreath: false,
      confusion: false,
      persistentVomiting: false,
      chestPain: false,
      bleeding: false
    }
  },
  {
    id: 'warm-recovery-day',
    name: 'Warm Recovery Day',
    regimen: 'Follow-up recovery day (any regimen)',
    regimenId: 'other',
    summary:
      'Cycle day 13 on a mild 46 F afternoon with light wind, good ventilation, and no contact exposures. A low-risk baseline for comparison.',
    thermal: {
      tempF: 46,
      windMph: 4,
      cycleDay: 13,
      cycleCount: 2,
      exposureMinutes: 15,
      regimen: 'other',
      contacts: { icedDrink: false, refrigeratedItem: false, bareMetal: false, coldAirInhalation: false }
    },
    neutropenia: {
      cycleLength: 21,
      cycleCount: 2,
      crowdDensity: 0.15,
      ventilation: 0.9,
      maskTier: 'none',
      humidityPct: 45
    },
    symptoms: {
      tempF: 98.2,
      shakingChills: false,
      shortnessOfBreath: false,
      confusion: false,
      persistentVomiting: false,
      chestPain: false,
      bleeding: false
    }
  }
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

export const DEFAULT_PRESET_ID = PRESETS[0].id;
