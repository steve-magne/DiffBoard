---
name: diffboard-map
description: >-
  Enrichit une fois la cartographie DiffBoard d'un dépôt (.diffboard/map.yml) à partir de l'exploration du code :
  noms et descriptions des modules, couches, zones critiques, responsables (CODEOWNERS) et règles de dépendances.
  À utiliser quand l'utilisateur demande d'initialiser, enrichir, compléter, réorganiser ou corriger la cartographie
  DiffBoard, juste après « diffboard init », ou quand « diffboard map » signale des modules sans description ou une
  couverture faible. Ne sert pas à produire les rapports de PR, qui restent 100 % déterministes.
---

# Enrichir la cartographie DiffBoard

DiffBoard génère pour chaque pull request un rapport d'impact **sans aucun appel à un LLM**. Pour parler le langage de
l'équipe, il s'appuie sur une cartographie versionnée, `.diffboard/map.yml` : modules, couches, zones critiques et
règles de dépendances. `diffboard init` en détecte une première version à partir de l'arborescence ; ton rôle est de la
rendre juste et parlante, **une fois**. Ensuite, chaque rapport la relit telle quelle, de façon déterministe.

Ce que la cartographie change dans les rapports :

- les noms et descriptions des modules apparaissent dans l'onglet Architecture et le guide de revue ;
- les couches structurent le graphe ; les `rules` produisent des alertes « dépendance interdite » ;
- `critical` et `owners` augmentent le score de risque et indiquent qui doit relire ;
- un fichier hors cartographie est signalé comme tel : une bonne couverture évite ce bruit.

## Règles d'or

1. **N'invente jamais de chemin.** Chaque glob de `paths` doit correspondre à des fichiers suivis : vérifie avec
   `git ls-files '<glob>'` (une ligne au moins). Pas de module « prévu pour plus tard ».
2. **Garde les ids stables.** Les ids existants sont référencés par les règles et par l'historique des rapports : ne
   les renomme pas, même s'ils sont imparfaits ; change plutôt `name`. Nouveaux ids : kebab-case dérivé du chemin
   (`billing-api`, `web-checkout`).
