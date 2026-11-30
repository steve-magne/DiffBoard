# GitHub Action

L'action composite `steve-magne/DiffBoard` génère le rapport d'une pull request, l'héberge et publie (ou met à jour) un
commentaire de synthèse sur la PR. Elle compile DiffBoard depuis ses sources au premier lancement (cache npm ensuite) :
aucune publication npm n'est nécessaire.

## Workflow minimal

```yaml
name: DiffBoard
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: write       # publication gh-pages (inutile en deploy: artifact)
  pull-requests: write  # commentaire de synthèse
concurrency:
  group: diffboard-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  report:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0   # obligatoire : base, merge-base et head de la PR
      - uses: steve-magne/DiffBoard@v1
```

`diffboard init --github` copie un workflow complet (avec un job optionnel de captures d'écran) dans
`.github/workflows/diffboard.yml`.

## Entrées

| Entrée | Défaut | Rôle |
|---|---|---|
| `base` | base de la PR | Branche ou commit de base. Sinon `base` de `.diffboard/config.yml`, puis `origin/HEAD`. |
| `head` | head de la PR | Commit analysé. |
| `working-directory` | `.` | Dossier du dépôt analysé. |
| `out` | `diffboard-report` | Dossier de sortie (`index.html`, `shots/`), relatif à `working-directory`. |
| `deploy` | `auto` | `auto`, `gh-pages`, `artifact` ou `none` (voir ci-dessous). |
| `pages-branch` | `gh-pages` | Branche de publication. |
| `pages-path` | `diffboard` | Sous-dossier : chaque PR est publiée dans `<pages-path>/pr-<numéro>/`. |
| `pages-url` | `https://<owner>.github.io/<repo>` | Racine publique (domaine personnalisé…). Avec `deploy: none`, URL complète du rapport hébergé ailleurs. |
| `comment` | `true` | Publier / mettre à jour le commentaire de synthèse. Seul un commentaire de bot (`github-actions[bot]` avec le jeton par défaut, ou une GitHub App) qui commence par le marqueur DiffBoard est mis à jour ; avec un jeton personnel, un nouveau commentaire est publié à chaque passage. |
| `lang` | `lang` de la config, sinon `fr` | Langue du rapport et du commentaire : `fr` ou `en`. |
| `fail-on` | — | Fait échouer le job si le risque atteint `low`, `medium`, `high` ou `critical`. Le rapport et le commentaire sont publiés avant. |
| `shots-base`, `shots-head` | — | Dossiers produits par `diffboard capture` (voir [ui-captures.md](ui-captures.md)). |
| `github-token` | `github.token` | Jeton pour gh-pages et le commentaire. |
| `node-version` | `22` | Node.js utilisé pour DiffBoard (20.12 minimum). |

## Sorties

| Sortie | Contenu |
|---|---|
| `risk-score` | Score de 0 à 100 |
| `risk-level` | `low`, `medium`, `high` ou `critical` |
| `report-url` | URL du rapport (page GitHub Pages, ou page de l'exécution pour un artefact) |
| `report-path` | Chemin absolu du dossier du rapport sur le runner |

```yaml
      - uses: steve-magne/DiffBoard@v1
        id: diffboard
      - if: steps.diffboard.outputs.risk-level == 'critical'
        run: echo "::warning::PR à risque critique, deux relecteurs requis"
```

## Hébergement des rapports

Le rapport embarque des extraits du diff : il doit avoir **la même visibilité que le code**.

| `deploy` | Comportement |
|---|---|
| `auto` | `gh-pages` si le dépôt est public, `artifact` s'il est privé. |
| `gh-pages` | Publie dans la branche `gh-pages` (`peaceiris/actions-gh-pages`, `keep_files`), avec une seconde tentative en cas de publication concurrente. Activez GitHub Pages une fois : **Settings → Pages → Deploy from a branch → `gh-pages` / (root)**. |
| `artifact` | Joint le dossier du rapport à l'exécution (`diffboard-pr-<n>`). Le commentaire pointe vers la page de l'exécution ; on télécharge le zip et on ouvre `index.html`. |
| `none` | N'héberge rien : utilisez la sortie `report-path` pour publier vous-même (S3, Netlify, serveur interne…) et passez l'URL finale dans `pages-url`. |

Dépôt privé avec **Pages privées** (GitHub Enterprise Cloud) : forcez `deploy: gh-pages`, l'accès suit alors les droits
du dépôt.

### Exemple : hébergement S3

```yaml
      - uses: steve-magne/DiffBoard@v1
        id: diffboard
        with:
          deploy: none
          pages-url: https://reviews.example.com/${{ github.repository }}/pr-${{ github.event.pull_request.number }}/
      - run: aws s3 sync "${{ steps.diffboard.outputs.report-path }}" "s3://reviews/${{ github.repository }}/pr-${{ github.event.pull_request.number }}/"
```

### Nettoyer les rapports des PR fermées

```yaml
name: DiffBoard — nettoyage
on:
  pull_request:
    types: [closed]
permissions:
  contents: write
jobs:
  cleanup:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: gh-pages
      - run: |
          git rm -rq --ignore-unmatch "diffboard/pr-${{ github.event.pull_request.number }}"
          git -c user.name=github-actions -c user.email=github-actions@github.com commit -qm "DiffBoard : nettoyage PR #${{ github.event.pull_request.number }}" || exit 0
          git push
```

## PR venant de forks

Sur l'événement `pull_request`, le jeton d'une PR de fork est en **lecture seule** : l'action bascule automatiquement
en `artifact` et ne publie pas le commentaire (la synthèse reste visible dans le résumé de l'exécution). N'utilisez
**pas** `pull_request_target` pour contourner cette limite si un job exécute le code de la PR (captures d'écran) : ce
serait donner un jeton en écriture à du code non relu.

## Autres forges (GitLab CI, Bitbucket, Azure DevOps…)

La CLI et le rapport ne dépendent pas de GitHub ; seul `diffboard comment` utilise l'API GitHub. Exemple GitLab CI :

```yaml
diffboard:
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables:
    GIT_DEPTH: 0
  script:
    - git fetch origin "$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"
    - npx --yes diffboard@1 report
        --base "origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"
        --pr "$CI_MERGE_REQUEST_IID" --title "$CI_MERGE_REQUEST_TITLE"
        --out diffboard-report --markdown diffboard.md
  artifacts:
    paths: [diffboard-report/]
    expose_as: DiffBoard
```

Publiez ensuite `diffboard.md` en note de merge request avec l'API de votre forge si vous le souhaitez. Le remote
de GitLab CI contient le jeton du job (`https://gitlab-ci-token:…@`) : DiffBoard le retire avant d'écrire l'URL du
dépôt dans le rapport.

## Dépannage

| Symptôme | Cause probable |
|---|---|
| « Historique git incomplet » | `fetch-depth: 0` manquant sur `actions/checkout` (l'action tente un `git fetch --unshallow`). |
| Échec de publication gh-pages | Permission `contents: write` manquante, ou publication concurrente (une seconde tentative est faite). |
| Pas de commentaire | Permission `pull-requests: write` manquante, ou PR de fork. |
| Lien 404 juste après la publication | GitHub Pages met jusqu'à une minute à déployer ; vérifiez aussi que Pages est activé sur `gh-pages`. |
