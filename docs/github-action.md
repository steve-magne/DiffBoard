# GitHub Action

The composite action `steve-magne/DiffBoard` generates the report of a pull request, hosts it and posts (or updates) a
summary comment on the PR. It builds DiffBoard from its sources on the first run (then cached by npm): no npm
publication is required.

## Minimal workflow

```yaml
name: DiffBoard
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: write       # gh-pages publication (not needed with deploy: artifact)
  pull-requests: write  # summary comment
concurrency:
  group: diffboard-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  report:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0   # required: PR base, merge-base and head
      - uses: steve-magne/DiffBoard@v1
```

`diffboard init --github` copies a complete workflow (with an optional screenshot job) to
`.github/workflows/diffboard.yml`.

## Inputs

| Input | Default | Role |
|---|---|---|
| `base` | PR base | Base branch or commit. Otherwise `base` from `.diffboard/config.yml`, then `origin/HEAD`. |
| `head` | PR head | Analyzed commit. |
| `working-directory` | `.` | Folder of the analyzed repository. |
| `out` | `diffboard-report` | Output folder (`index.html`, `shots/`), relative to `working-directory`. |
| `deploy` | `auto` | `auto`, `gh-pages`, `artifact` or `none` (see below). |
| `pages-branch` | `gh-pages` | Publication branch. |
| `pages-path` | `diffboard` | Subfolder: each PR is published in `<pages-path>/pr-<number>/`. |
| `pages-url` | `https://<owner>.github.io/<repo>` | Public root (custom domain…). With `deploy: none`, full URL of the report hosted elsewhere. |
| `comment` | `true` | Post / update the summary comment. Only a bot comment (`github-actions[bot]` with the default token, or a GitHub App) starting with the DiffBoard marker is updated; with a personal token, a new comment is posted on each run. |
| `lang` | `lang` of the config, else `en` | Language of the report and the comment: `en` or `fr`. |
| `fail-on` | — | Fails the job if the risk reaches `low`, `medium`, `high` or `critical`. The report and the comment are published first. |
| `shots-base`, `shots-head` | — | Folders produced by `diffboard capture` (see [ui-captures.md](ui-captures.md)). |
| `github-token` | `github.token` | Token for gh-pages and the comment. |
| `node-version` | `22` | Node.js used for DiffBoard (20.12 at least). |

## Outputs

| Output | Content |
|---|---|
| `risk-score` | Score from 0 to 100 |
| `risk-level` | `low`, `medium`, `high` or `critical` |
| `report-url` | Report URL (GitHub Pages page, or run page for an artifact) |
| `report-path` | Absolute path of the report folder on the runner |

```yaml
      - uses: steve-magne/DiffBoard@v1
        id: diffboard
      - if: steps.diffboard.outputs.risk-level == 'critical'
        run: echo "::warning::Critical-risk PR, two reviewers required"
```

## Report hosting

The report embeds diff excerpts: it must have **the same visibility as the code**.

| `deploy` | Behavior |
|---|---|
| `auto` | `gh-pages` if the repository is public, `artifact` if private. |
| `gh-pages` | Publishes to the `gh-pages` branch (`peaceiris/actions-gh-pages`, `keep_files`), with a second attempt in case of concurrent publication. Enable GitHub Pages once: **Settings → Pages → Deploy from a branch → `gh-pages` / (root)**. |
| `artifact` | Attaches the report folder to the run (`diffboard-pr-<n>`). The comment points to the run page; download the zip and open `index.html`. |
| `none` | Hosts nothing: use the `report-path` output to publish yourself (S3, Netlify, internal server…) and pass the final URL in `pages-url`. |

Private repository with **private Pages** (GitHub Enterprise Cloud): force `deploy: gh-pages`, access then follows the
repository permissions.

### Example: S3 hosting

```yaml
      - uses: steve-magne/DiffBoard@v1
        id: diffboard
        with:
          deploy: none
          pages-url: https://reviews.example.com/${{ github.repository }}/pr-${{ github.event.pull_request.number }}/
      - run: aws s3 sync "${{ steps.diffboard.outputs.report-path }}" "s3://reviews/${{ github.repository }}/pr-${{ github.event.pull_request.number }}/"
```

