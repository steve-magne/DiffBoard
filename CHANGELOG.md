# Changelog

Ce projet suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et [SemVer](https://semver.org/lang/fr/).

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
