# Configuration

DiffBoard lit deux fichiers versionnés, tous deux optionnels :

| Fichier | Rôle | Créé par |
|---|---|---|
| `.diffboard/map.yml` | **Cartographie** : modules, couches, zones critiques, règles de dépendances | `diffboard init` |
| `.diffboard/config.yml` | **Configuration** : fichiers ignorés ou générés, captures, seuils de risque, limites | `diffboard init` (copie de [`templates/config.yml`](../templates/config.yml)) |

> [!NOTE]
> Pour un rapport, les deux fichiers sont lus **dans le commit head** de la PR : ils évoluent avec le code et se relisent
> comme lui. Une PR qui assouplit la cartographie (règle supprimée, exception ajoutée, zone critique retirée) est
> signalée dans l'onglet Architecture. Les commandes `map` et `capture`, et l'option `base` de `report`, lisent le
> répertoire de travail.

## Cartographie : `.diffboard/map.yml`

```yaml
version: 1
project:
  name: acme-shop
  description: Boutique en ligne (Next.js, Prisma, Stripe)

layers:
  - { id: ui, name: Interface }
  - { id: api, name: API }
  - { id: domain, name: Domaine }
  - { id: data, name: Données }
  - { id: shared, name: Partagé }
  - { id: infra, name: Infra & config }
  - { id: tests, name: Tests }

modules:
  - { id: pages, name: Pages, layer: ui, paths: ["app/**"], description: "Routes Next.js (App Router) : accueil, catalogue, panier, paiement." }
  - { id: api-routes, name: Routes API, layer: api, paths: ["app/api/**"], description: "Handlers HTTP exposés aux clients (REST)." }
  - { id: components, name: Composants, layer: ui, paths: ["components/**"], description: "Composants React réutilisables du design system." }
  - { id: orders, name: Commandes, layer: domain, paths: ["services/orders.ts", "services/discounts.ts"], description: "Cycle de vie des commandes et calcul des remises." }
  - id: payments
    name: Paiements
    layer: domain
    paths: ["services/payments.ts"]
    description: Intégration Stripe. Toute modification doit être relue par l'équipe Paiements.
    owners: ["@acme/payments"]
    critical: true
  - { id: database, name: Base de données, layer: data, paths: ["lib/db.ts", "prisma/**", "db/**"], description: "Client Prisma, schéma et migrations SQL." }
  - { id: shared, name: Utilitaires, layer: shared, paths: ["lib/**", "generated/**", "locales/**"] }
  - { id: infra, name: Infra & CI, layer: infra, paths: ["Dockerfile", ".github/**", "*.json", "*.yaml"] }
  - { id: tests, name: Tests, layer: tests, paths: ["tests/**"] }

rules:
  - { from: ui, to: data, reason: "L'interface passe par l'API ou les services, jamais directement par la base." }
  - { from: domain, to: ui, reason: "Le domaine ne dépend pas de l'interface." }

critical:
  - "services/payments.ts"
```

### `project`

| Clé | Type | Défaut | Description |
|---|---|---|---|
| `name` | texte | `projet` | Nom affiché dans le rapport |
| `description` | texte | — | Phrase de présentation du projet |

### `layers`

Liste ordonnée des couches : l'ordre est celui de l'affichage du graphe d'architecture, de haut en bas.

| Clé | Type | Défaut | Description |
|---|---|---|---|
| `id` | texte | **obligatoire** | Identifiant utilisé par `modules[].layer` et `rules` |
| `name` | texte | `id` | Libellé affiché |
| `description` | texte | — | Rôle de la couche |

Couches proposées par `init` (seules celles qui servent sont écrites) : `ui`, `api`, `domain`, `data`, `shared`,
`infra`, `tests`, `docs`. Vous pouvez en ajouter (`workers`, `mobile`…).

### `modules`

| Clé | Type | Défaut | Description |
|---|---|---|---|
| `id` | texte | **obligatoire**, unique | Identifiant stable, référencé par les règles : évitez de le renommer |
| `name` | texte | `id` | Nom parlant, dans le vocabulaire de l'équipe |
| `layer` | id de couche | — | Couche du module (contrôlée par `diffboard map`) |
| `paths` | glob ou liste de globs | **obligatoire** | Fichiers du module (`path` est accepté comme synonyme) |
| `description` | texte | — | Une ou deux phrases : responsabilité, données manipulées |
| `owners` | liste | — | Responsables à solliciter (`@org/equipe`, `@personne`) |
| `critical` | booléen | `false` | Zone critique : augmente le score de risque et le signale au relecteur |

