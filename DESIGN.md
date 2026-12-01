---
name: DiffBoard
description: « Jeu de plans révisé » — le rapport d'impact d'une pull request se lit comme l'indice B d'un jeu de plans d'architecte.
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

**Creative North Star: "Le jeu de plans révisé"**

La pull request est l'indice B d'un jeu de plans. Chaque section du rapport est une planche numérotée (A-00 à A-10) dont l'onglet pend d'un bandeau bleu de Prusse ; le verdict vit dans un cartouche ; ce qui change est signalé, comme sur un document technique révisé, par une barre de révision bleue en marge et des triangles Δ numérotés qui renvoient au tableau des révisions. Le lecteur pressé lit le cartouche (score, tampon, ampleur), parcourt le tableau des révisions, puis clique un Δ : la carte se recentre sur le module et sa barre s'épaissit un instant ; le chemin `fichier:ligne` mène au diff.

Le monde est tracé, pas empilé : un calque de dessin (#f4f3ee) sous un trait encre, des cadres en filets d'un ou deux pixels, aucun arrondi, aucune ombre, une seule famille de caractères (B612, conçue pour la lisibilité des cockpits, sous licence OFL) embarquée dans le fichier HTML pour que le rapport reste hors ligne. La densité est celle d'un plan : petits corps (13 px pour le texte courant), chiffres tabulaires, étiquettes de champ en petites capitales espacées, beaucoup d'information par écran sans bruit décoratif. La couleur est rare : encre, bleu de Prusse, bleu de révision, et les couleurs de signal (vert, bleu, ocre, rouge). Le thème sombre n'est pas une inversion : c'est un cyanotype, trait blanc sur fond bleu de Prusse.

Le monde refuse explicitement le squelette du tableau de bord SaaS : barre latérale, cartes arrondies empilées, pastilles colorées.

**Key Characteristics:**
- Onglets de planches A-00…A-10 numérotés par compteur CSS, libellés courts, compteurs en exposant ; l'onglet actif prend la couleur du calque et son numéro passe au bleu de révision.
- Planche principale à double cadre (filet de 2 px plus contour décalé de 3 px), carte des modules à gauche, cartouche à droite.
- Barres de révision en marge des modules et repères Δ triangulaires dessinés en SVG au-dessus du graphe, qui suivent son zoom et son déplacement.
- Bleu de révision pour le changement ; le rouge reste réservé aux suppressions et au critique : une modification n'est pas une erreur.
- Zéro arrondi, zéro ombre ; la profondeur vient des filets et de la teinte du calque.
- Statistiques en bande réglée unique : cellules séparées par un filet encre d'un pixel.
- B612 partout, chasse fixe du système pour le code et les chemins.
- Cyanotype en sombre : trait blanc sur bleu de Prusse.

## Colors

Une palette de bureau d'études : calque crème légèrement chaud, encre bleu-noir, bleu de Prusse pour le bandeau, un bleu de révision qui marque le changement, et les encres de signal.

### Primary
- **Bleu de Prusse** (prussian-blue) : fond du bandeau des planches, couleur d'accent des liens et de la barre de progression en clair, et fond de page du cyanotype en sombre.
- **Filet de Prusse** (prussian-line) : cadre de l'onglet actif et des contrôles posés sur le bandeau, survol des boutons du bandeau ; second accent.
- **Bleu de bandeau atténué** (band-muted) : libellés et compteurs des onglets inactifs sur le bandeau.

### Secondary
- **Bleu de révision** (revision-blue) : barres de révision, repères Δ, numéros de planche (en tête de section et sur l'onglet actif), anneau de focus, sélection de texte, ligne de diff ciblée (contour tireté), cadre d'une vignette d'écran survolée.
- **Azur de révision** (cyanotype-revision) : bleu de révision du cyanotype.
- **Bleu sur capture** (revision-on-capture) : zones changées posées sur les captures d'écran (claires dans les deux thèmes) et pixels différents de l'image de différence.
- **Corail** (cyanotype-red) : suppressions et gravité critique du cyanotype ; sert aussi, dans les deux thèmes, aux compteurs critiques des onglets, car il reste lisible sur le bandeau bleu.

### Tertiary
Encres de changement et de gravité, portées par le trait (bordure, texte) ou par un voile léger, jamais par un aplat de décor :
- **Vert ajouté** (change-added) : ajouts, état sain (`ok`).
- **Bleu modifié** (change-modified) : modifications, information (`info`) et renommages (`--c-renamed` partage cette encre).
- **Rouge supprimé** (change-deleted) : suppressions et gravité critique (`critical`).
- **Ardoise impactée** (change-impacted) : modules et fichiers impactés sans être modifiés ; une encre neutre que la bordure tiretée distingue de l'inchangé.
- **Gris inchangé** (change-unchanged) : arêtes et pastilles neutres du graphe.
- **Ocre avertissement** (severity-warning) : gravité « attention », colonnes de schéma modifiées, calque Données de la vue d'ensemble.

Voiles : diff ajouté 9 % / 18 %, supprimé 8 % / 17 %, en-tête de bloc en bleu de Prusse à 7 % ; lignes de tableau critiques ou d'attention (API, dépendances, tests) en voile de 7 % de leur encre sur toute la ligne ; tuile de sécurité critique à 6 %.

Seule exception aux encres du système : la légende du comparateur de captures (#1d74d8, #ffff00, #d9d9d9) reproduit les couleurs de l'image de différence pixel à pixel qu'elle commente ; ce ne sont pas des couleurs d'interface.

### Neutral
- **Calque de dessin** (drafting-film) : fond de page et fond de l'onglet actif, qui se raccorde ainsi à la planche.
- **Calque clair** (film-surface) : intérieur des cartes, du cartouche, des tableaux, des champs et des notes posées sur un dessin.
- **Calque ombré** (film-shade) : fonds secondaires (vignettes, cartes de routes et de tables, survol des tuiles).
- **Calque profond** (film-deep) : pistes de barres de progression et de barres de delta.
- **Encre** (ink) : texte principal, tous les filets forts (cadres, séparateurs de section, en-têtes de tableau) et filet des bandes de statistiques.
- **Encre douce** (ink-soft) : texte secondaire, chemins de fichiers, badges neutres.
- **Graphite** (graphite) : texte atténué, étiquettes de champ, numéros de ligne.
- **Filet fin** (hairline) : séparateurs de lignes de tableau, de constats et de listes ; points de la trame de dessin.
- **Blanc papier** (paper-white) : texte sur le bandeau et sur les aplats critiques.

### Cyanotype (thème sombre)
Le thème sombre réaffecte les mêmes rôles : fond de page bleu de Prusse, cartes en cyanotype-surface, bandeau plus profond (cyanotype-band), trait blanc bleuté (cyanotype-line) pour les filets forts, texte cyanotype-text. Le bleu de révision devient l'azur (cyanotype-revision), les encres de signal passent à leurs versions claires (cyanotype-added, cyanotype-modified, cyanotype-warning) ; l'impacté prend cyanotype-text-soft et l'inchangé cyanotype-muted. L'accent devient blanc pur. Sur les aplats critiques et les badges pleins, le texte prend la couleur du bandeau (cyanotype-band) au lieu du blanc.

### Named Rules
**The Revision Blue Rule.** Le bleu de révision marque ce qui change : barres, Δ, zones de capture, numéros de planche, focus, cible de diff. Le rouge est réservé aux suppressions et au critique : une modification ne doit jamais se lire comme une erreur.

**The Four Inks Rule.** Hors encre, bleu de Prusse et bleu de révision, le signal n'a que quatre encres : vert (ajouté), bleu (modifié, renommé, info), ocre (attention) et rouge (supprimé, critique). Pas de violet, pas de sarcelle, pas de nouvelle teinte par catégorie.

**The Stroke Not Fill Rule.** Les encres de changement et de gravité s'expriment par le trait (bordure, texte) ou par un voile de 6 à 9 % ; l'aplat plein est réservé au compteur et au badge critiques.

**The Cyanotype Rule.** Le thème sombre est un tirage cyanotype, pas une inversion : fond bleu de Prusse, trait blanc, mêmes rôles, mêmes filets.

## Typography

**Display Font:** B612 400 et 700, embarquée en woff2 (`viewer/src/fonts/`, licence OFL jointe), repli ui-sans-serif, system-ui.
**Body Font:** B612.
**Label/Mono Font:** chasse fixe du système (ui-monospace, SF Mono, Menlo, Consolas) pour le code, les chemins, les SHA et les compteurs hors bandeau.

**Character:** B612, dessinée pour les écrans de cockpit, donne une lecture technique et sans ambiguïté, proche du lettrage de plan ; la chasse fixe du système, plus étroite que B612 Mono, garde les noms de fichiers lisibles en colonne. Le contrat de direction prévoyait B612 Mono pour les chemins ; le code a retenu la chasse système, c'est elle qui fait foi. Le graphe Cytoscape lit la même pile de polices dans `--font`, guillemets retirés (Cytoscape rejette les noms entre guillemets).

### Hierarchy
- **Display** (700, 3.75rem, interligne 0.9) : le score de risque dans le cartouche, seul chiffre géant de la page.
- **Headline** (700, 1.375rem, interligne 1.25) : titre de planche (`h1`, titre de section), précédé de son numéro A-0x en bleu de révision, 0.8125rem, graisse 400.
- **Title** (700, 1.05rem) : titres `h2` internes. **Title small** (700, 0.8125rem) : `h3`.
- **Body** (400, 0.8125rem, interligne 1.55, chiffres tabulaires) : tout le texte courant ; descriptions de planche limitées à 72ch.
- **Body small** (400, 0.75rem) : contrôles, tableaux, détails de constats.
- **Sheet tab** (400, 0.71875rem) : libellé d'onglet ; **sheet number** (400, 0.6875rem) : numéro A-0x de l'onglet ; **sheet count** (400, 0.625rem, en exposant) : compteur de l'onglet, 700 quand il est critique.
- **Label caps** (700, 0.75rem, 0.06em, capitales) : en-têtes de cartes. Variante 0.6875rem, 0.08em pour « Tableau des révisions » et « D'où viennent les points ».
- **Label field** (400, 0.625rem, 0.08em, capitales) : noms de champs du cartouche ; 0.6875rem / 0.06em pour les clés de statistiques, 0.65625rem / 0.07em pour les en-têtes de tableau.
- **Stamp** (700, 0.9375rem, 0.08em, capitales) : tampon du verdict (Faible, Modéré, Élevé, Critique).
- **Badge** (700, 0.65625rem, 0.05em, capitales) : tampons rectangulaires de statut.
- **Mono** (400, 0.75rem) : code, diff (interligne 1.65), chemins, compteurs (0.6875rem).
- **Graphe** : modules en 700, 12.5 px ; libellés de couloir en 700, 11 px, capitales ; fichiers en chasse fixe 11 px.

### Named Rules
**The One Family Rule.** Tout le texte est en B612, de la marque au tampon ; seuls le code et les chemins passent à la chasse fixe du système. Aucune police externe ni chargée par le réseau.

**The Two Weights Rule.** B612 n'est embarquée qu'en 400 et 700 : la hiérarchie se fait avec ces deux graisses, la taille et les capitales espacées.

**The Drafting Caps Rule.** Les capitales espacées (0.05 à 0.08em) sont réservées aux étiquettes de champ, en-têtes de carte et de tableau, badges et tampons, comme le lettrage d'un cartouche ; les titres restent en casse normale avec un interlettrage nul.

## Layout

Une seule page qui défile : chaque section est une planche ancrée (`#/<section>`), séparée de la précédente par 56 px de marge, un filet encre de 2 px et 36 px de retrait. Le bandeau des planches (48 px) reste collé en haut ; l'ancre de section compense sa hauteur plus 16 px.

Le bandeau porte la marque, les onze onglets puis, à droite, la lentille de revue (124 px au plus) et le bouton de thème. Les onglets à libellé long prennent un libellé court (Synthèse, Guide, Données, API, Infra) pour que les onze planches tiennent dès 1280 px ; le nom complet et le résumé de la section restent dans l'infobulle.

Le contenu est centré dans une largeur maximale de 1480 px, avec 28 px de marge haute et 32 px de marge latérale. Les éléments d'une planche s'empilent à 20 px d'écart ; les grilles de cartes à 2 colonnes utilisent 16 px de gouttière, tandis que les rangées de statistiques (grilles 3 et 4 colonnes, résumé de sécurité) forment une bande réglée unique : 1 px d'écart sur fond encre, cadre encre, cellules sans bordure propre. L'en-tête de planche aligne titre et actions sur la ligne de base et se ferme par un filet encre de 1 px.

La vue d'ensemble est une planche unique à double cadre : colonne fluide pour les calques (écrans, carte des modules) et colonne fixe de 400 px pour le cartouche, le tableau des révisions et les facteurs. La carte des modules repose sur une trame de points (1 px tous les 18 px, couleur du filet fin), seul endroit où la trame de dessin apparaît.

Rythme interne : cellules à 8 px × 14 px, en-têtes de carte à 10 px × 16 px, corps de carte à 16 px, statistiques à 14 px × 16 px, champs du cartouche à 7 px × 14 px. L'échelle d'espacement n'est pas formalisée en variables : les valeurs du frontmatter sont celles que le code réutilise.

Comportement responsive :
- **≤ 1279 px** : la rangée d'onglets défile horizontalement et se termine par un fondu de 48 px à droite (masque) qui signale le débordement ; l'onglet actif est ramené dans la vue.
- **≤ 1100 px** : les bandes de 3 et 4 statistiques passent à 2 colonnes ; la planche de la vue d'ensemble passe sur une colonne et le cartouche remonte au-dessus de la carte (le verdict d'abord).
- **≤ 760 px** : le bandeau se replie sur deux rangées (marque et contrôles, puis onglets) ; toutes les grilles passent à une colonne ; marges de 18 px × 14 px ; écart entre sections réduit à 36 px + 24 px.
- **390 px** : largeur minimale qui doit rester utilisable sans défilement horizontal de la page.

## Elevation & Depth

Le système est plat. Aucune ombre portée ni soulèvement : les quatre jetons `--shadow-xs` à `--shadow-lg` valent `none`, et aucun survol ne déplace un élément. La profondeur se lit dans les filets et la teinte du calque. Un cadre fort (ink, 1 ou 2 px) délimite ce qui est une planche, une carte ou une bande ; un filet fin (hairline) sépare les lignes à l'intérieur ; la teinte (drafting-film → film-surface → film-shade → film-deep) distingue le fond, l'intérieur et les zones secondaires. Les notes posées sur un dessin (note du graphe, barre de progression collante du guide) sont opaques, en film-surface, sans flou d'arrière-plan. La planche principale gagne son importance par un double cadre (filet de 2 px plus contour de 1 px décalé de 3 px), pas par une élévation.

### Named Rules
**The Drawn Not Stacked Rule.** Le plan est tracé, pas empilé : un élément se distingue par son cadre, son filet ou sa teinte de calque, jamais par une ombre, un flou ou un soulèvement. Au survol, on change la teinte, la couleur du cadre ou on inverse l'encre.

**The Double Frame Rule.** Seule la planche principale porte le double cadre ; les cartes ont un cadre simple d'un pixel encre, et les cellules d'une bande réglée n'en ont pas.

## Shapes

Angles vifs partout : rayon nul (`--radius`, `--radius-md`, `--radius-sm` à 0), imposé en fin de feuille de styles par une remise à zéro globale `border-radius: 0 !important` sur tous les éléments et pseudo-éléments ; les tables du schéma (ERD, SVG) sont elles aussi des rectangles. Les formes du monde sont celles du dessin technique : rectangles à filet d'encre, tampons rectangulaires (badges, verdict), carrés de 8 px pour les pastilles (`dot`) et de 7 px pour les barres de delta, triangles Δ pour les repères de révision, barre de révision en marge.

La barre de révision (7 px de large, aplat de bleu de révision) se pose en marge gauche de la boîte du module, à une marge de 9 px × zoom (bornée entre 5 et 12 px). Sur une capture d'écran, la zone changée porte la même barre (4 px) et un voile de 9 %.

Dans le graphe Cytoscape, les modules et fichiers sont des rectangles : bordure de 1,5 px encre au repos, 2 px de l'encre de changement pour un ajout, tiretée pour une suppression ou un impact. Les arêtes routées utilisent des segments à rayon de 18 px : c'est le tracé d'une conduite, pas un arrondi d'interface.

**The Zero Radius Rule.** Aucun arrondi nulle part. Les rayons qui subsistent dans les CSS des onglets sont neutralisés par la remise à zéro globale ; ne pas en ajouter de nouveaux.

## Components

### Buttons
Contrôles tracés : un cadre encre, un fond transparent, une inversion encre sur calque à l'action.
- **Shape:** angles vifs (0), hauteur minimale 30 px, filet encre de 1 px.
- **Default:** fond transparent, texte encre, B612 0.75rem, marge 0 × 11 px ; variante icône carrée de 30 px.
- **Hover / Pressed:** inversion complète, fond encre et texte couleur du calque (`aria-pressed`, `.active`), transition de couleur 150 ms `cubic-bezier(0.16, 1, 0.3, 1)`.
- **Focus:** contour de 2 px bleu de révision décalé de 2 px.
- **Sur le bandeau:** fond transparent, texte blanc, cadre prussian-line ; au survol, fond prussian-line.
- **Disabled:** opacité 0.45.

### Segmented control
Groupe Avant / Après dans un seul cadre encre, options séparées par un filet vertical ; option inactive en graphite, option pressée inversée (fond encre, texte calque), marge 4 × 12 px.

### Chips (badges et compteurs)
- **Style:** tampon rectangulaire à cadre `currentColor`, fond transparent, capitales 0.65625rem en 700 ; l'encre de changement ou de gravité colore texte et cadre ensemble.
- **Solid:** seuls les badges critiques et d'avertissement passent en aplat (texte blanc, ou couleur du bandeau en cyanotype).
- **Count:** compteur en chasse fixe 0.6875rem, 20 × 18 px, filet fin ; plein rouge quand critique, cadre ocre quand avertissement.
- **Count sur un onglet:** pas de boîte : un chiffre en exposant (B612 0.625rem, opacité 0.75) dans la couleur de l'onglet ; corail en 700 quand il est critique.

### Cards / Containers
- **Corner Style:** angles vifs (0).
- **Background:** film-surface.
- **Shadow Strategy:** aucune (voir Elevation & Depth).
- **Border:** 1 px encre ; en-tête séparé par 1 px encre. Dans une bande de statistiques, la carte perd sa bordure et c'est l'écart de 1 px sur fond encre qui trace les filets.
- **Internal Padding:** en-tête 10 × 16 px avec titre en capitales espacées, corps 16 px (ou 0 pour un tableau pleine largeur), statistique 14 × 16 px (clé en capitales graphite, valeur 1.5rem en 700).

### Notes et alertes
Notes réglées, sans voile : fond film-surface, cadre et texte dans l'encre de gravité (critique, attention) ou cadre encre et texte encre pour une information ; au survol, le cadre prend `currentColor`.

### Inputs / Fields
- **Style:** cadre encre de 1 px, fond film-surface, hauteur 30 px, largeur minimale 220 px, marge 0 × 10 px ; placeholder graphite.
- **Focus:** contour de 2 px bleu de révision, décalé de −1 px (à l'intérieur du cadre).
- **Select de lentille:** même forme, posé sur le bandeau (fond transparent, texte blanc, cadre prussian-line), largeur maximale 124 px.

### Navigation
- **Bandeau des planches:** bande bleu de Prusse de 48 px, collante ; marque (nuage de révision autour d'un trait, 26 × 20 px) puis onglets, lentille et thème à droite.
- **Onglet:** 38 px de haut, posé sur le bas du bandeau, marge 0 × 7 px, écart interne 5 px, texte band-muted 0.71875rem, numéro `A-` + compteur à deux chiffres en 0.6875rem, libellé court quand le nom est long, nom complet en infobulle ; icônes masquées.
- **Hover:** texte blanc.
- **Active:** l'onglet prend le fond du calque et le texte encre, se cadre de prussian-line sans filet bas pour se raccorder à la planche ; son numéro passe au bleu de révision. L'onglet actif suit la section visible au défilement et se ramène dans la vue.
- **Inactive sans changement:** opacité 0.55.
- **Débordement:** sous 1280 px, la rangée défile et se termine par un fondu à droite.
- **Mobile:** onglets sur une rangée défilante sous la marque et les contrôles.

### Title block (cartouche)
Le verdict de la PR, composé comme le cartouche d'un plan. Une grille de champs à deux colonnes séparés par des filets encre (projet, révision `#n · sha`, commits, branches `base ← head`, fichiers `n · +a −d`, revue estimée), étiquettes en capitales 0.625rem graphite, valeurs en 700. Sous la grille, séparé par 2 px encre : le score en display à gauche, le tampon du verdict à droite (cadre de 2 px et texte dans la couleur du niveau : ok, info, warning, critical) et une ligne de justification atténuée. Sous 1100 px, le cartouche passe avant la carte.

### Revision schedule (tableau des révisions)
Liste ordonnée de tous les constats critiques et d'attention, par gravité, sans limite ni bouton « voir plus » : chaque constat a sa ligne. Un repère Δ numéroté (triangle de 22 × 20 px, trait bleu de 1,5 px, numéro bleu 700 9,5 px sur fond film-surface), le titre du constat en 400, le libellé du spectre (lien graphite 0.6875rem) à côté du chemin `fichier:ligne` en chasse fixe, la gravité en capitales 0.625rem à droite. Quand le module du constat est sur la carte, le Δ est un bouton : au survol il s'inverse (triangle plein bleu, numéro couleur calque) ; au clic, la carte se recentre sur le module (320 ms, `ease-out-cubic`) et sa barre s'épaissit (contour de 3 px) pendant 1,6 s. Suivent les facteurs du score : libellé, détail atténué et `+points` en 700.

### Revision bars (signature)
Calque SVG positionné au-dessus du canevas Cytoscape, sans interaction, redessiné à chaque événement `viewport`, `resize` ou `render` pour suivre le zoom et le déplacement. Chaque module que la PR change porte une barre de révision en marge gauche (géométrie dans Shapes). Ses repères Δ s'alignent de droite à gauche sur le bord supérieur, la largeur de chaque triangle suivant celle de son numéro (demi-base de 8 px + 2,5 px par caractère, 3 px d'écart) ; au-delà de trois constats, les deux premiers numéros restent et un repère « +n » remplace les autres. La même géométrie de triangle sert à la marque et au tableau.

### Findings et diff
Constats en grille 18 px + texte, filet fin entre lignes, survol en voile accent à 9 %. Le diff est en chasse fixe 0.75rem, interligne 1.65, numéros de ligne graphite séparés par un filet fin ; lignes ajoutées et supprimées en voiles vert et rouge, gouttière plus soutenue ; la ligne ciblée par un lien porte un contour tireté bleu de révision de 1,5 px.

## Do's and Don'ts

### Do:
- **Do** numéroter chaque nouvelle section comme une planche : l'onglet et le titre reçoivent automatiquement `A-` + compteur à deux chiffres, le numéro du titre en bleu de révision.
- **Do** donner un libellé court à tout nouvel onglet dont le nom ne tient pas, et garder le nom complet dans l'infobulle.
- **Do** délimiter par le trait : 1 px encre pour une carte ou un cadre, 2 px encre entre planches et dans le cartouche, filet fin (hairline) entre les lignes, bande réglée (1 px sur fond encre) pour une rangée de statistiques.
- **Do** marquer le changement en bleu de révision (revision-blue / cyanotype-revision) et réserver le rouge aux suppressions et au critique.
- **Do** exprimer un statut par un tampon rectangulaire à cadre `currentColor` (badge) ou par un voile de 6 à 9 % sur la ligne, plutôt que par un aplat.
- **Do** lire toutes les couleurs dans les variables CSS du thème, y compris dans le graphe (Cytoscape relit `--surface`, `--c-added`, `--font`… à chaque changement de `data-theme`).
- **Do** vérifier chaque ajout dans les deux thèmes : calque et encre en clair, cyanotype en sombre.
- **Do** garder le rapport hors ligne : B612 embarquée avec sa licence OFL, aucune ressource externe.
- **Do** garder le verdict en premier sous 1100 px (cartouche au-dessus de la carte).

### Don't:
- **Don't** ajouter de barre latérale, de cartes arrondies empilées ni de pastilles colorées : c'est le squelette SaaS que ce monde refuse.
- **Don't** utiliser d'ombre portée, de flou d'arrière-plan ni de soulèvement au survol (`translateY`) ; un survol change la teinte, le cadre ou l'inversion encre.
- **Don't** introduire de rayon d'arrondi, même pour une vignette, une zone surlignée ou une table de schéma.
- **Don't** signaler une modification en rouge, ni employer le bleu de révision comme fond de section.
- **Don't** ajouter une teinte de signal (violet, sarcelle, magenta…) au-delà du vert, du bleu et de l'ocre.
- **Don't** charger une police externe ni introduire une troisième famille ; B612 pour le texte, chasse fixe système pour le code.
- **Don't** utiliser de graisse intermédiaire (500, 550, 600) : B612 n'est embarquée qu'en 400 et 700.
- **Don't** poser de petite étiquette en capitales colorées au-dessus d'un titre de calque ou de carte : le titre se suffit.
- **Don't** poser la trame de points ailleurs que sous un dessin (carte des modules, graphe).
