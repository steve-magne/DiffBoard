# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[SemVer](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **PR intent** at the top of the overview: the PR description and its deterministic check against the diff. Files and
  symbols quoted between `…` found or missing, changed code the description does not mention, commits of the PR.
- **"Terraform AWS monorepo" demo** (`npm run demo -- --scenario aws`, published at `/demo/aws/`): Bedrock AgentCore,
  Lambda, DynamoDB, API Gateway, with an agent description that promises a test that is missing.
- **Viewer mockups in CI**: on DiffBoard's own PRs, every touched sheet is captured alone (`?section=<id>`) before and
  after, on the web demo or the AWS demo depending on the sheet (`scripts/viewer-routes.mjs`), with the same datasets on
  both sides. Replaces the full-page capture of the shop demo, "identical" as soon as the modified sheet did not appear
  in it.
- **"Cloud architecture" sheet** (Terraform, AWS first): shown as soon as a `.tf` or `.tfvars` file changes. Resources
  created, modified, renamed (`moved`) or destroyed, grouped by AWS service (Bedrock AgentCore, Lambda, S3, IAM, VPC…,
  `awscc` provider included) and other providers; top-level attributes before → after (sensitive values masked);
  resources of the same stack that reference a change; in a monorepo, propagation to the stacks that call a modified
  local module, with a stack filter. Per-service summary in the PR comment.
- Findings `infra.tf-replace` (forced-replacement attribute on a data-bearing resource) and `infra.tf-module-impact`
  (shared module modified: root stacks to apply); risk factor "Cloud stacks to apply".

### Changed

- **English is now the default language** of the report, the PR comment, the viewer and the action. French stays
  available with `lang: fr` (`.diffboard/config.yml`), `--lang fr` or the `lang` input of the action. Without a `lang`
  setting, an existing project now gets English reports.
- Documentation, templates, demo and source comments translated into English. The commented templates moved to
  `templates/` (English) and `templates/fr/` (French); `README.en.md` is now `README.md`.
- `infra.tf-destroy` becomes **critical** for a data-bearing resource (S3 bucket, RDS database, DynamoDB table,
  Bedrock AgentCore memory, KMS key…): destroying it loses the data.
- **Single-page viewer**: all sections follow each other on one page; the left menu jumps to them in one click and
  highlights the section being read. The `#/<tab>` addresses (PR comment links) remain valid.
- **Overview redesigned as a map**: before / after screens (thumbnails focused on the changed areas), module map with
  its detail panel, touched tables and columns, and a Before / After toggle that replays the three layers on the base.
  The Architecture section now opens on the file graph.

### Removed

- Overview: PR description, key figures, spectra at a glance, treemap, diff composition and commits (already present on
  the PR or in the DiffBoard comment).

### Fixed

- **Click on a map module**: the Architecture section shows the selected module in the Modules view, with its detail
  panel, instead of the file graph. That graph is no longer the default view beyond 30 nodes.
- UI section without screenshots: the command block no longer overflows the page at 390 px.
- No more "High blast radius" warning on a file where the PR only adds, removes or rewrites comments (TypeScript,
  JavaScript, Go, Java, Kotlin, Scala, Rust, C#, Swift, C, C++, Dart, PHP, Python, Ruby, shell).

## [1.0.0] — 2026-11-30

### Fixed

- **Fewer false positives** (measured on open source Next.js, FastAPI, Go and Spring repositories):
  - GitHub action moving from a pinned SHA to a tag (`@5afcf98…` → `@v2.0.0`): no longer a "downgrade";
  - Go pseudo-versions (`v0.0.0-20180306012644-bacd9c7ef1dd`): no longer pre-releases;
  - reformatted export signature (quotes, spaces, trailing comma, declaration wrapped over several lines): no longer a
    "modified signature";
  - removed method (Go, Java, PHP) whose name appears elsewhere: warning to check instead of a critical finding, the
    name alone (`Update`, `save`) possibly targeting the method of another type.
- `diffboard init`: the next steps show the `npx` command when DiffBoard is not installed and, with `--github`, how to
  commit and enable GitHub Pages.

### Added

- **English version**: report, findings, PR comment, viewer and CLI in English with `lang: en`
  (`.diffboard/config.yml`), `--lang en` or the `lang` input of the action; French remains the default language.
  `diffboard init` picks the language from the system, writes it into the configuration and copies commented templates
  in that language. `README.en.md`.
- PR comment: warning when GitHub Pages is not enabled yet (the report link would 404), with the direct link to the
  settings; "Report a false positive" link in the comment footer.
- Detection of Go frameworks (Gin, Echo, Fiber, chi) in `diffboard init`.
- `release.yml` workflow: major tag `v1` maintained on every release, npm publication with provenance
  (`npx diffboard`, without build on the user side); issue templates (bug, false positive).

## [0.1.0] — 2026-11-29

First version.

### Added

- **Standalone PR report**: an HTML file (Preact viewer + data) readable offline, light and dark themes, tab navigation
  and deep links.
- **Overview**: explainable 0-100 risk score, estimated review time, share of the diff to skim, treemap of changes by
  module, points of attention.
- **Review guide**: reading order (contracts → core → UI → config → tests → to skim), reasons, remembered "reviewed"
  checkboxes, keyboard shortcuts.
- **Spectra**:
  - Architecture: module graph in lanes by layer, indirectly impacted modules, new dependencies, layer rules, cycles,
    blast radius, file view;
  - UI: Next.js, Remix, SvelteKit, Nuxt, Astro… routes, components and props, CSS variables, Playwright before / after
    screenshots, pixelmatch diff and five-mode comparator;
  - Database: SQL, Prisma, Rails, Django, Alembic, Knex, TypeORM, Sequelize migrations; replayed schema,
    entity-relationship diagram, destructive or locking operations, dropped columns still used;
  - API & contracts: OpenAPI, GraphQL, Protobuf diff with breaking changes, endpoints (Express, Koa, Fastify, Hono,
    NestJS, Next.js, SvelteKit, Flask, FastAPI, Django, Spring, Rails, Go), removed public exports still imported;
  - Dependencies: npm, pip / Poetry / Pipfile, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet and GitHub actions;
    major bumps, removals still imported, lockfiles;
  - Infra & config: Docker, Compose, CI, Kubernetes, Terraform, environment variables;
  - Security: masked secrets, dangerous code, risky CI, removed access checks;
  - Tests: added / removed cases, modified code without tests, disabled tests.
- Versioned **project map** (`.diffboard/map.yml`): detection (`diffboard init`), checking and updating
  (`diffboard map`), `diffboard-map` agent skill to enrich it once.
- **CLI**: `init`, `report`, `capture`, `map`, `comment`.
- Composite **GitHub Action**: `auto` hosting (GitHub Pages for a public repository, artifact for a private one),
  summary comment updated on every push, `risk-score` / `risk-level` outputs, `fail-on` threshold.
