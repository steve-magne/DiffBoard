<div align="center">

# DiffBoard

**Relisez l'impact d'une pull request, pas seulement son diff.**

[![CI](https://github.com/steve-magne/DiffBoard/actions/workflows/ci.yml/badge.svg)](https://github.com/steve-magne/DiffBoard/actions/workflows/ci.yml)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![Node.js ≥ 20.12](https://img.shields.io/badge/node-%E2%89%A5%2020.12-339933.svg)
![Sans LLM](https://img.shields.io/badge/analyse-100%20%25%20d%C3%A9terministe-4f46e5.svg)

[Démo en ligne](https://steve-magne.github.io/DiffBoard/demo/) ·
[Démarrage rapide](#démarrage-rapide) ·
[Documentation](docs/getting-started.md) ·
[GitHub Action](docs/github-action.md) ·
[English](README.en.md)

</div>

DiffBoard génère, pour chaque pull request, **une page web interactive** qui montre ce que la PR change vraiment :
modules d'architecture touchés et impactés, pages de l'interface avec captures avant / après, migrations et schéma de
base de données, contrats d'API, dépendances, infra, sécurité et tests. Il indique aussi **ce que vous pouvez
survoler** : lockfiles, fichiers générés, reformatage, renommages purs.

Tout est calculé par des scripts **100 % déterministes**, dans votre CI : aucun appel à un LLM, aucun service externe,
aucun coût par PR. Rapport et commentaire existent en **français** et en **anglais** (`lang: en`).

## Le problème

Avec le développement assisté par agents IA, les pull requests sont plus nombreuses, plus grosses et touchent plus
de couches à la fois. Les équipes se retrouvent face à deux mauvaises options :

- **tout relire**, ligne à ligne, et passer l'essentiel de leur temps en revue de code ;
- **approuver les yeux fermés**, en espérant que les tests attrapent le reste.

Un diff textuel répond mal aux vraies questions du relecteur. Quels modules sont impactés par ricochet ? Quelles pages
changent visuellement ? Cette migration supprime-t-elle une colonne encore lue par le code ? Ce contrat d'API
casse-t-il les clients ? Quels fichiers puis-je survoler ?

## La réponse

DiffBoard transforme la PR en une vue d'ensemble navigable, avec un **ordre de lecture** :

1. ce que la PR **dit faire** (sa description, souvent rédigée par l'agent) **confronté au diff** : fichiers et symboles
   cités retrouvés ou introuvables, code modifié jamais mentionné ;
1. un **score de risque explicable** (chaque point est justifié) et un temps de revue estimé ;
2. les **points d'attention** classés par sévérité, avec le fichier et la ligne ;
3. un onglet par **spectre** (architecture, interface, données, API…) qui met en évidence l'impact au lieu des lignes ;
4. un **guide de revue** : contrats → cœur → interface → config → tests → à survoler, avec des cases « relu » ;
5. un **commentaire de synthèse** sur la PR, mis à jour à chaque push, avec le lien vers le rapport.

## Aperçu

La [démo en ligne](https://steve-magne.github.io/DiffBoard/demo/) analyse une PR réaliste, « Remises et paiement en
plusieurs fois », sur une boutique Next.js + Prisma + Stripe : migration SQL, contrat OpenAPI cassé, clé secrète codée
en dur, dépendance interdite entre couches, captures d'écran avant / après. Une [seconde démo](https://steve-magne.github.io/DiffBoard/demo/aws/)
porte sur un monorepo Terraform AWS (Bedrock AgentCore, Lambda, DynamoDB) : planche « Architecture cloud », stacks à
appliquer, et description de la PR confrontée au diff.

Extrait du commentaire publié sur la PR :

> ### 🧭 DiffBoard — synthèse d’impact
>
> **Risque 🔴 Critique · 84/100** — 27 fichiers · +345 −240 · 11 modules · ⏱ ~19 min de revue · 66 % du diff à survoler
>
> | | Spectre | Synthèse |
> |:-:|---|---|
> | 🟠 | Architecture | 11 modules modifiés, 1 nouvelle dépendance |
> | 🟠 | Interface | 4 pages impactées, 3 composants, 1 feuille de style |
> | 🔴 | API & contrats | 3 endpoints, 1 contrat, 8 symboles publics, 2 changements cassants |
> | 🔴 | Sécurité | 5 points de vigilance |
> | 🟠 | Tests | 2 fichiers de test, 8 sources sans test |

<p align="center">
  <img src="docs/assets/overview.png" alt="Vue d'ensemble : la carte de la PR, écrans avant / après centrés sur les zones modifiées, barres bleues sur les modules modifiés, dépendance interdite en rouge" width="49%">
  <img src="docs/assets/architecture.png" alt="Architecture : fichiers modifiés et leurs voisins, règle enfreinte et zone critique" width="49%">
  <img src="docs/assets/ui.png" alt="Interface : pages impactées et captures avant / après avec zones changées" width="49%">
  <img src="docs/assets/database.png" alt="Base de données : diagramme entité-relation des tables touchées" width="49%">
  <img src="docs/assets/guide.png" alt="Guide de revue : ordre de lecture, raisons et cases « relu »" width="49%">
  <img src="docs/assets/files.png" alt="Fichiers (thème sombre) : diff annoté des constats de tous les spectres" width="49%">
</p>

## Ce que DiffBoard analyse

| Onglet | Ce qui est mis en évidence |
|---|---|
| **Vue d'ensemble** | La carte de la PR en trois calques : écrans avant / après (zones changées encadrées), carte des modules et nouvelles dépendances, tables et colonnes touchées ; bascule Avant / Après, points d'attention, facteurs du score de risque |
| **Guide de revue** | Ordre de lecture conseillé (contrats → cœur → interface → config → tests → à survoler), raisons, cases « relu » mémorisées |
| **Architecture** | Modules modifiés et impactés via le graphe d'imports multi-langages, nouvelles dépendances entre modules, violations des règles de couches, cycles introduits, rayon d'impact des fichiers |
| **Interface** | Routes et pages impactées (conventions Next.js, Remix, SvelteKit, Nuxt, Astro, Gatsby…), composants et props, variables CSS, captures avant / après avec diff visuel (pixelmatch) et zones changées encadrées |
| **Base de données** | Migrations SQL, Prisma, Rails, Django, Alembic, Knex, TypeORM ; schéma reconstruit et diagramme ER ; opérations destructives ou verrouillantes ; colonnes supprimées encore utilisées |
| **API & contrats** | Diff OpenAPI, GraphQL et Protobuf avec changements cassants ; endpoints Express, NestJS, Next.js, FastAPI, Flask, Django, Spring, Rails, Go ; exports publics retirés encore importés |
| **Dépendances** | npm, pip / Poetry, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet, actions GitHub ; montées majeures, retraits encore importés, lockfiles résumés |
| **Infra & config** | Dockerfile, Compose, CI, Kubernetes, Terraform ; variables d'environnement ajoutées, retirées ou non documentées |
| **Architecture cloud** | Planche affichée dès qu'un fichier Terraform change : ressources créées, modifiées, renommées ou détruites par service AWS (Bedrock AgentCore, Lambda, S3, IAM…) et autres providers, attributs avant → après, données en jeu (destruction, remplacement forcé), ressources qui en dépendent et stacks racines d'un monorepo atteintes par un module modifié |
| **Sécurité** | Secrets codés en dur (valeurs masquées), code dangereux, CI risquée (`pull_request_target`, injections, permissions), contrôles d'accès retirés |
| **Tests** | Cas ajoutés et retirés, code modifié sans test associé, tests désactivés (`skip`, `only`, `todo`) |
| **Fichiers** | Diff complet de chaque fichier avec ses constats : recherche, regroupement par dossier ou par module, filtres « masquer ce qui est à survoler » et « avec constats » |

## Comment ça marche

```mermaid
flowchart LR
  I["diffboard init<br/>(une fois)"] --> M[".diffboard/map.yml<br/>cartographie versionnée"]
  A["Agent IA (optionnel)<br/>skill diffboard-map"] -.->|enrichit une fois| M
  P["Pull request"] --> C["GitHub Action<br/>analyse déterministe"]
  M --> C
  C --> R["Rapport HTML autonome<br/>GitHub Pages ou artefact"]
  C --> K["Commentaire de synthèse<br/>sur la PR"]
  K -.->|lien| R
```

1. **Une fois** : `diffboard init` détecte modules, couches et stack, puis écrit `.diffboard/map.yml`. Vous l'enrichissez
   (noms, descriptions, zones critiques, règles), à la main ou avec un agent IA via la skill fournie, puis vous la
   versionnez.
2. **À chaque PR** : la GitHub Action lit l'historique git (base, merge-base, head), reconstruit les graphes d'imports
   avant / après et exécute huit analyseurs en parallèle.
3. **Sortie** : un fichier `index.html` autonome (le viewer et les données sont dans le même fichier, sans
   dépendance réseau), publié sur GitHub Pages ou joint en artefact, et un commentaire « collant » sur la PR.

## Démarrage rapide

### GitHub Action, en 2 minutes

1. À la racine de votre dépôt, initialisez la cartographie et le workflow :

   ```bash
   npx --yes diffboard init --github
   ```

   Cela crée `.diffboard/map.yml`, `.diffboard/config.yml` et `.github/workflows/diffboard.yml`.

2. Committez, poussez, ouvrez une PR. Le workflow se résume à :

   ```yaml
   on:
     pull_request:
       types: [opened, synchronize, reopened, ready_for_review]
   permissions:
     contents: write
     pull-requests: write
   jobs:
     report:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
           with:
             fetch-depth: 0
         - uses: steve-magne/DiffBoard@v1
   ```

3. Dépôt public : après la première exécution, activez GitHub Pages (**Settings → Pages → Deploy from a branch →
   `gh-pages` / (root)**). Chaque PR est alors publiée sous `https://<owner>.github.io/<repo>/diffboard/pr-<numéro>/`.

> [!IMPORTANT]
> Le rapport contient des extraits du diff. Par défaut (`deploy: auto`), un dépôt **privé** reçoit le rapport en
> artefact de l'exécution et rien n'est publié sur GitHub Pages, qui serait public hors GitHub Enterprise Cloud.
> Voir [Hébergement](#hébergement-des-rapports).

### CLI locale

Depuis n'importe quel dépôt git, pour comparer la branche courante à sa base (`origin/HEAD`, sinon `main`) :

```bash
npx --yes diffboard report --open
```

Ou installé dans le projet (version figée par le lockfile) : `npm install --save-dev diffboard`, puis
`npx diffboard report --open`. Depuis un clone :

```bash
git clone https://github.com/steve-magne/DiffBoard.git
cd DiffBoard && npm ci          # installe et compile (script prepare)
cd ../mon-projet
node ../DiffBoard/dist/cli.js report --base origin/main --open
```

## Cartographie

La cartographie donne à DiffBoard le vocabulaire de votre équipe. Elle est détectée automatiquement si elle est
absente, mais elle devient vraiment utile une fois relue.

| Étape | Commande |
|---|---|
| Détecter une première cartographie | `diffboard init` (`--force` pour écraser, `--github` pour le workflow, `--skill` pour la skill d'agent) |
| L'enrichir une fois avec un agent IA | `diffboard init --skill`, puis demandez à votre agent « enrichis la cartographie DiffBoard » |
| Vérifier couverture et erreurs | `diffboard map` |
| Ajouter les nouveaux répertoires | `diffboard map --update` (les modules existants ne sont pas modifiés) |

```yaml
modules:
  - id: payments
    name: Paiements
    layer: domain
    paths: ["services/payments/**"]
    description: Intégration Stripe (intentions de paiement, remboursements, webhooks).
    owners: ["@acme/payments"]
    critical: true
rules:
  - { from: ui, to: data, reason: "L'interface passe par l'API ou les services, jamais directement par la base." }
```

La skill [`skills/diffboard-map`](skills/diffboard-map/SKILL.md) guide un agent (Claude Code, Antigravity ou autre) pour explorer
le code, nommer et décrire chaque module, marquer les zones critiques depuis `CODEOWNERS` et proposer des règles
cohérentes avec le graphe actuel. L'agent n'intervient **qu'une fois, sur la cartographie** : les rapports de PR, eux,
n'appellent jamais de LLM. Référence complète : [docs/configuration.md](docs/configuration.md).

## Captures d'écran de l'interface

Quand l'application peut être démarrée en CI, DiffBoard capture les pages impactées par la PR sur la base et sur le
head (Playwright), les compare pixel à pixel et encadre les zones qui changent.

```bash
diffboard report --json routes.json --quiet                        # routes impactées
diffboard capture --url http://localhost:3000 --from routes.json --out shots/head
diffboard capture --url http://localhost:3001 --from routes.json --out shots/base
diffboard report --shots-base shots/base --shots-head shots/head --open
```

Le flux complet, avec un workflow qui démarre l'application de la base et du head : [docs/ui-captures.md](docs/ui-captures.md).

## Configuration

`.diffboard/config.yml` règle les fichiers ignorés ou générés, les chemins sensibles, les captures (URL, routes,
viewports, masques), les seuils du score de risque et la vitesse de relecture.

```yaml
lang: fr                     # ou en : rapport, commentaire et viewer
ignore: ["docs/archive/**"]
generated: ["src/api/client/**"]
ui:
  baseUrl: http://localhost:3000
  params: { id: "1", slug: "demo" }
risk:
  thresholds: { medium: 20, high: 45, critical: 70 }
```

Référence : [docs/configuration.md](docs/configuration.md).

## Hébergement des rapports

| `deploy` | Où est le rapport | Pour qui |
|---|---|---|
| `auto` (défaut) | `gh-pages` si le dépôt est public, `artifact` s'il est privé | Tous : le bon choix sans configuration |
| `gh-pages` | Branche `gh-pages`, dossier `diffboard/pr-<n>/`, servi par GitHub Pages | Dépôts publics, ou Pages privées (Enterprise Cloud) |
| `artifact` | Artefact de l'exécution GitHub Actions (zip à ouvrir localement) | Dépôts privés, PR de forks |
| `none` | Dossier local `report-path` (sortie de l'action) | Hébergement maison : S3, Netlify, serveur interne… |

Dépôt privé et lien direct depuis le commentaire : publiez avec `deploy: none` sur **Cloudflare Pages protégé par
Cloudflare Access** ([recette](docs/github-action.md#exemple--cloudflare-pages-protégé-par-cloudflare-access-dépôts-privés)).

Le rapport est un dossier statique (`index.html` et, avec des captures, `shots/`) : il se publie n'importe où.
Détails, PR de forks, nettoyage des PR fermées et exemple GitLab CI : [docs/github-action.md](docs/github-action.md).

## Déterminisme et confidentialité

- **Aucun LLM, aucun réseau pendant l'analyse.** DiffBoard lit les objets git et le contenu des fichiers ; il
  n'exécute jamais le code de la PR (seul le job optionnel de captures démarre l'application, dans votre CI).
- **Mêmes entrées, même rapport, à l'octet près.** Les dates viennent des commits, toutes les listes sont triées, les
  identifiants des constats sont stables. La CI de DiffBoard le vérifie à chaque commit.
- **Votre code reste chez vous.** Les seuls échanges réseau sont ceux que vous activez : le commentaire de PR (API
  GitHub) et la publication du rapport. Les secrets reconnus sont masqués partout dans le rapport, diff de l'onglet
  Fichiers compris, et les valeurs d'un fichier `.env` versionné n'y sont jamais recopiées (`CLÉ=****`). Le reste du
  diff y figure en clair, y compris un secret de format inconnu : hébergez le rapport avec la même visibilité que le code.

## CLI

| Commande | Rôle | Options principales |
|---|---|---|
| `diffboard init` | Détecte la cartographie → `.diffboard/map.yml` et `config.yml` | `--force`, `--github`, `--skill` |
| `diffboard report` | Génère le rapport HTML autonome | `--base`, `--head`, `--out`, `--json`, `--markdown`, `--url`, `--pr`, `--title`, `--shots-base`, `--shots-head`, `--no-merge-base`, `--fail-on`, `--open`, `--quiet` |
| `diffboard capture` | Capture des pages d'une application démarrée (Playwright) | `--url`, `--out`, `--routes`, `--from` |
| `diffboard map` | Vérifie la cartographie (couverture, couches inconnues) | `--update` |
| `diffboard comment` | Publie ou met à jour le commentaire DiffBoard d'une PR GitHub | `--body`, `--pr`, `--repo` |

`diffboard --help` affiche le détail. Avec `--fail-on <low|medium|high|critical>`, `report` sort avec le code 2
quand le risque atteint le seuil.

## Limites connues

- **Analyse lexicale.** Les imports, exports, routes et endpoints sont extraits par expressions régulières, pas par un
  compilateur : imports dynamiques calculés, injection de dépendances ou réflexion peuvent échapper au graphe.
- **Graphe d'imports** : TypeScript / JavaScript (avec Vue, Svelte, Astro, CSS / SCSS / Less), Python, Go, Java,
  Kotlin, Scala, Rust, Ruby et PHP. Les autres langages apparaissent dans le diff et les statistiques, sans graphe.
- **Captures** : il faut pouvoir démarrer l'application en CI ; le contenu dynamique (dates, avatars, publicités) doit
  être masqué (`ui.mask`) pour éviter les faux positifs.
- **Très grosses PR** : les hunks affichés sont tronqués au-delà des limites `limits.*` ; l'analyse porte sur le
  diff complet.
- **Commentaire** : GitHub uniquement. La CLI et le rapport fonctionnent avec n'importe quelle forge
  (voir l'exemple GitLab CI).

## Développement

```bash
npm ci                 # dépendances + build
npm run demo           # dépôt de démonstration → .diffboard-out/demo-report/index.html
npm run dev            # viewer en mode dev (http://localhost:5173), données de la démo
npm test               # tests vitest sur de vrais dépôts git temporaires
npm run typecheck      # TypeScript strict (CLI et viewer)
npm run build          # CLI (dist/) et viewer autonome (dist/viewer/index.html)
```

Architecture interne : [docs/architecture.md](docs/architecture.md). Contribuer : [CONTRIBUTING.md](CONTRIBUTING.md).
Questions fréquentes : [docs/faq.md](docs/faq.md).

## Licence

[MIT](LICENSE)
