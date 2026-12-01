# Prise en main

Ce guide va de l'installation au premier rapport publié sur une pull request. Comptez dix minutes, dont cinq pour
relire la cartographie.

## Prérequis

- **Node.js 20.12 ou plus** et **git** dans le `PATH`.
- Un dépôt git avec son historique : DiffBoard compare la base et le head d'une PR, il a besoin des deux commits
  (en CI : `actions/checkout` avec `fetch-depth: 0`).
- Optionnel, pour les captures d'écran de l'interface : [Playwright](https://playwright.dev) et un navigateur Chromium.

## Installer DiffBoard

Trois façons, au choix :

| Méthode | Commande | Quand l'utiliser |
|---|---|---|
| À la volée | `npx --yes diffboard <commande>` | Essai rapide, sans rien installer dans le projet |
| Dépendance de développement | `npm install --save-dev diffboard` puis `npx diffboard <commande>` | Usage régulier, version figée par le lockfile, captures d'écran |
| Clone | `git clone https://github.com/steve-magne/DiffBoard.git && cd DiffBoard && npm ci` puis `node /chemin/DiffBoard/dist/cli.js <commande>` | Contribution, version modifiée |

`npm ci` compile DiffBoard automatiquement (script `prepare`). Dans la suite, `diffboard` désigne l'une de ces trois
formes. Pour figer une version : `npx diffboard@1.0.0`. Version de développement (branche `main`) :
`npx --yes github:steve-magne/DiffBoard`.

## 1. Initialiser la cartographie

À la racine du dépôt à analyser :

```bash
diffboard init
```

```text
DiffBoard · initialisation de la cartographie (35 fichiers)

  Stack     : Next.js, React, Prisma, SQL, OpenAPI
  Langages  : ts (11), tsx (10)
  Modules   : 15 · couches : ui, api, domain, data, shared, infra, tests

  ✔ .diffboard/map.yml
  ✔ .diffboard/config.yml
```

`init` déduit les modules de l'arborescence (workspaces npm / pnpm / yarn, lerna, `go.work` et Cargo inclus), devine
la couche de chaque module à partir des noms de répertoires et marque comme critiques les chemins qui évoquent
l'authentification ou le paiement. Options :

- `--github` ajoute le workflow `.github/workflows/diffboard.yml` ;
- `--skill` ajoute la skill d'agent `.claude/skills/diffboard-map/SKILL.md` et la déclare dans `.agents/skills.json` (Claude Code et Antigravity) ;
- `--force` écrase les fichiers existants (sans cette option, rien n'est écrasé).

Sans `.diffboard/map.yml`, chaque rapport détecte une cartographie à la volée : tout fonctionne, mais avec des noms de
répertoires au lieu du vocabulaire de l'équipe, et sans règles ni zones critiques.

## 2. Relire la cartographie

Ouvrez `.diffboard/map.yml` et, pour chaque module, vérifiez :

- `name` : un nom parlant (« Paiements » plutôt que « services/payments ») ;
- `description` : une ou deux phrases sur sa responsabilité et les données qu'il manipule ;
- `layer` : la couche (interface, API, domaine, données…) ;
- `critical: true` sur les zones où une erreur coûte cher, et `owners` pour savoir qui doit relire.

Ajoutez ensuite quelques **règles de dépendances** (`rules`), par exemple « l'interface n'importe jamais la couche de
données ». Chaque PR qui introduit une dépendance interdite sera signalée.

Pour déléguer ce travail à un agent IA (Claude Code, Antigravity ou autre), installez la skill avec `diffboard init --skill`, puis
demandez « enrichis la cartographie DiffBoard ». L'agent explore le code une fois, écrit les descriptions, propose des
règles cohérentes avec le graphe actuel et valide le résultat. Les rapports de PR, eux, restent déterministes.

La référence complète du format est dans [configuration.md](configuration.md).

## 3. Vérifier la couverture

```bash
diffboard map
```

La commande liste les modules (nombre de fichiers, couche, zone critique, description manquante), calcule la part des
fichiers couverts et signale les erreurs : couche inconnue, règle qui ne vise ni une couche ni un module. Elle sort en
erreur (code 1) dans ce cas.

Après une réorganisation, `diffboard map --update` ajoute les répertoires non couverts sans toucher aux modules
existants. Versionnez ensuite la cartographie :

```bash
git add .diffboard/ && git commit -m "chore(diffboard): cartographie du projet"
```

## 4. Premier rapport local

Sur une branche de fonctionnalité :

```bash
diffboard report --open
```

DiffBoard compare `HEAD` à la merge-base de la branche de base (`--base`, sinon `base` de `config.yml`, sinon
`origin/HEAD`, puis la première branche existante parmi `origin/main`, `main`, `origin/master`, `master`,
`origin/develop` et `develop`), écrit `diffboard-report/index.html` et l'ouvre dans le navigateur.
Le terminal affiche un résumé :

```text
DiffBoard · ff40865…0632980 · 27 fichiers (+345 −240)
Risque critique (84/100) · ~19 min de revue · 4 fichier(s) à survoler

  ▲ Architecture     11 modules modifiés, 1 nouvelle dépendance
  ● API              3 endpoints, 1 contrat, 8 symboles publics, 2 changements cassants
  ● Sécurité         5 points de vigilance
```

Options utiles :

| Option | Effet |
|---|---|
| `--base origin/main` | Branche ou commit de base |
| `--head <ref>` | Commit analysé (défaut : `HEAD`) |
| `--no-merge-base` | Compare directement base et head, sans merge-base |
| `--out <dir>` | Dossier de sortie (défaut : `diffboard-report`) |
| `--json report.json` | Écrit aussi le rapport brut, pour vos propres scripts |
| `--markdown comment.md` | Écrit la synthèse Markdown (celle du commentaire de PR) |
| `--fail-on high` | Code de sortie 2 si le risque atteint ce niveau |

Ajoutez `diffboard-report/` à votre `.gitignore`.

## 5. Brancher la CI

```bash
diffboard init --github
```

Committez le workflow créé, ouvrez une PR : DiffBoard publie le rapport et un commentaire de synthèse. Par défaut
(`deploy: auto`), un dépôt public est publié sur la branche `gh-pages` — activez alors GitHub Pages après la première
exécution (**Settings → Pages → Deploy from a branch → `gh-pages` / (root)**) — et un dépôt privé reçoit le rapport en
artefact de l'exécution, pour ne jamais exposer de code privé.

Dépôt privé, PR de forks, autres hébergements, GitLab CI : voir [github-action.md](github-action.md).

## 6. Lire un rapport

Un parcours efficace :

1. **Vue d'ensemble** : la carte de la PR, de haut en bas comme les couches de l'application — les écrans qui changent
   (miniatures centrées sur les zones modifiées), la carte des modules (cliquez un module pour son détail), les tables
   et colonnes touchées. « Avant » rejoue les trois calques sur la base. Suivent les points d'attention et les facteurs
   du score de risque.
2. **Guide de revue** : l'ordre de lecture conseillé. Cochez « relu » au fur et à mesure (mémorisé dans le navigateur).
   La section « à survoler » regroupe ce qui ne mérite pas une lecture attentive.
3. **Onglets des spectres** concernés : la navigation affiche le nombre de constats coloré par sévérité et estompe
   les spectres que la PR ne touche pas.
4. **Fichiers** : le diff complet, quand il faut descendre au niveau de la ligne.

Le rapport est une page unique : le menu de gauche reste à l'écran, signale la section en cours de lecture et y mène en
un clic. Chaque section a une adresse (`index.html#/architecture`) : les liens du commentaire de PR mènent directement au
bon endroit.

## Et ensuite

- [Captures d'écran de l'interface](ui-captures.md) : comparer visuellement les pages avant / après.
- [Configuration](configuration.md) : fichiers ignorés ou générés, seuils de risque, captures.
- [Fonctionnement interne](architecture.md) : pipeline, score de risque, ajout d'un analyseur.
- [FAQ](faq.md).