### Example: Cloudflare Pages protected by Cloudflare Access (private repositories)

For a private repository, this is the most comfortable alternative to the artifact: the comment link opens the report
directly, after a Cloudflare Access sign-in (code sent by email, GitHub, Google…). The diff is then stored at
Cloudflare, outside GitHub: grant access only to people who already have access to the code.

**Once, in Cloudflare:**

1. Create a direct-upload Pages project, without deploying anything to production:

   ```bash
   npx wrangler pages project create diffboard-my-repo --production-branch=main
   ```

   Note the displayed subdomain: if `diffboard-my-repo.pages.dev` is already taken, Cloudflare adds a suffix. Then use
   that subdomain in the Access domains and in `pages-url`.

2. Protect the **whole** project **before** the first report: **Zero Trust → Access → Applications → Add an
   application → Self-hosted**, with two domains, `diffboard-my-repo.pages.dev` and `*.diffboard-my-repo.pages.dev`,
   and an **Allow** policy limited to your emails or your GitHub organization (free plan up to 50 users).
3. Create an API token (**My Profile → API Tokens → Custom token**) with the single permission
   **Account → Cloudflare Pages → Edit**, then add the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets to
   the repository.

**The workflow:** each PR is deployed on the Pages branch `pr-<number>`, served at the alias
`https://pr-<number>.<project>.pages.dev/`. This alias is known in advance, so it can be given to the comment.

```yaml
permissions:
  contents: read
  pull-requests: write
jobs:
  report:
    runs-on: ubuntu-latest
    env:
      PROJECT: diffboard-my-repo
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
      # npx rather than cloudflare/wrangler-action: the action installs wrangler with the repository's package
      # manager (pnpm, yarn…), often missing from the runner.
      - name: Publish to Cloudflare Pages
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          REPORT: ${{ steps.diffboard.outputs.report-path }}
        run: npx --yes wrangler@4 pages deploy "$REPORT" --project-name="$PROJECT" --branch="$BRANCH" --commit-dirty=true
```

Points of attention:

- **Never** deploy to the production branch (`main` here): only the `pr-<n>` aliases must exist.
- Check the protection after the first report: `curl -sI https://pr-1.diffboard-my-repo.pages.dev/` must answer with a
  redirect to `<team>.cloudflareaccess.com`, never with `200`.
- The comment is posted just before the deployment: for a few seconds, the link may answer 404.
- Secrets are not passed to PRs coming from forks: the deployment fails, and the report stays in the run summary. For a
  private repository, this is usually not a problem.
- Pages deployments are not deleted when the PR is closed. They remain protected by Access; delete them if needed in
  the dashboard (**Workers & Pages → project → Deployments**).

### Clean up the reports of closed PRs

```yaml
name: DiffBoard — cleanup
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
          git -c user.name=github-actions -c user.email=github-actions@github.com commit -qm "DiffBoard: clean up PR #${{ github.event.pull_request.number }}" || exit 0
          git push
```

## PRs from forks

On the `pull_request` event, the token of a fork PR is **read-only**: the action automatically switches to `artifact`
and does not post the comment (the summary stays visible in the run summary). Do **not** use `pull_request_target` to
work around this limit if a job runs the PR code (screenshots): it would hand a write token to unreviewed code.

## Other forges (GitLab CI, Bitbucket, Azure DevOps…)

The CLI and the report do not depend on GitHub; only `diffboard comment` uses the GitHub API. GitLab CI example:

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

Then post `diffboard.md` as a merge request note with your forge's API if you wish. The GitLab CI remote contains the
job token (`https://gitlab-ci-token:…@`): DiffBoard strips it before writing the repository URL into the report.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| "Incomplete git history" | `fetch-depth: 0` missing on `actions/checkout` (the action tries a `git fetch --unshallow`). |
| gh-pages publication failure | `contents: write` permission missing, or concurrent publication (a second attempt is made). |
| No comment | `pull-requests: write` permission missing, or fork PR. |
| 404 link right after publication | GitHub Pages takes up to a minute to deploy; also check that Pages is enabled on `gh-pages`. |
