<div align="center">

# DiffBoard

**Review the impact of a pull request, not just its diff.**

[![CI](https://github.com/steve-magne/DiffBoard/actions/workflows/ci.yml/badge.svg)](https://github.com/steve-magne/DiffBoard/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js ≥ 20.12](https://img.shields.io/badge/node-%E2%89%A5%2020.12-339933.svg)
![No LLM](https://img.shields.io/badge/analysis-100%25%20deterministic-4f46e5.svg)

[Live demo](https://steve-magne.github.io/DiffBoard/demo/) ·
[Quick start](#quick-start) ·
[Documentation](docs/getting-started.md) ·
[GitHub Action](docs/github-action.md)

</div>

For every pull request, DiffBoard generates **an interactive web page** that shows what the PR really changes:
architecture modules touched and impacted, UI pages with before / after screenshots, database migrations and schema,
API contracts, dependencies, infra, security and tests. It also tells you **what you can skim**: lockfiles,
generated files, reformatting, pure renames.

Everything is computed by **100% deterministic** scripts, in your CI: no LLM call, no external service, no per-PR
cost. Reports and PR comments are in **English** by default, and also available in **French** (`lang: fr`).

## The problem

With AI-assisted development, pull requests are more numerous, bigger, and touch more layers at once. Teams end up
with two bad options:

- **review everything**, line by line, and spend most of their time in code review;
- **approve blindly**, hoping the tests catch the rest.

A text diff answers the reviewer's real questions poorly. Which modules are impacted indirectly? Which pages change
visually? Does this migration drop a column the code still reads? Does this API contract break clients? Which files
can I skim?

## The answer

DiffBoard turns the PR into a navigable overview, with a **reading order**:

1. what the PR **says it does** (its description, often written by the agent) **checked against the diff**: quoted files
   and symbols found or missing, changed code never mentioned;
1. an **explainable risk score** (every point is justified) and an estimated review time;
2. **points of attention** ranked by severity, with file and line;
3. one tab per **spectrum** (architecture, UI, data, API…) that highlights impact instead of lines;
4. a **review guide**: contracts → core → UI → config → tests → to skim, with "reviewed" checkboxes;
5. a **summary comment** on the PR, updated on every push, with a link to the report.

## Preview

The [live demo](https://steve-magne.github.io/DiffBoard/demo/) analyzes a realistic PR, "Discounts and payment in
installments", on a Next.js + Prisma + Stripe shop: SQL migration, broken OpenAPI contract, hard-coded secret key,
forbidden dependency between layers, before / after screenshots. A [second demo](https://steve-magne.github.io/DiffBoard/demo/aws/)
covers a Terraform AWS monorepo (Bedrock AgentCore, Lambda, DynamoDB): "Cloud architecture" sheet, stacks to apply, and
the PR description checked against the diff.

Excerpt of the comment posted on the PR:

> ### 🧭 DiffBoard — impact summary
>
> **Risk 🔴 Critical · 84/100** — 27 files · +345 −240 · 11 modules · ⏱ ~19 min review · 66% of the diff to skim
>
> | | Spectrum | Summary |
> |:-:|---|---|
> | 🟠 | Architecture | 11 modules changed, 1 new dependency |
> | 🟠 | UI | 4 pages impacted, 3 components, 1 stylesheet |
> | 🔴 | API & contracts | 3 endpoints, 1 contract, 8 public symbols, 2 breaking changes |
> | 🔴 | Security | 5 points of attention |
> | 🟠 | Tests | 2 test files, 8 sources without tests |

<p align="center">
  <img src="docs/assets/overview.png" alt="Overview: the PR map, before / after screens focused on changed areas, blue bars on changed modules, forbidden dependency in red" width="49%">
  <img src="docs/assets/architecture.png" alt="Architecture: changed files and their neighbors, broken rule and critical area" width="49%">
  <img src="docs/assets/ui.png" alt="UI: impacted pages and before / after screenshots with changed areas" width="49%">
  <img src="docs/assets/database.png" alt="Database: entity-relationship diagram of the touched tables" width="49%">
  <img src="docs/assets/guide.png" alt="Review guide: reading order, reasons and “reviewed” checkboxes" width="49%">
  <img src="docs/assets/files.png" alt="Files (dark theme): diff annotated with the findings of every spectrum" width="49%">
</p>

## What DiffBoard analyzes

| Tab | What is highlighted |
|---|---|
| **Overview** | The PR map in three layers: before / after screens (changed areas outlined), module map and new dependencies, touched tables and columns; Before / After toggle, points of attention, risk score factors |
| **Review guide** | Suggested reading order (contracts → core → UI → config → tests → to skim), reasons, remembered "reviewed" checkboxes |
| **Architecture** | Changed and impacted modules through the multi-language import graph, new dependencies between modules, layer rule violations, introduced cycles, blast radius of files |
| **UI** | Impacted routes and pages (Next.js, Remix, SvelteKit, Nuxt, Astro, Gatsby… conventions), components and props, CSS variables, before / after screenshots with visual diff (pixelmatch) and changed areas outlined |
| **Database** | SQL, Prisma, Rails, Django, Alembic, Knex, TypeORM migrations; rebuilt schema and ER diagram; destructive or locking operations; dropped columns still used |
| **API & contracts** | OpenAPI, GraphQL and Protobuf diffs with breaking changes; Express, NestJS, Next.js, FastAPI, Flask, Django, Spring, Rails, Go endpoints; removed public exports still imported |
| **Dependencies** | npm, pip / Poetry, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet, GitHub Actions; major bumps, removals still imported, summarized lockfiles |
| **Infra & config** | Dockerfile, Compose, CI, Kubernetes, Terraform; environment variables added, removed or undocumented |
| **Cloud architecture** | Sheet shown as soon as a Terraform file changes: resources created, modified, renamed or destroyed by AWS service (Bedrock AgentCore, Lambda, S3, IAM…) and other providers, attributes before → after, data at stake (destruction, forced replacement), resources that depend on them and root stacks of a monorepo reached by a modified module |
| **Security** | Hard-coded secrets (masked values), dangerous code, risky CI (`pull_request_target`, injections, permissions), removed access checks |
| **Tests** | Added and removed cases, changed code without tests, disabled tests (`skip`, `only`, `todo`) |
| **Files** | Full diff of each file with its findings: search, grouping by folder or module, "hide what can be skimmed" and "with findings" filters |

## How it works

```mermaid
flowchart LR
  I["diffboard init<br/>(once)"] --> M[".diffboard/map.yml<br/>versioned project map"]
  A["AI agent (optional)<br/>diffboard-map skill"] -.->|enriches once| M
  P["Pull request"] --> C["GitHub Action<br/>deterministic analysis"]
  M --> C
  C --> R["Standalone HTML report<br/>GitHub Pages or artifact"]
  C --> K["Summary comment<br/>on the PR"]
  K -.->|link| R
```

1. **Once**: `diffboard init` detects modules, layers and stack, then writes `.diffboard/map.yml`. You enrich it
   (names, descriptions, critical areas, rules), by hand or with an AI agent through the provided skill, then you
   commit it.
2. **On every PR**: the GitHub Action reads the git history (base, merge-base, head), rebuilds the before / after
   import graphs and runs eight analyzers in parallel.
3. **Output**: a standalone `index.html` file (the viewer and the data live in the same file, with no network
   dependency), published to GitHub Pages or attached as an artifact, and a sticky comment on the PR.

## Quick start

### GitHub Action, in 2 minutes

1. At the root of your repository, create the project map and the workflow:

   ```bash
   npx --yes diffboard init --github --lang en
   ```

   This creates `.diffboard/map.yml`, `.diffboard/config.yml` (with `lang: en`) and `.github/workflows/diffboard.yml`.

2. Commit, push, open a PR. The workflow boils down to:

   ```yaml
   on:
     pull_request:
       types: [opened, synchronize, reopened, ready_for_review]
   permissions:
     contents: write
     pull-requests: write
   jobs:
     report:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
           with:
             fetch-depth: 0
         - uses: steve-magne/DiffBoard@v1
   ```

3. Public repository: after the first run, enable GitHub Pages (**Settings → Pages → Deploy from a branch →
   `gh-pages` / (root)**). The PR comment reminds you with a direct link until it is done. Every PR is then published
   at `https://<owner>.github.io/<repo>/diffboard/pr-<number>/`.

> [!IMPORTANT]
> The report contains diff excerpts. By default (`deploy: auto`), a **private** repository gets the report as a run
> artifact and nothing is published to GitHub Pages, which would be public outside GitHub Enterprise Cloud.
> See [Report hosting](#report-hosting).

### Local CLI

From any git repository, to compare the current branch to its base (`origin/HEAD`, else `main`):

```bash
npx --yes diffboard report --open
```

Or installed in the project (version pinned by the lockfile): `npm install --save-dev diffboard`, then
`npx diffboard report --open`. From a clone:

```bash
git clone https://github.com/steve-magne/DiffBoard.git
cd DiffBoard && npm ci          # installs and builds (prepare script)
cd ../my-project
node ../DiffBoard/dist/cli.js report --base origin/main --open
```

## Project map

The map gives DiffBoard your team's vocabulary. It is detected automatically when missing, but becomes truly useful
once reviewed.

| Step | Command |
|---|---|
| Detect a first map | `diffboard init` (`--force` to overwrite, `--github` for the workflow, `--skill` for the agent skill, `--lang`) |
| Enrich it once with an AI agent | `diffboard init --skill`, then ask your agent to "enrich the DiffBoard map" |
| Check coverage and errors | `diffboard map` |
| Add new directories | `diffboard map --update` (existing modules are left untouched) |

```yaml
modules:
  - id: payments
    name: Payments
    layer: domain
    paths: ["services/payments/**"]
    description: Stripe integration (payment intents, refunds, webhooks).
    owners: ["@acme/payments"]
    critical: true
rules:
  - { from: ui, to: data, reason: "The UI goes through the API or services, never straight to the database." }
```

The [`skills/diffboard-map`](skills/diffboard-map/SKILL.md) skill guides an agent (Claude Code, Antigravity or any
other) to explore the code, name and describe each module, flag critical areas from `CODEOWNERS` and suggest rules
consistent with the current graph. The agent only steps in **once, on the map**: PR reports never call an LLM. Full
reference: [docs/configuration.md](docs/configuration.md).

## UI screenshots

When the application can be started in CI, DiffBoard captures the pages impacted by the PR on both the base and the
head (Playwright), compares them pixel by pixel and outlines the areas that change.

```bash
diffboard report --json routes.json --quiet                        # impacted routes
diffboard capture --url http://localhost:3000 --from routes.json --out shots/head
diffboard capture --url http://localhost:3001 --from routes.json --out shots/base
diffboard report --shots-base shots/base --shots-head shots/head --open
```

The complete flow, with a workflow that starts the base and head applications:
[docs/ui-captures.md](docs/ui-captures.md).

## Configuration

`.diffboard/config.yml` sets the language, ignored or generated files, sensitive paths, screenshots (URL, routes,
viewports, masks), risk score thresholds and review speed.

```yaml
lang: en                     # or fr: report, comment and viewer
ignore: ["docs/archive/**"]
generated: ["src/api/client/**"]
ui:
  baseUrl: http://localhost:3000
  params: { id: "1", slug: "demo" }
risk:
  thresholds: { medium: 20, high: 45, critical: 70 }
```

The language can also be set per run: `diffboard report --lang fr`, or the `lang` input of the action. Reference:
[docs/configuration.md](docs/configuration.md).

## Report hosting

| `deploy` | Where the report goes | For whom |
|---|---|---|
| `auto` (default) | `gh-pages` if the repository is public, `artifact` if private | Everyone: the right choice without configuration |
| `gh-pages` | `gh-pages` branch, folder `diffboard/pr-<n>/`, served by GitHub Pages | Public repositories, or private Pages (Enterprise Cloud) |
| `artifact` | GitHub Actions run artifact (zip to open locally) | Private repositories, fork PRs |
| `none` | Local folder `report-path` (action output) | Self-hosting: S3, Netlify, internal server… |

Private repository and a direct link from the comment: publish with `deploy: none` to **Cloudflare Pages protected by
Cloudflare Access** ([recipe](docs/github-action.md#example-cloudflare-pages-protected-by-cloudflare-access-private-repositories)).

The report is a static folder (`index.html` and, with screenshots, `shots/`): it can be published anywhere. Details,
fork PRs, cleanup of closed PRs and a GitLab CI example: [docs/github-action.md](docs/github-action.md).

## Determinism and privacy

- **No LLM, no network during analysis.** DiffBoard reads git objects and file contents; it never runs the PR's code
  (only the optional screenshot job starts the application, in your CI).
- **Same inputs, same report, byte for byte.** Dates come from commits, every list is sorted, finding identifiers are
  stable. DiffBoard's CI checks it on every commit.
- **Your code stays with you.** The only network exchanges are the ones you enable: the PR comment (GitHub API) and
  report publication. Recognized secrets are masked everywhere in the report, including the diff of the Files tab,
  and the values of a versioned `.env` file are never copied into it (`KEY=****`). The rest of the diff appears in
  clear text, including a secret of an unknown format: host the report with the same visibility as the code.

## CLI

| Command | Role | Main options |
|---|---|---|
| `diffboard init` | Detects the map → `.diffboard/map.yml` and `config.yml` | `--force`, `--github`, `--skill`, `--lang` |
| `diffboard report` | Generates the standalone HTML report | `--base`, `--head`, `--out`, `--json`, `--markdown`, `--url`, `--pr`, `--title`, `--lang`, `--shots-base`, `--shots-head`, `--no-merge-base`, `--fail-on`, `--open`, `--quiet` |
| `diffboard capture` | Screenshots pages of a running application (Playwright) | `--url`, `--out`, `--routes`, `--from` |
| `diffboard map` | Checks the map (coverage, unknown layers) | `--update` |
| `diffboard comment` | Posts or updates the DiffBoard comment of a GitHub PR | `--body`, `--pr`, `--repo` |

`diffboard --help` prints the details (in French when your system language is French). With
`--fail-on <low|medium|high|critical>`, `report` exits with code 2 when the risk reaches the threshold.

## Known limits

- **Lexical analysis.** Imports, exports, routes and endpoints are extracted with regular expressions, not a
  compiler: computed dynamic imports, dependency injection or reflection may escape the graph.
- **Import graph**: TypeScript / JavaScript (with Vue, Svelte, Astro, CSS / SCSS / Less), Python, Go, Java, Kotlin,
  Scala, Rust, Ruby and PHP. Other languages show up in the diff and the statistics, without a graph.
- **Screenshots**: the application must be startable in CI; dynamic content (dates, avatars, ads) must be masked
  (`ui.mask`) to avoid false positives.
- **Very large PRs**: displayed hunks are truncated beyond the `limits.*` limits; the analysis covers the full diff.
- **Comment**: GitHub only. The CLI and the report work with any forge (see the GitLab CI example).

Found a false positive? [Report it](https://github.com/steve-magne/DiffBoard/issues/new?template=false-positive.yml):
it is the fastest way to make DiffBoard better.

## Development

```bash
npm ci                 # dependencies + build
npm run demo           # demo repository → .diffboard-out/demo-report/index.html
npm run dev            # viewer in dev mode (http://localhost:5173), demo data
npm test               # vitest tests on real temporary git repositories
npm run typecheck      # strict TypeScript (CLI and viewer)
npm run build          # CLI (dist/) and standalone viewer (dist/viewer/index.html)
```

Internal architecture: [docs/architecture.md](docs/architecture.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).
Frequently asked questions: [docs/faq.md](docs/faq.md).

## License

[MIT](LICENSE)
