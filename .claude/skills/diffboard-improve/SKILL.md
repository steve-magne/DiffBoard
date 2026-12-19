---
name: diffboard-improve
description: >-
  DiffBoard improvement loop: picks ONE measured gap (truthfulness bench, UX budget, false-positive or judge issue),
  first writes the failing check, applies the minimal fix, proves the absence of regression and opens a PR with the
  metrics delta. Use for "improve DiffBoard", "improvement loop", "handle a false positive", or from the weekly
  scheduled routine.
---

# DiffBoard improvement loop

Principle: **the human owns the truth, you own the code, the deterministic judges have the last word.** A PR from this
loop is only acceptable if it moves a measure or adds one.

## 1. Read the signals

```bash
npm ci && npm run build && npm run bench
gh issue list --label false-positive --state open
gh issue list --label judge --state open
grep -n "it.fails\|known gap" test/viewer.e2e.test.ts
```

Available gaps, by priority:
1. **Critical false negative**: `false-positive` issue of the "Missed finding" kind on a real risk.
2. **False positive / noise / severity**: `false-positive` issue, non-empty entry in `bench/baseline.json`
   (`missed`, `falsePositives`, `overBudget`, `levelGap`).
3. **UX**: `it.fails` or known-gap list in the "UX budgets" block of the e2e test, `judge` issue.
4. **Coverage**: persona or technology absent or thin in `.diffboard-out/bench.md` (e.g. no Python, GraphQL or
   Kubernetes case): add a case.

Without an available gap, run the `diffboard-judge` skill, then stop: report, fix nothing.

Pick **a single** gap. Announce it in one sentence before coding.

## 2. The check first

- Truthfulness: add `bench/fixtures/<kebab-id>.mjs` (format of the existing cases: `base`, `head`, `expected` with
  `tags`, `must`, `mustNot`, `maxFindings`, optional `level`). The smallest repository that reproduces the case. One
  issue → one case, quote its number in the header comment.
- UX: add the assertion in the "UX budgets" block, or turn an `it.fails` into `it`, or remove the tab from the known
  overflow list.
- Run it and **show that it fails** for the right reason.

## 3. Minimal fix

- Conventions of `CONTRIBUTING.md`: determinism, robustness, simplicity (`// ponytail:` for a deliberate limit), both
  languages in `tr(fr, en)`, findings without noise (`critical` = real breakage / loss / vulnerability).
- No new dependency without a written justification in the PR.
- Code diff ≤ ~300 lines excluding bench cases; beyond that, split or suggest an issue instead.
- UI texts: precise and verifiable ("2 dropped columns still read"), never generic ("improved experience",
  "robust solution").

## 4. Forbidden (anti-Goodhart)

- **Never** modify, remove or weaken a `must` / `mustNot` / `maxFindings` / `level` entry of an existing case, nor
  delete a case. If an expectation seems wrong to you: stop and open an issue.
- Only rewrite `bench/baseline.json` (`BENCH_UPDATE=1 npm run bench`) if **every** value stays equal or improves;
  check with `git diff bench/baseline.json`.
- Do not bypass a judge (no `skip`, no raised threshold, no `it.fails` added to hide a regression).

## 5. Proof and PR

```bash
npm run typecheck && npm test && npm run build && npm run demo -- --no-shots
```

Everything must pass. Then, on a dedicated branch, a PR with:

- **Gap handled** (link to the issue or the budget);
- **Check added** (case or assertion);
- **Delta**: `.diffboard-out/bench.md` table before / after, and UX budgets before / after;
- the before / after screenshots of the viewer are added automatically by `.github/workflows/diffboard.yml`.

You never enable auto-merge and never merge: the decision stays human.
