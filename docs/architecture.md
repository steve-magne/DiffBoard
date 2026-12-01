# Fonctionnement interne

DiffBoard est une CLI Node.js (TypeScript, ESM) et un viewer Preact compilé en **un seul fichier HTML**. La CLI lit le
dépôt git, calcule un rapport JSON déterministe, puis l'injecte dans le viewer.

```mermaid
flowchart TB
  subgraph Entrées
    G[(Objets git<br/>base · merge-base · head)]
    M[.diffboard/map.yml<br/>cartographie]
    C[.diffboard/config.yml]
    S[Captures base/head<br/>optionnelles]
  end
  G --> X[context.ts<br/>AnalysisContext]
  M --> X
  C --> X
  X --> A1[architecture] & A2[ui] & A3[database] & A4[api] & A5[dependencies] & A6[infra] & A7[security] & A8[tests]
  S --> A2
  A1 & A2 & A3 & A4 & A5 & A6 & A7 & A8 --> R[summary.ts<br/>risque · guide · headlines]
  R --> J[Report JSON]
  J --> H[render/html.ts<br/>viewer autonome]
  J --> MD[render/markdown.ts<br/>commentaire de PR]
```

## Arborescence

```
src/
  cli.ts              commandes init, report, capture, map, comment (node:util parseArgs)
  git.ts              appels git (config neutralisée : préfixes, quotepath, couleurs)
  diff.ts             parseur de patch unifié → hunks numérotés
  classify.ts         nature des fichiers (source, test, migration, lockfile, généré…) et langage
  context.ts          construit l'AnalysisContext partagé par tous les analyseurs
  graph/imports.ts    graphe d'imports multi-langages (extraction lexicale + résolution)
  graph/symbols.ts    symboles exportés et leur diff (ajout, retrait, signature)
  map/project.ts      format de map.yml / config.yml, résolution fichier → module
  map/detect.ts       détection initiale des modules, couches, stack (init et mode sans cartographie)
  analyzers/*.ts      un analyseur par spectre (+ sous-dossiers db/, api/, deps/)
  summary.ts          score de risque, temps de revue, guide de lecture, résumés par spectre
  report.ts           orchestration (analyseurs isolés : une erreur n'emporte pas le rapport)
  render/html.ts      injection du JSON dans le viewer compilé
  render/markdown.ts  commentaire de PR
  capture.ts          captures Playwright ; visual.ts : comparaison pixelmatch et régions
  types/              contrat JSON du rapport, partagé avec le viewer
viewer/src/
  app.tsx             coquille : barre supérieure, menu d'ancres, page unique (une section par onglet, #/<onglet>)
  tabs/               un onglet par spectre + Vue d'ensemble (la carte), Guide, Fichiers
  components/         primitives (Card, badges, FileLink, Findings, DiffView, icônes)
```

## Le contexte d'analyse

`buildContext()` (`src/context.ts`) fait tout le travail coûteux une seule fois :

1. résout `head`, puis la **merge-base** avec `base` (sémantique « trois points » des PR GitHub) ;
2. liste les arbres git des deux commits (`ls-tree`) et lit les blobs utiles en **un seul** `git cat-file --batch` ;
3. charge la cartographie et la configuration **depuis le commit head** (la PR peut les modifier) ; à défaut de
   cartographie versionnée, `detectMap()` en déduit une ;
4. calcule les fichiers modifiés (`--name-status`, patch, `-w --numstat` pour repérer le formatage pur), leur nature,
   leur module et leurs symboles exportés modifiés ; les hunks restent complets pour les analyseurs ;
5. construit le graphe d'imports complet du head, puis celui de la base **de façon incrémentale** : seuls les fichiers
   modifiés sont réanalysés, sauf si la résolution peut différer (cible absente de la base, fichier supprimé ou
   renommé, manifeste modifié).

`buildReport()` (`src/report.ts`) lance ensuite les huit analyseurs sur ce contexte, puis sérialise une copie des
fichiers : hunks plafonnés par `limits.*` et secrets masqués (`redact`, valeurs des `.env` réels remplacées par `****`).

## Graphe d'imports

`src/graph/imports.ts` extrait les imports par expressions régulières (commentaires retirés) et les résout vers des
fichiers du dépôt :

