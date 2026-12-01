---
version: 1
slug: "viewer-src-app-tsx"
primary_target: "viewer/src/app.tsx"
related_targets: ["viewer/src/styles.css","viewer/src/tabs/Overview.tsx"]
---

# Viewer du rapport

Scope: the single-page report viewer (`viewer/`), all sections. Mode: operate. Audience: a time-pressed decision maker who must know in about thirty seconds whether the PR is risky, why, and where; reviewers use the same page for the detailed pass.

## Direction contract

THESIS: The PR is revision B of a drawing set. Changes are marked the way architects mark them, with blue revision bars and numbered delta tags (red reads as an error: a change is not one); the verdict lives in a title block. Refuses the SaaS dashboard skeleton (sidebar, stacked rounded cards, coloured pills).

OWN-WORLD: Drafting-film paper #f4f3ee, ink #1b2430, Prussian blue #12355b for the sheet-tab band, pale drafting grid only under drawings, revision blue #1f5f99 for change, red reserved for deletions and critical. B612 for all text and figures; the system monospace for code and file paths (B612 Mono was built and rejected on evidence: its punctuation cells read « payments. ts » in paths). Zero radius, ruled frames, hairline tables. Dark theme is a cyanotype: white line work on Prussian ground.

STORY: The reader sees the title block (risk 84, verdict stamp, scale of the change), scans the revision schedule (each Δ = one finding with file and line), and follows a Δ to the bar on the module map or to the file.

FIRST VIEWPORT: Prussian band with sheet tabs A-00 to A-10 (section anchors), lens and theme on the right. Below, one framed sheet: module map with revision bars on the left, title block and revision schedule on the right.

FORM: Pick card « Jeu de plans révisé », position 1 on the grounded list. seed:d9d6e136f2c95f02

SIGNATURE MOVE: revision bars drawn by an SVG layer that follows the module graph's pan and zoom, each changed module tagged with the Δ numbers of the findings on that module.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
