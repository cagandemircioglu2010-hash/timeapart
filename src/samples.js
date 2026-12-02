// Example regimens shown in the app. The people and regimens are fictional.
// Timing and spacing rules are taken from the public sources listed in SOURCES;
// dose counts, hours between doses and course length are illustrative values a caregiver might copy from a pharmacy label.

export const SOURCES = [
  {
    id: 'levoxyl',
    label: 'LEVOXYL (levothyroxine) prescribing information and Medication Guide — Pfizer',
    url: 'https://www.pfizermedical.com/levoxyl/drug-interactions',
    supports: 'Levothyroxine on an empty stomach 30–60 min before breakfast; at least 4 h apart from calcium carbonate and ferrous sulfate.',
  },
  {
    id: 'ods-calcium',
    label: 'Calcium fact sheet for consumers — NIH Office of Dietary Supplements',
    url: 'https://ods.od.nih.gov/factsheets/Calcium-Consumer/',
    supports: 'Calcium carbonate is absorbed best with food; 500 mg or less at one time; levothyroxine is not absorbed well within 4 h of calcium carbonate.',
  },
  {
    id: 'medlineplus-cipro',
    label: 'Ciprofloxacin — MedlinePlus, U.S. National Library of Medicine',
    url: 'https://medlineplus.gov/druginfo/meds/a688016.html',
    supports: 'Taken once or twice a day with or without food; calcium, iron or zinc products at least 6 h before or 2 h after ciprofloxacin.',
  },
  {
    id: 'medlineplus-metformin',
    label: 'Metformin — MedlinePlus, U.S. National Library of Medicine',
    url: 'https://medlineplus.gov/druginfo/meds/a696005.html',
    supports: 'Regular tablets are taken 2 to 3 times daily with meals.',
  },
  {
    id: 'medlineplus-atorvastatin',
    label: 'Atorvastatin — MedlinePlus, U.S. National Library of Medicine',
    url: 'https://medlineplus.gov/druginfo/meds/a600045.html',
    supports: 'Tablet taken once a day with or without food.',
  },
];

function day() {
  return {
    wake: '06:30',
    bed: '22:30',
    meals: [
      { id: 'breakfast', label: 'Breakfast', time: '07:30', on: true },
      { id: 'lunch', label: 'Lunch', time: '12:30', on: true },
      { id: 'dinner', label: 'Dinner', time: '18:30', on: true },
    ],
  };
}

function antibioticRegimen(calciumDoses) {
  return {
    v: 1,
    day: day(),
    meds: [
      { id: 'levo', name: 'Levothyroxine', doses: 1, food: 'before_breakfast', gapH: '', courseDays: '' },
      { id: 'metf', name: 'Metformin', doses: 2, food: 'with_meal', gapH: 8, courseDays: '' },
      { id: 'calc', name: 'Calcium carbonate', doses: calciumDoses, food: 'with_meal', gapH: calciumDoses > 1 ? 4 : '', courseDays: '' },
      { id: 'cipro', name: 'Ciprofloxacin', doses: 2, food: 'any', gapH: 10, courseDays: 7 },
      { id: 'ator', name: 'Atorvastatin', doses: 1, food: 'any', gapH: '', courseDays: '' },
    ],
    rules: [
      { id: 'r1', a: 'levo', b: 'calc', beforeH: 4, afterH: 4 },
      { id: 'r2', a: 'cipro', b: 'calc', beforeH: 2, afterH: 6 },
    ],
  };
}

export const SAMPLES = {
  antibiotic: {
    title: 'New antibiotic',
    note:
      'Fictional example: a parent’s usual medicines plus a 7-day ciprofloxacin course. The label rules come from the sources at the bottom of the page; edit anything to try your own.',
    input: () => antibioticRegimen(1),
  },
  conflict: {
    title: 'Rules that can’t fit',
    note:
      'Same fictional example, but calcium carbonate is split into two 500 mg doses. Watch how TimeApart explains the conflict instead of guessing.',
    input: () => antibioticRegimen(2),
  },
  simpler: {
    title: 'Simpler routine',
    note: 'Fictional example: three medicines with meal, bedtime and spacing instructions. See which doses can share a time.',
    input: () => ({
      v: 1,
      day: day(),
      meds: [
        { id: 'a', name: 'Medicine A', doses: 2, food: 'any', gapH: 8, courseDays: '' },
        { id: 'b', name: 'Medicine B', doses: 1, food: 'bedtime', gapH: '', courseDays: '' },
        { id: 'c', name: 'Medicine C', doses: 1, food: 'with_meal', gapH: '', courseDays: '' },
      ],
      rules: [{ id: 'r1', a: 'c', b: 'b', beforeH: 4, afterH: 0 }],
    }),
  },
  blank: {
    title: 'Start blank',
    note: 'Enter your own day, medicines and the spacing rules from the labels or the pharmacist.',
    input: () => ({
      v: 1,
      day: day(),
      meds: [{ id: 'm1', name: '', doses: 1, food: 'any', gapH: '', courseDays: '' }],
      rules: [],
    }),
  },
};
