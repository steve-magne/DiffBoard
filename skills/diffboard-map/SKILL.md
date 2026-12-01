---
name: diffboard-map
description: >-
  Enriches a repository's DiffBoard project map (.diffboard/map.yml) once, by exploring the code: module names and
  descriptions, layers, critical areas, owners (CODEOWNERS) and dependency rules. Use when the user asks to initialize,
  enrich, complete, reorganize or fix the DiffBoard map, right after "diffboard init", or when "diffboard map" reports
  modules without description or low coverage. Not used to produce PR reports, which remain 100% deterministic.
---

# Enrich the DiffBoard project map

For every pull request, DiffBoard generates an impact report **without any LLM call**. To speak the team's language, it
relies on a versioned project map, `.diffboard/map.yml`: modules, layers, critical areas and dependency rules.
`diffboard init` detects a first version from the directory tree; your role is to make it accurate and telling,
**once**. Afterwards, every report reads it as is, deterministically.

What the map changes in reports:

- module names and descriptions appear in the Architecture tab and the review guide;
- layers structure the graph; `rules` produce "forbidden dependency" alerts;
- `critical` and `owners` raise the risk score and say who should review;
- an unmapped file is flagged as such: good coverage avoids that noise.

## Golden rules

1. **Never invent a path.** Every `paths` glob must match tracked files: check with `git ls-files '<glob>'` (at least
   one line). No module "planned for later".
2. **Keep ids stable.** Existing ids are referenced by rules and by the report history: do not rename them, even if
   imperfect; change `name` instead. New ids: kebab-case derived from the path (`billing-api`, `web-checkout`).
3. **Only modify `.diffboard/`.** No code change, no added dependency, no commit without consent.
4. **Describe what you have read.** A description comes from opened files (README, entry points, exports), not from the
   folder name. If unsure, write less rather than wrong.
