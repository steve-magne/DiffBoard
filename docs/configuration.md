# Configuration

DiffBoard reads two versioned files, both optional:

| File | Role | Created by |
|---|---|---|
| `.diffboard/map.yml` | **Project map**: modules, layers, critical areas, dependency rules | `diffboard init` |
| `.diffboard/config.yml` | **Configuration**: ignored or generated files, screenshots, risk thresholds, limits | `diffboard init` (copy of [`templates/config.yml`](../templates/config.yml)) |

> [!NOTE]
> For a report, both files are read **from the head commit** of the PR: they evolve with the code and are reviewed like
> it. A PR that relaxes the map (rule removed, exception added, critical area dropped) is flagged in the Architecture
> tab. The `map` and `capture` commands, and the `base` option of `report`, read the working directory.

## Project map: `.diffboard/map.yml`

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
  - { id: shared, name: Shared }
  - { id: infra, name: Infra & config }
  - { id: tests, name: Tests }

modules:
  - { id: pages, name: Pages, layer: ui, paths: ["app/**"], description: "Next.js routes (App Router): home, catalog, cart, checkout." }
  - { id: api-routes, name: API routes, layer: api, paths: ["app/api/**"], description: "HTTP handlers exposed to clients (REST)." }
  - { id: components, name: Components, layer: ui, paths: ["components/**"], description: "Reusable React components of the design system." }
  - { id: orders, name: Orders, layer: domain, paths: ["services/orders.ts", "services/discounts.ts"], description: "Order lifecycle and discount calculation." }
  - id: payments
    name: Payments
    layer: domain
    paths: ["services/payments.ts"]
    description: Stripe integration. Every change must be reviewed by the Payments team.
    owners: ["@acme/payments"]
    critical: true
  - { id: database, name: Database, layer: data, paths: ["lib/db.ts", "prisma/**", "db/**"], description: "Prisma client, schema and SQL migrations." }
  - { id: shared, name: Utilities, layer: shared, paths: ["lib/**", "generated/**", "locales/**"] }
  - { id: infra, name: Infra & CI, layer: infra, paths: ["Dockerfile", ".github/**", "*.json", "*.yaml"] }
  - { id: tests, name: Tests, layer: tests, paths: ["tests/**"] }

rules:
  - { from: ui, to: data, reason: "The UI goes through the API or services, never straight to the database." }
  - { from: domain, to: ui, reason: "The domain does not depend on the UI." }

critical:
  - "services/payments.ts"
```

### `project`

| Key | Type | Default | Description |
|---|---|---|---|
| `name` | text | `project` | Name displayed in the report |
| `description` | text | — | One sentence introducing the project |

### `layers`

Ordered list of layers: the order is the one the architecture graph displays, from top to bottom.

| Key | Type | Default | Description |
|---|---|---|---|
| `id` | text | **required** | Identifier used by `modules[].layer` and `rules` |
| `name` | text | `id` | Displayed label |
| `description` | text | — | Role of the layer |

Layers suggested by `init` (only the used ones are written): `ui`, `api`, `domain`, `data`, `shared`, `infra`,
`tests`, `docs`. You may add more (`workers`, `mobile`…).

### `modules`

| Key | Type | Default | Description |
|---|---|---|---|
| `id` | text | **required**, unique | Stable identifier, referenced by rules: avoid renaming it |
| `name` | text | `id` | Meaningful name, in the team's vocabulary |
| `layer` | layer id | — | Layer of the module (checked by `diffboard map`) |
| `paths` | glob or list of globs | **required** | Files of the module (`path` is accepted as a synonym) |
| `description` | text | — | One or two sentences: responsibility, data handled |
| `owners` | list | — | People to ask for review (`@org/team`, `@person`) |
| `critical` | boolean | `false` | Critical area: raises the risk score and flags it to the reviewer |

**Assigning a file to a module.** Globs follow the [picomatch](https://github.com/micromatch/picomatch) syntax
(hidden files included).

- A path without wildcard designates the file or the whole directory: `src/api` covers `src/api` and `src/api/**`.
- When several modules match, **the most specific one wins**: the one whose fixed glob prefix is the longest; with an
  equal prefix, a path without wildcard prevails; on a perfect tie, the first declared module. You can therefore
  declare `src/billing/**` next to a `src/**` module without touching the latter.
- A file covered by no module is assigned to an "unmapped" pseudo-module named after its first directory (`~scripts`,
  `~(root)`), and flagged in the Architecture tab.

### `rules`

Forbidden dependencies between layers or modules, checked on the import graph of the head.

| Key | Type | Default | Description |
|---|---|---|---|
| `from` | layer or module id | **required** | Importing side |
| `to` | layer or module id | **required** | Imported side |
| `allow` | boolean | `false` | `true`: allowed exception instead of a ban |
| `reason` | text | — | Explanation shown to the reviewer when the rule is broken |

For a dependency `A → B`, DiffBoard keeps **the most specific rule**: a module id weighs more than a layer id, on both
sides; on a tie, the first declared rule. An `allow: true` rule between two modules thus creates an exception to a ban
between their layers:

```yaml
rules:
  - { from: ui, to: data, reason: "The UI goes through the API." }
  - { from: admin-console, to: database, allow: true, reason: "Read-only internal console, approved in ADR-012." }
```

Only the imports **introduced by the PR** on a forbidden dependency produce a finding (warning, or critical if the
targeted module is critical). A violation that predates the PR stays visible in the graph, without extra noise.

### `critical`

List of globs of sensitive files that do not form a module on their own (security configuration, price
calculation…). A PR that modifies them gains risk points, as for a `critical: true` module.

## Configuration: `.diffboard/config.yml`

All keys are optional. Objects are merged key by key with the default values; **lists replace** the default value
(redeclare every `viewports` entry you want, for instance).

```yaml
# Base branch when CI does not provide one.
base: origin/main

ignore: ["docs/archive/**"]
generated: ["src/api/client/**", "**/*.pb.ts"]
sensitive: ["src/billing/**", "config/production.*"]

