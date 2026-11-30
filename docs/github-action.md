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

### Exemple : Cloudflare Pages protégé par Cloudflare Access (dépôts privés)

Pour un dépôt privé, c'est l'alternative la plus confortable à l'artefact : le lien du commentaire ouvre directement le
rapport, après une connexion Cloudflare Access (code envoyé par e-mail, GitHub, Google…). Le diff est alors stocké chez
Cloudflare, hors de GitHub : réservez l'accès aux personnes qui ont déjà accès au code.

**Une fois, dans Cloudflare :**

1. Créez un projet Pages en direct upload, sans rien y déployer en production :

   ```bash
   npx wrangler pages project create diffboard-mon-repo --production-branch=main
   ```

   Notez le sous-domaine affiché : si `diffboard-mon-repo.pages.dev` est déjà pris, Cloudflare ajoute un suffixe.
   Utilisez alors ce sous-domaine dans les domaines Access et dans `pages-url`.

2. Protégez **tout** le projet **avant** le premier rapport : **Zero Trust → Access → Applications → Add an application
   → Self-hosted**, avec deux domaines, `diffboard-mon-repo.pages.dev` et `*.diffboard-mon-repo.pages.dev`, et une
   politique **Allow** limitée à vos e-mails ou à votre organisation GitHub (offre gratuite jusqu'à 50 utilisateurs).
3. Créez un jeton d'API (**My Profile → API Tokens → Custom token**) avec la seule permission
   **Account → Cloudflare Pages → Edit**, puis ajoutez au dépôt les secrets `CLOUDFLARE_API_TOKEN` et
   `CLOUDFLARE_ACCOUNT_ID`.

**Le workflow :** chaque PR est déployée sur la branche Pages `pr-<numéro>`, servie à l'alias
`https://pr-<numéro>.<projet>.pages.dev/`. Cet alias est connu à l'avance, il peut donc être donné au commentaire.

```yaml
permissions:
  contents: read
  pull-requests: write
jobs:
  report:
    runs-on: ubuntu-latest
    env:
      PROJECT: diffboard-mon-repo
      BRANCH: pr-${{ github.event.pull_request.number }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: steve-magne/DiffBoard@v1
        id: diffboard
        with:
          deploy: none
          pages-url: https://${{ env.BRANCH }}.${{ env.PROJECT }}.pages.dev/
      # npx plutôt que cloudflare/wrangler-action : l'action installe wrangler avec le gestionnaire de paquets
      # du dépôt (pnpm, yarn…), souvent absent du runner.
      - name: Publier sur Cloudflare Pages
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          REPORT: ${{ steps.diffboard.outputs.report-path }}
        run: npx --yes wrangler@4 pages deploy "$REPORT" --project-name="$PROJECT" --branch="$BRANCH" --commit-dirty=true
```

Points d'attention :

- Ne déployez **jamais** sur la branche de production (`main` ici) : seuls les alias `pr-<n>` doivent exister.
- Vérifiez la protection après le premier rapport : `curl -sI https://pr-1.diffboard-mon-repo.pages.dev/` doit
  répondre par une redirection vers `<équipe>.cloudflareaccess.com`, jamais par `200`.
- Le commentaire est publié juste avant le déploiement : pendant quelques secondes, le lien peut répondre 404.
- Les secrets ne sont pas transmis aux PR venant de forks : le déploiement échoue, et le rapport reste dans le résumé
  de l'exécution. Pour un dépôt privé, cela ne pose en général aucun problème.
- Les déploiements Pages ne sont pas supprimés à la fermeture de la PR. Ils restent protégés par Access ; supprimez-les
  au besoin dans le tableau de bord (**Workers & Pages → projet → Deployments**).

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
