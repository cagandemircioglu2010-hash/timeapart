import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY,
  parseTime,
  formatTime,
  buildModel,
  solve,
  checkPlan,
  mealRoutinePlan,
  distinctTimes,
  diagnose,
  applyPatch,
  toICS,
  apartOK,
  timingOK,
  candidateTimes,
} from '../src/solver.js';
import { SAMPLES } from '../src/samples.js';
import { encodeState, decodeState } from '../src/share.js';

const hm = (s) => parseTime(s);

function model(input, opts) {
  const { errors, model: m } = buildModel(input, opts);
  assert.deepEqual(errors, [], 'expected valid input');
  return m;
}

function simpleInput({ wake = '08:00', bed = '22:00', meals = [], meds, rules = [] }) {
  return {
    day: { wake, bed, meals: meals.map(([id, time]) => ({ id, label: id[0].toUpperCase() + id.slice(1), time, on: true })) },
    meds,
    rules,
  };
}

test('time parsing and formatting', () => {
  assert.equal(parseTime('06:30'), 390);
  assert.equal(parseTime('6:05'), 365);
  assert.ok(Number.isNaN(parseTime('24:00')));
  assert.ok(Number.isNaN(parseTime('abc')));
  assert.equal(formatTime(390), '06:30');
  assert.equal(formatTime(DAY + 30), '00:30');
});

// Worked by hand (see README "Worked example"): levothyroxine is forced into 06:30–07:00,
// metformin twice with meals ≥ 8 h apart can only be breakfast + dinner, calcium cannot be at breakfast
// (4 h from levothyroxine), and calcium at dinner would push both ciprofloxacin doses before 16:30,
// which breaks the 10 h gap. So the minimum is 4 pill times with calcium at lunch.
test('sample "new antibiotic" matches the hand-worked optimum', () => {
  const m = model(SAMPLES.antibiotic.input());
  const res = solve(m);
  assert.equal(res.status, 'ok');
  assert.equal(res.optimal, true);
  assert.equal(res.distinct, 4);
  const byName = Object.fromEntries(m.meds.map((med, i) => [med.name, res.times[i]]));
  assert.ok(byName.Levothyroxine[0] >= hm('06:30') && byName.Levothyroxine[0] <= hm('07:00'));
  assert.deepEqual(byName.Metformin, [hm('07:30'), hm('18:30')]);
  assert.deepEqual(byName['Calcium carbonate'], [hm('12:30')]);
  const [c1, c2] = byName.Ciprofloxacin;
  assert.ok(c2 - c1 >= 600, 'ciprofloxacin doses at least 10 h apart');
  assert.ok(c1 <= hm('12:30') - 120, 'first ciprofloxacin dose at least 2 h before calcium');
  assert.ok(c2 >= hm('12:30') + 360, 'second ciprofloxacin dose at least 6 h after calcium');
  const chk = checkPlan(m, res.times);
  assert.equal(chk.broken, 0);
  assert.equal(chk.ok, true);
});

test('meal-time shortcut breaks exactly the two spacing rules in the sample', () => {
  const m = model(SAMPLES.antibiotic.input());
  const naive = mealRoutinePlan(m);
  assert.equal(distinctTimes(naive), 3);
  const chk = checkPlan(m, naive);
  assert.equal(chk.broken, 2);
  assert.deepEqual(
    chk.rules.filter((r) => !r.ok).map((r) => r.text),
    [
      'Keep Levothyroxine and Calcium carbonate at least 4 h apart',
      'Take Ciprofloxacin at least 2 h before or at least 6 h after Calcium carbonate',
    ],
  );
});

test('sample "rules that can’t fit" is infeasible and the diagnosis names the real fixes', () => {
  const input = SAMPLES.conflict.input();
  const m = model(input);
  const res = solve(m);
  assert.equal(res.status, 'infeasible');
  const d = diagnose(input);
  assert.ok(d.dayFixes.some((f) => f.text.startsWith('Go to bed at 00:30')), 'later bedtime fixes it (hand-checked)');
  assert.ok(!d.dayFixes.some((f) => f.text.startsWith('Go to bed at 23:30')), 'one hour later is not enough');
  assert.ok(d.medFixes.some((f) => f.text === 'Could Calcium carbonate be taken once a day instead of twice?'));
  assert.deepEqual(d.tension, ['Take Ciprofloxacin at least 2 h before or at least 6 h after Calcium carbonate']);
});

