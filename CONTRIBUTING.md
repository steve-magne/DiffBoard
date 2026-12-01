# Contributing to DiffBoard

Thanks for your interest! Issues and pull requests are welcome.

## Setup

```bash
git clone https://github.com/steve-magne/DiffBoard.git
cd DiffBoard
npm ci            # installs and builds (prepare script)
```

Node.js ≥ 20.12 and git are required. Playwright is optional (screenshots): `npx playwright install chromium`. Tests
that open a browser (screenshots, `test/viewer.e2e.test.ts`) use Playwright's Chromium or, failing that, Google Chrome;
without a browser, they are skipped.

## Scripts

| Command | Role |
|---|---|
| `npm run demo` | Generates the demo repository, its screenshots and the report → `.diffboard-out/demo-report/index.html` (`-- --no-shots` without screenshots, `-- --work <dir>` to isolate a run) |
| `npm run dev` | Viewer in development mode (http://localhost:5173) on the demo data |
| `npm test` | Vitest tests (on real temporary git repositories), truthfulness bench and UX budgets included |
| `npm run bench` | Truthfulness bench only: recall, false positives, noise and calibration on `bench/fixtures/` → `.diffboard-out/bench.md` |
| `npm run typecheck` | Strict TypeScript, CLI and viewer |
| `npm run build` | CLI (`dist/`) and standalone viewer (`dist/viewer/index.html`) |
| `node scripts/screenshots.mjs` | Regenerates the README screenshots (`docs/assets/`) from the demo |

To try the CLI on another repository without building: `npx tsx /path/to/DiffBoard/src/cli.ts report --open`.

## Conventions

- **Determinism first**: no `Date.now()`, randomness or network in the analysis; every produced list is sorted; finding
  identifiers are stable. CI compares two demo reports byte for byte.
- **Robustness**: an analyzer must never make the report fail; invalid input is cleanly ignored.
- **Simplicity**: the simplest solution that works, without superfluous dependencies. A deliberate simplification is
  marked `// ponytail: <limit>, <upgrade path>`.
- **Useful findings**: `critical` = real risk of breakage, data loss or vulnerability; `warning` = deserves special
  attention; `info` = context. No noise.
- **Language**: comments and documentation in English; user-facing texts go through `tr(fr, en)` (`src/i18n.ts`), English
  being the default and French an option.
- **Imports**: `.js` suffix in `src/` (Node ESM), no extension in `viewer/`.

## Adding an analyzer or a tab

See [docs/architecture.md](docs/architecture.md#adding-an-analyzer). Each analyzer comes with targeted tests using
`makeContext(baseFiles, headFiles)` from `test/helpers.ts`, and with a case in the demo (`scripts/demo-fixture.mjs`) if
the spectrum is not represented there yet.

## Submitting a pull request

1. One branch per topic, explicit commits.
2. `npm run typecheck && npm test && npm run build && npm run demo -- --no-shots` must pass.
   A fixed false positive or missed finding comes with its case in `bench/fixtures/` (see
   [docs/architecture.md](docs/architecture.md#judges-and-improvement-loop)).
3. Describe the expected behavior and, for a visible change, attach a screenshot of the demo report.

DiffBoard applies to its own PRs: the summary comment will tell you what deserves the reviewers' attention.

## Releasing a version

Users reference the major tag (`uses: steve-magne/DiffBoard@v1`). To release:

1. Update `version` in `package.json` and the `CHANGELOG.md` section, then merge into `main`.
2. `git tag v1.2.3 && git push origin v1.2.3`: the `release.yml` workflow checks the version, moves `v1` to that commit
   and creates the GitHub release.
