# TimeApart

**Fewer pill times. Every timing rule checked.**

TimeApart is a browser tool for family caregivers who manage several medicines for someone else. Enter the waking day, the medicines and the spacing rules from their labels (for example *“take 2 hours before or 6 hours after calcium”*). TimeApart searches for the **fewest daily pill times that satisfy the rules entered**. When no schedule fits, it explains the conflict and lets you preview possible changes to discuss with a pharmacist. The browser considers a 15-minute grid and key times around meals.

**Live demo:** https://cagandemircioglu2010-hash.github.io/timeapart/

![TimeApart plan compared with the meal-time shortcut](docs/screenshots/01-plan-vs-shortcut.png)

> Planning aid, not medical advice. TimeApart does not know drug interactions; it only applies the rules that are entered. Any new schedule should be confirmed with a pharmacist or prescriber.

---

## The problem

- Many older adults take several medicines at once. In the U.S., the share of adults 65+ who took five or more prescription drugs in the past 30 days rose from 33.3% (2001–2004) to 43.0% (2017–March 2020) ([CDC, Health, United States](https://www.cdc.gov/nchs/hus/topics/rx-drug-use.htm)).
- Labels contain timing rules that interact. Levothyroxine should be taken 30–60 minutes before breakfast and at least 4 hours apart from calcium carbonate ([LEVOXYL prescribing information](https://www.pfizermedical.com/levoxyl/drug-interactions)). Calcium carbonate is absorbed best with food ([NIH ODS](https://ods.od.nih.gov/factsheets/Calcium-Consumer/)). Calcium, iron or zinc products should be taken at least 6 hours before or 2 hours after ciprofloxacin ([MedlinePlus](https://medlineplus.gov/druginfo/meds/a688016.html)).
- Fewer administration times is a recognised goal. In the SIMPLER cluster-randomised trial in residential aged care, a structured pharmacist-led simplification reduced daily medication administration times ([PubMed 32179001](https://pubmed.ncbi.nlm.nih.gov/32179001/)).
- Popular free medication apps focus on reminders and interaction alerts. None of the app listings reviewed while planning this project described computing a timetable that satisfies spacing rules like these.

The everyday moment: a new prescription (say, a 7-day antibiotic) arrives with a spacing rule that collides with the existing routine. The caregiver has to rework the whole day on paper. The obvious shortcut, “take everything with meals”, quietly breaks rules.

## Try it in 60 seconds

1. Open the [live demo](https://cagandemircioglu2010-hash.github.io/timeapart/). **New antibiotic** compares a three-time shortcut that breaks two spacing rules with a four-time plan that passes all 11 checks. Select **See the plan** to see why each dose was placed where it was.
2. Select **Simpler routine**. With different fictional instructions, the solver reduces a valid three-time routine to two times by grouping compatible doses.
3. Select **Rules that can’t fit**. The app points to the conflicting spacing rule. Preview the later bedtime, then undo it to restore the original plan. Preview changes stay temporary.
4. Select **Print schedule and rules** on a verified plan to see the handoff for pharmacist review. **Start blank** opens the editor. Verified plans can also be downloaded as calendar reminders (`.ics`) or shared with someone helping with care.

| Every dose explains its time | When nothing fits, the conflict is named |
| --- | --- |
| ![Schedule with reasons](docs/screenshots/02-schedule-with-reasons.png) | ![Conflict explained](docs/screenshots/03-conflict-explained.png) |
| **One-click preview of a suggested change** | **Printable schedule for pharmacist review** |
| ![Preview a fix](docs/screenshots/05-preview-a-fix.png) | ![Print card](docs/screenshots/06-print-card.png) |

![Phone layout](docs/screenshots/04-phone-layout.png)

## How it works

All logic lives in [`src/solver.js`](src/solver.js) and runs in the browser.

1. **Model.** Times are minutes after midnight on a 15-minute grid, plus meal-relative times (meal, 30 and 60 minutes before, 2 hours after), between wake-up and bedtime. A bedtime after midnight is supported.
2. **Per-dose rules** narrow each dose's allowed times:
   - *with a meal* means at a meal time;
   - *empty stomach* means at least 1 h before or 2 h after every meal;
   - *30–60 min before breakfast* requires an enabled breakfast time;
   - *at bedtime*;
   - *any time*.
3. **Pairwise rules:**
   - Doses of the same medicine keep a minimum gap, including the overnight gap back to the next morning's first dose.
   - A two-direction spacing rule is checked against every dose pair, including neighboring days. A before-only or after-only rule orders the dose pairs within the same waking day, which can extend past midnight.
4. **Search.** A depth-first branch-and-bound search with forward checking:
   - It always places the most constrained dose next.
   - It tries already-used pill times first.
   - Phase 1 proves the minimum number of distinct pill times, using a lower bound: a medicine with *r* doses left needs *r* different times, and only the used times still open to it can be reused.
   - Phase 2 keeps that count and, within a short time budget, moves pills next to waking, meals or bedtime, because routines tied to anchors are easier to remember.
   - If the search budget runs out, the result is labelled “best found”, not “fewest possible”.
5. **Independent checker.** `checkPlan` re-validates any plan from the rules alone, without using the solver's internals. It produces the ✓/✗ explanations and the “shortcut” comparison.
6. **Diagnosis.** When nothing fits, `diagnose` re-runs the solver with one change at a time and reports the changes that make a plan possible:
   - changes to the day: bedtime, wake-up, meal times;
   - changes to medicines, phrased as questions for the pharmacist: fewer doses, different food timing, a shorter gap.

   It also reports which spacing rules a plan would exist without.

### Worked example (checked by hand)

For the **New antibiotic** example (wake 06:30, bed 22:30, meals at 07:30, 12:30 and 18:30):

- Levothyroxine must be at 06:30–07:00.
- Metformin, twice with meals at least 8 h apart, can only be breakfast + dinner (07:30, 18:30).
- Calcium cannot be at breakfast, because it must be 4 h from levothyroxine.
- If calcium were at dinner, both ciprofloxacin doses would have to fall before 16:30, which breaks their 10 h gap. So calcium goes at lunch (12:30), and ciprofloxacin fits at 06:30 and 18:30.

That needs 4 pill times, and no plan can use fewer. The solver returns exactly this, and the test suite asserts it.

## Testing

```bash
npm test
```

The suite needs Node 18 or newer and no dependencies. It covers:

- the hand-worked four-time optimum, the two rules the shortcut breaks, and the separate example that reduces a valid three-time routine to two;
- the infeasible example, its diagnosis (bedtime 00:30 works; 23:30 does not), and the conflicting rule;
- one-sided and two-sided spacing, including exact boundaries, reversed order and simultaneous doses;
- the empty-stomach window edges, spacing across midnight, and a missing or out-of-order breakfast;
- input validation (missing gaps, duplicate names, a rule that uses the same medicine twice, impossible days);
- **brute-force cross-check:** for 120 random small regimens, an exhaustive search validated by the independent checker gives the same minimum as the solver, and the same verdict when no plan exists;
- calendar export (one repeating event per dose, course length, 75-octet line folding) and share-link round trips.

A GitHub Actions workflow runs the tests on every push.

## Run locally

There is no build step. Serve the folder with any static file server, for example:

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080. ES modules need a server; opening `index.html` directly from disk will not load them.

## Data and privacy

- The examples are **fictional**. Their timing rules come from the public sources listed on the page and above. Dose counts, gaps and course length are illustrative.
- Nothing is uploaded and there are no accounts, cookies, analytics or third-party scripts. When a plan is edited or shared, it is stored only in the URL fragment (after `#`), which browsers do not send to the server. Anyone with a shared link can read the plan in it.

## Limitations

- TimeApart only knows the rules it is given. It does not check drug interactions or doses.
- It plans one repeating day. Weekly, alternate-day or tapering schedules are not modelled.
- “With a meal” means at the start of a meal, and “empty stomach” uses the common 1 h before / 2 h after convention. Individual labels can differ.
- The search uses a 15-minute grid plus key times around meals. A schedule can exist at a minute the grid does not cover.
- Very large regimens (around 8 or more medicines with several doses each) can hit the in-browser time limit. The result is then labelled “best found”.
- The interface is English-only, and nothing is saved beyond the URL.

## Built with

Plain HTML, CSS and JavaScript (ES modules), the Node.js built-in test runner, and GitHub Pages hosting. There are no third-party libraries, fonts or images.

This project was created during LaunchPad Hacks (submission window October 16 – December 4, 2026). It contains no pre-existing code.

## License

[MIT](LICENSE)
