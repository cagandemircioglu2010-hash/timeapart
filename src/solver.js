// TimeApart core logic: pure functions with no DOM access.
// The web app (src/app.js) and the test suite (test/*.test.js) both import this file.
//
// Times are minutes after midnight of the day the person wakes up.
// A bedtime after midnight is stored as a value of 1440 or more.

export const DAY = 1440;

export const FOOD_RULES = [
  { id: 'any', label: 'Any time' },
  { id: 'with_meal', label: 'With a meal' },
  { id: 'empty', label: 'Empty stomach (1 h before or 2 h after meals)' },
  { id: 'before_breakfast', label: '30–60 min before breakfast' },
  { id: 'bedtime', label: 'At bedtime (last 30 min of the day)' },
];
const FOOD_IDS = new Set(FOOD_RULES.map((f) => f.id));

export const MAX_MEDS = 12;
export const MAX_RULES = 20;

// ---------- time helpers ----------

export function parseTime(str) {
  if (typeof str !== 'string') return NaN;
  const m = /^(\d{1,2}):(\d{2})$/.exec(str.trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return NaN;
  return h * 60 + min;
}

export function formatTime(t) {
  const d = ((t % DAY) + DAY) % DAY;
  const h = Math.floor(d / 60);
  const m = d % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDuration(min) {
  const a = Math.abs(Math.round(min));
  const h = Math.floor(a / 60);
  const m = a % 60;
  if (h && m) return `${h} h ${m} min`;
  if (h) return `${h} h`;
  return `${m} min`;
}

function hoursText(min) {
  return formatDuration(min);
}

// ---------- input validation ----------

function num(v) {
  if (v === '' || v === null || v === undefined) return NaN;
  return typeof v === 'number' ? v : Number(String(v).trim());
}

/**
 * Validates raw form state and converts it into a solver model.
 * Returns { errors: [{field, message}], model | null }.
 */
export function buildModel(input, opts = {}) {
  const errors = [];
  const step = opts.step ?? 15;
  const day = (input && input.day) || {};
  const wake = parseTime(day.wake);
  let bed = parseTime(day.bed);
  if (Number.isNaN(wake)) errors.push({ field: 'day.wake', message: 'Enter a wake-up time.' });
  if (Number.isNaN(bed)) errors.push({ field: 'day.bed', message: 'Enter a bedtime.' });

  const meals = [];
  if (!Number.isNaN(wake) && !Number.isNaN(bed)) {
    if (bed <= wake) bed += DAY; // bedtime after midnight
    const span = bed - wake;
    if (span < 60) errors.push({ field: 'day.bed', message: 'The waking day must be at least 1 hour long.' });
    if (span > 22 * 60) errors.push({ field: 'day.bed', message: 'Leave at least 2 hours between bedtime and waking up.' });

    for (const meal of day.meals || []) {
      if (!meal || !meal.on) continue;
      let t = parseTime(meal.time);
      if (Number.isNaN(t)) {
        errors.push({ field: `meal.${meal.id}`, message: `Enter a time for ${meal.label || 'this meal'}.` });
        continue;
      }
      if (t < wake) t += DAY;
      if (t > bed) {
        errors.push({ field: `meal.${meal.id}`, message: `${meal.label || 'This meal'} is outside your waking hours.` });
        continue;
      }
      meals.push({ id: meal.id, label: meal.label || 'Meal', t });
    }
    meals.sort((a, b) => a.t - b.t);
  }

  const rawMeds = Array.isArray(input && input.meds) ? input.meds : [];
  if (rawMeds.length === 0) errors.push({ field: 'meds', message: 'Add at least one medicine.' });
  if (rawMeds.length > MAX_MEDS) errors.push({ field: 'meds', message: `Plan at most ${MAX_MEDS} medicines at once.` });

  const meds = [];
  const idIndex = new Map();
  const seenNames = new Map();
  rawMeds.slice(0, MAX_MEDS).forEach((m, i) => {
    const label = `Medicine ${i + 1}`;
    const name = String((m && m.name) || '').trim();
    if (!name) errors.push({ field: `med.${m && m.id}.name`, message: `Give ${label} a name.` });
    else if (name.length > 60) errors.push({ field: `med.${m.id}.name`, message: `Shorten the name of ${label} (60 characters max).` });
    const key = name.toLowerCase();
    if (name && seenNames.has(key)) errors.push({ field: `med.${m.id}.name`, message: `Two medicines are called “${name}”. Give each a different name.` });
    seenNames.set(key, true);

    const doses = num(m && m.doses);
    if (!Number.isInteger(doses) || doses < 1 || doses > 4) errors.push({ field: `med.${m && m.id}.doses`, message: `${name || label}: choose 1 to 4 times a day.` });

    const food = m && m.food;
    if (!FOOD_IDS.has(food)) errors.push({ field: `med.${m && m.id}.food`, message: `${name || label}: choose when it can be taken.` });

    let gap = 0;
    if (Number.isInteger(doses) && doses > 1) {
      const g = num(m.gapH);
      if (Number.isNaN(g)) errors.push({ field: `med.${m.id}.gapH`, message: `${name || label}: enter the minimum hours between doses.` });
      else if (g < 0.25 || g > 23) errors.push({ field: `med.${m.id}.gapH`, message: `${name || label}: hours between doses must be between 0.25 and 23.` });
      else gap = Math.round(g * 60);
    }

    let courseDays = null;
    const c = num(m && m.courseDays);
    if (!Number.isNaN(c)) {
      if (!Number.isInteger(c) || c < 1 || c > 365) errors.push({ field: `med.${m.id}.courseDays`, message: `${name || label}: course length must be a whole number of days from 1 to 365, or empty.` });
      else courseDays = c;
    }

    idIndex.set(m && m.id, meds.length);
    meds.push({ id: m && m.id, name: name || label, doses: Number.isInteger(doses) ? doses : 1, food, gap, courseDays });
  });

  const rawRules = Array.isArray(input && input.rules) ? input.rules : [];
  if (rawRules.length > MAX_RULES) errors.push({ field: 'rules', message: `Use at most ${MAX_RULES} spacing rules.` });
  const rules = [];
  rawRules.slice(0, MAX_RULES).forEach((r, i) => {
    const label = `Spacing rule ${i + 1}`;
    const a = idIndex.get(r && r.a);
    const b = idIndex.get(r && r.b);
    if (a === undefined || b === undefined) {
      errors.push({ field: `rule.${r && r.id}`, message: `${label}: pick two medicines.` });
      return;
    }
    if (a === b) {
      errors.push({ field: `rule.${r.id}`, message: `${label}: pick two different medicines.` });
      return;
    }
    const before = num(r.beforeH);
    const after = num(r.afterH);
    if (Number.isNaN(before) || Number.isNaN(after) || before < 0 || after < 0 || before > 23 || after > 23) {
      errors.push({ field: `rule.${r.id}`, message: `${label}: hours must be numbers from 0 to 23.` });
      return;
    }
    if (before === 0 && after === 0) {
      errors.push({ field: `rule.${r.id}`, message: `${label}: at least one of the hours must be more than 0.` });
      return;
    }
    rules.push({ id: r.id, a, b, before: Math.round(before * 60), after: Math.round(after * 60) });
  });

  if (errors.length) return { errors, model: null };
  return { errors, model: { wake, bed, meals, breakfast: meals.find((meal) => meal.id === 'breakfast'), meds, rules, step } };
}

// ---------- constraint primitives ----------

/** Whether a single dose of `med` may be taken at time t (food / time-of-day rule only). */
export function timingOK(model, med, t) {
  if (t < model.wake || t > model.bed) return false;
  switch (med.food) {
    case 'any':
      return true;
    case 'with_meal':
      return model.meals.some((m) => m.t === t);
    case 'empty':
      return model.meals.every((m) => t <= m.t - 60 || t >= m.t + 120);
    case 'before_breakfast': {
      const b = model.breakfast;
      return !!b && t >= b.t - 60 && t <= b.t - 30;
    }
    case 'bedtime':
      return t >= model.bed - 30 && t <= model.bed;
    default:
      return false;
  }
}

/**
 * Spacing rule check for one dose of A (time ta) against one dose of B (time tb):
 * A must be at least `before` minutes before B, or at least `after` minutes after B.
 * A zero disables that alternative. A one-sided rule orders doses within the same
 * waking day, which may cross midnight. Two-sided spacing also applies between days.
 */
export function apartOK(ta, tb, before, after) {
  if (before === 0) return ta - tb >= after;
  if (after === 0) return tb - ta >= before;
  for (const shift of [-DAY, 0, DAY]) {
    const x = ta + shift;
    if (!(x <= tb - before || x >= tb + after)) return false;
  }
  return true;
}

/** All times worth considering: a grid every `step` minutes plus meal-relative and day-edge times. */
export function candidateTimes(model) {
  const set = new Set();
  const { wake, bed, step } = model;
  for (let t = Math.ceil(wake / step) * step; t <= bed; t += step) set.add(t);
  set.add(wake);
  set.add(bed);
  set.add(bed - 30);
  for (const m of model.meals) for (const d of [0, -60, -30, 120]) set.add(m.t + d);
  return [...set].filter((t) => t >= wake && t <= bed).sort((a, b) => a - b);
}

// ---------- solver ----------

const BIG = 100000; // weight of one extra pill time; larger than any possible sum of anchor costs

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Finds a daily schedule that satisfies every rule and uses the fewest distinct pill times.
 * Ties are broken by keeping pill times close to wake-up, meals and bedtime (easy-to-remember anchors).
 *
 * Returns
 *   { status: 'ok', times: number[][] (per medicine, per dose), distinct, optimal, nodes }
 *   { status: 'infeasible', unary?: [{med, reason}] , nodes }
 *   { status: 'unknown', nodes }   (search budget ran out before any plan was found)
 */
export function solve(model, opts = {}) {
  const nodeLimit = opts.nodeLimit ?? 200000;
  let deadline = now() + (opts.timeLimitMs ?? 800);
  const cands = candidateTimes(model);
  const vars = [];
  model.meds.forEach((med, i) => {
    for (let k = 0; k < med.doses; k++) vars.push({ med: i, k });
  });
  const n = vars.length;

  const anchors = [model.wake, ...model.meals.map((m) => m.t), model.bed];
  const cost = cands.map((t) => Math.min(240, ...anchors.map((a) => Math.abs(t - a))));

  const unaryDomain = model.meds.map((med) => {
    const d = [];
    cands.forEach((t, ci) => {
      if (timingOK(model, med, t)) d.push(ci);
    });
    return d;
  });
  const unaryFail = [];
  model.meds.forEach((med, i) => {
    if (unaryDomain[i].length === 0) unaryFail.push({ med: i, reason: explainTimingFailure(model, med) });
  });
  if (unaryFail.length) return { status: 'infeasible', unary: unaryFail, nodes: 0 };

  // Pairwise constraints between dose variables, as lists of (tx, ty) => boolean.
  const pair = Array.from({ length: n }, () => new Array(n).fill(null));
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      if (x === y) continue;
      const vx = vars[x];
      const vy = vars[y];
      const fns = [];
      if (vx.med === vy.med) {
        const med = model.meds[vx.med];
        const stepMin = Math.max(med.gap, 1);
        const dk = vy.k - vx.k;
        if (dk > 0) fns.push((tx, ty) => ty - tx >= stepMin * dk);
        else fns.push((tx, ty) => tx - ty >= stepMin * -dk);
        const last = med.doses - 1;
        if (last > 0 && ((vx.k === 0 && vy.k === last) || (vx.k === last && vy.k === 0))) {
          // overnight gap between the last dose and the next morning's first dose
          if (vx.k === 0) fns.push((tx, ty) => ty - tx <= DAY - med.gap);
          else fns.push((tx, ty) => tx - ty <= DAY - med.gap);
        }
      }
      for (const r of model.rules) {
        if (r.a === vx.med && r.b === vy.med) fns.push((tx, ty) => apartOK(tx, ty, r.before, r.after));
        if (r.b === vx.med && r.a === vy.med) fns.push((tx, ty) => apartOK(ty, tx, r.before, r.after));
      }
      pair[x][y] = fns.length ? fns : null;
    }
  }

  // Phase 1 proves the fewest pill times: it only explores branches that could beat the best count so far.
  // Phase 2 keeps that count and, with the remaining budget, moves pills closer to wake-up, meals and bedtime.
  let best = null;
  let bestDistinct = Infinity;
  let bestSec = Infinity;
  let nodes = 0;
  let aborted = false;
  let phase = 1;
  const assign = new Array(n).fill(-1);
  const slotUse = new Array(cands.length).fill(0);
  const medOf = vars.map((v) => v.med);
  const nMeds = model.meds.length;

  function rec(doms, done, distinct, sec) {
    if (aborted) return;
    nodes += 1;
    if (nodes > nodeLimit || ((nodes & 255) === 0 && now() > deadline)) {
      aborted = true;
      return;
    }
    if (done === n) {
      if (distinct < bestDistinct || (distinct === bestDistinct && sec < bestSec)) {
        bestDistinct = distinct;
        bestSec = sec;
        best = assign.slice();
      }
      return;
    }
    // Lower bounds and most-constrained-variable choice in one pass.
    // A medicine with r doses left needs r different times; only the used times in its domains can be reused.
    let needNew = false;
    let secLB = 0;
    let pick = -1;
    let pickSize = Infinity;
    const remaining = new Array(nMeds).fill(0);
    const reusable = new Array(nMeds).fill(null);
    for (let v = 0; v < n; v++) {
      if (assign[v] !== -1) continue;
      const d = doms[v];
      const i = medOf[v];
      remaining[i] += 1;
      let anyUsed = false;
      let mc = Infinity;
      for (const ci of d) {
        if (slotUse[ci] > 0) {
          anyUsed = true;
          (reusable[i] ||= new Set()).add(ci);
        }
        if (cost[ci] < mc) mc = cost[ci];
      }
      if (!anyUsed) needNew = true;
      secLB += mc;
      if (d.length < pickSize) {
        pickSize = d.length;
        pick = v;
      }
    }
    let newLB = needNew ? 1 : 0;
    for (let i = 0; i < nMeds; i++) {
      if (remaining[i]) newLB = Math.max(newLB, remaining[i] - (reusable[i] ? reusable[i].size : 0));
    }
    const lb = distinct + newLB;
    if (phase === 1 ? lb >= bestDistinct : lb > bestDistinct || sec + secLB >= bestSec) return;

    const order = doms[pick].slice().sort((p, q) => (slotUse[q] > 0) - (slotUse[p] > 0) || cost[p] - cost[q] || p - q);
    for (const ci of order) {
      const t = cands[ci];
      const nd = doms.slice();
      let fail = false;
      for (let u = 0; u < n; u++) {
        if (u === pick || assign[u] !== -1) continue;
        const fns = pair[pick][u];
        if (!fns) continue;
        const filtered = doms[u].filter((cu) => {
          const tu = cands[cu];
          for (const fn of fns) if (!fn(t, tu)) return false;
          return true;
        });
        if (filtered.length === 0) {
          fail = true;
          break;
        }
        nd[u] = filtered;
      }
      if (fail) continue;
      assign[pick] = ci;
      const isNew = slotUse[ci] === 0;
      slotUse[ci] += 1;
      rec(nd, done + 1, distinct + (isNew ? 1 : 0), sec + cost[ci]);
      slotUse[ci] -= 1;
      assign[pick] = -1;
      if (aborted) return;
    }
  }

  rec(vars.map((v) => unaryDomain[v.med].slice()), 0, 0, 0);
  const optimal = !aborted;
  let totalNodes = nodes;
  if (optimal && best) {
    phase = 2;
    nodes = 0;
    deadline = Math.min(deadline, now() + (opts.polishMs ?? 250));
    rec(vars.map((v) => unaryDomain[v.med].slice()), 0, 0, 0);
    totalNodes += nodes;
  }

  if (!best) return { status: aborted ? 'unknown' : 'infeasible', nodes: totalNodes };
  const times = model.meds.map(() => []);
  vars.forEach((v, x) => {
    times[v.med][v.k] = cands[best[x]];
  });
  return { status: 'ok', times, distinct: new Set(best).size, optimal, nodes: totalNodes };
}