test('boundary: a gap exactly equal to the rule passes, one step less fails', () => {
  const meds = [
    { id: 'a', name: 'A', doses: 1, food: 'any' },
    { id: 'b', name: 'B', doses: 1, food: 'any' },
  ];
  const rules = [{ id: 'r', a: 'a', b: 'b', beforeH: 4, afterH: 4 }];
  const ok = solve(model(simpleInput({ wake: '08:00', bed: '12:00', meds, rules })));
  assert.equal(ok.status, 'ok');
  assert.equal(ok.distinct, 2);
  assert.deepEqual([ok.times[0][0], ok.times[1][0]].sort((x, y) => x - y), [hm('08:00'), hm('12:00')]);
  const tooShort = solve(model(simpleInput({ wake: '08:00', bed: '11:45', meds, rules })));
  assert.equal(tooShort.status, 'infeasible');
});

test('one-way spacing requires the stated ordering and inclusive minimum', () => {
  const a = hm('08:00');
  const b = hm('12:00');
  assert.equal(apartOK(a, a, 240, 0), false);
  assert.equal(apartOK(a, b - 1, 240, 0), false);
  assert.equal(apartOK(a, b, 240, 0), true);
  assert.equal(apartOK(b, a, 240, 0), false);
  assert.equal(apartOK(b, a, 0, 240), true);
  assert.equal(apartOK(b - 1, a, 0, 240), false);
  assert.equal(apartOK(a, b, 0, 240), false);
  assert.equal(apartOK(a, a, 0, 240), false);
  assert.equal(apartOK(hm('21:00'), DAY + hm('01:00'), 240, 0), true);

  const meds = [
    { id: 'a', name: 'A', doses: 1, food: 'any' },
    { id: 'b', name: 'B', doses: 1, food: 'any' },
  ];
  for (const [beforeH, afterH, expected] of [[4, 0, [[a], [b]]], [0, 4, [[b], [a]]]]) {
    const rules = [{ id: 'r', a: 'a', b: 'b', beforeH, afterH }];
    const m = model(simpleInput({ wake: '08:00', bed: '12:00', meds, rules }));
    assert.equal(checkPlan(m, [[a], [a]]).ok, false);
    assert.equal(checkPlan(m, expected.slice().reverse()).ok, false);
    const plan = solve(m);
    assert.equal(plan.status, 'ok');
    assert.deepEqual(plan.times, expected);
    assert.equal(checkPlan(m, plan.times).ok, true);
    assert.equal(solve(model(simpleInput({ wake: '08:00', bed: '11:45', meds, rules }))).status, 'infeasible');
  }
});

test('the breakfast rule uses the named meal, even when another meal is earlier', () => {
  const input = simpleInput({
    meals: [['lunch', '11:00'], ['breakfast', '12:30'], ['dinner', '18:30']],
    meds: [{ id: 'a', name: 'A', doses: 1, food: 'before_breakfast' }],
  });
  const m = model(input);
  assert.equal(timingOK(m, m.meds[0], hm('10:30')), false);
  assert.equal(timingOK(m, m.meds[0], hm('12:00')), true);
  assert.equal(checkPlan(m, [[hm('12:00')]]).ok, true);
  input.day.meals.find((meal) => meal.id === 'breakfast').on = false;
  const withoutBreakfast = model(input);
  const result = solve(withoutBreakfast);
  assert.equal(result.status, 'infeasible');
  assert.match(result.unary[0].reason, /Breakfast is switched off or missing/);
  assert.equal(checkPlan(withoutBreakfast, [[hm('10:30')]]).ok, false);
  const fix = diagnose(input).dayFixes.find((f) => f.text.startsWith('Turn breakfast back on'));
  assert.ok(fix);
  assert.equal(solve(model(applyPatch(input, fix.patch))).status, 'ok');
});

