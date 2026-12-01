# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: a time-pressed decision maker (tech lead, engineering manager, CTO) who opens the report from the link in the PR summary comment and wants to know within about thirty seconds whether the pull request is risky, why, and where to look. They dig into a spectrum only when the verdict tells them to. Hands-on reviewers use the same page for the detailed pass, but the first screen serves the verdict.

## Product Purpose

DiffBoard turns a pull request into an impact report: what the PR really changes (architecture modules touched and impacted, UI pages with before/after captures, database schema, API contracts, dependencies, infra, security, tests) and what can be skimmed (lockfiles, generated files, reformatting, pure renames). Success: the decision maker can approve, delegate, or block without reading the diff, and every claim is traceable to a file and line.

## Positioning

The analysis is 100 % deterministic: scripts in the team's CI, no LLM, no network, no per-PR cost, byte-identical output on two runs. The risk score is explainable: every point is justified by a named factor.

## Operating Context

- Opened from the PR comment (GitHub Action) or a local `diffboard` CLI run; a self-contained offline HTML file, often hosted on GitHub Pages or a CI artifact.
- Desktop browser first; must stay usable at 390 px.
- Read alongside GitHub's own PR page.

## Capabilities and Constraints

- Single scrolling page: every section reachable by `#/<section>` anchors (user-confirmed must-keep).
- Sections: overview (PR map), review guide, architecture, UI, database, API, dependencies, infra, security, tests, files (annotated diff).
- Review lens (persona or language) filters findings and guide.
- French and English UI (`src/i18n.ts`); French accented copy is the source.
- Viewer is Preact compiled into one HTML file: no external assets, fonts, or network at view time.
- Severity vocabulary: critical (real risk of breakage, data loss or vulnerability), warning, info.

## Brand Commitments

- Name: DiffBoard. Tagline: « Relisez l'impact d'une pull request, pas seulement son diff. »
- Precise, verifiable tone; no hype.

## Evidence on Hand

- Demo report: `viewer/public/dev-report.json` (PR #42 « Remises et paiement en plusieurs fois », acme-shop, risk 84 critical, 27 files, +345 −240, 11 modules).
- README screenshots in `docs/assets/`.

## Product Principles

1. Verdict first: the first screen answers « is this risky, why, where ».
2. Every claim is traceable to a file and a line.
3. Show impact, not lines.
4. Say what can be skipped as clearly as what must be read.
5. Deterministic and offline, in the product and in its presentation.
