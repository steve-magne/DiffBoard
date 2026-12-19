---
name: DiffBoard
description: "“Revised drawing set” — a pull request impact report reads like revision B of an architect's drawing set."
colors:
  prussian-blue: "#12355b"
  prussian-line: "#2c5683"
  band-muted: "#a9bcd2"
  revision-blue: "#1f5f99"
  revision-on-capture: "#1d74d8"
  drafting-film: "#f4f3ee"
  film-surface: "#f9f8f4"
  film-shade: "#ecebe4"
  film-deep: "#dfded5"
  ink: "#1b2430"
  ink-soft: "#36414f"
  graphite: "#5b6676"
  hairline: "rgba(27, 36, 48, 0.2)"
  change-added: "#2f6b3a"
  change-modified: "#1f5f99"
  change-deleted: "#c22a26"
  change-impacted: "#4a5563"
  change-unchanged: "#6b7482"
  severity-warning: "#8a5a00"
  paper-white: "#ffffff"
  cyanotype-band: "#0b2540"
  cyanotype-band-line: "#24507f"
  cyanotype-band-muted: "#8fa9c6"
  cyanotype-surface: "#153c66"
  cyanotype-surface-2: "#1a4573"
  cyanotype-surface-3: "#224f80"
  cyanotype-line: "#e8f0f8"
  cyanotype-hairline: "rgba(232, 240, 248, 0.24)"
  cyanotype-text: "#f0f5fa"
  cyanotype-text-soft: "#cfdcea"
  cyanotype-muted: "#9fb6ce"
  cyanotype-red: "#ff8a7d"
  cyanotype-revision: "#7cc0ff"
  cyanotype-added: "#9be0a8"
  cyanotype-modified: "#a9d4ff"
  cyanotype-warning: "#ffd27a"
typography:
  display:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 700
    lineHeight: 0.9
    letterSpacing: "0em"
    fontFeature: "tnum"
  headline:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "0em"
  title:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "1.05rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "0em"
  title-small:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "0em"
  body:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
    fontFeature: "tnum"
  body-small:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  sheet-tab:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.71875rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  sheet-number:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  sheet-count:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  label-caps:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "0.06em"
  label-field:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0.08em"
  stamp:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.55
    letterSpacing: "0.08em"
  badge:
    fontFamily: "B612, ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.65625rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.05em"
  mono:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
rounded:
  none: "0px"
spacing:
  xs: "4px"
  sm: "8px"
  cell: "14px"
  md: "16px"
  lg: "20px"
  xl: "32px"
  sheet: "56px"
components:
  sheet-band:
    backgroundColor: "{colors.prussian-blue}"
    textColor: "{colors.paper-white}"
    height: "48px"
    padding: "0 0 0 20px"
  sheet-tab:
    backgroundColor: "{colors.prussian-blue}"
    textColor: "{colors.band-muted}"
    typography: "{typography.sheet-tab}"
    rounded: "{rounded.none}"
    height: "38px"
    padding: "0 7px"
  sheet-tab-active:
    backgroundColor: "{colors.drafting-film}"
    textColor: "{colors.ink}"
  sheet-count:
    textColor: "{colors.band-muted}"
    typography: "{typography.sheet-count}"
  sheet-count-critical:
    textColor: "{colors.cyanotype-red}"
    typography: "{typography.sheet-count}"
  lens-select:
    backgroundColor: "{colors.prussian-blue}"
    textColor: "{colors.paper-white}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    height: "30px"
    width: "124px"
    padding: "0 8px"
  button:
    backgroundColor: "{colors.drafting-film}"
    textColor: "{colors.ink}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    height: "30px"
    padding: "0 11px"
  button-pressed:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.drafting-film}"
  segmented-option:
    backgroundColor: "{colors.drafting-film}"
    textColor: "{colors.graphite}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    padding: "4px 12px"
  segmented-option-pressed:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.drafting-film}"
  input:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    height: "30px"
    width: "220px"
    padding: "0 10px"
  badge:
    backgroundColor: "{colors.drafting-film}"
    textColor: "{colors.ink-soft}"
    typography: "{typography.badge}"
    rounded: "{rounded.none}"
    height: "20px"
    padding: "1px 7px"
  badge-critical-solid:
    backgroundColor: "{colors.change-deleted}"
    textColor: "{colors.paper-white}"
  count-critical:
    backgroundColor: "{colors.change-deleted}"
    textColor: "{colors.paper-white}"
    typography: "{typography.mono}"
    height: "18px"
    width: "20px"
    padding: "0 5px"
  card:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "16px"
  card-head:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label-caps}"
    padding: "10px 16px"
  stat-strip:
    backgroundColor: "{colors.ink}"
    rounded: "{rounded.none}"
  stat-cell:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.ink}"
    padding: "14px 16px"
  title-block-field:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.graphite}"
    typography: "{typography.label-field}"
    padding: "7px 14px 8px"
  risk-score:
    textColor: "{colors.ink}"
    typography: "{typography.display}"
  verdict-stamp-critical:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.change-deleted}"
    typography: "{typography.stamp}"
    rounded: "{rounded.none}"
    padding: "4px 10px"
  delta-tag:
    backgroundColor: "{colors.film-surface}"
    textColor: "{colors.revision-blue}"
    size: "22px"
  delta-tag-hover:
    backgroundColor: "{colors.revision-blue}"
    textColor: "{colors.film-surface}"