test('simpler example reduces a valid three-time routine to the two-time minimum', () => {
  const m = model(SAMPLES.simpler.input());
  const baseline = mealRoutinePlan(m);
  assert.equal(distinctTimes(baseline), 3);
  assert.equal(checkPlan(m, baseline).ok, true);
  const res = solve(m);
  assert.equal(res.status, 'ok');
  assert.equal(res.distinct, 2);
  assert.equal(res.optimal, true);
  assert.equal(checkPlan(m, res.times).ok, true);
});

test('medicines without rules share a single pill time', () => {
  const meds = ['A', 'B', 'C'].map((n) => ({ id: n, name: n, doses: 1, food: 'any' }));
  const res = solve(model(simpleInput({ meds })));
  assert.equal(res.status, 'ok');
  assert.equal(res.distinct, 1);
});

test('empty-stomach rule means 1 h before or 2 h after every meal', () => {
  const m = model(
    simpleInput({
      wake: '07:00',
      bed: '22:00',
      meals: [['breakfast', '08:00'], ['lunch', '13:00'], ['dinner', '19:00']],
      meds: [{ id: 'e', name: 'E', doses: 1, food: 'empty' }],
    }),
  );
  const med = m.meds[0];
  assert.equal(timingOK(m, med, hm('07:00')), true); // 1 h before breakfast
  assert.equal(timingOK(m, med, hm('07:15')), false);
  assert.equal(timingOK(m, med, hm('10:00')), true); // 2 h after breakfast
  assert.equal(timingOK(m, med, hm('09:45')), false);
  assert.equal(timingOK(m, med, hm('12:15')), false); // 45 min before lunch
});

test('spacing rules also hold across midnight because the plan repeats daily', () => {
  // A 6 h rule: B at 02:00 (bedtime after midnight) and A at 06:00 next morning are only 4 h apart.
  assert.equal(apartOK(hm('06:00'), hm('02:00') + DAY, 360, 360), false);
  assert.equal(apartOK(hm('09:00'), hm('02:00') + DAY, 360, 360), true);
  const m = model(
    simpleInput({
      wake: '06:00',
      bed: '02:00',
      meds: [
        { id: 'a', name: 'A', doses: 1, food: 'bedtime' },
        { id: 'b', name: 'B', doses: 1, food: 'any' },
      ],
      rules: [{ id: 'r', a: 'a', b: 'b', beforeH: 6, afterH: 6 }],
    }),
  );
  const res = solve(m);
  assert.equal(res.status, 'ok');
  const a = res.times[0][0];
  const b = res.times[1][0];
  assert.ok(b - (a - DAY) >= 360 && a - b >= 360, 'B is ≥ 6 h after the previous night’s A and ≥ 6 h before tonight’s');
  assert.equal(checkPlan(m, res.times).ok, true);
});

test('validation catches bad input instead of planning', () => {
  const base = SAMPLES.antibiotic.input();
  const noMeals = { ...base, day: { ...base.day, meals: base.day.meals.map((x) => ({ ...x, on: false })) } };
  const res = solve(model(noMeals));
  assert.equal(res.status, 'infeasible');
  assert.ok(res.unary.some((u) => /Breakfast is switched off or missing/.test(u.reason)));

  const bad = SAMPLES.antibiotic.input();
  bad.meds[1].gapH = '';
  bad.rules.push({ id: 'r9', a: 'levo', b: 'levo', beforeH: 1, afterH: 1 });
  bad.meds.push({ id: 'dup', name: 'metformin', doses: 1, food: 'any' });
  const { errors, model: m } = buildModel(bad);
  assert.equal(m, null);
  const msgs = errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /minimum hours between doses/);
  assert.match(msgs, /two different medicines/);
  assert.match(msgs, /Two medicines are called/);

  const same = SAMPLES.antibiotic.input();
  same.day.bed = same.day.wake;
  assert.match(buildModel(same).errors.map((e) => e.message).join(' '), /Leave at least 2 hours/);

  assert.match(buildModel({ day: base.day, meds: [], rules: [] }).errors[0].message, /at least one medicine/);
});