**Rattachement d'un fichier à un module.** Les globs suivent la syntaxe [picomatch](https://github.com/micromatch/picomatch)
(fichiers cachés inclus).

- Un chemin sans joker désigne le fichier ou tout le répertoire : `src/api` couvre `src/api` et `src/api/**`.
- Quand plusieurs modules correspondent, **le plus spécifique gagne** : celui dont le préfixe fixe du glob est le plus
  long ; à préfixe égal, un chemin sans joker l'emporte ; à égalité parfaite, le premier module déclaré.
  Vous pouvez donc déclarer `src/billing/**` à côté d'un module `src/**` sans toucher à ce dernier.
- Un fichier qu'aucun module ne couvre est rattaché à un pseudo-module « hors cartographie » nommé d'après son premier
  répertoire (`~scripts`, `~(racine)`), et signalé dans l'onglet Architecture.

### `rules`

Dépendances interdites entre couches ou modules, vérifiées sur le graphe d'imports du head.

| Clé | Type | Défaut | Description |
|---|---|---|---|
| `from` | id de couche ou de module | **obligatoire** | Côté qui importe |
| `to` | id de couche ou de module | **obligatoire** | Côté importé |
| `allow` | booléen | `false` | `true` : exception autorisée plutôt qu'interdit |
| `reason` | texte | — | Explication affichée au relecteur quand la règle est enfreinte |

Pour une dépendance `A → B`, DiffBoard retient **la règle la plus spécifique** : un id de module compte plus qu'un id de
couche, des deux côtés ; à égalité, la première règle déclarée. Une règle `allow: true` entre deux modules crée ainsi
une exception à un interdit entre leurs couches :

```yaml
rules:
  - { from: ui, to: data, reason: "L'interface passe par l'API." }
  - { from: admin-console, to: database, allow: true, reason: "Console interne en lecture seule, validé en ADR-012." }
```

Seuls les imports **introduits par la PR** sur une dépendance interdite produisent un constat (avertissement, ou
critique si le module visé est critique). Une violation déjà présente avant la PR reste visible dans le graphe, sans
bruit supplémentaire.

### `critical`

Liste de globs de fichiers sensibles qui ne forment pas un module à eux seuls (configuration de sécurité, calcul de
prix…). Une PR qui les modifie gagne des points de risque, comme pour un module `critical: true`.

## Configuration : `.diffboard/config.yml`

Toutes les clés sont optionnelles. Les objets sont fusionnés clé par clé avec les valeurs par défaut ; **les listes
remplacent** la valeur par défaut (redéclarez par exemple tous les `viewports` voulus).

```yaml
# Branche de base quand elle n'est pas fournie par la CI.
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

### Racine

| Clé | Type | Défaut | Description |
|---|---|---|---|
| `lang` | `fr` \| `en` | `fr` | Langue du rapport, du commentaire de PR et du viewer (après `--lang` et l'entrée `lang` de l'action). `diffboard init` l'écrit d'après la langue du système |
| `base` | réf git | — | Base par défaut de `diffboard report` hors CI (après `--base` et la base de la PR) |
| `ignore` | globs | `[]` | Fichiers exclus du rapport : ni listés, ni analysés comme modifiés |
| `generated` | globs | `[]` | Fichiers à traiter comme générés, donc « à survoler » |
| `sensitive` | globs | `[]` | Chemins sensibles supplémentaires pour le spectre Sécurité |

**Fichiers à survoler.** En plus de `generated`, DiffBoard reconnaît seul : les lockfiles (`package-lock.json`,
`yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `Cargo.lock`, `go.sum`…), les chemins générés usuels (`generated/`,
`__generated__/`, `*.min.js`, `*.pb.go`, `*_pb2.py`, snapshots…), les dossiers `dist/`, `build/`, `out/` et
`coverage/` placés à la racine du dépôt ou d'un paquet (dossier d'un `package.json`, `go.mod`, `Cargo.toml`,
`pyproject.toml`…, mais pas `src/commands/build/`), les fichiers dont un commentaire des premières lignes porte un
en-tête explicite (`@generated`, `DO NOT EDIT`, `Code generated … DO NOT EDIT`), et les attributs
`linguist-generated` / `linguist-vendored` du `.gitattributes`. Les changements de pur formatage (vides avec
`git diff -w`) et les renommages sans modification sont aussi classés « à survoler », sauf dans les langages où
l'indentation porte le sens (Python, YAML, Makefile, Sass, Pug…).

