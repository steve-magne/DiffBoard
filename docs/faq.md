# FAQ

### DiffBoard utilise-t-il une IA pour analyser mes PR ?

Non. Chaque rapport est calculé par des scripts déterministes : mêmes commits, même rapport à l'octet près, sans coût
par PR ni envoi de code à un service externe. Un agent IA peut **optionnellement** enrichir la cartographie une fois
(noms, descriptions, zones critiques, règles) grâce à la skill `skills/diffboard-map` ; c'est un fichier YAML versionné
que vous relisez comme du code.

### Faut-il une cartographie pour commencer ?

Non. Sans `.diffboard/map.yml`, DiffBoard détecte les modules à la volée (workspaces, dossiers `src/*`, conventions).
Le rapport le signale et vous invite à lancer `diffboard init` : une cartographie relue rend l'onglet Architecture
nettement plus parlant (noms, descriptions, règles de couches).

### Le rapport remplace-t-il la revue de code ?

Non : il l'oriente. Il dit où regarder en premier (contrats, données, zones critiques), ce qui a des effets de bord
(modules impactés, pages touchées, colonnes supprimées encore lues) et ce qu'on peut survoler. La décision reste
humaine.

### Quelle est la précision de l'analyse ?

L'analyse est lexicale (expressions régulières), pas sémantique : elle est rapide, multi-langages et sans
configuration, mais peut manquer des imports calculés, de l'injection de dépendances ou des routes générées
dynamiquement. Les constats sont formulés pour être vérifiés en un coup d'œil (fichier, ligne, extrait). Les sources
de faux positifs connues sont marquées `ponytail:` dans le code.

### Mon code est-il publié quelque part ?

Seulement là où vous le décidez. En mode `deploy: auto`, un dépôt privé reçoit son rapport en **artefact** de
l'exécution, et un dépôt public sur GitHub Pages. Les secrets reconnus sont masqués dans les constats comme dans le
diff de l'onglet Fichiers, et les valeurs d'un `.env` versionné y apparaissent sous la forme `CLÉ=****`. Le reste du
diff figure en clair, y compris un secret dont le format n'est pas reconnu : hébergez le rapport avec la même
visibilité que le code. Les identifiants d'une URL de remote (`https://jeton@forge/…`) sont retirés.

### Les captures d'écran sont-elles obligatoires ?

Non. Sans captures, l'onglet Interface liste déjà les pages et composants impactés, les props et variables CSS
modifiées. Les captures demandent de pouvoir démarrer l'application en CI : voir [ui-captures.md](ui-captures.md).

### Comment bloquer une PR trop risquée ?

`fail-on: high` (action) ou `diffboard report --fail-on high` (CLI, code de sortie 2). Le rapport et le commentaire
sont publiés avant l'échec. Ajustez les seuils dans `.diffboard/config.yml` (`risk.thresholds`).

### Ça marche avec GitLab, Bitbucket, Azure DevOps ?

La CLI et le rapport oui : ils ne dépendent que de git. Seul le commentaire automatique (`diffboard comment`) cible
GitHub. Voir l'exemple GitLab CI dans [github-action.md](github-action.md).

### Et les très gros dépôts ou très grosses PR ?

Le graphe d'imports du head est construit en lisant tous les fichiers source en un seul `git cat-file --batch`, et
celui de la base uniquement pour les fichiers modifiés. Les hunks affichés sont plafonnés (`limits.maxDiffLinesPerFile`,
`limits.maxDiffLines`) ; l'analyse, elle, porte sur tout le diff : un secret ou un `.only` au-delà de la limite est
signalé.

### Pourquoi l'interface est-elle en français ?

DiffBoard est né dans une équipe francophone. Les textes sont centralisés (libellés dans `viewer/src/format.ts` et dans
chaque analyseur) ; une traduction est bienvenue (voir [CONTRIBUTING.md](../CONTRIBUTING.md)).
