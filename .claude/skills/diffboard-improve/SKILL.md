---
name: diffboard-improve
description: >-
  Boucle d'amélioration de DiffBoard : choisit UN écart mesuré (bench de véracité, budget UX, issue faux-positif ou
  juge), écrit d'abord la vérification qui échoue, applique le correctif minimal, prouve l'absence de régression et
  ouvre une PR avec le delta des métriques. À utiliser pour « améliore DiffBoard », « boucle d'amélioration »,
  « traite un faux positif », ou depuis la routine planifiée hebdomadaire.
---

# Boucle d'amélioration DiffBoard

Principe : **l'humain possède la vérité, tu possèdes le code, les juges déterministes ont le dernier mot.** Une PR
de cette boucle n'est acceptable que si elle fait bouger une mesure ou en ajoute une.

## 1. Lire les signaux

```bash
npm ci && npm run build && npm run bench
gh issue list --label faux-positif --state open
gh issue list --label juge --state open
grep -n "it.fails\|écart connu" viewer/src/viewer.e2e.test.ts
```

Écarts disponibles, par priorité :
1. **Faux négatif critique** : issue `faux-positif` de nature « Constat manqué » sur un risque réel.
2. **Faux positif / bruit / sévérité** : issue `faux-positif`, entrée non vide dans `bench/baseline.json`
   (`missed`, `falsePositives`, `overBudget`, `levelGap`).
3. **UX** : `it.fails` ou liste d'écarts connus dans le bloc « budgets UX » du test e2e, issue `juge`.
4. **Couverture** : persona ou technologie absente ou maigre dans `.diffboard-out/bench.md` (ex. aucun cas Python,
   GraphQL, Kubernetes) : ajoute un cas.

Sans écart disponible, lance le skill `diffboard-judge`, puis arrête-toi : rapporte, ne corrige rien.

Choisis **un seul** écart. Annonce-le en une phrase avant de coder.

## 2. La vérification d'abord

- Véracité : ajoute `bench/cases/<id-kebab>.mjs` (format des cas existants : `base`, `head`, `expected` avec
  `tags`, `must`, `mustNot`, `maxFindings`, `level` optionnel). Le plus petit dépôt qui reproduit le cas. Une issue
  → un cas, cite son numéro en commentaire d'en-tête.
- UX : ajoute l'assertion dans le bloc « budgets UX », ou passe un `it.fails` en `it`, ou retire l'onglet de la
  liste des débordements connus.
- Lance-la et **montre qu'elle échoue** pour la bonne raison.

## 3. Correctif minimal

- Conventions de `CONTRIBUTING.md` : déterminisme, robustesse, simplicité (`// ponytail:` pour une limite assumée),
  français accentué, constats sans bruit (`critical` = casse / perte / faille réelle).
- Pas de nouvelle dépendance sans justification écrite dans la PR.
- Diff de code ≤ ~300 lignes hors cas de bench ; au-delà, découpe ou propose plutôt une issue.
- Textes d'interface : précis et vérifiables (« 2 colonnes supprimées encore lues »), jamais génériques
  (« amélioration de l'expérience », « solution robuste »).

## 4. Interdits (anti-Goodhart)

- **Ne jamais** modifier, retirer ou affaiblir une entrée `must` / `mustNot` / `maxFindings` / `level` d'un cas
  existant, ni supprimer un cas. Si une attente te semble fausse : arrête-toi et ouvre une issue.
- Ne réécris `bench/baseline.json` (`BENCH_UPDATE=1 npm run bench`) que si **toutes** les valeurs restent égales
  ou s'améliorent ; vérifie avec `git diff bench/baseline.json`.
- Ne contourne pas un juge (pas de `skip`, pas de seuil relevé, pas de `it.fails` ajouté pour masquer une régression).

## 5. Preuve et PR

```bash
npm run typecheck && npm test && npm run build && npm run demo -- --no-shots
```

Tout doit passer. Puis, sur une branche dédiée, une PR :

- **Écart traité** (lien vers l'issue ou le budget) ;
- **Vérification ajoutée** (cas ou assertion) ;
- **Delta** : tableau `.diffboard-out/bench.md` avant / après, et budgets UX avant / après ;
- les captures avant / après du viewer sont ajoutées automatiquement par `.github/workflows/diffboard.yml`.

Tu n'actives jamais l'auto-merge et ne merges jamais : la décision reste humaine.