function explainTimingFailure(model, med) {
  switch (med.food) {
    case 'with_meal':
      return model.meals.length
        ? `${med.name} must be taken with a meal, but no meal time works.`
        : `${med.name} must be taken with a meal, but no meals are switched on.`;
    case 'before_breakfast': {
      const b = model.breakfast;
      if (!b) return `${med.name} needs a breakfast time. Breakfast is switched off or missing.`;
      return `${med.name} needs 30–60 min before breakfast (${formatTime(b.t)}), but you wake up at ${formatTime(model.wake)}.`;
    }
    case 'empty':
      return `${med.name} needs an empty stomach, but your meals leave no time that is 1 h before or 2 h after every meal.`;
    case 'bedtime':
      return `${med.name} must be taken at bedtime, but no bedtime slot is available.`;
    default:
      return `${med.name} has no allowed time.`;
  }
}

// ---------- independent plan checker ----------

function relationText(d) {
  if (d === 0) return 'at the same time as';
  return d < 0 ? `${formatDuration(-d)} before` : `${formatDuration(d)} after`;
}

export function ruleText(model, r) {
  const A = model.meds[r.a].name;
  const B = model.meds[r.b].name;
  if (r.before === r.after) return `Keep ${A} and ${B} at least ${hoursText(r.before)} apart`;
  const parts = [];
  if (r.before > 0) parts.push(`at least ${hoursText(r.before)} before`);
  if (r.after > 0) parts.push(`at least ${hoursText(r.after)} after`);
  return `Take ${A} ${parts.join(' or ')} ${B}`;
}