### `ui` : captures d'écran

Utilisée par `diffboard capture` et par la comparaison des captures. Voir [ui-captures.md](ui-captures.md).

| Clé | Type | Défaut | Description |
|---|---|---|---|
| `baseUrl` | URL | — | Application démarrée (remplacée par `capture --url`) |
| `routes` | liste | routes impactées | Routes à capturer. Priorité : `capture --routes`, puis `ui.routes`, puis les routes que la PR impacte (`capture --from`) ; `params` et `maxRoutes` s'appliquent dans tous les cas |
| `params` | objet | — | Valeurs des segments dynamiques : `[id]`, `[...slug]`, `:id` ; `1` à défaut |
| `viewports` | liste | `desktop` 1280×800, `mobile` 390×844 | Tailles d'écran `{ name, width, height }` |
| `mask` | sélecteurs CSS | `[]` | Éléments masqués avant capture (horloges, avatars, publicités) |
| `threshold` | 0 à 1 | `0.1` | Sensibilité par pixel de pixelmatch : plus bas, plus strict. Une capture est « changée » au-delà de 10 pixels différents |
| `waitUntil` | `load`, `domcontentloaded`, `networkidle` | `networkidle` | Événement attendu avant capture |
| `delay` | ms | `300` | Délai supplémentaire avant capture |
| `fullPage` | booléen | `true` | Capture de la page entière plutôt que de la fenêtre |
| `maxRoutes` | entier | `20` | Nombre maximal de routes capturées (`0` : sans limite) |

### `risk`

| Clé | Défaut | Description |
|---|---|---|
| `thresholds.medium` | `20` | Score à partir duquel le risque est « modéré » |
| `thresholds.high` | `45` | … « élevé » |
| `thresholds.critical` | `70` | … « critique » |

Le score (0 à 100) est la somme de facteurs plafonnés, tous affichés dans la Vue d'ensemble avec leur justification :

| Facteur | Points | Calcul |
|---|---|---|
| Taille du diff | ≤ 20 | `6 × log2(1 + lignes / 50)`, hors fichiers à survoler |
| Étendue | ≤ 10 | 2 points par module touché au-delà du premier |
| Zones critiques | ≤ 20 | 15 points dès un fichier critique modifié, +2 par fichier suivant |
| Constats critiques | ≤ 35 | 10 points par constat critique |
| Avertissements | ≤ 15 | 3 points par avertissement |
| Rayon d'impact | ≤ 10 | `3 × log2(1 + n / 5)`, n = dépendants transitifs du fichier source le plus utilisé |
| Code non testé | ≤ 10 | Part des lignes de source ajoutées sans test associé (au-delà de 20 lignes) |

`diffboard report --fail-on <niveau>` (et l'entrée `fail-on` de l'action) s'appuie sur ces seuils.

### `limits`

| Clé | Défaut | Description |
|---|---|---|
| `maxDiffLinesPerFile` | `2500` | Lignes de diff conservées par fichier (200 au plus pour un fichier à survoler qui n'est pas du code) |
| `maxDiffLines` | `60000` | Budget total de lignes de diff du rapport |

Au-delà, les hunks sont tronqués dans le rapport (le fichier est marqué comme tel) : seule la taille du rapport est
limitée, les analyseurs lisent toujours le diff complet.

### `review`

| Clé | Défaut | Description |
|---|---|---|
| `linesPerMinute` | `25` | Vitesse de relecture attentive |

Temps de revue estimé = lignes à relire / `linesPerMinute` + 30 secondes par fichier à relire (1 minute au minimum).
Les fichiers à survoler, binaires et assets sont exclus.