5. **No secret** in the map: neither environment values nor sensitive internal URLs.
6. Write in English, unless the project is documented in another language (then follow the README's).

## DiffBoard command

Use `npx diffboard` if DiffBoard is installed in the project, else `npx --yes diffboard`.
The examples below write `npx diffboard`.

## Steps

### 1. Take stock

```bash
ls .diffboard/ 2>/dev/null
```

- No `.diffboard/map.yml`: run `npx diffboard init` (without `--force`, which would overwrite existing work).
- Existing map: run `npx diffboard map --update` to add the uncovered directories without touching existing modules.

Then note the starting situation:

```bash
npx diffboard map
```

The command lists each module (file count, layer, `critical`, `no description`), the coverage and the errors (`✖`). A
`!` in front of a module means no file is assigned to it.

### 2. Explore the code

- Read the README, `docs/`, ADRs and manifests (`package.json` and workspaces, `pyproject.toml`, `go.mod`,
  `Cargo.toml`, `pom.xml`…).
- Skim the tree: `git ls-files | cut -d/ -f1-3 | sort | uniq -c | sort -rn | head -60`.
- For each module, open 2 to 5 representative files: entry point, `index` file, main exports, data models, routes.
- To see the real dependencies between modules, take a snapshot of the working directory and generate an empty-diff
  report (the map being edited is taken into account):

```bash
git add .diffboard/                      # stages the map, without committing
SNAP="$(git stash create)"; SNAP="${SNAP:-HEAD}"   # temporary commit: neither files nor the stash stack change
OUT="$(mktemp -d)"
npx diffboard report --base "$SNAP" --head "$SNAP" --out "$OUT" --json "$OUT/report.json" --quiet
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
for (const m of r.architecture.modules) console.log(`${m.id.padEnd(28)} ${String(m.fileCount).padStart(5)} files · fan-in ${m.fanIn} · fan-out ${m.fanOut}`);
console.log("");
for (const e of r.architecture.edges) console.log(`${e.from} → ${e.to} (${e.weight} import(s))${e.violation ? "  ✖ " + e.violation : ""}`);
' "$OUT/report.json"
```

Run this block again after every significant change to the map.

### 3. Modules

For each module:

- `name`: 2 to 4 words, in the team's business vocabulary ("Payments", "Product catalog", "Generated API client"), not
  the folder name.
- `description`: 1 to 2 sentences. Its responsibility, the data it handles and, if useful, who it exchanges with.
  Example: "Computes discounts and payment instalments. Reads orders and promo codes, writes the schedules."
- `layer`: the id of a declared layer (step 4).
- **Split** a module that is too big (beyond about 150 files, or several distinct responsibilities) into submodules by
  subdirectory. The most specific glob wins: you can declare `src/billing/**` next to a `src/**` module without
  modifying the latter.
- **Merge** tiny modules (1 or 2 files) into the neighboring module with the same responsibility; keep the id of the
  remaining module and add the paths of the absorbed one to its `paths`.
- Scattered root files or tooling: attach them to an `infra` or `tooling` module rather than leaving them unmapped.

### 4. Layers

Default layers, from top to bottom: `ui`, `api`, `domain`, `data`, `shared`, `infra`, `tests`, `docs`. Keep the useful
ones, remove those no module uses, add some only if the architecture requires it (e.g. `workers`, `mobile`). The order
of `layers` is the display order of the graph.

### 5. Critical areas and owners

- `critical: true` on modules where a mistake is expensive: authentication, authorization, payment, billing, personal
  data, cryptography, production migrations.
- `critical:` (list of globs at the root of the file) for specific files outside those modules, e.g.
  `src/config/security.ts`.
- `owners` from `CODEOWNERS` (`.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`): for each module, the owners of
  the last rule covering its paths (CODEOWNERS semantics). Without CODEOWNERS, do not invent a team: leave `owners`
  out.

### 6. Dependency rules

Suggest rules **consistent with the current graph** (step 2): a rule already violated today would raise an alert on
every PR touching those files. If a violation exists, report it to the user and let them choose: fix the code later,
add an `allow: true` exception, or drop the rule.

- `from` and `to` are layer or module ids; the most specific rule wins (module > layer).
- Each rule has a short `reason`, readable by a reviewer.
- An `allow: true` rule between two modules creates an exception to a ban between their layers.

Typical rules (to adapt):

```yaml
rules:
  - { from: ui, to: data, reason: "The UI goes through the API or services, never straight to the database." }
  - { from: domain, to: ui, reason: "The domain does not depend on the UI." }
  - { from: data, to: api, reason: "The data layer knows nothing about HTTP transport." }
  - { from: shared, to: domain, reason: "Shared utilities stay free of business logic." }
```

### 7. Validate

```bash
npx diffboard map
```

Iterate until you get: exit code 0, no `✖` line, no module marked `!`, no `no description`, and at least 95% coverage
(the rest must be justifiable: root files, assets). Check that the YAML stays readable: one line per module in `{ … }`
style or block style, consistently.

You can show the result on the current branch: `npx diffboard report --open`.

### 8. Wrap up

Summarize for the user: modules renamed, described, split or merged; critical areas and owners; suggested rules and
existing violations spotted. Then **suggest** (without running it) a commit:

```bash
git add .diffboard/ && git commit -m "chore(diffboard): enrich the project map"
```

## Reference format

```yaml
version: 1
project:
  name: acme-shop
  description: Online shop (Next.js, Prisma, Stripe)
layers:
  - { id: ui, name: UI }
  - { id: api, name: API }
  - { id: domain, name: Domain }
  - { id: data, name: Data }
modules:
  - id: payments
    name: Payments
    layer: domain
    paths: ["services/payments.ts", "services/payments/**"]
    description: Stripe integration (payment intents, refunds, webhooks).
    owners: ["@acme/payments"]
    critical: true
  - id: components
    name: Components
    layer: ui
    paths: ["components/**"]
    description: Reusable React components of the design system.
rules:
  - { from: ui, to: data, reason: "The UI goes through the API or services." }
critical:
  - "src/config/security.ts"
```

- `paths`: picomatch globs; a path without wildcard covers the file or the whole directory (`src/api` = `src/api/**`).
- Full reference: `docs/configuration.md` of the DiffBoard repository.

## What this skill does not do

- It does not generate PR reports: those are produced by deterministic scripts, without LLM or network.
- It does not have to be run on every PR. Redo it after a major reorganization; in between,
  `npx diffboard map --update` is enough for new directories.
- A PR that later relaxes the map (rule removed, exception added, critical area dropped) is flagged in its report: the
  map is a guardrail reviewed like code.