export function timingLabel(food) {
  const f = FOOD_RULES.find((x) => x.id === food);
  return f ? f.label : food;
}

/**
 * Checks a plan against the model without using the solver's internals.
 * `times[i][k]` is the time of dose k of medicine i.
 */
export function checkPlan(model, times) {
  const counts = [];
  const timing = [];
  const gaps = [];
  const rules = [];

  model.meds.forEach((med, i) => {
    const ts = times[i] || [];
    if (ts.length !== med.doses) {
      counts.push({ med: i, ok: false, text: `${med.name}: expected ${med.doses} doses, found ${ts.length}` });
    }
    ts.forEach((t, k) => {
      let ok = t >= model.wake && t <= model.bed;
      let text;
      if (!ok) {
        text = `${formatTime(t)} is outside waking hours`;
      } else if (med.food === 'any') {
        text = 'Any time of day is allowed';
      } else if (med.food === 'with_meal') {
        const meal = model.meals.find((m) => m.t === t);
        ok = !!meal;
        text = meal ? `Taken with ${meal.label.toLowerCase()}` : 'Not at a meal time (needs food)';
      } else if (med.food === 'empty') {
        const bad = model.meals.filter((m) => !(m.t - t >= 60 || t - m.t >= 120));
        ok = bad.length === 0;
        if (ok) {
          let nearest = null;
          for (const m of model.meals) if (!nearest || Math.abs(m.t - t) < Math.abs(nearest.t - t)) nearest = m;
          text = nearest ? `Empty stomach: ${relationText(t - nearest.t)} ${nearest.label.toLowerCase()}` : 'Empty stomach (no meals planned)';
        } else {
          text = `Too close to ${bad[0].label.toLowerCase()} (${relationText(t - bad[0].t)}); needs 1 h before or 2 h after`;
        }
      } else if (med.food === 'before_breakfast') {
        const b = model.breakfast;
        if (!b) {
          ok = false;
          text = 'No breakfast planned';
        } else {
          const diff = b.t - t;
          ok = diff >= 30 && diff <= 60;
          text = `${formatDuration(diff)} before ${b.label.toLowerCase()} (needs 30–60 min)`;
          if (diff < 0) text = `After ${b.label.toLowerCase()} (needs 30–60 min before)`;
        }
      } else if (med.food === 'bedtime') {
        ok = t >= model.bed - 30 && t <= model.bed;
        text = ok ? 'At bedtime' : `Not at bedtime (bedtime is ${formatTime(model.bed)})`;
      } else {
        ok = false;
        text = 'Unknown timing rule';
      }
      timing.push({ med: i, k, t, ok, text });
    });

    if (ts.length > 1) {
      const sorted = [...ts].sort((a, b) => a - b);
      let minDiff = Infinity;
      for (let k = 0; k + 1 < sorted.length; k++) minDiff = Math.min(minDiff, sorted[k + 1] - sorted[k]);
      const overnight = sorted[0] + DAY - sorted[sorted.length - 1];
      const ok = minDiff >= Math.max(med.gap, 1) && overnight >= med.gap;
      const closest = Math.min(minDiff, overnight);
      gaps.push({
        med: i,
        ok,
        closest,
        text: `${med.name}: closest doses are ${formatDuration(closest)} apart${closest === overnight && overnight < minDiff ? ' (overnight)' : ''} — needs at least ${formatDuration(med.gap)}`,
      });
    }
  });

  model.rules.forEach((r, ri) => {
    const pairs = [];
    const shifts = r.before && r.after ? [0, -DAY, DAY] : [0];
    (times[r.a] || []).forEach((ta, ka) => {
      (times[r.b] || []).forEach((tb, kb) => {
        let ok = true;
        let shown = ta - tb;
        let wrap = false;
        for (const shift of shifts) {
          const d = ta + shift - tb; // positive: A after B
          const pass = (r.before > 0 && d <= -r.before) || (r.after > 0 && d >= r.after);
          if (!pass) {
            ok = false;
            shown = d;
            wrap = shift !== 0;
            break;
          }
        }
        pairs.push({ ka, kb, ta, tb, d: shown, ok, wrap });
      });
    });
    rules.push({ rule: ri, ok: pairs.every((p) => p.ok), text: ruleText(model, r), pairs });
  });

  const all = [...counts, ...timing, ...gaps, ...rules];
  const broken = all.filter((c) => !c.ok).length;
  return { ok: broken === 0, broken, total: all.length, counts, timing, gaps, rules };
}

