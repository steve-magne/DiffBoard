# Internals

DiffBoard is a Node.js CLI (TypeScript, ESM) and a Preact viewer compiled into **a single HTML file**. The CLI reads
the git repository, computes a deterministic JSON report, then injects it into the viewer.

```mermaid
flowchart TB
  subgraph Inputs
    G[(Git objects<br/>base · merge-base · head)]
    M[.diffboard/map.yml<br/>project map]
    C[.diffboard/config.yml]
    S[Base/head screenshots<br/>optional]
  end
  G --> X[context.ts<br/>AnalysisContext]
  M --> X
  C --> X
  X --> A1[architecture] & A2[ui] & A3[database] & A4[api] & A5[dependencies] & A6[infra] & A7[security] & A8[tests]
  S --> A2
  A1 & A2 & A3 & A4 & A5 & A6 & A7 & A8 --> R[summary.ts<br/>risk · guide · headlines]
  R --> J[Report JSON]
  J --> H[render/html.ts<br/>standalone viewer]
  J --> MD[render/markdown.ts<br/>PR comment]
```

## Source tree

```
src/
  cli.ts              init, report, capture, map, comment commands (node:util parseArgs)
  git.ts              git calls (neutralized config: prefixes, quotepath, colors)
  diff.ts             unified patch parser → numbered hunks
  classify.ts         nature of files (source, test, migration, lockfile, generated…) and language
  context.ts          builds the AnalysisContext shared by every analyzer
  graph/imports.ts    multi-language import graph (lexical extraction + resolution)
  graph/symbols.ts    exported symbols and their diff (addition, removal, signature)
  map/project.ts      map.yml / config.yml format, file → module resolution
  map/detect.ts       initial detection of modules, layers, stack (init and map-less mode)
  analyzers/*.ts      one analyzer per spectrum (+ db/, api/, deps/ subfolders)
  summary.ts          risk score, review time, reading guide, per-spectrum summaries
  report.ts           orchestration (isolated analyzers: one error does not take down the report)
  render/html.ts      injects the JSON into the compiled viewer
  render/markdown.ts  PR comment
  capture.ts          Playwright screenshots; visual.ts: pixelmatch comparison and regions
  types/              JSON contract of the report, shared with the viewer
viewer/src/
  app.tsx             shell: top bar, anchor menu, single page (one section per tab, #/<tab>)
  tabs/               one tab per spectrum + Overview (the map), Guide, Files
  components/         primitives (Card, badges, FileLink, Findings, DiffView, icons)
```

## The analysis context

`buildContext()` (`src/context.ts`) does all the expensive work once:

1. resolves `head`, then the **merge-base** with `base` (the "three dots" semantics of GitHub PRs);
2. lists the git trees of both commits (`ls-tree`) and reads the useful blobs in **a single** `git cat-file --batch`;
3. loads the map and the configuration **from the head commit** (the PR may change them); without a versioned map,
   `detectMap()` infers one;
4. computes the changed files (`--name-status`, patch, `-w --numstat` to spot pure formatting), their nature, their
   module and their modified exported symbols; hunks stay complete for the analyzers;
5. builds the full import graph of the head, then the one of the base **incrementally**: only modified files are
   re-analyzed, unless resolution may differ (target missing from the base, file removed or renamed, manifest changed).

`buildReport()` (`src/report.ts`) then runs the eight analyzers on this context, then serializes a copy of the files:
hunks capped by `limits.*` and masked secrets (`redact`, values of real `.env` files replaced with `****`).

## Import graph

`src/graph/imports.ts` extracts imports with regular expressions (comments stripped) and resolves them to files of the
repository:

| Language | Resolution |
|---|---|
| TypeScript / JavaScript, Vue, Svelte, Astro | relative paths, extensions and `index`, ESM convention `./x.js` → `x.ts`, `paths` / `baseUrl` of tsconfig / jsconfig (the closest to the file wins), `@/` and `~/` aliases, workspace packages |
| CSS / SCSS / Less | `@import`, `@use`, `@forward` |
| Python | absolute (roots `''`, `src/`, `pyproject.toml` folders) and relative, submodules of `from x import y` |
| Go | module paths declared in `go.mod` files |
| Java / Kotlin / Scala | index by package path, `*` and `static` imports |
| Rust | `mod x;`, `use crate::`, `super::`, `self::` |
| Ruby, PHP | `require_relative`, PSR-4 from `composer.json` |

External packages are ignored (the Dependencies spectrum takes care of them). The limit is deliberate: no AST, hence
no resolution of computed imports or dependency injection.