3. **Ne modifie que `.diffboard/`.** Pas de changement de code, pas de dépendance ajoutée, pas de commit sans accord.
4. **Décris ce que tu as lu.** Une description vient de fichiers ouverts (README, points d'entrée, exports), pas du
   nom du dossier. Si tu n'es pas sûr, écris moins plutôt que faux.
5. **Aucun secret** dans la cartographie : ni valeur d'environnement, ni URL interne sensible.
6. Rédige en français, sauf si le projet est documenté dans une autre langue (suis alors celle du README).

## Commande DiffBoard

Utilise `npx diffboard` si DiffBoard est installé dans le projet, sinon `npx --yes github:steve-magne/DiffBoard`.
Les exemples ci-dessous écrivent `npx diffboard`.

## Étapes

### 1. État des lieux

```bash
ls .diffboard/ 2>/dev/null
```

- Pas de `.diffboard/map.yml` : lance `npx diffboard init` (sans `--force`, qui écraserait un travail existant).
- Cartographie existante : lance `npx diffboard map --update` pour ajouter les répertoires non couverts sans toucher
  aux modules existants.

Puis note la situation de départ :

```bash
npx diffboard map
```

La commande liste chaque module (nombre de fichiers, couche, `critique`, `sans description`), la couverture et les
erreurs (`✖`). Un `!` devant un module signale qu'aucun fichier ne lui est rattaché.

### 2. Explorer le code

- Lis le README, `docs/`, les ADR et les manifestes (`package.json` et workspaces, `pyproject.toml`, `go.mod`,
  `Cargo.toml`, `pom.xml`…).
- Survole l'arborescence : `git ls-files | cut -d/ -f1-3 | sort | uniq -c | sort -rn | head -60`.
- Pour chaque module, ouvre 2 à 5 fichiers représentatifs : point d'entrée, fichier `index`, exports principaux,
  modèles de données, routes.
- Pour voir les dépendances réelles entre modules, prends un instantané du répertoire de travail et génère un rapport
  à diff vide (la cartographie en cours d'édition est prise en compte) :

```bash
git add .diffboard/                      # indexe la cartographie, sans commit
SNAP="$(git stash create)"; SNAP="${SNAP:-HEAD}"   # commit temporaire : ni fichier ni pile de stash modifiés
OUT="$(mktemp -d)"
npx diffboard report --base "$SNAP" --head "$SNAP" --out "$OUT" --json "$OUT/report.json" --quiet
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
for (const m of r.architecture.modules) console.log(`${m.id.padEnd(28)} ${String(m.fileCount).padStart(5)} fichiers · entrant ${m.fanIn} · sortant ${m.fanOut}`);
console.log("");
for (const e of r.architecture.edges) console.log(`${e.from} → ${e.to} (${e.weight} import(s))${e.violation ? "  ✖ " + e.violation : ""}`);
' "$OUT/report.json"
```

Relance ce bloc après chaque modification importante de la cartographie.

### 3. Modules

Pour chaque module :

- `name` : 2 à 4 mots, dans le vocabulaire métier de l'équipe (« Paiements », « Catalogue produits », « Client API
  généré »), pas le nom du dossier.
- `description` : 1 à 2 phrases. Sa responsabilité, les données qu'il manipule et, si utile, avec qui il échange.
  Exemple : « Calcule les remises et les échéances de paiement. Lit les commandes et les codes promo, écrit les
  échéanciers. »
- `layer` : l'id d'une couche déclarée (étape 4).
- **Découper** un module trop gros (au-delà d'environ 150 fichiers, ou plusieurs responsabilités distinctes) en
  sous-modules par sous-répertoire. Le glob le plus spécifique gagne : tu peux déclarer `src/billing/**` à côté d'un
  module `src/**` sans modifier ce dernier.
- **Fusionner** les modules minuscules (1 ou 2 fichiers) dans le module voisin de même responsabilité ; garde l'id du
  module conservé et ajoute les chemins du module absorbé à ses `paths`.
- Fichiers épars à la racine ou outillage : rattache-les à un module `infra` ou `tooling` plutôt que de les laisser
  hors cartographie.

### 4. Couches

Couches par défaut, de haut en bas : `ui`, `api`, `domain`, `data`, `shared`, `infra`, `tests`, `docs`. Conserve celles
qui servent, retire celles qu'aucun module n'utilise, n'en ajoute que si l'architecture l'impose (ex. `workers`,
`mobile`). L'ordre de `layers` est l'ordre d'affichage du graphe.

### 5. Zones critiques et responsables

- `critical: true` sur les modules dont une erreur coûte cher : authentification, autorisations, paiement,
  facturation, données personnelles, cryptographie, migrations de production.
- `critical:` (liste de globs à la racine du fichier) pour des fichiers précis hors de ces modules, ex.
  `src/config/security.ts`.
- `owners` depuis `CODEOWNERS` (`.github/CODEOWNERS`, `CODEOWNERS` ou `docs/CODEOWNERS`) : pour chaque module, les
  propriétaires de la dernière règle qui couvre ses chemins (sémantique CODEOWNERS). Sans CODEOWNERS, n'invente pas
  d'équipe : laisse `owners` absent.

### 6. Règles de dépendances

Propose des règles **cohérentes avec le graphe actuel** (étape 2) : une règle déjà violée aujourd'hui produirait une
alerte sur chaque PR qui touche ces fichiers. Si une violation existe, signale-la à l'utilisateur et laisse-le choisir :
corriger le code plus tard, ajouter une exception `allow: true`, ou renoncer à la règle.

- `from` et `to` sont des ids de couche ou de module ; la règle la plus spécifique gagne (module > couche).
- Chaque règle a une `reason` courte, lisible par un relecteur.
- Une règle `allow: true` entre deux modules crée une exception à un interdit entre leurs couches.

Règles typiques (à adapter) :

```yaml
rules:
  - { from: ui, to: data, reason: "L'interface passe par l'API ou les services, jamais directement par la base." }
  - { from: domain, to: ui, reason: "Le domaine ne dépend pas de l'interface." }
  - { from: data, to: api, reason: "La couche de données ne connaît pas le transport HTTP." }
  - { from: shared, to: domain, reason: "Les utilitaires partagés restent sans logique métier." }
```

### 7. Valider

```bash
npx diffboard map
```

Itère jusqu'à obtenir : code de sortie 0, aucune ligne `✖`, aucun module marqué `!`, aucun `sans description`, et
une couverture d'au moins 95 % (le reste doit être justifiable : fichiers racine, assets). Vérifie que le YAML reste
lisible : une ligne par module en style `{ … }` ou en bloc, de façon homogène.

Tu peux montrer le résultat sur la branche courante : `npx diffboard report --open`.

### 8. Conclure

Résume à l'utilisateur : modules renommés, décrits, découpés ou fusionnés ; zones critiques et responsables ; règles
proposées et violations existantes repérées. Puis **propose** (sans l'exécuter) un commit :

```bash
git add .diffboard/ && git commit -m "chore(diffboard): enrichir la cartographie"
```

## Format de référence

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
modules:
  - id: payments
    name: Paiements
    layer: domain
    paths: ["services/payments.ts", "services/payments/**"]
    description: Intégration Stripe (intentions de paiement, remboursements, webhooks).
    owners: ["@acme/payments"]
    critical: true
  - id: components
    name: Composants
    layer: ui
    paths: ["components/**"]
    description: Composants React réutilisables du design system.
rules:
  - { from: ui, to: data, reason: "L'interface passe par l'API ou les services." }
critical:
  - "src/config/security.ts"
```

- `paths` : globs picomatch ; un chemin sans joker couvre le fichier ou tout le répertoire (`src/api` = `src/api/**`).
- Référence complète : `docs/configuration.md` du dépôt DiffBoard.

## Ce que cette skill ne fait pas

- Elle ne génère pas les rapports de PR : ils sont produits par des scripts déterministes, sans LLM, sans réseau.
- Elle n'a pas à être relancée à chaque PR. Refais-la après une réorganisation importante ; entre-temps,
  `npx diffboard map --update` suffit pour les nouveaux répertoires.
- Une PR qui assouplit plus tard la cartographie (règle supprimée, exception ajoutée, zone critique retirée) est
  signalée dans son rapport : la cartographie est un garde-fou relu comme du code.
