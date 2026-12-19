# Getting started

This guide goes from installation to the first report published on a pull request. Allow ten minutes, five of them
to review the project map.

## Prerequisites

- **Node.js 20.12 or later** and **git** on the `PATH`.
- A git repository with its history: DiffBoard compares the base and the head of a PR, so it needs both commits
  (in CI: `actions/checkout` with `fetch-depth: 0`).
- Optional, for UI screenshots: [Playwright](https://playwright.dev) and a Chromium browser.

## Install DiffBoard

Pick one of three ways:

| Method | Command | When to use it |
|---|---|---|
| On the fly | `npx --yes diffboard <command>` | Quick try, nothing installed in the project |
| Development dependency | `npm install --save-dev diffboard` then `npx diffboard <command>` | Regular use, version pinned by the lockfile, screenshots |
| Clone | `git clone https://github.com/steve-magne/DiffBoard.git && cd DiffBoard && npm ci` then `node /path/to/DiffBoard/dist/cli.js <command>` | Contributing, modified version |

`npm ci` builds DiffBoard automatically (`prepare` script). Below, `diffboard` stands for any of these three forms.
To pin a version: `npx diffboard@1.0.0`. Development version (`main` branch):
`npx --yes github:steve-magne/DiffBoard`.

## 1. Initialize the project map

At the root of the repository to analyze:

```bash
diffboard init
```

```text
DiffBoard · initializing the project map (35 files)

  Stack     : Next.js, React, Prisma, SQL, OpenAPI
  Languages: ts (11), tsx (10)
  Modules   : 15 · layers: ui, api, domain, data, shared, infra, tests

  ✔ .diffboard/map.yml
  ✔ .diffboard/config.yml
```

`init` infers modules from the directory tree (npm / pnpm / yarn workspaces, lerna, `go.work` and Cargo included),
guesses the layer of each module from directory names and flags as critical the paths that suggest authentication or
payment. The CLI messages and the generated files follow your system language (`--lang en|fr` to choose). Options:

- `--github` adds the `.github/workflows/diffboard.yml` workflow;
- `--skill` adds the `.claude/skills/diffboard-map/SKILL.md` agent skill and declares it in `.agents/skills.json` (Claude Code and Antigravity);
- `--force` overwrites existing files (without it, nothing is overwritten).

Without `.diffboard/map.yml`, each report detects a map on the fly: everything works, but with directory names instead
of your team's vocabulary, and without rules or critical areas.

## 2. Review the project map

Open `.diffboard/map.yml` and check, for each module:

- `name`: a meaningful name ("Payments" rather than "services/payments");
- `description`: one or two sentences about its responsibility and the data it handles;
- `layer`: the layer (UI, API, domain, data…);
- `critical: true` on areas where a mistake is expensive, and `owners` to know who should review.

Then add a few **dependency rules** (`rules`), for instance "the UI never imports the data layer". Every PR that
introduces a forbidden dependency will be flagged.

To delegate this work to an AI agent (Claude Code, Antigravity or any other), install the skill with
`diffboard init --skill`, then ask "enrich the DiffBoard map". The agent explores the code once, writes the
descriptions, suggests rules consistent with the current graph and validates the result. PR reports remain
deterministic.

The full format reference is in [configuration.md](configuration.md).

## 3. Check coverage

```bash
diffboard map
```

The command lists the modules (file count, layer, critical area, missing description), computes the share of covered
files and reports errors: unknown layer, rule that targets neither a layer nor a module. In that case it exits with an
error (code 1).

After a reorganization, `diffboard map --update` adds the uncovered directories without touching existing modules.
Then commit the map:

```bash
git add .diffboard/ && git commit -m "chore(diffboard): project map"
```

## 4. First local report

On a feature branch:

```bash
diffboard report --open
```

DiffBoard compares `HEAD` to the merge-base of the base branch (`--base`, else `base` from `config.yml`, else
`origin/HEAD`, then the first existing branch among `origin/main`, `main`, `origin/master`, `master`,
`origin/develop` and `develop`), writes `diffboard-report/index.html` and opens it in the browser.
The terminal prints a summary:

```text
DiffBoard · ff40865…0632980 · 27 files (+345 −240)
Risk critical (84/100) · ~19 min review · 4 file(s) to skim

  ▲ Architecture     11 modules changed, 1 new dependency
  ● API              3 endpoints, 1 contract, 8 public symbols, 2 breaking changes
  ● Security         5 points of attention
```

Useful options:

| Option | Effect |
|---|---|
| `--base origin/main` | Base branch or commit |
| `--head <ref>` | Analyzed commit (default: `HEAD`) |
| `--no-merge-base` | Compares base and head directly, without merge-base |
| `--out <dir>` | Output folder (default: `diffboard-report`) |
| `--json report.json` | Also writes the raw report, for your own scripts |
| `--markdown comment.md` | Writes the Markdown summary (the PR comment) |
| `--fail-on high` | Exit code 2 if the risk reaches this level |
| `--lang fr` | Report language (`en` by default) |

Add `diffboard-report/` to your `.gitignore`.

## 5. Wire up CI

```bash
diffboard init --github
```

Commit the created workflow and open a PR: DiffBoard publishes the report and a summary comment. By default
(`deploy: auto`), a public repository is published to the `gh-pages` branch — then enable GitHub Pages after the first
run (**Settings → Pages → Deploy from a branch → `gh-pages` / (root)**) — and a private repository gets the report as a
run artifact, so private code is never exposed.

Private repository, fork PRs, other hosting options, GitLab CI: see [github-action.md](github-action.md).

## 6. Read a report

An efficient path:

1. **Overview**: the PR map, from top to bottom like the application layers — the screens that change (thumbnails
   focused on the changed areas), the module map (click a module for details), the touched tables and columns.
   "Before" replays the three layers on the base. Then come the points of attention and the risk score factors.
2. **Review guide**: the suggested reading order. Tick "reviewed" as you go (remembered in the browser).
   The "to skim" section gathers what does not deserve a careful read.
3. **Spectrum tabs** concerned: the navigation shows the number of findings colored by severity and dims the spectra
   the PR does not touch.
4. **Files**: the full diff, when you need to go down to the line.

The report is a single page: the left menu stays on screen, highlights the section being read and jumps to it in one
click. Each section has an address (`index.html#/architecture`): the links of the PR comment lead straight to the right
place.

## What next

- [UI screenshots](ui-captures.md): visually compare pages before / after.
- [Configuration](configuration.md): ignored or generated files, risk thresholds, screenshots.
- [Internals](architecture.md): pipeline, risk score, adding an analyzer.
- [FAQ](faq.md).