// Independent check of optimality: exhaustively enumerate every assignment over the same candidate times
// (coarse 60-minute grid plus meal-relative times), validate each with checkPlan, and compare the
// smallest number of pill times with what the branch-and-bound solver returns.
function bruteForce(m) {
  const cands = candidateTimes(m);
  const doses = [];
  m.meds.forEach((med, i) => {
    for (let k = 0; k < med.doses; k++) doses.push(i);
  });
  let best = Infinity;
  const cur = new Array(doses.length);
  const rec = (j) => {
    if (j === doses.length) {
      const times = m.meds.map(() => []);
      doses.forEach((i, x) => times[i].push(cur[x]));
      if (times.some((ts) => ts.some((t, k) => k > 0 && t <= ts[k - 1]))) return; // canonical order only
      if (!checkPlan(m, times).ok) return;
      best = Math.min(best, distinctTimes(times));
      return;
    }
    for (const t of cands) {
      cur[j] = t;
      rec(j + 1);
    }
  };
  rec(0);
  return best;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

test('solver optimum equals brute force on 120 random small regimens', () => {
  const foods = ['any', 'any', 'with_meal', 'empty', 'before_breakfast', 'bedtime'];
  let feasible = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const r = rng(seed);
    const nMeds = 2 + Math.floor(r() * 2); // 2–3 medicines, at most 3 doses in total
    const meds = [];
    for (let i = 0; i < nMeds; i++) {
      const doses = nMeds === 2 && i === 1 && r() < 0.6 ? 2 : 1;
      meds.push({ id: `m${i}`, name: `M${i}`, doses, food: foods[Math.floor(r() * foods.length)], gapH: doses > 1 ? 2 + Math.floor(r() * 8) : '' });
    }
    const rules = [];
    for (let i = 0; i < nMeds; i++) {
      for (let j = i + 1; j < nMeds; j++) {
        if (r() < 0.6) {
          const beforeH = Math.floor(r() * 7);
          const afterH = Math.floor(r() * 7);
          rules.push({ id: `r${i}${j}`, a: `m${i}`, b: `m${j}`, beforeH, afterH: beforeH || afterH ? afterH : 1 });
        }
      }
    }
    const input = simpleInput({
      wake: '07:00',
      bed: '22:00',
      meals: [['breakfast', '08:00'], ['lunch', '13:00'], ['dinner', '19:00']],
      meds,
      rules,
    });
    const m = model(input, { step: 60 });
    const res = solve(m);
    const bf = bruteForce(m);
    if (bf === Infinity) {
      assert.equal(res.status, 'infeasible', `seed ${seed}: brute force found no plan`);
    } else {
      feasible++;
      assert.equal(res.status, 'ok', `seed ${seed}: brute force found a plan`);
      assert.equal(res.distinct, bf, `seed ${seed}: optimum`);
      assert.equal(checkPlan(m, res.times).ok, true, `seed ${seed}: plan passes the checker`);
    }
  }
  assert.ok(feasible > 30, `enough feasible cases exercised (${feasible})`);
});

test('the independent checker rejects a plan with a missing or extra dose', () => {
  const m = model(simpleInput({ meds: [{ id: 'a', name: 'A', doses: 1, food: 'any' }] }));
  assert.equal(checkPlan(m, [[]]).ok, false);
  assert.equal(checkPlan(m, [[hm('08:00'), hm('09:00')]]).ok, false);
  assert.equal(checkPlan(m, [[hm('08:00')]]).ok, true);
});

test('calendar export has one repeating reminder per dose', () => {
  const m = model(SAMPLES.antibiotic.input());
  const res = solve(m);
  const ics = toICS(m, res.times, { startDate: '2026-12-03T00:00:00', now: '2026-12-02T10:00:00Z' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 7);
  assert.equal((ics.match(/RRULE:FREQ=DAILY;COUNT=7/g) || []).length, 2, 'ciprofloxacin stops after 7 days');
  assert.match(ics, /DTSTART:20261203T063000/);
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `line too long: ${line}`);
});

test('share links round-trip, including non-ASCII names, and reject junk', () => {
  const input = SAMPLES.antibiotic.input();
  input.meds[0].name = 'Levotiroksin (Euthyrox) — sabah';
  const back = decodeState(encodeState(input));
  assert.deepEqual(back, input);
  assert.equal(decodeState('not-valid-$$$'), null);
  assert.equal(decodeState(encodeState({ hello: 1 })), null);
});