/** Human sentence for one dose pair of a spacing rule. */
export function pairText(model, rule, p) {
  const A = model.meds[rule.a].name;
  const B = model.meds[rule.b].name;
  const rel = relationText(p.d);
  return `${A} ${formatTime(p.ta)} is ${rel} ${B} ${formatTime(p.tb)}${p.wrap ? ' (across midnight)' : ''}`;
}

// ---------- comparison baseline ----------

function spread(pool, n) {
  if (pool.length === 0) return [];
  if (n === 1) return [pool[0]];
  const out = [];
  for (let k = 0; k < n; k++) out.push(pool[Math.round((k * (pool.length - 1)) / (n - 1))]);
  return out;
}

/**
 * The common shortcut TimeApart is compared against: tie every medicine to meals
 * (1×: breakfast, 2×: breakfast + dinner, 3×: every meal) and ignore spacing rules.
 */
export function mealRoutinePlan(model) {
  const meals = model.meals.map((m) => m.t);
  return model.meds.map((med) => {
    const pool = meals.length >= med.doses ? meals : [...new Set([model.wake, ...meals, model.bed])].sort((a, b) => a - b);
    let ts;
    if (med.food === 'before_breakfast') {
      const b = model.breakfast ? model.breakfast.t - 30 : model.wake;
      ts = [b, ...spread(pool, med.doses).slice(1)];
    } else if (med.food === 'bedtime') {
      ts = med.doses === 1 ? [model.bed] : [...spread(pool, med.doses - 1), model.bed];
    } else if (med.food === 'empty') {
      ts = spread(pool, med.doses).map((t) => Math.max(model.wake, t - 60));
    } else {
      ts = spread(pool, med.doses);
    }
    return ts.slice(0, med.doses).sort((a, b) => a - b);
  });
}

