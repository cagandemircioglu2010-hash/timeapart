import {
  DAY,
  FOOD_RULES,
  MAX_MEDS,
  MAX_RULES,
  buildModel,
  solve,
  checkPlan,
  mealRoutinePlan,
  distinctTimes,
  diagnose,
  applyPatch,
  toICS,
  formatTime,
  formatDuration,
  pairText,
  ruleText,
  timingLabel,
} from './solver.js';
import { SAMPLES, SOURCES } from './samples.js';
import { encodeState, decodeState } from './share.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

let state = null;
let lastPlan = null; // { model, times } for print and calendar export
let lastFixes = [];
let preview = null; // Original form state and example selection while a change is previewed
let timer = null;
let idCounter = 0;
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(idCounter++).toString(36)}`;

// ---------- state ----------

function normalize(s) {
  if (!s || typeof s !== 'object' || !s.day || !Array.isArray(s.meds) || !Array.isArray(s.rules)) return null;
  const defaults = SAMPLES.blank.input().day;
  const meals = Array.isArray(s.day.meals) && s.day.meals.length ? s.day.meals : defaults.meals;
  if ([...meals, ...s.meds, ...s.rules].some((record) => !record || typeof record !== 'object' || Array.isArray(record))) return null;
  return {
    v: 1,
    day: {
      wake: String(s.day.wake ?? defaults.wake),
      bed: String(s.day.bed ?? defaults.bed),
      meals: meals.slice(0, 6).map((m, i) => ({
        id: String(m.id ?? `meal${i}`),
        label: String(m.label ?? `Meal ${i + 1}`).slice(0, 30),
        time: String(m.time ?? ''),
        on: !!m.on,
      })),
    },
    meds: s.meds.slice(0, MAX_MEDS).map((m) => ({
      id: String(m.id ?? newId('m')),
      name: String(m.name ?? '').slice(0, 60),
      doses: Number(m.doses) || 1,
      food: FOOD_RULES.some((f) => f.id === m.food) ? m.food : 'any',
      gapH: m.gapH ?? '',
      courseDays: m.courseDays ?? '',
    })),
    rules: s.rules.slice(0, MAX_RULES).map((r) => ({
      id: String(r.id ?? newId('r')),
      a: String(r.a ?? ''),
      b: String(r.b ?? ''),
      beforeH: r.beforeH ?? '',
      afterH: r.afterH ?? '',
    })),
  };
}

function readHash() {
  const h = location.hash;
  if (!h.startsWith('#p=')) return { state: null, bad: false };
  const decoded = normalize(decodeState(h.slice(3)));
  return { state: decoded, bad: !decoded };
}

function writeHash() {
  try {
    history.replaceState(null, '', `#p=${encodeState(state)}`);
  } catch {
    /* address bar update is a convenience only */
  }
}

/** Loads state from the address (#p=…), or an example if there is none. Used at start and when a link is pasted into an open tab. */
function loadFromAddress() {
  const { state: fromHash, bad } = readHash();
  preview = null;
  $('#planner').inert = false;
  if (fromHash) {
    state = fromHash;
    setActiveSample(null);
    $('#sample-note').textContent = 'Showing the plan saved in this link.';
  } else {
    loadSample('antibiotic');
    if (bad) $('#sample-note').textContent = `That link could not be read, so an example is shown. ${SAMPLES.antibiotic.note}`;
  }
  renderForm();
  runPlan();
}

function clearHash() {
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch {
    /* ignore */
  }
}

