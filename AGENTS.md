# Instructions Agents — DiffBoard

DiffBoard génère un rapport d'impact **100 % déterministe** (sans appel LLM ni réseau pendant l'analyse) pour chaque pull request : CLI Node.js TypeScript ESM (`src/`) + viewer Preact compilé en un fichier HTML autonome (`viewer/`).

## Cohabitation Claude Code & Antigravity

Ce dépôt est configuré pour fonctionner en symbiose sous **Claude Code** et **Antigravity**, avec une **seule source de vérité** pour chaque type de configuration :

| Élément | Source unique | Découverte Claude Code | Découverte Antigravity |
|---|---|---|---|
| Instructions permanentes | `AGENTS.md` | via `@AGENTS.md` dans `CLAUDE.md` | lecture native de `AGENTS.md` |
| Skills internes (boucle qualité) | `.claude/skills/*/SKILL.md` | lecture native `.claude/skills/` | via `.agents/skills.json` |
| Skill distribuée (cartographie) | `skills/diffboard-map/SKILL.md` | installée par `diffboard init --skill` | via `.agents/skills.json` |

**Règle de maintenance** : ne dupliquez jamais les instructions entre `AGENTS.md` et `CLAUDE.md`, ni les fichiers `SKILL.md` entre `.claude/` et `.agents/`. Toute nouvelle skill interne va dans `.claude/skills/<nom>/SKILL.md` (automatiquement exposée à Antigravity par `.agents/skills.json`), avec un frontmatter YAML (`name`, `description`) et des consignes indépendantes de l'agent.

## Commandes essentielles

| Action | Commande |
|---|---|
| Vérification complète avant PR | `npm run typecheck && npm test && npm run build && npm run demo -- --no-shots` |
| Tests unitaires, e2e et bench | `npm test` |
| Bench de véracité seul | `npm run bench` (rapport dans `.diffboard-out/bench.md`) |
| Typage strict (CLI + viewer) | `npm run typecheck` |
| Build (viewer singlefile + CLI) | `npm run build` |
| Viewer en développement | `npm run dev` (sur les données générées par `npm run demo`) |
| Vérifier la cartographie du dépôt | `npx tsx src/cli.ts map` |

## Conventions et invariants

- **Déterminisme absolu** : aucun `Date.now()`, `Math.random()` ni accès réseau dans l'analyse ; toutes les listes produites sont triées (`cmp` par unités de code) ; les identifiants de constats sont dérivés du contenu. La CI vérifie l'égalité octet par octet de deux exécutions consécutives.
- **Robustesse** : un analyseur (`src/analyzers/*.ts`) est isolé et ne doit jamais faire planter le rapport sur une entrée malformée.
- **Simplicité** : pas de dépendance superflue ; marquer toute limite assumée par `// ponytail: <limite>, <piste d'amélioration>`.
- **Imports TypeScript** : suffixe `.js` obligatoire dans `src/` (ESM Node), sans extension dans `viewer/` (Vite).
- **Contrat partagé** : `src/types/` est partagé entre CLI et viewer ; le viewer (`ui`) n'importe jamais `src/` hors types, et `domain` n'importe jamais `entry` (règles vérifiées par `.diffboard/map.yml`).
- **Langue et ton** : interface, commentaires et documentation en français accentué (`src/i18n.ts` gère la traduction anglaise) ; identifiants de code en anglais ; constats précis et vérifiables (`critical` = risque réel de casse, perte de données ou faille).
- **Cartographie propre** : tout nouveau dossier suivi dans le dépôt doit rester couvert par `.diffboard/map.yml` (`npx tsx src/cli.ts map` doit sortir à 0 sans fichier hors cartographie).

## Juges déterministes et règles anti-Goodhart

L'humain possède la vérité, l'agent possède le code, les juges déterministes ont le dernier mot (`docs/architecture.md`) :

- **Interdit** d'affaiblir, supprimer ou contourner une attente existante de `bench/fixtures/*.mjs` (`must`, `mustNot`, `maxFindings`, `level`), de relever un seuil ou d'ajouter un `skip` / `it.fails` pour masquer une régression dans `test/viewer.e2e.test.ts`.
- Ne mettre à jour `bench/baseline.json` (`BENCH_UPDATE=1 npm run bench`) que lorsque toutes les métriques restent égales ou s'améliorent.
- Tout faux positif ou constat manqué corrigé s'accompagne d'abord d'un cas minimal qui échoue dans `bench/fixtures/` ou `test/`.

## Skills disponibles sur le dépôt

- `diffboard-improve` (`.claude/skills/diffboard-improve/SKILL.md`) : boucle d'amélioration (1 écart mesuré → test qui échoue → correctif minimal → preuve de delta).
- `diffboard-judge` (`.claude/skills/diffboard-judge/SKILL.md`) : panel consultatif de 6 personas sur la démo et `bench/`, exigeant preuve et vérification déterministe.
- `diffboard-map` (`skills/diffboard-map/SKILL.md`) : enrichissement initial ou mise à jour de `.diffboard/map.yml`.
