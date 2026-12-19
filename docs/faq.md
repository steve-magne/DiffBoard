# FAQ

### Does DiffBoard use AI to analyze my PRs?

No. Every report is computed by deterministic scripts: same commits, same report byte for byte, with no per-PR cost
and no code sent to an external service. An AI agent can **optionally** enrich the project map once (names,
descriptions, critical areas, rules) thanks to the `skills/diffboard-map` skill; the map is a versioned YAML file that
you review like code.

### Do I need a project map to get started?

No. Without `.diffboard/map.yml`, DiffBoard detects modules on the fly (workspaces, `src/*` folders, conventions).
The report says so and invites you to run `diffboard init`: a reviewed map makes the Architecture tab far more telling
(names, descriptions, layer rules).

### Does the report replace code review?

No: it steers it. It says where to look first (contracts, data, critical areas), what has side effects (impacted
modules, touched pages, dropped columns still read) and what can be skimmed. The decision stays human.

### How accurate is the analysis?

The analysis is lexical (regular expressions), not semantic: it is fast, multi-language and needs no configuration, but
may miss computed imports, dependency injection or dynamically generated routes. Findings are worded so they can be
checked at a glance (file, line, excerpt). Known sources of false positives are marked `ponytail:` in the code.

### Is my code published anywhere?

Only where you decide. In `deploy: auto` mode, a private repository gets its report as a run **artifact**, and a public
repository on GitHub Pages. Recognized secrets are masked in the findings as well as in the diff of the Files tab, and
the values of a versioned `.env` appear as `KEY=****`. The rest of the diff appears in clear text, including a secret
whose format is not recognized: host the report with the same visibility as the code. The credentials of a remote URL
(`https://token@forge/…`) are stripped.

### Are screenshots mandatory?

No. Without screenshots, the UI tab already lists the impacted pages and components, the modified props and CSS
variables. Screenshots require being able to start the application in CI: see [ui-captures.md](ui-captures.md).

### How do I block a PR that is too risky?

`fail-on: high` (action) or `diffboard report --fail-on high` (CLI, exit code 2). The report and the comment are
published before the failure. Adjust the thresholds in `.diffboard/config.yml` (`risk.thresholds`).

### Does it work with GitLab, Bitbucket, Azure DevOps?

The CLI and the report do: they only depend on git. Only the automatic comment (`diffboard comment`) targets GitHub.
See the GitLab CI example in [github-action.md](github-action.md).

### What about very large repositories or very large PRs?

The import graph of the head is built by reading all source files in a single `git cat-file --batch`, and the one of
the base only for modified files. Displayed hunks are capped (`limits.maxDiffLinesPerFile`, `limits.maxDiffLines`);
the analysis covers the whole diff: a secret or a `.only` beyond the limit is flagged.

### Which languages are the reports available in?

English (default) and French (`lang: fr` in `.diffboard/config.yml`, `--lang fr`, or the `lang` input of the action).
A new language is welcome (see [CONTRIBUTING.md](../CONTRIBUTING.md)).
