# Before / after screenshots

The **UI** tab always shows the pages impacted by the PR (inferred from routing conventions and the import graph). When
the application can be started in CI, DiffBoard goes further: it captures these pages on the **base** and on the
**head**, compares them pixel by pixel (pixelmatch) and outlines the areas that change.

The comparator offers five modes: side by side, slider (swipe), overlay (opacity), difference image and changed areas.
Keyboard navigation: `←` / `→` between screenshots, `1`–`5` for the modes, `Esc` to close.

## Principle

```mermaid
sequenceDiagram
  participant CI
  participant DB as diffboard
  participant App as Application
  CI->>DB: report --json routes.json (impacted routes)
  CI->>App: start the head (port 3000)
  CI->>DB: capture --url :3000 --from routes.json --out shots/head
  CI->>App: start the base (git worktree, port 3001)
  CI->>DB: capture --url :3001 --from routes.json --out shots/base
  CI->>DB: report --shots-base shots/base --shots-head shots/head
```

1. `diffboard report --json routes.json` lists the added, modified or impacted routes. Dynamic segments (`[id]`,
   `:slug`, `[...path]`) are replaced with `ui.params` (default `1`).
2. `diffboard capture` opens each route in Chromium (Playwright), for each viewport, disables animations and
   transitions, masks the `ui.mask` selectors, then writes `<route>@<viewport>.png` and `manifest.json`.
3. `diffboard report --shots-base … --shots-head …` matches the screenshots, computes the percentage of differing
   pixels and the changed regions, and copies the images into `<out>/shots/`.

## Prerequisites

- Playwright, installed next to DiffBoard (optional dependency): `npm install --global playwright` then
  `playwright install --with-deps chromium`. Without Chromium, DiffBoard tries an installed Google Chrome.
- An application that can be started in CI, ideally with stable demo data (seed).

## Locally

```bash
diffboard report --json routes.json --quiet
npm run start &                                   # head, on http://localhost:3000
diffboard capture --url http://localhost:3000 --from routes.json --out shots/head

git worktree add ../base "$(git merge-base origin/main HEAD)"
(cd ../base && npm ci && PORT=3001 npm run start &)
diffboard capture --url http://localhost:3001 --from routes.json --out shots/base

diffboard report --shots-base shots/base --shots-head shots/head --open
```

`--routes /,/pricing` captures an explicit list instead of `--from` (and of `ui.routes`). In every case, dynamic
segments are replaced with `ui.params` and the list is limited to `ui.maxRoutes` routes.

### Monorepo

In a monorepo (`apps/<x>/`, `packages/<x>/`), each route is attached to its application: `apps/web` and `apps/admin`
can both serve `/settings` without being confused (statuses, page removal). A `--url`, however, targets only **one**
application: `--from` mixes the routes of all apps (deduplicated URLs, stable order). Run one capture per application
with `--routes` to target each separately.

## In CI (GitHub Actions)

The template copied by `diffboard init --github` contains a commented `report-with-captures` job ready to adapt
(install, build and start commands). Points of attention:

- run this job **only** on `pull_request` (never `pull_request_target`): it runs the PR code;
- start base and head on two distinct ports and wait until they answer (`curl` in a loop);
- pass the folders to the action: `shots-base` and `shots-head`.

## Settings (`.diffboard/config.yml`)

```yaml
ui:
  baseUrl: http://localhost:3000     # default of --url
  routes: ["/", "/pricing"]          # replaces automatic detection
  params: { id: "42", slug: "demo" } # values of dynamic segments
  viewports:
    - { name: desktop, width: 1280, height: 800 }
    - { name: mobile, width: 390, height: 844 }
  mask: [".clock", "[data-testid=avatar]"]  # masked dynamic content
  threshold: 0.1                     # per-pixel pixelmatch sensitivity (0..1)
  waitUntil: networkidle             # load | domcontentloaded | networkidle
  delay: 300                         # extra ms before capture
  fullPage: true
  maxRoutes: 20
```

## Avoiding false positives

- Mask dates, clocks, avatars, ads and carousels (`mask`).
- Use frozen data (seed) and disable external calls in CI.
- Fonts: install the same fonts on base and head (same runner image).
- pixelmatch already ignores anti-aliasing: a screenshot is "changed" as soon as **more than 10 pixels** differ, even
  on a tiny area (a price, a word). Below that, it is rendering noise: screenshot unchanged, no area and no difference
  image. The "very different rendering" finding only appears beyond 5% of the pixels.
