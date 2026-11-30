# Captures d'écran avant / après

L'onglet **Interface** montre toujours les pages impactées par la PR (déduites des conventions de routage et du graphe
d'imports). Quand l'application peut être démarrée en CI, DiffBoard va plus loin : il capture ces pages sur la **base**
et sur le **head**, les compare pixel à pixel (pixelmatch) et encadre les zones qui changent.

Le comparateur propose cinq modes : côte à côte, curseur (balayage), superposition (opacité), image de différences et
zones changées. Navigation au clavier : `←` / `→` entre captures, `1`–`5` pour les modes, `Échap` pour fermer.

## Principe

```mermaid
sequenceDiagram
  participant CI
  participant DB as diffboard
  participant App as Application
  CI->>DB: report --json routes.json (routes impactées)
  CI->>App: démarre le head (port 3000)
  CI->>DB: capture --url :3000 --from routes.json --out shots/head
  CI->>App: démarre la base (git worktree, port 3001)
  CI->>DB: capture --url :3001 --from routes.json --out shots/base
  CI->>DB: report --shots-base shots/base --shots-head shots/head
```

1. `diffboard report --json routes.json` liste les routes ajoutées, modifiées ou impactées. Les segments dynamiques
   (`[id]`, `:slug`, `[...path]`) sont remplacés par `ui.params` (défaut `1`).
2. `diffboard capture` ouvre chaque route dans Chromium (Playwright), pour chaque viewport, désactive animations et
   transitions, masque les sélecteurs `ui.mask`, puis écrit `<route>@<viewport>.png` et `manifest.json`.
3. `diffboard report --shots-base … --shots-head …` apparie les captures, calcule le pourcentage de pixels différents et
   les régions changées, et copie les images dans `<out>/shots/`.

## Prérequis

- Playwright, installé à côté de DiffBoard (dépendance optionnelle) : `npm install --global playwright` puis
  `playwright install --with-deps chromium`. À défaut de Chromium, DiffBoard essaie Google Chrome installé.
- Une application démarrable en CI, idéalement avec des données de démonstration stables (seed).

## En local

```bash
diffboard report --json routes.json --quiet
npm run start &                                   # head, sur http://localhost:3000
diffboard capture --url http://localhost:3000 --from routes.json --out shots/head

git worktree add ../base "$(git merge-base origin/main HEAD)"
(cd ../base && npm ci && PORT=3001 npm run start &)
diffboard capture --url http://localhost:3001 --from routes.json --out shots/base

diffboard report --shots-base shots/base --shots-head shots/head --open
```

`--routes /,/pricing` capture une liste explicite à la place de `--from` (et de `ui.routes`). Dans tous les cas, les
segments dynamiques sont remplacés par `ui.params` et la liste est limitée à `ui.maxRoutes` routes.

### Monorepo

Dans un monorepo (`apps/<x>/`, `packages/<x>/`), chaque route est rattachée à son application : `apps/web` et
`apps/admin` peuvent toutes deux servir `/settings` sans être confondues (statuts, suppression de page). Une URL `--url`
ne vise en revanche qu'**une** application : `--from` mêle les routes de toutes les apps (URL dédoublonnées, ordre
stable). Lancez une capture par application avec `--routes` pour viser chacune séparément.

## En CI (GitHub Actions)

Le gabarit copié par `diffboard init --github` contient un job commenté `report-with-captures` prêt à adapter
(commandes d'installation, de build et de démarrage). Points d'attention :

- n'exécutez ce job **que** sur `pull_request` (jamais `pull_request_target`) : il exécute le code de la PR ;
- démarrez base et head sur deux ports distincts et attendez qu'ils répondent (`curl` en boucle) ;
- passez les dossiers à l'action : `shots-base` et `shots-head`.

## Réglages (`.diffboard/config.yml`)

```yaml
ui:
  baseUrl: http://localhost:3000     # défaut de --url
  routes: ["/", "/pricing"]          # remplace la détection automatique
  params: { id: "42", slug: "demo" } # valeurs des segments dynamiques
  viewports:
    - { name: desktop, width: 1280, height: 800 }
    - { name: mobile, width: 390, height: 844 }
  mask: [".clock", "[data-testid=avatar]"]  # contenu dynamique masqué
  threshold: 0.1                     # sensibilité pixelmatch par pixel (0..1)
  waitUntil: networkidle             # load | domcontentloaded | networkidle
  delay: 300                         # ms supplémentaires avant capture
  fullPage: true
  maxRoutes: 20
```

## Éviter les faux positifs

- Masquez dates, horloges, avatars, publicités et carrousels (`mask`).
- Utilisez des données figées (seed) et désactivez les appels externes en CI.
- Polices : installez les mêmes polices sur la base et le head (même image de runner).
- pixelmatch ignore déjà l'anticrénelage : une capture est « changée » dès que **plus de 10 pixels** diffèrent, même sur
  une zone minuscule (un prix, un mot). En dessous, c'est du bruit de rendu : capture inchangée, sans zone ni image de
  différences. Le constat « rendu très différent » n'apparaît qu'au-delà de 5 % des pixels.
