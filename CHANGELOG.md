# Changelog

Ce projet suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et [SemVer](https://semver.org/lang/fr/).

## [Non publié]

### Ajouté

- **Intention de la PR** en tête de la vue d'ensemble : la description de la PR et sa vérification déterministe contre
  le diff. Fichiers et symboles cités entre `…` retrouvés ou introuvables, code modifié que la description ne
  mentionne pas, commits de la PR.
- **Démo « monorepo Terraform AWS »** (`npm run demo -- --scenario aws`, publiée sur `/demo/aws/`) : Bedrock AgentCore,
  Lambda, DynamoDB, API Gateway, avec une description d'agent qui promet un test absent.
- **Maquettes du viewer en CI** : sur les PR de DiffBoard, chaque planche touchée est capturée seule (`?section=<id>`)
  avant et après, sur la démo web ou la démo AWS selon la planche (`scripts/viewer-routes.mjs`), avec les mêmes jeux
  de données des deux côtés. Remplace la capture pleine page de la démo boutique, « identique » dès que la planche
  modifiée n'y apparaissait pas.
- **Planche « Architecture cloud »** (Terraform, AWS en priorité) : affichée dès qu'un `.tf` ou `.tfvars` change.
  Ressources créées, modifiées, renommées (`moved`) ou détruites, rangées par service AWS (Bedrock AgentCore, Lambda,
  S3, IAM, VPC…, provider `awscc` compris) et autres providers ; attributs de premier niveau avant → après (valeurs
  sensibles masquées) ; ressources de la même stack qui référencent un changement ; dans un monorepo, propagation
  aux stacks qui appellent un module local modifié, avec filtre par stack. Résumé par service dans le commentaire de PR.
- Constats `infra.tf-replace` (attribut à remplacement forcé sur une ressource à données) et
  `infra.tf-module-impact` (module partagé modifié : stacks racines à appliquer) ; facteur de risque « Stacks cloud
  à appliquer ».

### Modifié

- `infra.tf-destroy` passe en **critique** pour une ressource qui porte des données (bucket S3, base RDS, table
  DynamoDB, mémoire Bedrock AgentCore, clé KMS…) : sa destruction les perd.
- **Viewer en page unique** : toutes les sections se suivent sur une seule page ; le menu de gauche y mène en un clic
  et signale la section en cours de lecture. Les adresses `#/<onglet>` (liens du commentaire de PR) restent valables.
- **Vue d'ensemble repensée en carte** : écrans avant / après (miniatures centrées sur les zones modifiées), carte des
  modules avec son panneau de détail, tables et colonnes touchées, et une bascule Avant / Après qui rejoue les trois
  calques sur la base. La section Architecture s'ouvre désormais sur le graphe des fichiers.

### Retiré

- Vue d'ensemble : description de la PR, chiffres clés, spectres en un coup d'œil, treemap, composition du diff et
  commits (déjà présents sur la PR ou dans le commentaire DiffBoard).

### Corrigé

- **Clic sur un module de la carte** : la section Architecture montre le module sélectionné dans la vue Modules, avec
  son panneau de détail, au lieu du graphe des fichiers. Ce graphe n'est plus la vue par défaut au-delà de 30 nœuds.
- Section Interface sans captures : le bloc de commandes ne fait plus déborder la page à 390 px.

## [1.0.0] — 2026-11-30

### Corrigé

- **Moins de faux positifs** (mesurés sur des dépôts open source Next.js, FastAPI, Go et Spring) :
  - action GitHub passant d'un SHA épinglé à un tag (`@5afcf98…` → `@v2.0.0`) : n'est plus une « rétrogradation » ;
  - pseudo-versions Go (`v0.0.0-20180306012644-bacd9c7ef1dd`) : ne sont plus des pré-publications ;
  - signature d'un export reformatée (guillemets, espaces, virgule finale, déclaration repliée sur plusieurs lignes) :
    n'est plus une « signature modifiée » ;
  - méthode retirée (Go, Java, PHP) dont le nom apparaît ailleurs : avertissement à vérifier au lieu d'un constat
    critique, le nom seul (`Update`, `save`) pouvant viser la méthode d'un autre type.
- `diffboard init` : les prochaines étapes affichent la commande `npx` quand DiffBoard n'est pas installé, et, avec
  `--github`, comment committer et activer GitHub Pages.

### Ajouté

- **Version anglaise** : rapport, constats, commentaire de PR, viewer et CLI en anglais avec `lang: en`
  (`.diffboard/config.yml`), `--lang en` ou l'entrée `lang` de l'action ; le français reste la langue par défaut.
  `diffboard init` choisit la langue d'après le système, l'écrit dans la configuration et copie des modèles commentés
  dans cette langue. `README.en.md`.
- Commentaire de PR : avertissement quand GitHub Pages n'est pas encore activé (le lien du rapport serait en 404),
  avec le lien direct vers les réglages ; lien « Signaler un faux positif » en pied de commentaire.
- Détection des frameworks Go (Gin, Echo, Fiber, chi) dans `diffboard init`.
- Workflow `release.yml` : tag majeur `v1` maintenu à chaque version, publication npm avec provenance
  (`npx diffboard`, sans compilation chez l'utilisateur) ; modèles d'issues (bug, faux positif).

## [0.1.0] — 2026-11-29

Première version.

### Ajouté

- **Rapport de PR autonome** : un fichier HTML (viewer Preact + données) consultable hors ligne, thèmes clair et
  sombre, navigation par onglets et liens profonds.
- **Vue d'ensemble** : score de risque 0-100 explicable, temps de revue estimé, part du diff à survoler, treemap des
  changements par module, points d'attention.
- **Guide de revue** : ordre de lecture (contrats → cœur → interface → config → tests → à survoler), raisons, cases
  « relu » mémorisées, raccourcis clavier.
- **Spectres** :
  - Architecture : graphe de modules en couloirs par couche, modules impactés par ricochet, nouvelles dépendances,
    règles de couches, cycles, rayon d'impact, vue fichiers ;
  - Interface : routes Next.js, Remix, SvelteKit, Nuxt, Astro…, composants et props, variables CSS, captures
    Playwright avant / après, diff pixelmatch et comparateur à cinq modes ;
  - Base de données : migrations SQL, Prisma, Rails, Django, Alembic, Knex, TypeORM, Sequelize ; schéma rejoué,
    diagramme entité-relation, opérations destructives ou verrouillantes, colonnes supprimées encore utilisées ;
  - API & contrats : diff OpenAPI, GraphQL, Protobuf avec changements cassants, endpoints (Express, Koa, Fastify, Hono, NestJS, Next.js, SvelteKit, Flask, FastAPI, Django, Spring, Rails, Go), exports
    publics retirés encore importés ;
  - Dépendances : npm, pip / Poetry / Pipfile, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet et actions GitHub ; montées majeures, retraits encore importés, lockfiles ;
  - Infra & config : Docker, Compose, CI, Kubernetes, Terraform, variables d'environnement ;
  - Sécurité : secrets masqués, code dangereux, CI risquée, contrôles d'accès retirés ;
  - Tests : cas ajoutés / retirés, code modifié sans test, tests désactivés.
- **Cartographie** versionnée (`.diffboard/map.yml`) : détection (`diffboard init`), vérification et mise à jour
  (`diffboard map`), skill d'agent `diffboard-map` pour l'enrichir une fois.
- **CLI** : `init`, `report`, `capture`, `map`, `comment`.
- **GitHub Action** composite : hébergement `auto` (GitHub Pages pour un dépôt public, artefact pour un dépôt privé),
  commentaire de synthèse mis à jour à chaque push, sorties `risk-score` / `risk-level`, seuil `fail-on`.