---

# Design System: DiffBoard

## Overview

**Creative North Star: "The revised drawing set"**

The pull request is revision B of a drawing set. Each report section is a numbered sheet (A-00 to A-10) whose tab hangs from a Prussian blue band; the verdict lives in a title block; what changes is marked, as on a revised technical document, with a blue revision bar in the margin and numbered Δ triangles that point to the revision schedule. The hurried reader reads the title block (score, stamp, scale), scans the revision schedule, then clicks a Δ: the map recenters on the module and its bar thickens for a moment; the `file:line` path leads to the diff.

The world is drawn, not stacked: drafting film (#f4f3ee) under ink linework, frames ruled with one or two pixels, no rounding, no shadow, a single typeface (B612, designed for cockpit legibility, under the OFL license) embedded in the HTML file so the report stays offline. Density is that of a drawing: small type (13 px for body text), tabular figures, field labels in spaced small caps, a lot of information per screen without decorative noise. Color is scarce: ink, Prussian blue, revision blue, and the signal colors (green, blue, ochre, red). The dark theme is not an inversion: it is a cyanotype, white line on a Prussian blue ground.

The world explicitly refuses the SaaS dashboard skeleton: sidebar, stacked rounded cards, coloured pills.

**Key Characteristics:**
- Sheet tabs A-00…A-10 numbered by a CSS counter, short labels, superscript counts; the active tab takes the film color and its number turns revision blue.
- Main sheet with a double frame (2 px rule plus an outline offset by 3 px), module map on the left, title block on the right.
- Revision bars in the module margins and triangular Δ markers drawn in SVG above the graph, following its zoom and pan.
- Revision blue for change; red stays reserved for deletions and critical: a modification is not an error.
- Zero rounding, zero shadow; depth comes from rules and film tint.
- Statistics as a single ruled strip: cells separated by a one-pixel ink rule.
- B612 everywhere, system monospace for code and paths.
- Cyanotype in dark mode: white line on Prussian blue.

## Colors

A drawing office palette: slightly warm cream film, blue-black ink, Prussian blue for the band, a revision blue that marks change, and the signal inks.

### Primary
- **Prussian blue** (prussian-blue): background of the sheet band, accent color of links and of the progress bar in light mode, and page background of the cyanotype in dark mode.
- **Prussian rule** (prussian-line): frame of the active tab and of the controls on the band, hover of band buttons; second accent.
- **Muted band blue** (band-muted): labels and counts of inactive tabs on the band.

### Secondary
- **Revision blue** (revision-blue): revision bars, Δ markers, sheet numbers (section headers and active tab), focus ring, text selection, targeted diff line (dashed outline), frame of a hovered screen thumbnail.
- **Revision azure** (cyanotype-revision): revision blue of the cyanotype.
- **Blue on capture** (revision-on-capture): changed areas laid over screenshots (light in both themes) and differing pixels of the difference image.
- **Coral** (cyanotype-red): deletions and critical severity in the cyanotype; also used, in both themes, for the critical counts of the tabs, because it stays legible on the blue band.

### Tertiary
Change and severity inks, carried by the stroke (border, text) or by a light wash, never by a decorative fill:
- **Added green** (change-added): additions, healthy state (`ok`).
- **Modified blue** (change-modified): modifications, information (`info`) and renames (`--c-renamed` shares this ink).
- **Deleted red** (change-deleted): deletions and critical severity (`critical`).
- **Impacted slate** (change-impacted): modules and files impacted without being modified; a neutral ink that the dashed border distinguishes from the unchanged.
- **Unchanged grey** (change-unchanged): neutral edges and dots of the graph.
- **Warning ochre** (severity-warning): "warning" severity, modified schema columns, Data layer of the overview.

Washes: diff added 9% / 18%, deleted 8% / 17%, hunk header in Prussian blue at 7%; critical or warning table rows (API, dependencies, tests) with a 7% wash of their ink across the row; critical security tile at 6%.

Only exception to the system inks: the legend of the screenshot comparator (#1d74d8, #ffff00, #d9d9d9) reproduces the colors of the pixel-by-pixel difference image it comments on; these are not UI colors.

### Neutral
- **Drafting film** (drafting-film): page background and background of the active tab, which thus joins the sheet.
- **Light film** (film-surface): inside of cards, title block, tables, fields and notes placed on a drawing.
- **Shaded film** (film-shade): secondary backgrounds (thumbnails, route and table cards, tile hover).
- **Deep film** (film-deep): tracks of progress and delta bars.
- **Ink** (ink): main text, every strong rule (frames, section separators, table headers) and rule of statistic strips.
- **Soft ink** (ink-soft): secondary text, file paths, neutral badges.
- **Graphite** (graphite): muted text, field labels, line numbers.
- **Hairline** (hairline): separators of table rows, findings and lists; dots of the drafting grid.
- **Paper white** (paper-white): text on the band and on critical fills.

### Cyanotype (dark theme)
The dark theme reassigns the same roles: Prussian blue page background, cards in cyanotype-surface, deeper band (cyanotype-band), bluish white line (cyanotype-line) for strong rules, cyanotype-text text. Revision blue becomes azure (cyanotype-revision), the signal inks switch to their light versions (cyanotype-added, cyanotype-modified, cyanotype-warning); impacted takes cyanotype-text-soft and unchanged cyanotype-muted. The accent becomes pure white. On critical fills and solid badges, text takes the band color (cyanotype-band) instead of white.

### Named Rules
**The Revision Blue Rule.** Revision blue marks what changes: bars, Δ, capture areas, sheet numbers, focus, diff target. Red is reserved for deletions and critical: a modification must never read as an error.

**The Four Inks Rule.** Besides ink, Prussian blue and revision blue, the signal has only four inks: green (added), blue (modified, renamed, info), ochre (warning) and red (deleted, critical). No purple, no teal, no new hue per category.

**The Stroke Not Fill Rule.** Change and severity inks express themselves through the stroke (border, text) or a 6 to 9% wash; solid fill is reserved for the critical count and badge.

**The Cyanotype Rule.** The dark theme is a cyanotype print, not an inversion: Prussian blue ground, white line, same roles, same rules.

## Typography

**Display Font:** B612 400 and 700, embedded as woff2 (`viewer/src/fonts/`, OFL license attached), fallback ui-sans-serif, system-ui.
**Body Font:** B612.
**Label/Mono Font:** system monospace (ui-monospace, SF Mono, Menlo, Consolas) for code, paths, SHAs and counts outside the band.

**Character:** B612, drawn for cockpit screens, gives a technical, unambiguous read, close to drawing lettering; the system monospace, narrower than B612 Mono, keeps file names legible in columns. The direction contract planned B612 Mono for paths; the code kept the system monospace, which is authoritative. The Cytoscape graph reads the same font stack from `--font`, quotes removed (Cytoscape rejects quoted names).

### Hierarchy
- **Display** (700, 3.75rem, line height 0.9): the risk score in the title block, the only giant figure of the page.
- **Headline** (700, 1.375rem, line height 1.25): sheet title (`h1`, section title), preceded by its A-0x number in revision blue, 0.8125rem, weight 400.
- **Title** (700, 1.05rem): inner `h2` titles. **Title small** (700, 0.8125rem): `h3`.
- **Body** (400, 0.8125rem, line height 1.55, tabular figures): all body text; sheet descriptions limited to 72ch.
- **Body small** (400, 0.75rem): controls, tables, finding details.
- **Sheet tab** (400, 0.71875rem): tab label; **sheet number** (400, 0.6875rem): A-0x number of the tab; **sheet count** (400, 0.625rem, superscript): tab count, 700 when critical.
- **Label caps** (700, 0.75rem, 0.06em, uppercase): card headers. 0.6875rem, 0.08em variant for "Revision schedule" and "Where the points come from".
- **Label field** (400, 0.625rem, 0.08em, uppercase): title block field names; 0.6875rem / 0.06em for statistic keys, 0.65625rem / 0.07em for table headers.
- **Stamp** (700, 0.9375rem, 0.08em, uppercase): verdict stamp (Low, Medium, High, Critical).
- **Badge** (700, 0.65625rem, 0.05em, uppercase): rectangular status stamps.
- **Mono** (400, 0.75rem): code, diff (line height 1.65), paths, counts (0.6875rem).
- **Graph**: modules in 700, 12.5 px; lane labels in 700, 11 px, uppercase; files in monospace 11 px.

### Named Rules
**The One Family Rule.** All text is in B612, from the brand to the stamp; only code and paths switch to the system monospace. No external or network-loaded font.

**The Two Weights Rule.** B612 is only embedded in 400 and 700: hierarchy is built with these two weights, size and spaced caps.

**The Drafting Caps Rule.** Spaced caps (0.05 to 0.08em) are reserved for field labels, card and table headers, badges and stamps, like title block lettering; titles stay in normal case with zero letter spacing.

## Layout

A single scrolling page: each section is an anchored sheet (`#/<section>`), separated from the previous one by a 56 px margin, a 2 px ink rule and 36 px of padding. The sheet band (48 px) stays stuck at the top; the section anchor compensates its height plus 16 px.

The band carries the brand, the eleven tabs then, on the right, the review lens (124 px at most) and the theme button. Tabs with a long label use a short one (e.g. Overview, Guide, Data, API, Infra) so the eleven sheets fit from 1280 px; the full name and the section summary stay in the tooltip.

Content is centered within a maximum width of 1480 px, with a 28 px top margin and 32 px side margins. The elements of a sheet stack with a 20 px gap; 2-column card grids use a 16 px gutter, while statistic rows (3 and 4 column grids, security summary) form a single ruled strip: 1 px gap on an ink background, ink frame, cells without their own border. The sheet header aligns title and actions on the baseline and closes with a 1 px ink rule.

The overview is a single double-framed sheet: a fluid column for the layers (screens, module map) and a fixed 400 px column for the title block, the revision schedule and the factors. The module map rests on a dot grid (1 px every 18 px, hairline color), the only place where the drafting grid appears.

Internal rhythm: cells at 8 px × 14 px, card headers at 10 px × 16 px, card bodies at 16 px, statistics at 14 px × 16 px, title block fields at 7 px × 14 px. The spacing scale is not formalized as variables: the frontmatter values are the ones the code reuses.

Responsive behavior:
- **≤ 1279 px**: the tab row scrolls horizontally and ends with a 48 px fade on the right (mask) signalling the overflow; the active tab is brought back into view.
- **≤ 1100 px**: strips of 3 and 4 statistics switch to 2 columns; the overview sheet switches to one column and the title block moves above the map (verdict first).
- **≤ 760 px**: the band folds into two rows (brand and controls, then tabs); every grid switches to one column; margins of 18 px × 14 px; gap between sections reduced to 36 px + 24 px.
- **390 px**: minimum width that must remain usable without horizontal page scroll.

## Elevation & Depth

The system is flat. No drop shadow nor lift: the four tokens `--shadow-xs` to `--shadow-lg` are `none`, and no hover moves an element. Depth reads through rules and film tint. A strong frame (ink, 1 or 2 px) delimits what is a sheet, a card or a strip; a hairline separates rows inside; tint (drafting-film → film-surface → film-shade → film-deep) distinguishes the background, the inside and secondary areas. Notes placed on a drawing (graph note, sticky progress bar of the guide) are opaque, in film-surface, without backdrop blur. The main sheet gains importance through a double frame (2 px rule plus 1 px outline offset by 3 px), not through elevation.

### Named Rules
**The Drawn Not Stacked Rule.** The drawing is drawn, not stacked: an element stands out through its frame, rule or film tint, never through a shadow, a blur or a lift. On hover, change the tint or the frame color, or invert the ink.

**The Double Frame Rule.** Only the main sheet carries the double frame; cards have a single one-pixel ink frame, and the cells of a ruled strip have none.

## Shapes

Sharp corners everywhere: zero radius (`--radius`, `--radius-md`, `--radius-sm` at 0), enforced at the end of the stylesheet by a global reset `border-radius: 0 !important` on all elements and pseudo-elements; schema tables (ERD, SVG) are rectangles too. The shapes of this world are those of technical drawing: ink-ruled rectangles, rectangular stamps (badges, verdict), 8 px squares for dots and 7 px squares for delta bars, Δ triangles for revision markers, the revision bar in the margin.

The revision bar (7 px wide, solid revision blue) sits in the left margin of the module box, with a margin of 9 px × zoom (bounded between 5 and 12 px). On a screenshot, the changed area carries the same bar (4 px) and a 9% wash.

In the Cytoscape graph, modules and files are rectangles: 1.5 px ink border at rest, 2 px of the change ink for an addition, dashed for a deletion or an impact. Routed edges use segments with an 18 px radius: it is the path of a conduit, not UI rounding.

**The Zero Radius Rule.** No rounding anywhere. The radii remaining in tab CSS files are neutralized by the global reset; do not add new ones.

## Components

### Buttons
Drawn controls: an ink frame, a transparent background, an ink-on-film inversion on action.
- **Shape:** sharp corners (0), minimum height 30 px, 1 px ink rule.
- **Default:** transparent background, ink text, B612 0.75rem, padding 0 × 11 px; 30 px square icon variant.
- **Hover / Pressed:** full inversion, ink background and film-colored text (`aria-pressed`, `.active`), 150 ms color transition `cubic-bezier(0.16, 1, 0.3, 1)`.
- **Focus:** 2 px revision blue outline offset by 2 px.
- **On the band:** transparent background, white text, prussian-line frame; on hover, prussian-line background.
- **Disabled:** opacity 0.45.

### Segmented control
Before / After group in a single ink frame, options separated by a vertical rule; inactive option in graphite, pressed option inverted (ink background, film text), padding 4 × 12 px.

### Chips (badges and counts)
- **Style:** rectangular stamp with a `currentColor` frame, transparent background, 0.65625rem uppercase in 700; the change or severity ink colors text and frame together.
- **Solid:** only critical and warning badges become filled (white text, or band color in cyanotype).
- **Count:** monospace count 0.6875rem, 20 × 18 px, hairline; solid red when critical, ochre frame when warning.
- **Count on a tab:** no box: a superscript figure (B612 0.625rem, opacity 0.75) in the tab color; coral in 700 when critical.

### Cards / Containers
- **Corner Style:** sharp corners (0).
- **Background:** film-surface.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** 1 px ink; header separated by 1 px ink. In a statistic strip, the card loses its border and the 1 px gap on an ink background draws the rules.
- **Internal Padding:** header 10 × 16 px with a title in spaced caps, body 16 px (or 0 for a full-width table), statistic 14 × 16 px (key in graphite caps, value 1.5rem in 700).

### Notes and alerts
Ruled notes, without wash: film-surface background, frame and text in the severity ink (critical, warning) or ink frame and ink text for information; on hover, the frame takes `currentColor`.

### Inputs / Fields
- **Style:** 1 px ink frame, film-surface background, 30 px height, 220 px minimum width, padding 0 × 10 px; graphite placeholder.
- **Focus:** 2 px revision blue outline, offset by −1 px (inside the frame).
- **Lens select:** same shape, on the band (transparent background, white text, prussian-line frame), maximum width 124 px.

### Navigation
- **Sheet band:** 48 px Prussian blue strip, sticky; brand (revision cloud around a line, 26 × 20 px) then tabs, lens and theme on the right.
- **Tab:** 38 px high, sitting at the bottom of the band, padding 0 × 7 px, inner gap 5 px, band-muted text 0.71875rem, number `A-` + two-digit counter at 0.6875rem, short label when the name is long, full name in tooltip; icons hidden.
- **Hover:** white text.
- **Active:** the tab takes the film background and ink text, is framed with prussian-line without a bottom rule to join the sheet; its number turns revision blue. The active tab follows the section visible while scrolling and comes back into view.
- **Inactive without change:** opacity 0.55.
- **Overflow:** below 1280 px, the row scrolls and ends with a fade on the right.
- **Mobile:** tabs on a scrolling row under the brand and controls.

### Title block
The verdict of the PR, laid out like a drawing's title block. A two-column grid of fields separated by ink rules (project, revision `#n · sha`, commits, branches `base ← head`, files `n · +a −d`, estimated review), 0.625rem graphite caps labels, values in 700. Below the grid, separated by 2 px of ink: the score in display on the left, the verdict stamp on the right (2 px frame and text in the level color: ok, info, warning, critical) and a muted justification line. Below 1100 px, the title block comes before the map.

### Revision schedule
Ordered list of all critical and warning findings, by severity, with no limit nor "see more" button: each finding has its row. A numbered Δ marker (22 × 20 px triangle, 1.5 px blue stroke, blue 700 9.5 px number on film-surface), the finding title in 400, the spectrum label (graphite 0.6875rem link) next to the monospace `file:line` path, the severity in 0.625rem caps on the right. When the finding's module is on the map, the Δ is a button: on hover it inverts (solid blue triangle, film-colored number); on click, the map recenters on the module (320 ms, `ease-out-cubic`) and its bar thickens (3 px outline) for 1.6 s. The score factors follow: label, muted detail and `+points` in 700.

### Revision bars (signature)
SVG layer positioned above the Cytoscape canvas, without interaction, redrawn on every `viewport`, `resize` or `render` event to follow zoom and pan. Each module changed by the PR carries a revision bar in its left margin (geometry in Shapes). Its Δ markers align from right to left along the top edge, the width of each triangle following that of its number (half-base of 8 px + 2.5 px per character, 3 px gap); beyond three findings, the first two numbers remain and a "+n" marker replaces the others. The same triangle geometry is used for the brand and the schedule.

### Findings and diff
Findings in an 18 px + text grid, hairline between rows, 9% accent wash on hover. The diff is monospace 0.75rem, line height 1.65, graphite line numbers separated by a hairline; added and removed lines in green and red washes, stronger gutter; the line targeted by a link carries a 1.5 px dashed revision blue outline.

## Do's and Don'ts

### Do:
- **Do** number each new section as a sheet: the tab and the title automatically get `A-` + two-digit counter, the title number in revision blue.
- **Do** give a short label to any new tab whose name does not fit, and keep the full name in the tooltip.
- **Do** delimit with the stroke: 1 px ink for a card or frame, 2 px ink between sheets and in the title block, hairline between rows, ruled strip (1 px on ink background) for a row of statistics.
- **Do** mark change in revision blue (revision-blue / cyanotype-revision) and reserve red for deletions and critical.
- **Do** express a status through a rectangular stamp with a `currentColor` frame (badge) or a 6 to 9% wash on the row, rather than a fill.
- **Do** read all colors from the theme CSS variables, including in the graph (Cytoscape re-reads `--surface`, `--c-added`, `--font`… on every `data-theme` change).
- **Do** check every addition in both themes: film and ink in light, cyanotype in dark.
- **Do** keep the report offline: B612 embedded with its OFL license, no external resource.
- **Do** keep the verdict first below 1100 px (title block above the map).

### Don't:
- **Don't** add a sidebar, stacked rounded cards or coloured pills: that is the SaaS skeleton this world refuses.
- **Don't** use drop shadows, backdrop blur or hover lift (`translateY`); a hover changes the tint, the frame or inverts the ink.
- **Don't** introduce a corner radius, even for a thumbnail, a highlighted area or a schema table.
- **Don't** signal a modification in red, nor use revision blue as a section background.
- **Don't** add a signal hue (purple, teal, magenta…) beyond green, blue and ochre.
- **Don't** load an external font or introduce a third family; B612 for text, system monospace for code.
- **Don't** use an intermediate weight (500, 550, 600): B612 is only embedded in 400 and 700.
- **Don't** put a small colored caps label above a layer or card title: the title is enough.
- **Don't** put the dot grid anywhere but under a drawing (module map, graph).