export function distinctTimes(times) {
  return new Set(times.flat()).size;
}

// ---------- diagnosis when nothing fits ----------

const WORDS = ['zero', 'once', 'twice', 'three times', 'four times'];
const RELAX_FOOD = {
  with_meal: 'without food',
  empty: 'without waiting for an empty stomach',
  before_breakfast: 'at another time than 30–60 min before breakfast',
  bedtime: 'at another time than bedtime',
};

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

/** Returns a copy of `input` with one value replaced. */
export function applyPatch(input, patch) {
  const copy = clone(input);
  let obj = copy;
  for (const key of patch.path.slice(0, -1)) obj = obj[key];
  obj[patch.path[patch.path.length - 1]] = patch.value;
  return copy;
}

function shiftClock(str, minutes) {
  const t = parseTime(str);
  if (Number.isNaN(t)) return str;
  return formatTime(t + minutes);
}

function fits(input, nodeLimit, timeLimitMs) {
  const { model } = buildModel(input);
  if (!model) return null;
  const res = solve(model, { nodeLimit, timeLimitMs });
  return res.status === 'ok' ? res : null;
}

/**
 * When no plan exists, tries one change at a time and reports which changes would make a plan possible,
 * plus which spacing rules are part of the conflict. Works on the raw input so suggestions use the
 * person's own words and values.
 */