## Project map

A **module** is a set of globs (picomatch). For a file, the glob with the longest static prefix wins; an unmapped file
falls into a synthetic `~<root folder>` module. **Layers** order the modules (the architecture graph draws them as
lanes) and `from → to` **rules** (layer or module) flag new forbidden dependencies. `critical` (module or globs)
weighs in the risk score.

## Risk score and guide

`summary.ts` adds up capped factors, each justified in the report:

| Factor | Points |
|---|---|
| Diff size (lines to review, excluding files to skim) | ≤ 20, logarithmic |
| Spread (touched modules) | ≤ 10 |
| Critical areas touched | 15 + 2 per additional file, ≤ 20 |
| Critical findings | 10 each, ≤ 35 |
| Warnings | 3 each, ≤ 15 |
| Blast radius (transitive dependents of the most central file) | ≤ 10, logarithmic |
| Source code added without tests | ≤ 10, proportional |

Levels: `medium` ≥ 20, `high` ≥ 45, `critical` ≥ 70 (adjustable). The **guide** puts each file in a group (contracts →
core → UI → config → tests → docs → to skim) then sorts it by severity, number of dependents and size.

## Determinism

- The report date is that of the head commit, never the execution time.
- Every list is sorted; finding identifiers are derived from the content (`db.drop-column:user.phone`).
- No network call nor randomness during analysis. DiffBoard's CI generates the demo twice and compares the outputs
  byte for byte.

## Rendering

`npm run build:viewer` produces `dist/viewer/index.html` (Vite + `vite-plugin-singlefile`) with a data marker.
`renderHtml()` injects the JSON into it, escaping `<` (impossible to close the `<script>` tag): the report opens
offline, from an artifact, GitHub Pages or any static hosting. Screenshots, when there are any, are copied next to it
in `shots/`.

## Judges and improvement loop

DiffBoard improves through an agentic loop **outside the product**: the report stays 100% deterministic, the LLM only
steps in to evolve the code. Rule: the human owns the truth, the agent owns the code, the deterministic judges have the
last word.

| Judge | Where | What it measures | Role |
|---|---|---|---|
| Truthfulness bench | `test/bench.test.ts`, `bench/fixtures/*.mjs` | recall (`must`), false positives (`mustNot`), noise (`maxFindings`), risk calibration (`level`), by persona and technology | merge gate, ratchet on `bench/baseline.json` |
| UX budgets | "UX budgets" block of `test/viewer.e2e.test.ts` | critical finding visible without scrolling and reachable in one click, no overflow at 390 px, accessible names, viewer weight | merge gate; known gaps as `it.fails` |
| Persona panel | `.claude/skills/diffboard-judge` skill | what the judges do not measure yet | advisory: every problem must come with its deterministic check |
| Human | PR review, `false-positive` issues, CODEOWNERS of `bench/` | the ground truth | merge |

A bench case is a small repository (`base`, `head`) and its expectations. The `must` / `mustNot` patterns apply to
`<severity>:<id>` with `*` as a wildcard (`critical:database.drop-column:*`, `api.*`). The ratchet compares each case
with the baseline: a new case must be perfect, a known case must not regress. `BENCH_UPDATE=1 npm run bench` rewrites
the baseline, which is reviewed in the PR.

The loop (`.claude/skills/diffboard-improve` skill, also exposed to Antigravity through `.agents/skills.json`) handles
**one** gap per PR: it first writes the failing check, applies the minimal fix, proves the absence of regression and
publishes the metrics delta. It is not allowed to weaken an existing expectation of the corpus.

The **lenses** of the viewer (`viewer/src/lens.ts`) apply the same grid to the product: a persona or a language
restricts the points of attention and the review guide to what concerns it.

## Adding an analyzer

1. Describe the result in `src/types/<spectrum>.ts` (with `findings: Finding[]`) and add it to `Report`.
2. Implement `analyzeX(ctx: AnalysisContext): Promise<XResult>` in `src/analyzers/x.ts`: read through `ctx.files`,
   `ctx.readHead` / `ctx.readBase`, `ctx.graph`; findings via `finding()`; sorted lists.
3. Plug it into `src/report.ts` (with its empty result in `EMPTY`) and its summary into `headline()`
   (`src/summary.ts`).
4. Add the tab in `viewer/src/tabs/` and register it in `viewer/src/tabs/index.ts`.
5. Test with `makeContext(baseFiles, headFiles)` (`test/helpers.ts`), which creates a real temporary git repository.