| Langage | Résolution |
|---|---|
| TypeScript / JavaScript, Vue, Svelte, Astro | relatifs, extensions et `index`, convention ESM `./x.js` → `x.ts`, `paths` / `baseUrl` des tsconfig / jsconfig (le plus proche du fichier l'emporte), alias `@/` et `~/`, paquets de workspaces |
| CSS / SCSS / Less | `@import`, `@use`, `@forward` |
| Python | absolus (racines `''`, `src/`, dossiers de `pyproject.toml`) et relatifs, sous-modules de `from x import y` |
| Go | chemins de module déclarés dans les `go.mod` |
| Java / Kotlin / Scala | index par chemin de package, imports `*` et `static` |
| Rust | `mod x;`, `use crate::`, `super::`, `self::` |
| Ruby, PHP | `require_relative`, PSR-4 de `composer.json` |

Les paquets externes sont ignorés (le spectre Dépendances s'en charge). La limite est assumée : pas d'AST, donc pas de
résolution des imports calculés ni de l'injection de dépendances.

## Cartographie

Un **module** est un ensemble de globs (picomatch). Pour un fichier, le glob au préfixe statique le plus long gagne ;
un fichier hors cartographie tombe dans un module synthétique `~<dossier racine>`. Les **couches** ordonnent les
modules (le graphe d'architecture les dessine en couloirs) et les **règles** `from → to` (couche ou module) signalent les
nouvelles dépendances interdites. `critical` (module ou globs) pèse dans le score de risque.

## Score de risque et guide

`summary.ts` additionne des facteurs plafonnés, chacun justifié dans le rapport :

| Facteur | Points |
|---|---|
| Taille du diff (lignes à relire, hors fichiers à survoler) | ≤ 20, logarithmique |
| Étendue (modules touchés) | ≤ 10 |
| Zones critiques touchées | 15 + 2 par fichier supplémentaire, ≤ 20 |
| Constats critiques | 10 chacun, ≤ 35 |
| Avertissements | 3 chacun, ≤ 15 |
| Rayon d'impact (dépendants transitifs du fichier le plus central) | ≤ 10, logarithmique |
| Code source ajouté sans test | ≤ 10, proportionnel |

Niveaux : `medium` ≥ 20, `high` ≥ 45, `critical` ≥ 70 (réglables). Le **guide** range chaque fichier dans un groupe
(contrats → cœur → interface → config → tests → docs → à survoler) puis le trie par sévérité, nombre de dépendants et
taille.

## Déterminisme

- La date du rapport est celle du commit head, jamais l'heure d'exécution.
- Toutes les listes sont triées ; les identifiants de constats sont dérivés du contenu (`db.drop-column:user.phone`).
- Aucun appel réseau ni aléa pendant l'analyse. La CI de DiffBoard génère deux fois la démo et compare les sorties
  octet par octet.

## Rendu

`npm run build:viewer` produit `dist/viewer/index.html` (Vite + `vite-plugin-singlefile`) avec un marqueur de données.
`renderHtml()` y injecte le JSON en échappant `<` (impossible de fermer la balise `<script>`) : le rapport s'ouvre
hors ligne, depuis un artefact, GitHub Pages ou n'importe quel hébergement statique. Les captures, quand il y en a,
sont copiées à côté dans `shots/`.

## Juges et boucle d'amélioration

DiffBoard s'améliore par une boucle agentique **hors du produit** : le rapport reste 100 % déterministe, le LLM
n'intervient que pour faire évoluer le code. Règle : l'humain possède la vérité, l'agent possède le code, les juges
déterministes ont le dernier mot.

| Juge | Où | Ce qu'il mesure | Rôle |
|---|---|---|---|
| Bench de véracité | `test/bench.test.ts`, `bench/fixtures/*.mjs` | rappel (`must`), faux positifs (`mustNot`), bruit (`maxFindings`), calibration du risque (`level`), par persona et par technologie | barrière de merge, cliquet sur `bench/baseline.json` |
| Budgets UX | bloc « budgets UX » de `test/viewer.e2e.test.ts` | constat critique visible sans défiler et atteignable en un clic, aucun débordement à 390 px, noms accessibles, poids du viewer | barrière de merge ; écarts connus en `it.fails` |
| Panel de personas | skill `.claude/skills/diffboard-judge` | ce que les juges ne mesurent pas encore | consultatif : chaque problème doit venir avec sa vérification déterministe |
| Humain | revue de PR, issues `faux-positif`, CODEOWNERS de `bench/` | la vérité terrain | merge |

Un cas de bench est un petit dépôt (`base`, `head`) et ses attentes. Les motifs `must` / `mustNot` portent sur
`<sévérité>:<id>` avec `*` comme joker (`critical:database.drop-column:*`, `api.*`). Le cliquet compare chaque cas à
la baseline : un cas nouveau doit être parfait, un cas connu ne doit pas régresser. `BENCH_UPDATE=1 npm run bench`
réécrit la baseline, relue en PR.

La boucle (skill `.claude/skills/diffboard-improve`, exposée aussi à Antigravity via `.agents/skills.json`) traite **un** écart par PR : elle écrit d'abord la vérification
qui échoue, applique le correctif minimal, prouve l'absence de régression et publie le delta des métriques. Elle n'a
pas le droit d'affaiblir une attente existante du corpus.

Les **lentilles** du viewer (`viewer/src/lens.ts`) appliquent la même grille au produit : une persona ou un langage
restreint les points d'attention et le guide de revue à ce qui la concerne.

## Ajouter un analyseur

1. Décrivez le résultat dans `src/types/<spectre>.ts` (avec `findings: Finding[]`) et ajoutez-le à `Report`.
2. Implémentez `analyzeX(ctx: AnalysisContext): Promise<XResult>` dans `src/analyzers/x.ts` : lecture via
   `ctx.files`, `ctx.readHead` / `ctx.readBase`, `ctx.graph` ; constats via `finding()` ; listes triées.
3. Branchez-le dans `src/report.ts` (avec son résultat vide dans `EMPTY`) et son résumé dans `headline()`
   (`src/summary.ts`).
4. Ajoutez l'onglet dans `viewer/src/tabs/` et enregistrez-le dans `viewer/src/tabs/index.ts`.
5. Testez avec `makeContext(baseFiles, headFiles)` (`test/helpers.ts`), qui crée un vrai dépôt git temporaire.