export function diagnose(input, opts = {}) {
  const nodeLimit = opts.nodeLimit ?? 20000;
  const deadline = now() + (opts.timeLimitMs ?? 1500);
  const dayFixes = [];
  const medFixes = [];
  const tension = [];
  let incomplete = false;

  const tryOne = (copy) => {
    const left = deadline - now();
    if (left <= 0) {
      incomplete = true;
      return null;
    }
    return fits(copy, nodeLimit, Math.min(left, 300));
  };
  // Each fix is a single { path, value } patch so the app can preview it with one click.
  const tryFix = (list, text, path, value) => {
    const patch = { path, value };
    const copy = applyPatch(input, patch);
    const res = tryOne(copy);
    if (res) list.push({ text, distinct: res.distinct, patch });
    return !!res;
  };

  for (const h of [1, 2]) {
    const bed = shiftClock(input.day.bed, h * 60);
    if (tryFix(dayFixes, `Go to bed at ${bed} instead of ${input.day.bed} (allows a later last dose)`, ['day', 'bed'], bed)) break;
  }
  const wake = shiftClock(input.day.wake, -60);
  tryFix(dayFixes, `Get up at ${wake} instead of ${input.day.wake}`, ['day', 'wake'], wake);
  (input.day.meals || []).forEach((meal, mi) => {
    if (!meal.on) {
      if (meal.id === 'breakfast') {
        tryFix(dayFixes, `Turn breakfast back on at ${meal.time}`, ['day', 'meals', mi, 'on'], true);
      }
      return;
    }
    for (const d of [-60, 60]) {
      const t = shiftClock(meal.time, d);
      tryFix(dayFixes, `Have ${meal.label.toLowerCase()} at ${t} instead of ${meal.time}`, ['day', 'meals', mi, 'time'], t);
    }
  });

  // Medicine changes are phrased as questions: only a pharmacist or prescriber can approve them.
  (input.meds || []).forEach((med, i) => {
    const name = String(med.name || `Medicine ${i + 1}`).trim();
    const doses = Number(med.doses);
    if (doses > 1) {
      tryFix(medFixes, `Could ${name} be taken ${WORDS[doses - 1]} a day instead of ${WORDS[doses]}?`, ['meds', i, 'doses'], doses - 1);
    }
    if (med.food && med.food !== 'any') {
      tryFix(medFixes, `Could ${name} be taken ${RELAX_FOOD[med.food] || 'at any time'}?`, ['meds', i, 'food'], 'any');
    }
    const g = Number(med.gapH);
    if (doses > 1 && g >= 2) {
      tryFix(medFixes, `Could ${name} doses be ${g - 1} h apart instead of ${g} h?`, ['meds', i, 'gapH'], g - 1);
    }
  });

  const { model } = buildModel(input);
  (input.rules || []).forEach((r, ri) => {
    const copy = clone(input);
    copy.rules.splice(ri, 1);
    if (model && tryOne(copy)) {
      const mr = model.rules.find((x) => x.id === r.id);
      if (mr) tension.push(ruleText(model, mr));
    }
  });

  return { dayFixes: dayFixes.slice(0, 4), medFixes: medFixes.slice(0, 4), tension, incomplete };
}