function setActiveSample(key) {
  $$('[data-sample]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sample === key)));
}

function loadSample(key) {
  state = normalize(SAMPLES[key].input());
  preview = null;
  $('#planner').inert = false;
  setActiveSample(key);
  $('#sample-note').textContent = SAMPLES[key].note;
  clearHash();
}

function medLabel(med, i) {
  return med.name.trim() || `Medicine ${i + 1}`;
}

// ---------- form rendering ----------

function renderForm() {
  const d = state.day;
  $('#day-fields').innerHTML = `
    <div class="day-grid">
      <label class="field"><span>Wake up</span>
        <input type="time" data-k="wake" data-field="day.wake" value="${esc(d.wake)}" required></label>
      <label class="field"><span>Bedtime</span>
        <input type="time" data-k="bed" data-field="day.bed" value="${esc(d.bed)}" required></label>
    </div>
    <div class="meals" role="group" aria-label="Meals">
      ${d.meals
        .map(
          (m) => `
        <div class="meal">
          <label class="check"><input type="checkbox" data-meal="${esc(m.id)}" data-f="on" ${m.on ? 'checked' : ''}> ${esc(m.label)}</label>
          <input type="time" aria-label="${esc(m.label)} time" data-meal="${esc(m.id)}" data-f="time" data-field="meal.${esc(m.id)}" value="${esc(m.time)}" ${m.on ? '' : 'disabled'}>
        </div>`,
        )
        .join('')}
    </div>`;

  $('#med-list').innerHTML = state.meds.length
    ? state.meds
        .map((m, i) => {
          const id = esc(m.id);
          const name = medLabel(m, i);
          return `
      <div class="med-card" data-med-card="${id}" data-single="${Number(m.doses) <= 1}">
        <div class="card-head">
          <span class="card-title">Medicine ${i + 1}</span>
          <button type="button" class="btn btn-ghost" data-action="remove-med" data-id="${id}" aria-label="Remove ${esc(name)}">Remove</button>
        </div>
        <div class="med-grid">
          <label class="field wide"><span>Name</span>
            <input type="text" data-med="${id}" data-f="name" data-field="med.${id}.name" value="${esc(m.name)}" placeholder="e.g. Levothyroxine" autocomplete="off" maxlength="60"></label>
          <label class="field"><span>Times a day</span>
            <select data-med="${id}" data-f="doses" data-field="med.${id}.doses">
              ${[1, 2, 3, 4].map((n) => `<option value="${n}" ${Number(m.doses) === n ? 'selected' : ''}>${n}×</option>`).join('')}
            </select></label>
          <label class="field"><span>When</span>
            <select data-med="${id}" data-f="food" data-field="med.${id}.food">
              ${FOOD_RULES.map((f) => `<option value="${f.id}" ${m.food === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
            </select></label>
          <label class="field gap-field"><span>Min. hours between doses</span>
            <input type="number" data-med="${id}" data-f="gapH" data-field="med.${id}.gapH" value="${esc(m.gapH)}" min="0.25" max="23" step="0.25" inputmode="decimal"></label>
          <label class="field"><span>Course length, days (optional)</span>
            <input type="number" data-med="${id}" data-f="courseDays" data-field="med.${id}.courseDays" value="${esc(m.courseDays)}" min="1" max="365" step="1" inputmode="numeric" placeholder="ongoing"></label>
        </div>
      </div>`;
        })
        .join('')
    : '<p class="empty-note">No medicines yet.</p>';

  const options = (sel) =>
    `<option value="">Choose…</option>${state.meds
      .map((m, i) => `<option value="${esc(m.id)}" ${sel === m.id ? 'selected' : ''}>${esc(medLabel(m, i))}</option>`)
      .join('')}`;

  $('#rule-list').innerHTML = state.rules.length
    ? state.rules
        .map((r, i) => {
          const id = esc(r.id);
          const n = i + 1;
          return `
      <div class="rule-row" data-rule-row="${id}">
        <div class="card-head">
          <span class="card-title">Rule ${n}</span>
          <button type="button" class="btn btn-ghost" data-action="remove-rule" data-id="${id}" aria-label="Remove spacing rule ${n}">Remove</button>
        </div>
        <div class="rule-sentence" role="group" aria-label="Spacing rule ${n}">
          <span class="word">Take</span>
          <select data-rule="${id}" data-f="a" data-field="rule.${id}" aria-label="Rule ${n}: medicine to space out">${options(r.a)}</select>
          <span class="word">at least</span>
          <input type="number" data-rule="${id}" data-f="beforeH" value="${esc(r.beforeH)}" min="0" max="23" step="0.25" inputmode="decimal" aria-label="Rule ${n}: hours before">
          <span class="word">h before or</span>
          <input type="number" data-rule="${id}" data-f="afterH" value="${esc(r.afterH)}" min="0" max="23" step="0.25" inputmode="decimal" aria-label="Rule ${n}: hours after">
          <span class="word">h after</span>
          <select data-rule="${id}" data-f="b" aria-label="Rule ${n}: other medicine">${options(r.b)}</select>
        </div>
      </div>`;
        })
        .join('')
    : `<p class="empty-note">${state.meds.length < 2 ? 'Add at least two medicines to space them apart.' : 'No spacing rules yet. Add one for each “take X hours apart from …” on a label.'}</p>`;
}

function renderSources() {
  $('#source-list').innerHTML = SOURCES.map(
    (s) => `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a><span class="supports">${esc(s.supports)}</span></li>`,
  ).join('');
}

// ---------- form events ----------

function onField(e) {
  const el = e.target;
  if (el.dataset.k) {
    state.day[el.dataset.k] = el.value;
  } else if (el.dataset.meal) {
    const meal = state.day.meals.find((m) => m.id === el.dataset.meal);
    if (!meal) return;
    if (el.dataset.f === 'on') {
      meal.on = el.checked;
      const t = $(`input[data-meal="${CSS.escape(meal.id)}"][data-f="time"]`);
      if (t) t.disabled = !meal.on;
    } else meal.time = el.value;
  } else if (el.dataset.med) {
    const i = state.meds.findIndex((m) => m.id === el.dataset.med);
    if (i < 0) return;
    const med = state.meds[i];
    const f = el.dataset.f;
    if (f === 'doses') {
      med.doses = Number(el.value);
      const card = $(`[data-med-card="${CSS.escape(med.id)}"]`);
      if (card) card.dataset.single = String(med.doses <= 1);
    } else {
      med[f] = el.value;
    }
    if (f === 'name') {
      const label = medLabel(med, i);
      $$(`option[value="${CSS.escape(med.id)}"]`).forEach((o) => {
        o.textContent = label;
      });
      const rm = $(`[data-action="remove-med"][data-id="${CSS.escape(med.id)}"]`);
      if (rm) rm.setAttribute('aria-label', `Remove ${label}`);
    }
  } else if (el.dataset.rule) {
    const r = state.rules.find((x) => x.id === el.dataset.rule);
    if (!r) return;
    r[el.dataset.f] = el.value;
  } else {
    return;
  }
  edited();
  schedulePlan();
}

function edited() {
  lastPlan = null;
  lastFixes = [];
  renderPrint(null);
  setActiveSample(null);
  $('#sample-note').textContent = '';
  writeHash();
}

function schedulePlan() {
  clearTimeout(timer);
  timer = setTimeout(runPlan, 250);
}

function onClick(e) {
  const jump = e.target.closest('[data-jump]');
  if (jump) {
    e.preventDefault();
    focusSection(jump.dataset.jump);
    return;
  }

  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.sample) {
    loadSample(btn.dataset.sample);
    renderForm();
    runPlan();
    if (btn.dataset.sample === 'blank') focusSection('day-panel');
    return;
  }

  if (btn.dataset.focusField) {
    const target = $(`[data-field="${CSS.escape(btn.dataset.focusField)}"]`);
    if (target) target.focus();
    return;
  }

  switch (btn.dataset.action) {
    case 'add-med': {
      if (state.meds.length >= MAX_MEDS) {
        announce(`TimeApart plans up to ${MAX_MEDS} medicines at once.`);
        return;
      }
      const id = newId('m');
      state.meds.push({ id, name: '', doses: 1, food: 'any', gapH: '', courseDays: '' });
      edited();
      renderForm();
      runPlan();
      $(`input[data-med="${CSS.escape(id)}"][data-f="name"]`)?.focus();
      return;
    }
    case 'remove-med': {
      const id = btn.dataset.id;
      const i = state.meds.findIndex((m) => m.id === id);
      if (i < 0) return;
      const name = medLabel(state.meds[i], i);
      const before = state.rules.length;
      state.meds.splice(i, 1);
      state.rules = state.rules.filter((r) => r.a !== id && r.b !== id);
      const dropped = before - state.rules.length;
      edited();
      renderForm();
      runPlan();
      $('[data-action="add-med"]').focus();
      announce(`Removed ${name}${dropped ? ` and ${plural(dropped, 'spacing rule')} that used it` : ''}.`);
      return;
    }
    case 'add-rule': {
      if (state.meds.length < 2) {
        announce('Add at least two medicines first.');
        $('[data-action="add-med"]').focus();
        return;
      }
      if (state.rules.length >= MAX_RULES) {
        announce(`Use at most ${MAX_RULES} spacing rules.`);
        return;
      }
      const id = newId('r');
      state.rules.push({ id, a: '', b: '', beforeH: '', afterH: '' });
      edited();
      renderForm();
      runPlan();
      $(`select[data-rule="${CSS.escape(id)}"][data-f="a"]`)?.focus();
      return;
    }
    case 'remove-rule': {
      state.rules = state.rules.filter((r) => r.id !== btn.dataset.id);
      edited();
      renderForm();
      runPlan();
      $('[data-action="add-rule"]').focus();
      announce('Removed the spacing rule.');
      return;
    }
    case 'apply-fix': {
      const fix = lastFixes[Number(btn.dataset.fix)];
      if (!fix) return;
      preview = {
        text: fix.text,
        before: state,
        sample: $('[data-sample][aria-pressed="true"]')?.dataset.sample,
      };
      state = normalize(applyPatch(state, fix.patch));
      setActiveSample(null);
      $('#planner').inert = true;
      renderForm();
      runPlan();
      focusSection('results-heading');
      return;
    }
    case 'undo-fix': {
      if (!preview) return;
      state = preview.before;
      setActiveSample(preview.sample);
      preview = null;
      $('#planner').inert = false;
      renderForm();
      runPlan();
      focusSection('results-heading');
      return;
    }
    case 'print':
      if (lastPlan && !preview) window.print();
      return;
    case 'ics':
      downloadICS();
      return;
    case 'copy-link':
      copyLink();
      return;
    default:
  }
}

function focusSection(id) {
  const section = document.getElementById(id);
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start' });
}

function setOverview(title, detail, status) {
  $('#overview').dataset.state = status;
  $('#overview-title').textContent = title;
  $('#overview-detail').textContent = detail;
  const jump = $('#jump');
  const needsInputs = status === 'input';
  jump.dataset.jump = needsInputs ? 'day-panel' : 'results-heading';
  jump.href = `#${jump.dataset.jump}`;
  jump.textContent = needsInputs ? 'Edit inputs' : status === 'conflict' ? 'See what conflicts' : 'See the plan';
}

function announce(msg) {
  const live = $('#live');
  live.textContent = '';
  setTimeout(() => {
    live.textContent = msg;
  }, 30);
}

// ---------- planning ----------

function markInvalid(errors) {
  $$('[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
  for (const e of errors) {
    $$(`[data-field="${CSS.escape(e.field)}"]`).forEach((el) => el.setAttribute('aria-invalid', 'true'));
  }
}

function runPlan() {
  clearTimeout(timer);
  const { errors, model } = buildModel(state);
  markInvalid(errors);
  const body = $('#results-body');
  if (errors.length) {
    lastPlan = null;
    body.innerHTML = `
      <div class="error-box" role="alert">
        <strong>Fix ${errors.length === 1 ? 'this' : `these ${errors.length} things`} to see a plan:</strong>
        <ul>${errors.map((e) => `<li><button type="button" class="link-btn" data-focus-field="${esc(e.field)}">${esc(e.message)}</button></li>`).join('')}</ul>
      </div>`;
    renderPrint(null);
    setOverview('Add your timing rules', errors[0].message, 'input');
    return;
  }
  const res = solve(model);
  if (res.status !== 'ok') {
    renderNoPlan(res);
    return;
  }
  const check = checkPlan(model, res.times);
  if (!check.ok) {
    renderNoPlan({ status: 'invalid-result' });
    return;
  }
  renderPlan(model, res, check);
}

function previewBanner() {
  if (!preview) return '';
  return `<div class="status status-bad"><p class="status-sub"><strong>Previewing a change:</strong> ${esc(preview.text)} Undo the preview to return to your original inputs. Confirm any proposed change with your pharmacist or prescriber.
    <button type="button" class="btn btn-secondary" data-action="undo-fix" style="margin-top:8px">Undo this change</button></p></div>`;
}

function anchorText(model, t) {
  if (t === model.wake) return 'on waking';
  if (t === model.bed) return 'at bedtime';
  const meal = model.meals.find((m) => m.t === t);
  if (meal) return `with ${meal.label.toLowerCase()}`;
  const anchors = [
    { t: model.wake, label: 'waking' },
    ...model.meals.map((m) => ({ t: m.t, label: m.label.toLowerCase() })),
    { t: model.bed, label: 'bedtime' },
  ];
  let near = anchors[0];
  for (const a of anchors) if (Math.abs(a.t - t) < Math.abs(near.t - t)) near = a;
  return `${formatDuration(Math.abs(near.t - t))} ${near.t > t ? 'before' : 'after'} ${near.label}`;
}

function needsText(rule, fromA) {
  if (rule.before === rule.after) return `needs ≥ ${formatDuration(rule.before)} apart`;
  const [x, y] = fromA ? [rule.before, rule.after] : [rule.after, rule.before];
  const parts = [];
  if (x > 0) parts.push(`≥ ${formatDuration(x)} before`);
  if (y > 0) parts.push(`≥ ${formatDuration(y)} after`);
  return `needs ${parts.join(' or ')}`;
}

function rel(d) {
  if (d === 0) return 'Same time as';
  return d < 0 ? `${formatDuration(-d)} before` : `${formatDuration(d)} after`;
}

/** Reasons shown under one dose: its own timing rule, spacing from its other doses, and spacing rules. */
function doseReasons(model, chk, times, i, k) {
  const med = model.meds[i];
  const out = [];
  const timing = chk.timing.find((c) => c.med === i && c.k === k);
  if (timing) out.push({ ok: timing.ok, text: timing.text });
  if (med.doses > 1) {
    const ts = times[i];
    const prevT = k > 0 ? ts[k - 1] : ts[ts.length - 1] - DAY;
    const gap = ts[k] - prevT;
    out.push({
      ok: gap >= med.gap,
      text: `${formatDuration(gap)} after ${k > 0 ? `dose ${k}` : 'the previous evening’s last dose'} (needs ≥ ${formatDuration(med.gap)})`,
    });
  }
  chk.rules.forEach((rc) => {
    const r = model.rules[rc.rule];
    for (const p of rc.pairs) {
      if (r.a === i && p.ka === k) {
        out.push({ ok: p.ok, text: `${rel(p.d)} ${model.meds[r.b].name} ${formatTime(p.tb)}${p.wrap ? ' (across midnight)' : ''} — ${needsText(r, true)}` });
      } else if (r.b === i && p.kb === k) {
        out.push({ ok: p.ok, text: `${rel(-p.d)} ${model.meds[r.a].name} ${formatTime(p.ta)}${p.wrap ? ' (across midnight)' : ''} — ${needsText(r, false)}` });
      }
    }
  });
  return out;
}

function brokenLines(model, chk) {
  const lines = chk.counts.map((count) => count.text);
  for (const c of chk.timing) if (!c.ok) lines.push(`${model.meds[c.med].name} at ${formatTime(c.t)}: ${c.text}`);
  for (const g of chk.gaps) if (!g.ok) lines.push(g.text);
  for (const rc of chk.rules) {
    if (rc.ok) continue;
    const p = rc.pairs.find((x) => !x.ok);
    lines.push(`${rc.text}, but ${pairText(model, model.rules[rc.rule], p)}`);
  }
  return lines;
}

function slotsOf(model, times) {
  const map = new Map();
  model.meds.forEach((med, i) =>
    times[i].forEach((t, k) => {
      if (!map.has(t)) map.set(t, []);
      map.get(t).push({ i, k });
    }),
  );
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, doses]) => ({ t, doses }));
}

function renderPlan(model, res, chk) {
  const { times } = res;
  lastPlan = preview ? null : { model, times };
  const naive = mealRoutinePlan(model);
  const naiveChk = checkPlan(model, naive);
  const nd = distinctTimes(naive);
  const slots = slotsOf(model, times);
  const span = model.bed - model.wake;
  const pos = (t) => `calc(14px + (100% - 28px) * ${Math.min(1, Math.max(0, (t - model.wake) / span)).toFixed(4)})`;

  let takeaway;
  if (naiveChk.broken > 0 && res.distinct > nd) {
    takeaway = `${plural(res.distinct - nd, 'extra pill time')} a day keeps the ${plural(naiveChk.broken, 'rule')} the shortcut breaks.`;
  } else if (naiveChk.broken > 0) {
    takeaway = 'At most as many pill times as the shortcut, with every entered rule satisfied.';
  } else if (res.distinct < nd) {
    takeaway = `${plural(nd - res.distinct, 'fewer pill time')} a day than the shortcut, with every rule kept.`;
  } else {
    takeaway = 'The meal-time routine also fits these rules.';
  }

  const naiveBroken = brokenLines(model, naiveChk);
  // For each spacing rule the shortcut breaks, show how the plan keeps it (the closest dose pair).
  const keptLines = naiveChk.rules
    .filter((rc) => !rc.ok)
    .map((rc) => {
      const mine = chk.rules[rc.rule];
      const r = model.rules[rc.rule];
      const closest = mine.pairs.reduce((a, p) => (Math.abs(p.d) < Math.abs(a.d) ? p : a), mine.pairs[0]);
      return `${rc.text}: ${pairText(model, r, closest)}`;
    });
  const mealLegend = model.meals.map((m) => `${m.label[0]} = ${m.label.toLowerCase()}`).join(', ');

  $('#results-body').innerHTML = `
    ${previewBanner()}
    <div class="status status-ok">
      <p class="status-big">${plural(res.distinct, 'pill time')} a day</p>
      <p class="status-sub">
        <span class="badge badge-ok">${chk.total === 1 ? '1 check passes' : `All ${chk.total} checks pass`}</span>
        ${res.optimal ? 'Fewest among the times considered.' : 'Best plan found within the time limit; one with fewer pill times may exist.'}
      </p>
    </div>

    <h3>Compared with a meal-based routine</h3>
    <div class="compare">
      <div class="compare-card ${naiveChk.broken ? 'is-bad' : 'is-ok'}">
        <p class="compare-title">Meal-based shortcut</p>
        <p class="compare-num">${plural(nd, 'pill time')} · ${naiveChk.broken ? `${plural(naiveChk.broken, 'rule')} broken` : 'no rules broken'}</p>
        ${naiveBroken.length ? `<ul>${naiveBroken.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="compare-card is-ok">
        <p class="compare-title">TimeApart plan</p>
        <p class="compare-num">${plural(res.distinct, 'pill time')} · every rule kept</p>
        ${keptLines.length ? `<ul>${keptLines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      </div>
    </div>
    <p class="takeaway">${esc(takeaway)}</p>

    <h3>The day at a glance</h3>
    <p class="tl-legend">Numbered dots are pill times${mealLegend ? `; letters are meals (${esc(mealLegend)})` : ''}.</p>
    <div class="timeline" aria-hidden="true">
      <span class="tl-end">Wake ${formatTime(model.wake)}</span>
      <span class="tl-end right">Bed ${formatTime(model.bed)}</span>
      <div class="tl-bar"></div>
      ${model.meals.map((m) => `<span class="tl-meal" style="left:${pos(m.t)}">${esc(m.label[0])}</span>`).join('')}
      ${slots.map((s, n) => `<span class="tl-pill" style="left:${pos(s.t)}">${n + 1}</span>`).join('')}
    </div>

    <h3>Schedule</h3>
    <ol class="schedule">
      ${slots
        .map(
          (s, n) => `
        <li class="slot">
          <div>
            <div class="slot-time">${formatTime(s.t)}</div>
            <span class="slot-anchor">${esc(anchorText(model, s.t))}${s.t >= DAY ? ' (after midnight)' : ''}</span>
            <span class="slot-num" aria-hidden="true">${n + 1}</span>
          </div>
          <div>
            ${s.doses
              .map(({ i, k }) => {
                const med = model.meds[i];
                const reasons = doseReasons(model, chk, times, i, k);
                return `
              <div class="dose">
                <span class="dose-name">${esc(med.name)}</span>
                <span class="dose-meta">${med.doses > 1 ? `· dose ${k + 1} of ${med.doses} ` : ''}· ${esc(timingLabel(med.food).toLowerCase())}</span>
                <ul class="why" aria-label="Why ${esc(med.name)} is at ${formatTime(s.t)}">
                  ${reasons.map((r) => `<li class="${r.ok ? 'ok' : 'bad'}"><span class="visually-hidden">${r.ok ? 'OK: ' : 'Problem: '}</span>${esc(r.text)}</li>`).join('')}
                </ul>
              </div>`;
              })
              .join('')}
          </div>
        </li>`,
        )
        .join('')}
    </ol>

    ${preview ? '' : `
      <h3>Review and share</h3>
      <p class="next-step">Review the schedule and entered rules with your pharmacist or prescriber. The printable card includes both.</p>
      <div class="actions">
        <button type="button" class="btn btn-primary" data-action="print">Print schedule and rules</button>
        <button type="button" class="btn btn-secondary" data-action="ics">Download calendar reminders (.ics)</button>
        <button type="button" class="btn btn-secondary" data-action="copy-link">Copy link to this plan</button>
      </div>
      <p class="copy-status" id="copy-status" role="status"></p>`}

    <details class="checks">
      <summary>${chk.total === 1 ? 'The 1 check' : `All ${chk.total} checks`}</summary>
      <ul class="check-list">
        ${chk.timing.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${esc(model.meds[c.med].name)} ${formatTime(c.t)}: ${esc(c.text)}</li>`).join('')}
        ${chk.gaps.map((g) => `<li class="${g.ok ? 'ok' : 'bad'}">${esc(g.text)}</li>`).join('')}
        ${chk.rules
          .map(
            (rc) =>
              `<li class="${rc.ok ? 'ok' : 'bad'}">${esc(rc.text)}: ${rc.pairs.map((p) => esc(pairText(model, model.rules[rc.rule], p))).join('; ')}</li>`,
          )
          .join('')}
      </ul>
    </details>`;

  renderPrint(preview ? null : { model, slots });
  const title = `${plural(res.distinct, 'pill time')} a day`;
  setOverview(title, takeaway, 'ready');
  announce(`${title}. ${chk.total === 1 ? '1 check passes.' : `All ${chk.total} checks pass.`}`);
}

function renderNoPlan(res) {
  lastPlan = null;
  renderPrint(null);
  if (res.status === 'unknown' || res.status === 'invalid-result') {
    const title = res.status === 'unknown' ? 'The search ran out of time' : 'The plan could not be verified';
    const detail = 'Review the entered rules or take them to your pharmacist for help.';
    $('#results-body').innerHTML = `${previewBanner()}
      <div class="status status-bad">
        <p class="status-big">${title}</p>
        <p class="status-sub">${detail}</p>
      </div>`;
    setOverview(title, detail, 'conflict');
    announce(title);
    return;
  }

  const diag = diagnose(state);
  lastFixes = [...diag.dayFixes, ...diag.medFixes];
  const fixItem = (f, idx) => `
    <li><span>${esc(f.text)} <span class="fix-gain">→ plan with ${plural(f.distinct, 'pill time')}</span></span>
      <button type="button" class="btn btn-secondary" data-action="apply-fix" data-fix="${idx}" aria-label="Preview: ${esc(f.text)}">Preview</button></li>`;
  const unary = res.unary || [];

  $('#results-body').innerHTML = `
    ${previewBanner()}
    <div class="status status-bad">
      <p class="status-big">No schedule fits all of these rules</p>
      <p class="status-sub">No combination of the times considered satisfied all the entered rules. Review the conflict and any changes the planner found.</p>
    </div>
    ${unary.length ? `<h3>Why</h3><ul>${unary.map((u) => `<li>${esc(u.reason)}</li>`).join('')}</ul>` : ''}
    ${
      diag.tension.length
        ? `<h3>Rules pulling against each other</h3>
           <ul>${diag.tension.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
           <p class="note">${diag.tension.length === 1 ? 'A plan would exist without this rule' : 'Dropping any one of these rules would allow a plan'}, but don’t drop a label rule yourself. Raise ${diag.tension.length === 1 ? 'it' : 'them'} with the pharmacist.</p>`
        : ''
    }
    ${
      diag.dayFixes.length
        ? `<h3>Changes to the day you control</h3><ul class="fix-list">${diag.dayFixes.map((f, i) => fixItem(f, i)).join('')}</ul>`
        : ''
    }
    ${
      diag.medFixes.length
        ? `<h3>Questions for the pharmacist</h3><ul class="fix-list">${diag.medFixes.map((f, i) => fixItem(f, i + diag.dayFixes.length)).join('')}</ul>`
        : ''
    }
    ${
      !diag.dayFixes.length && !diag.medFixes.length && !unary.length
        ? '<p>No single change was enough. Ask the pharmacist to review the whole regimen, or try a longer waking day.</p>'
        : ''
    }
    ${diag.incomplete ? '<p class="note">Not every possible change was tried within the time limit.</p>' : ''}
    <p class="note">“Preview” shows the plan with that one change. It changes this page only.</p>`;
  setOverview('No plan fits every rule', 'Review the conflict and preview changes that could make a schedule possible.', 'conflict');
  announce('No schedule fits all of these rules.');
}

function renderPrint(data) {
  const el = $('#print-card');
  if (!data) {
    el.innerHTML = '';
    return;
  }
  const { model, slots } = data;
  const today = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  el.innerHTML = `
    <h1>Medicine schedule for review</h1>
    <p>Wake ${formatTime(model.wake)} · Bed ${formatTime(model.bed)} · ${esc(model.meals.map((m) => `${m.label} ${formatTime(m.t)}`).join(' · '))}</p>
    <table>
      <thead><tr><th>Time</th><th>Take</th><th>Done</th></tr></thead>
      <tbody>
        ${slots
          .map(
            (s) => `<tr><td><strong>${formatTime(s.t)}</strong>${s.t >= DAY ? ' (next day)' : ''}<br>${esc(anchorText(model, s.t))}</td>
            <td>${s.doses
              .map(({ i, k }) => {
                const med = model.meds[i];
                return `${esc(med.name)}${med.doses > 1 ? ` (dose ${k + 1} of ${med.doses})` : ''} — ${esc(timingLabel(med.food).toLowerCase())}`;
              })
              .join('<br>')}</td><td><span class="box"></span></td></tr>`,
          )
          .join('')}
      </tbody>
    </table>
    <h2>Rules entered</h2>
    <ul>
      ${model.meds.map((med) => `<li>${esc(med.name)} · ${med.doses}× daily · ${esc(timingLabel(med.food))}${med.doses > 1 ? ` · at least ${formatDuration(med.gap)} between doses` : ''}${med.courseDays ? ` · ${plural(med.courseDays, 'day')} entered` : ''}</li>`).join('')}
      ${model.rules.map((r) => `<li>${esc(ruleText(model, r))}</li>`).join('')}
    </ul>
    <p class="small">Prepared on ${esc(today)}. Please review the timing and instructions with a pharmacist or prescriber before using this schedule.</p>`;
}

// ---------- export & share ----------

function downloadICS() {
  if (!lastPlan) return;
  const ics = toICS(lastPlan.model, lastPlan.times, { startDate: new Date() });
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'medicine-times.ics';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  const status = $('#copy-status');
  if (status) status.textContent = 'Calendar file downloaded. Open it on a phone or computer to add daily reminders.';
}

async function copyLink() {
  if (!lastPlan || preview) return;
  writeHash();
  const status = $('#copy-status');
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    if (status) status.textContent = 'Link copied. It contains this plan, so share it only with people who help with care.';
  } catch {
    if (status) {
      status.innerHTML = `Copy this link: <input type="text" readonly value="${esc(url)}" aria-label="Link to this plan" style="margin-top:6px">`;
      const input = status.querySelector('input');
      input.focus();
      input.select();
    }
  }
}

// ---------- start ----------

function init() {
  renderSources();
  loadFromAddress();
  // replaceState() never fires hashchange, so this only runs when someone pastes or follows a different link.
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#p=')) loadFromAddress();
  });

  const form = $('#planner');
  form.addEventListener('input', onField);
  form.addEventListener('change', onField);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    runPlan();
    focusSection('results-heading');
  });
  document.addEventListener('click', onClick);
}

init();
