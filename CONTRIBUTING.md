# Contribuer à DiffBoard

Merci de votre intérêt ! Les issues et pull requests sont les bienvenues.

## Installation

```bash
git clone https://github.com/steve-magne/DiffBoard.git
cd DiffBoard
npm ci            # installe et compile (script prepare)
```

Node.js ≥ 20.12 et git sont requis. Playwright est optionnel (captures d'écran) :
`npx playwright install chromium`. Les tests qui ouvrent un navigateur (captures, `viewer/src/viewer.e2e.test.ts`)
utilisent Chromium de Playwright ou, à défaut, Google Chrome ; sans navigateur, ils sont ignorés.

## Scripts

| Commande | Rôle |
|---|---|
| `npm run demo` | Génère le dépôt de démonstration, ses captures et le rapport → `.diffboard-out/demo-report/index.html` (`-- --no-shots` sans captures, `-- --work <dir>` pour isoler une exécution) |
| `npm run dev` | Viewer en mode développement (http://localhost:5173) sur les données de la démo |
| `npm test` | Tests vitest (sur de vrais dépôts git temporaires), bench de véracité et budgets UX compris |
| `npm run bench` | Bench de véracité seul : rappel, faux positifs, bruit et calibration sur `bench/cases/` → `.diffboard-out/bench.md` |
| `npm run typecheck` | TypeScript strict, CLI et viewer |
| `npm run build` | CLI (`dist/`) et viewer autonome (`dist/viewer/index.html`) |
| `node scripts/screenshots.mjs` | Régénère les captures du README (`docs/assets/`) à partir de la démo |

Pour essayer la CLI sur un autre dépôt sans compiler : `npx tsx /chemin/vers/DiffBoard/src/cli.ts report --open`.

## Conventions

- **Déterminisme d'abord** : pas de `Date.now()`, d'aléa ni de réseau dans l'analyse ; toutes les listes produites
  sont triées ; les identifiants de constats sont stables. La CI compare deux rapports de démo octet par octet.
- **Robustesse** : un analyseur ne doit jamais faire échouer le rapport ; une entrée invalide est ignorée proprement.
- **Simplicité** : la solution la plus simple qui marche, sans dépendance superflue. Une simplification volontaire est
  marquée `// ponytail: <limite>, <piste d'amélioration>`.
- **Constats utiles** : `critical` = risque réel de casse, de perte de données ou de faille ; `warning` = mérite une
  attention particulière ; `info` = contexte. Pas de bruit.
- **Langue** : interface, commentaires et documentation en français (accents compris) ; identifiants en anglais.
- **Imports** : suffixe `.js` dans `src/` (ESM Node), sans extension dans `viewer/`.

## Ajouter un analyseur ou un onglet

Voir [docs/architecture.md](docs/architecture.md#ajouter-un-analyseur). Chaque analyseur vient avec des tests
ciblés utilisant `makeContext(baseFiles, headFiles)` de `test/helpers.ts`, et avec un cas dans la démo
(`scripts/demo-fixture.mjs`) si le spectre n'y est pas encore représenté.

## Proposer une pull request

1. Une branche par sujet, des commits explicites.
2. `npm run typecheck && npm test && npm run build && npm run demo -- --no-shots` doivent passer.
   Un faux positif ou un constat manqué corrigé vient avec son cas dans `bench/cases/` (voir
   [docs/architecture.md](docs/architecture.md#juges-et-boucle-damélioration)).
3. Décrivez le comportement attendu et, pour une modification visible, joignez une capture du rapport de démo.

DiffBoard s'applique à ses propres PR : le commentaire de synthèse vous indiquera ce qui mérite l'attention des
relecteurs.

## Publier une version

Les utilisateurs référencent le tag majeur (`uses: steve-magne/DiffBoard@v1`). Pour publier :

1. Mettez à jour `version` dans `package.json` et la section du `CHANGELOG.md`, puis fusionnez sur `main`.
2. `git tag v1.2.3 && git push origin v1.2.3` : le workflow `release.yml` vérifie la version, déplace `v1` sur ce
   commit et crée la release GitHub.