// ---------- calendar export ----------

function icsEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// RFC 5545 limits content lines to 75 octets; longer lines continue on the next line after a space.
function foldLine(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > 75) {
      out.push(cur);
      cur = ' ';
      bytes = 1;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localStamp(d) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(d.getHours())}${pad2(d.getMinutes())}00`;
}

/**
 * Builds an iCalendar file with one daily repeating reminder per dose.
 * Times are "floating" local times, so the reminder fires at the same clock time on any phone.
 */
export function toICS(model, times, opts = {}) {
  const start = opts.startDate ? new Date(opts.startDate) : new Date();
  const now = opts.now ? new Date(opts.now) : new Date();
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const base = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TimeApart//Medicine timing plan//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Medicine times (TimeApart)',
  ];
  model.meds.forEach((med, i) => {
    (times[i] || []).forEach((t, k) => {
      const s = new Date(base.getTime());
      s.setMinutes(s.getMinutes() + t);
      const e = new Date(s.getTime());
      e.setMinutes(e.getMinutes() + 5);
      const doseLabel = med.doses > 1 ? ` (dose ${k + 1} of ${med.doses})` : '';
      const desc = `${timingLabel(med.food)}${doseLabel}. Planned with TimeApart — check the plan with your pharmacist.`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${localStamp(base).slice(0, 8)}-${i}-${k}-${t}@timeapart`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${localStamp(s)}`,
        `DTEND:${localStamp(e)}`,
        med.courseDays ? `RRULE:FREQ=DAILY;COUNT=${med.courseDays}` : 'RRULE:FREQ=DAILY',
        `SUMMARY:${icsEscape(`Take ${med.name}${doseLabel}`)}`,
        `DESCRIPTION:${icsEscape(desc)}`,
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${icsEscape(`Take ${med.name}`)}`,
        'TRIGGER:PT0M',
        'END:VALARM',
        'END:VEVENT',
      );
    });
  });
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