ui:
  baseUrl: http://localhost:3000
  routes: ["/", "/pricing"]
  params: { id: "1", slug: "demo" }
  viewports:
    - { name: desktop, width: 1280, height: 800 }
    - { name: mobile, width: 390, height: 844 }
  mask: ["[data-testid=clock]", ".avatar"]
  threshold: 0.1
  waitUntil: networkidle
  delay: 300
  fullPage: true
  maxRoutes: 20

risk:
  thresholds: { medium: 20, high: 45, critical: 70 }

limits:
  maxDiffLinesPerFile: 2500
  maxDiffLines: 60000

review:
  linesPerMinute: 25
```

### Root

| Key | Type | Default | Description |
|---|---|---|---|
| `lang` | `en` \| `fr` | `en` | Language of the report, the PR comment and the viewer (overridden by `--lang` and the `lang` input of the action). `diffboard init` writes it from the system language |
| `base` | git ref | — | Default base of `diffboard report` outside CI (after `--base` and the PR base) |
| `ignore` | globs | `[]` | Files excluded from the report: neither listed nor analyzed as modified |
| `generated` | globs | `[]` | Files to treat as generated, hence "to skim" |
| `sensitive` | globs | `[]` | Additional sensitive paths for the Security spectrum |

**Files to skim.** On top of `generated`, DiffBoard recognizes on its own: lockfiles (`package-lock.json`,
`yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Cargo.lock`, `go.sum`…), the usual generated paths (`generated/`,
`__generated__/`, `*.min.js`, `*.pb.go`, `*_pb2.py`, snapshots…), the `dist/`, `build/`, `out/` and `coverage/`
folders located at the root of the repository or of a package (folder of a `package.json`, `go.mod`, `Cargo.toml`,
`pyproject.toml`…, but not `src/commands/build/`), files whose first lines carry an explicit header in a comment
(`@generated`, `DO NOT EDIT`, `Code generated … DO NOT EDIT`), and the `linguist-generated` / `linguist-vendored`
attributes of `.gitattributes`. Pure formatting changes (empty with `git diff -w`) and renames without modification are
also classified "to skim", except in languages where indentation carries meaning (Python, YAML, Makefile, Sass, Pug…).

### `ui`: screenshots

Used by `diffboard capture` and by the screenshot comparison. See [ui-captures.md](ui-captures.md).

| Key | Type | Default | Description |
|---|---|---|---|
| `baseUrl` | URL | — | Running application (overridden by `capture --url`) |
| `routes` | list | impacted routes | Routes to capture. Priority: `capture --routes`, then `ui.routes`, then the routes impacted by the PR (`capture --from`); `params` and `maxRoutes` apply in every case |
| `params` | object | — | Values of dynamic segments: `[id]`, `[...slug]`, `:id`; `1` by default |
| `viewports` | list | `desktop` 1280×800, `mobile` 390×844 | Screen sizes `{ name, width, height }` |
| `mask` | CSS selectors | `[]` | Elements masked before capture (clocks, avatars, ads) |
| `threshold` | 0 to 1 | `0.1` | Per-pixel sensitivity of pixelmatch: lower is stricter. A screenshot is "changed" beyond 10 differing pixels |
| `waitUntil` | `load`, `domcontentloaded`, `networkidle` | `networkidle` | Event awaited before capture |
| `delay` | ms | `300` | Extra delay before capture |
| `fullPage` | boolean | `true` | Captures the whole page rather than the window |
| `maxRoutes` | integer | `20` | Maximum number of captured routes (`0`: no limit) |

### `risk`

| Key | Default | Description |
|---|---|---|
| `thresholds.medium` | `20` | Score from which the risk is "medium" |
| `thresholds.high` | `45` | … "high" |
| `thresholds.critical` | `70` | … "critical" |

The score (0 to 100) is the sum of capped factors, all displayed in the Overview with their justification:

| Factor | Points | Calculation |
|---|---|---|
| Diff size | ≤ 20 | `6 × log2(1 + lines / 50)`, excluding files to skim |
| Spread | ≤ 10 | 2 points per touched module beyond the first |
| Critical areas | ≤ 20 | 15 points as soon as one critical file changes, +2 per additional file |
| Critical findings | ≤ 35 | 10 points per critical finding |
| Warnings | ≤ 15 | 3 points per warning |
| Blast radius | ≤ 10 | `3 × log2(1 + n / 5)`, n = transitive dependents of the most used source file |
| Untested code | ≤ 10 | Share of added source lines without an associated test (beyond 20 lines) |

`diffboard report --fail-on <level>` (and the `fail-on` input of the action) relies on these thresholds.

### `limits`

| Key | Default | Description |
|---|---|---|
| `maxDiffLinesPerFile` | `2500` | Diff lines kept per file (200 at most for a file to skim that is not code) |
| `maxDiffLines` | `60000` | Total diff line budget of the report |

Beyond that, hunks are truncated in the report (the file is marked as such): only the report size is limited, the
analyzers always read the full diff.

### `review`

| Key | Default | Description |
|---|---|---|
| `linesPerMinute` | `25` | Careful review speed |

Estimated review time = lines to review / `linesPerMinute` + 30 seconds per file to review (1 minute at least).
Files to skim, binaries and assets are excluded.
