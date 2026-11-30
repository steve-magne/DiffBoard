// Spectre « Sécurité » : signaux repérés par motifs sur les lignes AJOUTÉES du diff (secrets,
// code dangereux, CI/CD, conteneurs) et contrôles d'accès retirés. Ce n'est pas un audit : le but
// est d'attirer l'œil du relecteur sur les quelques lignes qui méritent une vraie vérification.
// ponytail: analyse ligne à ligne par regex, sans flot de données ; un SAST (Semgrep, CodeQL)
// reste le bon outil pour aller plus loin.

import picomatch from 'picomatch';
import { isCode, languageOf } from '../classify.js';
import type { AnalysisContext } from '../context.js';
import { addedLines } from '../diff.js';
import type { FileChange, Finding, SecurityCategory, SecurityResult, SecuritySignal, Severity } from '../types/index.js';
import { parseDockerfile } from './infra.js';
import { cmp, finding, insideLiteral, uniqueFindings } from './util.js';
import { tr } from '../i18n.js';

const MAX_SNIPPET = 120;

// ───────────────────────────── fichiers d'environnement (partagés avec le spectre Infra) ─────────────────────────────

/** `.env`, `.env.local`, `.env.example`, `production.env`… (pas `.envrc`). */
export function isEnvFile(p: string): boolean {
  const b = p.slice(p.lastIndexOf('/') + 1);
  return /^\.env(\..+)?$/i.test(b) || /^[\w.-]+\.env$/i.test(b);
}

/** Modèle versionné destiné à être copié (.env.example, .env.sample, .env.template…). */
export function isEnvTemplate(p: string): boolean {
  return isEnvFile(p) && /(example|sample|template|dist|default|tpl|schema)/i.test(p.slice(p.lastIndexOf('/') + 1));
}

// ───────────────────────────── masquage des secrets ─────────────────────────────

export const mask = (secret: string) => `${secret.slice(0, 4)}****`;

/** Jeton d'exemple de documentation (AKIAIOSFODNN7EXAMPLE, sk_live_xxxxxxxx…) : pas un vrai secret. */
const DOC_TOKEN = /EXAMPLE|x{6,}|X{6,}|0{10,}|\*{3,}|your|placeholder|redacted|dummy/i;

/** Motifs de jetons à haute confiance : signalés même dans un commentaire ou un test. */
const TOKENS: { id: string; title: string; re: RegExp }[] = [
  { id: 'aws-key', title: "Clé d'accès AWS codée en dur", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'private-key', title: 'Clé privée ajoutée au dépôt', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: 'stripe-key', title: 'Clé secrète Stripe de production codée en dur', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{10,}\b/ },
  { id: 'github-token', title: 'Jeton GitHub codé en dur', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  { id: 'slack-token', title: 'Jeton Slack codé en dur', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
  { id: 'slack-webhook', title: 'Webhook Slack codé en dur', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/]{20,}/ },
  { id: 'google-key', title: "Clé d'API Google codée en dur", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'npm-token', title: 'Jeton npm codé en dur', re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { id: 'llm-key', title: "Clé d'API OpenAI / Anthropic codée en dur", re: /\bsk-(?:proj-|ant-(?:api\d+-)?)[A-Za-z0-9_-]{20,}/ },
];

/** Affectation `password = "…"`, `apiKey: '…'`… vers un littéral long. */
const GENERIC_SECRET = /(?:^|[^\w])([A-Za-z0-9_.-]*?(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?key|auth[_-]?token|access[_-]?token|token|private[_-]?key|client[_-]?secret)[A-Za-z0-9_]*)['"]?\s*(?::=|=>|[:=])\s*(['"`])([^'"`\s]{8,})\2/i;
const SECRET_NAME_EXCLUDE = /(url|uri|path|file|dir|name|type|field|label|placeholder|header|endpoint|length|min|max|policy|pattern|regex|prefix|env|var|id|hint|message|msg|text|title|error|event|route|param|column|attr|selector|mode|format|count|expires?|ttl|limit|storage|cookie)$/i;
const PLACEHOLDER = /^(x{3,}|\*+|\.+|-+|<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|%[^%]*%|\$[A-Z_]+)$|change[_-]?me|your[_-]|example|placeholder|dummy|sample|fake|redacted|xxxx|todo|replace|insert|_here$|^test|^demo|^none$|^null$|^undefined$|^password$|^secret$/i;

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value) || /^[A-Z][A-Z0-9_]+$/.test(value) || /^(https?:)?\/\//.test(value) || value.startsWith('/') || /^[a-z]+([-_.][a-z]+)*$/.test(value) || new Set(value).size < 4;
}

const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:@/'"`]+):([^\s:@/'"`]{3,})@([^\s/:'"`]+)/i;

/**
 * `Password=…` non entre guillemets : chaîne de connexion (`Server=db;Password=…;`), option
 * (`--password=…`) ou paramètre d'URL. La valeur doit être suivie d'un délimiteur (`;`, `&`, guillemet,
 * espace, fin de ligne) : `connect(password=password)` ou `password === hash` restent intacts.
 */
const CONN_PASSWORD = /(^|[;"'`\s?&-])((?:password|passwd|pwd)\s*=\s*)([^;"'`\s(),=$\/][^;"'`\s(),]{2,})(?=[;&"'`\s]|$)/gi;
/** `export DB_PASSWORD=…`, `ENV API_TOKEN=…`, `- NPM_TOKEN=…` : affectation shell / .env / compose non entre guillemets. */
const ENV_SECRET = /(^|[\s;&|(])([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY|PRIVATE_KEY|AUTH(?!OR))[A-Z0-9_]*=)([^\s'"`$;&|]{3,})/g;

/** Masque tout secret reconnu dans une ligne avant de l'afficher. */
export function redact(text: string): string {
  let out = text;
  for (const t of TOKENS) out = out.replace(new RegExp(t.re.source, 'g'), (m) => (t.id === 'private-key' ? m : mask(m)));
  out = out.replace(new RegExp(URL_CREDENTIALS.source, 'gi'), (m, user: string, pass: string) => m.replace(`${user}:${pass}@`, `${user}:${mask(pass)}@`));
  // Mêmes exclusions que la détection (`tokenUrl = 'https://…'`, `passwordField = '…'`) : du code ordinaire, pas un secret.
  out = out.replace(new RegExp(GENERIC_SECRET.source, 'gi'), (m, name: string, _q: string, value: string) =>
    SECRET_NAME_EXCLUDE.test(name) || /^((https?:)?\/\/|\$\{|\{\{|\$\w+$)/.test(value) ? m : m.replace(value, mask(value)),
  );
  out = out.replace(CONN_PASSWORD, (_m, pre: string, key: string, value: string) => `${pre}${key}${mask(value)}`);
  out = out.replace(ENV_SECRET, (m, pre: string, key: string, value: string) =>
    SECRET_NAME_EXCLUDE.test(key.slice(0, -1)) || /^(true|false)$/i.test(value) ? m : `${pre}${key}${mask(value)}`,
  );
  return out;
}

export function snippet(text: string): string {
  const s = redact(text.trim());
  return s.length > MAX_SNIPPET ? `${s.slice(0, MAX_SNIPPET - 1)}…` : s;
}

// ───────────────────────────── règles ligne à ligne ─────────────────────────────

/**
 * Portée d'une règle :
 * - `any` : tout fichier texte hors lockfiles (tests et docs compris) ;
 * - `code` : code source applicatif (hors tests) ;
 * - `conf` : code, configuration, infra et CI (hors tests et docs) ;
 * - `gha` : workflows GitHub Actions ; `ci` : toute CI ; `docker` : Dockerfile.
 */
type Scope = 'any' | 'code' | 'conf' | 'gha' | 'ci' | 'docker';

interface Rule {
  id: string;
  category: SecurityCategory;
  severity: Severity;
  scope: Scope;
  title: string;
  advice: string;
  re: RegExp;
  langs?: string[];
  when?: (line: string) => boolean;
  /** Analyser aussi les lignes de commentaire (jetons à haute confiance). */
  comments?: boolean;
  /** Le motif vise du contenu de chaîne ('*', 'md5'…) : ne pas l'ignorer dans les littéraux. */
  strings?: boolean;
}

/** Langages dont on sait repérer les chaînes et regex littérales sur une ligne. */
const LITERAL_LANGS = new Set(['typescript', 'javascript', 'vue', 'svelte', 'astro', 'python', 'ruby', 'php', 'go', 'java', 'kotlin', 'scala', 'csharp', 'rust']);

const JS = ['typescript', 'javascript', 'vue', 'svelte', 'astro'];
const REVOKE_FR = 'Révoquer ce secret immédiatement (il reste dans l’historique git), puis le lire depuis une variable d’environnement ou un coffre de secrets.';
const REVOKE = REVOKE_FR;

/**
 * Titres et conseils des règles en anglais, indexés par le texte français : les tables de règles sont des
 * constantes du module, la langue n'est connue qu'à l'exécution. ponytail: un oubli retombe sur le français.
 */
const EN: Record<string, string> = {
  "Clé d'accès AWS codée en dur": 'Hard-coded AWS access key',
  'Clé privée ajoutée au dépôt': 'Private key added to the repository',
  'Clé secrète Stripe de production codée en dur': 'Hard-coded Stripe live secret key',
  'Jeton GitHub codé en dur': 'Hard-coded GitHub token',
  'Jeton Slack codé en dur': 'Hard-coded Slack token',
  'Webhook Slack codé en dur': 'Hard-coded Slack webhook',
  "Clé d'API Google codée en dur": 'Hard-coded Google API key',
  'Jeton npm codé en dur': 'Hard-coded npm token',
  "Clé d'API OpenAI / Anthropic codée en dur": 'Hard-coded OpenAI / Anthropic API key',
  [REVOKE_FR]: 'Revoke this secret immediately (it remains in the git history), then read it from an environment variable or a secret store.',
  'Identifiants inclus dans une URL': 'Credentials embedded in a URL',
  'Sortir l’utilisateur et le mot de passe de l’URL (variable d’environnement), et les révoquer s’ils sont réels.': 'Move the user and password out of the URL (environment variable), and revoke them if they are real.',
  'eval() exécute du code arbitraire': 'eval() executes arbitrary code',
  'Remplacer par un traitement explicite (JSON.parse, table de correspondance…) ; ne jamais évaluer une donnée externe.': 'Replace with explicit handling (JSON.parse, lookup table…); never evaluate external data.',
  'new Function() construit du code à l’exécution': 'new Function() builds code at runtime',
  'Équivalent d’eval : à éviter, surtout avec des données externes.': 'Equivalent to eval: avoid it, especially with external data.',
  'Commande système construite dynamiquement': 'System command built dynamically',
  'Risque d’injection de commande : passer les arguments en tableau (execFile/spawn sans shell) et valider les entrées.': 'Command injection risk: pass arguments as an array (execFile/spawn without a shell) and validate inputs.',
  'Risque d’injection de commande : passer les arguments séparément (system("cmd", arg)).': 'Command injection risk: pass arguments separately (system("cmd", arg)).',
  'Commande passée à un shell': 'Command passed to a shell',
  'exec.Command("sh", "-c", …) interprète la chaîne : passer le binaire et ses arguments séparément.': 'exec.Command("sh", "-c", …) interprets the string: pass the binary and its arguments separately.',
  'Commande shell (shell=True / os.system)': 'Shell command (shell=True / os.system)',
  'La chaîne est interprétée par le shell : risque d’injection. Passer une liste d’arguments sans shell=True.': 'The string is interpreted by the shell: injection risk. Pass a list of arguments without shell=True.',
  'HTML injecté sans échappement (dangerouslySetInnerHTML)': 'HTML injected without escaping (dangerouslySetInnerHTML)',
  'Risque de XSS si le contenu peut venir d’un utilisateur : l’assainir (DOMPurify) ou afficher du texte.': 'XSS risk if the content can come from a user: sanitize it (DOMPurify) or render text.',
  'Affectation de innerHTML': 'innerHTML assignment',
  'Risque de XSS : préférer textContent, ou assainir le HTML avant insertion.': 'XSS risk: prefer textContent, or sanitize the HTML before inserting it.',
  'Injection directe dans le document : risque de XSS et de blocage du rendu.': 'Direct injection into the document: XSS risk and render blocking.',
  'HTML rendu sans échappement': 'HTML rendered without escaping',
  'v-html, {@html}, |safe, mark_safe… désactivent l’échappement : vérifier que le contenu est sûr ou assaini.': 'v-html, {@html}, |safe, mark_safe… disable escaping: check that the content is safe or sanitized.',
  'Désérialisation non sûre (pickle)': 'Unsafe deserialization (pickle)',
  'pickle.loads exécute du code arbitraire si les données ne sont pas de confiance : préférer JSON.': 'pickle.loads executes arbitrary code if the data is untrusted: prefer JSON.',
  'yaml.load sans SafeLoader': 'yaml.load without SafeLoader',
  'yaml.load peut instancier des objets Python arbitraires : utiliser yaml.safe_load.': 'yaml.load can instantiate arbitrary Python objects: use yaml.safe_load.',
  'Requête SQL construite par concaténation': 'SQL query built by concatenation',
  'Risque d’injection SQL : utiliser des requêtes paramétrées (placeholders) ou le query builder de l’ORM.': 'SQL injection risk: use parameterized queries (placeholders) or the ORM’s query builder.',
  'Vérification TLS désactivée': 'TLS verification disabled',
  'Toute connexion accepte n’importe quel certificat (attaque de l’homme du milieu) : ne jamais livrer ce réglage, configurer plutôt l’autorité de certification.': 'Every connection accepts any certificate (man-in-the-middle attack): never ship this setting, configure the certificate authority instead.',
  'CORS ouvert à toutes les origines': 'CORS open to all origins',
  'Restreindre aux origines connues, en particulier si des cookies ou des jetons accompagnent les requêtes.': 'Restrict to known origins, especially if cookies or tokens come with the requests.',
  'Hachage faible pour un mot de passe (MD5 / SHA-1)': 'Weak password hashing (MD5 / SHA-1)',
  'MD5 et SHA-1 se cassent en quelques secondes : utiliser bcrypt, scrypt ou Argon2.': 'MD5 and SHA-1 break in seconds: use bcrypt, scrypt or Argon2.',
  'Math.random() utilisé pour une valeur secrète': 'Math.random() used for a secret value',
  'Math.random n’est pas cryptographiquement sûr : utiliser crypto.randomUUID() ou crypto.getRandomValues().': 'Math.random is not cryptographically secure: use crypto.randomUUID() or crypto.getRandomValues().',
  'Permissions 777': '777 permissions',
  'Tout le monde peut lire, écrire et exécuter : accorder le minimum nécessaire (755, 644…).': 'Everyone can read, write and execute: grant the minimum needed (755, 644…).',
  'Script distant exécuté sans vérification (curl | sh)': 'Remote script executed without verification (curl | sh)',
  'Télécharger, vérifier la somme de contrôle puis exécuter ; ou utiliser un paquet / une action versionnée.': 'Download, verify the checksum, then execute; or use a versioned package / action.',
  'Permissions CI maximales (write-all)': 'Maximum CI permissions (write-all)',
  'Le jeton GITHUB_TOKEN peut tout modifier : déclarer uniquement les permissions nécessaires (ex. contents: read).': 'The GITHUB_TOKEN can change everything: declare only the needed permissions (e.g. contents: read).',
  'Secret affiché dans les logs CI': 'Secret printed in CI logs',
  'Ne pas afficher de secret : GitHub masque les valeurs connues, pas leurs transformations (base64, sous-chaînes…).': 'Do not print secrets: GitHub masks known values, not their transformations (base64, substrings…).',
  'Injection possible dans un script CI': 'Possible injection in a CI script',
  'Une donnée contrôlée par l’auteur de la PR (titre, branche, corps…) est interpolée dans un script : la passer par une variable d’environnement (env:).': 'Data controlled by the PR author (title, branch, body…) is interpolated into a script: pass it through an environment variable (env:).',
  'Conteneur exécuté en root': 'Container running as root',
  'Créer un utilisateur dédié (USER node, USER 1000…) pour limiter l’impact d’une compromission.': 'Create a dedicated user (USER node, USER 1000…) to limit the impact of a compromise.',
  'Conteneur privilégié': 'Privileged container',
  'Accès complet à l’hôte : retirer --privileged / privileged: true, ou n’ajouter que les capacités nécessaires (cap_add).': 'Full host access: remove --privileged / privileged: true, or only add the needed capabilities (cap_add).',
  'Conteneur partageant le réseau ou les processus de l’hôte': 'Container sharing the host network or processes',
  'hostNetwork / hostPID / network_mode: host contournent l’isolation : à réserver aux agents système.': 'hostNetwork / hostPID / network_mode: host bypass isolation: reserve them for system agents.',
  'Escalade de privilèges autorisée': 'Privilege escalation allowed',
  'Passer allowPrivilegeEscalation à false sauf besoin explicite.': 'Set allowPrivilegeEscalation to false unless explicitly needed.',
  'Socket Docker monté dans un conteneur': 'Docker socket mounted in a container',
  'Accéder à /var/run/docker.sock revient à être root sur l’hôte.': 'Accessing /var/run/docker.sock amounts to being root on the host.',
  'Un fichier .env contient d’ordinaire de vrais secrets : le retirer du dépôt (git rm --cached), l’ajouter au .gitignore, versionner un .env.example et révoquer les valeurs exposées.': 'A .env file usually contains real secrets: remove it from the repository (git rm --cached), add it to .gitignore, commit a .env.example and revoke the exposed values.',
  'pull_request_target avec checkout du code de la PR': 'pull_request_target with checkout of the PR code',
  'Combinaison « pwn request » : le code non fiable de la PR s’exécute avec les secrets et un jeton en écriture. Séparer en deux workflows (pull_request puis workflow_run) ou ne pas exécuter le code de la PR.': '“Pwn request” combination: the untrusted PR code runs with the secrets and a write token. Split into two workflows (pull_request then workflow_run) or do not run the PR code.',
  'Déclencheur pull_request_target': 'pull_request_target trigger',
  'Le workflow s’exécute avec les secrets et un jeton en écriture, même pour les PR venant de forks : ne jamais y exécuter le code de la PR, préférer pull_request si possible.': 'The workflow runs with the secrets and a write token, even for PRs from forks: never run the PR code there, prefer pull_request if possible.',
  'Une vérification d’authentification ou de permission disparaît sans équivalent ajouté dans ce fichier : s’assurer que la route ou l’action reste protégée (déplacée dans un middleware ?).': 'An authentication or permission check disappears without an equivalent added in this file: make sure the route or action stays protected (moved to a middleware?).',
  Authentification: 'Authentication',
  'Session / jetons': 'Session / tokens',
  Cryptographie: 'Cryptography',
  'Mots de passe / identifiants': 'Passwords / credentials',
  Paiement: 'Payments',
  'Protections web (CORS, en-têtes…)': 'Web protections (CORS, headers…)',
  'Middleware (contrôle d’accès des requêtes)': 'Middleware (request access control)',
  'Propriétaires du code (CODEOWNERS)': 'Code owners (CODEOWNERS)',
  'Pipeline CI/CD (secrets et permissions)': 'CI/CD pipeline (secrets and permissions)',
  'Fichier d’environnement': 'Environment file',
  'Déclaré sensible (configuration DiffBoard)': 'Declared sensitive (DiffBoard configuration)',
};
const en = (fr: string) => tr(fr, EN[fr] ?? fr);


/** Filtres qui recopient leur entrée : `echo "${{ secrets.X }}" | base64` affiche encore le secret, transformé. */
const ECHOING_FILTER = /^(?:tee|base64|cat|sed|awk|tr|rev|xxd|od|hexdump|head|tail|cut|fold|grep|sort|uniq|jq|yq)$/;

/**
 * La sortie de `echo "${{ secrets.X }}"` part-elle ailleurs que dans les logs ? Redirection vers un fichier
 * (`| base64 -d > kubeconfig`, `>> $GITHUB_ENV`) ou pipe vers une commande qui la consomme
 * (`| docker login --password-stdin`, `| gh auth login --with-token`).
 */
function secretOutputConsumed(line: string): boolean {
  const after = line.slice(line.search(/\$\{\{\s*secrets\./)).replace(/^\$\{\{[^}]*\}\}/, '');
  if (/(^|[^>&\d])>>?\s*[^\s&>]/.test(after)) return true; // `>&2` et `2>/dev/null` laissent la sortie dans les logs
  const segments = after.replace(/\|\|/g, '\0').split('|');
  if (segments.length < 2) return false;
  const last = segments[segments.length - 1].split('\0')[0].trim().split(/\s+/)[0];
  return !ECHOING_FILTER.test(last);
}

const RULES: Rule[] = [
  ...TOKENS.map<Rule>((t) => ({
    id: t.id, category: 'secrets', severity: 'critical', scope: 'any', title: t.title, advice: REVOKE, re: t.re, comments: true,
    when: (l) => t.id === 'private-key' || !DOC_TOKEN.test(t.re.exec(l)?.[0] ?? ''),
  })),
  {
    id: 'url-credentials', category: 'secrets', severity: 'warning', scope: 'conf', title: 'Identifiants inclus dans une URL',
    advice: 'Sortir l’utilisateur et le mot de passe de l’URL (variable d’environnement), et les révoquer s’ils sont réels.',
    re: URL_CREDENTIALS,
    when: (l) => {
      const m = URL_CREDENTIALS.exec(l);
      return !!m && !isPlaceholder(m[2]) && !/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(m[3]) && !/\$\{|\{\{/.test(m[2]);
    },
  },
  // Code dangereux
  { id: 'eval', category: 'code', severity: 'warning', scope: 'code', langs: [...JS, 'python', 'php', 'ruby'], title: 'eval() exécute du code arbitraire', advice: 'Remplacer par un traitement explicite (JSON.parse, table de correspondance…) ; ne jamais évaluer une donnée externe.', re: /(?:^|[^.\w$])eval\s*\(/ },
  { id: 'new-function', category: 'code', severity: 'warning', scope: 'code', langs: JS, title: 'new Function() construit du code à l’exécution', advice: 'Équivalent d’eval : à éviter, surtout avec des données externes.', re: /\bnew\s+Function\s*\(/ },
  {
    id: 'command-injection', category: 'code', severity: 'warning', scope: 'code', langs: JS, title: 'Commande système construite dynamiquement',
    advice: 'Risque d’injection de commande : passer les arguments en tableau (execFile/spawn sans shell) et valider les entrées.',
    re: /\b(?:exec|execSync|spawn|spawnSync|execa|execaSync|execFile|execFileSync)\s*\(\s*(?:`[^`]*\$\{|['"][^'"]*['"]\s*\+|[\w.]+\s*\+\s*['"`])/,
  },
  { id: 'command-injection', category: 'code', severity: 'warning', scope: 'code', langs: ['ruby'], title: 'Commande système construite dynamiquement', advice: 'Risque d’injection de commande : passer les arguments séparément (system("cmd", arg)).', re: /\b(?:system|exec|spawn|%x)\s*\(?\s*["'`][^"'`]*#\{/ },
  { id: 'command-injection', category: 'code', severity: 'warning', scope: 'code', langs: ['go'], title: 'Commande passée à un shell', advice: 'exec.Command("sh", "-c", …) interprète la chaîne : passer le binaire et ses arguments séparément.', re: /exec\.Command(?:Context)?\([^)]*"(?:ba|z)?sh"\s*,\s*"-c"/ },
  { id: 'shell-true', category: 'code', severity: 'warning', scope: 'code', langs: ['python'], title: 'Commande shell (shell=True / os.system)', advice: 'La chaîne est interprétée par le shell : risque d’injection. Passer une liste d’arguments sans shell=True.', re: /\bshell\s*=\s*True\b|\bos\.(?:system|popen)\s*\(/ },
  { id: 'dangerously-set-inner-html', category: 'code', severity: 'warning', scope: 'code', title: 'HTML injecté sans échappement (dangerouslySetInnerHTML)', advice: 'Risque de XSS si le contenu peut venir d’un utilisateur : l’assainir (DOMPurify) ou afficher du texte.', re: /dangerouslySetInnerHTML/ },
  { id: 'inner-html', category: 'code', severity: 'warning', scope: 'code', title: 'Affectation de innerHTML', advice: 'Risque de XSS : préférer textContent, ou assainir le HTML avant insertion.', re: /\.(?:innerHTML|outerHTML)\s*\+?=(?!=)|\.insertAdjacentHTML\s*\(/ },
  { id: 'document-write', category: 'code', severity: 'warning', scope: 'code', title: 'document.write()', advice: 'Injection directe dans le document : risque de XSS et de blocage du rendu.', re: /\bdocument\.write(?:ln)?\s*\(/ },
  { id: 'unescaped-template', category: 'code', severity: 'warning', scope: 'code', title: 'HTML rendu sans échappement', advice: 'v-html, {@html}, |safe, mark_safe… désactivent l’échappement : vérifier que le contenu est sûr ou assaini.', re: /\bv-html\s*=|\{@html\s|\bmark_safe\s*\(|\|\s*safe\b|\{\{\{[^}]+\}\}\}|<%-/ },
  { id: 'unsafe-deserialization', category: 'code', severity: 'warning', scope: 'code', langs: ['python'], title: 'Désérialisation non sûre (pickle)', advice: 'pickle.loads exécute du code arbitraire si les données ne sont pas de confiance : préférer JSON.', re: /\b(?:pickle|cPickle|dill|marshal)\.loads?\s*\(/ },
  { id: 'yaml-load', category: 'code', severity: 'warning', scope: 'code', langs: ['python'], title: 'yaml.load sans SafeLoader', advice: 'yaml.load peut instancier des objets Python arbitraires : utiliser yaml.safe_load.', re: /\byaml\.(?:load|load_all)\s*\((?![^)]*(?:Safe|CSafe)Loader)|\byaml\.unsafe_load\b/ },
  {
    id: 'sql-concat', category: 'code', severity: 'warning', scope: 'code', title: 'Requête SQL construite par concaténation',
    advice: 'Risque d’injection SQL : utiliser des requêtes paramétrées (placeholders) ou le query builder de l’ORM.',
    re: /(?:^|[^\w$])\$?(?:query|execute|executemany|raw|queryRawUnsafe|executeRawUnsafe|rawQuery|whereRaw|selectRaw|orderByRaw|havingRaw)\s*\(\s*(?:`[^`]*\$\{|f["'][^"']*\{|["'][^"']*["']\s*(?:\+|%\s*[\w(]|\.format\()|[\w.]+\s*\+\s*["'])/,
    when: (l) => /\b(select|insert\s+into|update|delete\s+from|where|from)\b/i.test(l),
  },
  {
    id: 'tls-disabled', category: 'code', severity: 'critical', scope: 'conf', strings: true, title: 'Vérification TLS désactivée',
    advice: 'Toute connexion accepte n’importe quel certificat (attaque de l’homme du milieu) : ne jamais livrer ce réglage, configurer plutôt l’autorité de certification.',
    re: /rejectUnauthorized['"]?\s*:\s*false|\bverify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED['"]?\s*[=:]\s*['"]?0|strictSSL['"]?\s*:\s*false|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)|ssl\._create_unverified_context|\bcurl\b[^\n|]*\s(?:-k|--insecure)(?=\s|$)/,
  },
  {
    id: 'cors-wildcard', category: 'code', severity: 'warning', scope: 'conf', strings: true, title: 'CORS ouvert à toutes les origines',
    advice: 'Restreindre aux origines connues, en particulier si des cookies ou des jetons accompagnent les requêtes.',
    re: /Access-Control-Allow-Origin['"]?\s*[,:=]\s*['"]\*['"]|\borigins?['"]?\s*:\s*['"]\*['"]|\bcors\(\s*\)|CORS_(?:ORIGIN_)?ALLOW_ALL(?:_ORIGINS)?\s*=\s*True|allow_origins\s*=\s*\[\s*['"]\*['"]\s*\]|AllowAllOrigins\s*:\s*true/i,
  },
  { id: 'weak-hash', category: 'code', severity: 'warning', scope: 'code', strings: true, title: 'Hachage faible pour un mot de passe (MD5 / SHA-1)', advice: 'MD5 et SHA-1 se cassent en quelques secondes : utiliser bcrypt, scrypt ou Argon2.', re: /createHash\(\s*['"](?:md5|sha-?1)['"]|hashlib\.(?:md5|sha1)\b|\b(?:md5|sha1)(?:_hex|_file)?\s*\(|MessageDigest\.getInstance\(\s*"(?:md5|sha-?1)"|Digest::(?:MD5|SHA1)\b|crypto\/(?:md5|sha1)\b/i, when: (l) => /pass(?:word|wd)?|pwd/i.test(l) },
  { id: 'weak-random', category: 'code', severity: 'warning', scope: 'code', title: 'Math.random() utilisé pour une valeur secrète', advice: 'Math.random n’est pas cryptographiquement sûr : utiliser crypto.randomUUID() ou crypto.getRandomValues().', re: /Math\.random\s*\(/, when: (l) => /(token|secret|passw|nonce|salt|otp|session[_-]?id|api[_-]?key|reset|csrf)/i.test(l) },
  { id: 'chmod-777', category: 'code', severity: 'warning', scope: 'conf', title: 'Permissions 777', advice: 'Tout le monde peut lire, écrire et exécuter : accorder le minimum nécessaire (755, 644…).', re: /\bchmod\s+(?:-R\s+)?0?777\b|\bchmod(?:Sync)?\s*\([^)]*,\s*0o?777\b|\bos\.chmod\([^)]*0o?777/ },
  { id: 'curl-pipe-shell', category: 'ci', severity: 'warning', scope: 'conf', title: 'Script distant exécuté sans vérification (curl | sh)', advice: 'Télécharger, vérifier la somme de contrôle puis exécuter ; ou utiliser un paquet / une action versionnée.', re: /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/ },
  // CI/CD
  { id: 'gha-write-all', category: 'ci', severity: 'warning', scope: 'gha', title: 'Permissions CI maximales (write-all)', advice: 'Le jeton GITHUB_TOKEN peut tout modifier : déclarer uniquement les permissions nécessaires (ex. contents: read).', re: /\bpermissions\s*:\s*write-all\b/ },
  { id: 'gha-secret-echo', category: 'ci', severity: 'warning', scope: 'ci', title: 'Secret affiché dans les logs CI', advice: 'Ne pas afficher de secret : GitHub masque les valeurs connues, pas leurs transformations (base64, sous-chaînes…).', re: /\b(?:echo|printf|cat|Write-Host)\b[^\n]*\$\{\{\s*secrets\./, when: (l) => !secretOutputConsumed(l) },
  {
    id: 'gha-script-injection', category: 'ci', severity: 'warning', scope: 'gha', title: 'Injection possible dans un script CI',
    advice: 'Une donnée contrôlée par l’auteur de la PR (titre, branche, corps…) est interpolée dans un script : la passer par une variable d’environnement (env:).',
    re: /\$\{\{\s*github\.(?:event\.(?:pull_request|issue|comment|review|review_comment|discussion|head_commit|commits|pages)[\w.[\]*]*\.(?:title|body|message|ref|label|name|email|page_name)|head_ref)\b/,
    when: (l) => /^\s*-?\s*run\s*:/.test(l) || !/^\s*-?\s*[\w-]+\s*:/.test(l),
  },
  // Conteneurs
  { id: 'container-root', category: 'container', severity: 'warning', scope: 'docker', title: 'Conteneur exécuté en root', advice: 'Créer un utilisateur dédié (USER node, USER 1000…) pour limiter l’impact d’une compromission.', re: /^\s*USER\s+(?:root|0)(?::\S+)?\s*$/i },
  { id: 'container-privileged', category: 'container', severity: 'warning', scope: 'conf', title: 'Conteneur privilégié', advice: 'Accès complet à l’hôte : retirer --privileged / privileged: true, ou n’ajouter que les capacités nécessaires (cap_add).', re: /--privileged\b|\bprivileged\s*:\s*true\b/ },
  { id: 'container-host-namespace', category: 'container', severity: 'warning', scope: 'conf', title: 'Conteneur partageant le réseau ou les processus de l’hôte', advice: 'hostNetwork / hostPID / network_mode: host contournent l’isolation : à réserver aux agents système.', re: /\bhost(?:Network|PID|IPC)\s*:\s*true\b|\bnetwork_mode\s*:\s*['"]?host\b|--net(?:work)?[= ]host\b|\bpid\s*:\s*['"]?host\b/ },
  { id: 'container-privilege-escalation', category: 'container', severity: 'warning', scope: 'conf', title: 'Escalade de privilèges autorisée', advice: 'Passer allowPrivilegeEscalation à false sauf besoin explicite.', re: /\ballowPrivilegeEscalation\s*:\s*true\b/ },
  { id: 'docker-socket', category: 'container', severity: 'warning', scope: 'conf', title: 'Socket Docker monté dans un conteneur', advice: 'Accéder à /var/run/docker.sock revient à être root sur l’hôte.', re: /\/var\/run\/docker\.sock/ },
];

/** Vérifications d'authentification / d'autorisation dont la disparition mérite un regard. */
const AUTH_CHECK =
  /@login_required|\b(?:requireAuth|requireAuthentication|requireUser|requireAdmin|requireRoles?|requirePermissions?|requireLogin|ensureAuthenticated|ensureLoggedIn|isAuthenticated|authenticated?|authorized?|checkPermissions?|checkAccess|hasPermission|hasRole|isAdmin|isOwner|verifyToken|verifyJwt|verifySession|getServerSession|withAuth|requiresAuth|login_required|permission_required|PreAuthorize|Secured|RolesAllowed|UseGuards|Authorize|permission_classes|IsAuthenticated|jwt\.verify|auth\.protect|csrf_protect|csrfProtection)\b/;

const NO_HASH_COMMENT = new Set([...JS, 'css', 'scss', 'sass', 'less', 'html', 'markdown', 'go', 'java', 'kotlin', 'scala', 'rust', 'csharp', 'swift', 'c', 'cpp', 'dart', 'json']);

function isComment(text: string, lang: string | undefined): boolean {
  const t = text.trim();
  if (/^(\/\/|\/\*|\*(?!\*?\s*=)|<!--)/.test(t)) return true;
  if (t.startsWith('--') && (lang === 'sql' || lang === 'lua')) return true;
  return t.startsWith('#') && !t.startsWith('#!') && !NO_HASH_COMMENT.has(lang ?? '') && !t.startsWith('#[');
}

/** Utilisateur effectif d'un conteneur : sans `USER` dans la dernière étape, c'est root. */
const runsAsRoot = (user: string | undefined) => user === undefined || /^(root|0)(:\S*)?$/i.test(user.trim());

function inScope(rule: Rule, f: FileChange, lang: string | undefined): boolean {
  const test = f.kind === 'test';
  if (rule.langs && !rule.langs.includes(lang ?? '')) return false;
  switch (rule.scope) {
    case 'any':
      return true;
    case 'code':
      return f.kind === 'source' && isCode(f.path);
    case 'conf':
      return !test && ['source', 'config', 'infra', 'ci'].includes(f.kind);
    case 'gha':
      return f.kind === 'ci' && /^\.github\/(workflows|actions)\//.test(f.path);
    case 'ci':
      return f.kind === 'ci';
    case 'docker':
      return lang === 'dockerfile';
  }
}

// ───────────────────────────── fichiers sensibles ─────────────────────────────

const SENSITIVE_TOKENS: [RegExp, string][] = [
  [/^(auth|authn|authz|authenticat\w*|authori[sz]\w*|login|logout|signin|signout|signup|sso|saml|oidc|openid|oauth\d?|passport|guards?)$/, 'Authentification'],
  [/^(sessions?|jwts?|token)$/, 'Session / jetons'],
  [/^(crypto|cryptography|encrypt\w*|decrypt\w*|cipher\w*|hashing|kms|keystore|certs?|certificates?)$/, 'Cryptographie'],
  [/^(passwords?|passwd|credentials?)$/, 'Mots de passe / identifiants'],
  [/^(permissions?|rbac|abac|acls?|polic(?:y|ies)|roles?)$/, 'Permissions'],
  [/^(payments?|billing|stripe|paypal|braintree|adyen)$/, 'Paiement'],
  [/^(secrets?|vault)$/, 'Secrets'],
  [/^(cors|csp|helmet|csrf|xss|sanitize\w*|security)$/, 'Protections web (CORS, en-têtes…)'],
];

function pathTokens(p: string): string[] {
  return p
    .split(/[/._\-\s]+/)
    .flatMap((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' '))
    .map((t) => t.toLowerCase())
    .filter(Boolean);
}

function sensitiveFiles(ctx: AnalysisContext): { file: string; reason: string }[] {
  const userGlobs = ctx.config.sensitive.length ? picomatch(ctx.config.sensitive, { dot: true }) : () => false;
  const criticalGlobs = ctx.map.critical.length ? picomatch(ctx.map.critical, { dot: true }) : () => false;
  const modules = new Map(ctx.map.modules.map((m) => [m.id, m]));
  const out: { file: string; reason: string }[] = [];
  for (const f of ctx.files) {
    if ((f.skippable && f.status !== 'deleted') || ['test', 'docs', 'asset', 'i18n', 'lockfile', 'generated', 'style'].includes(f.kind)) continue;
    const reasons = new Set<string>();
    const tokens = pathTokens(f.path);
    for (const [re, label] of SENSITIVE_TOKENS) if (tokens.some((t) => re.test(t))) reasons.add(en(label));
    if (/(^|\/)middleware\.[cm]?[jt]s$/.test(f.path)) reasons.add(en('Middleware (contrôle d’accès des requêtes)'));
    if (/(^|\/)CODEOWNERS$/.test(f.path)) reasons.add(en('Propriétaires du code (CODEOWNERS)'));
    if (f.kind === 'ci') reasons.add(en('Pipeline CI/CD (secrets et permissions)'));
    if (isEnvFile(f.path) && !isEnvTemplate(f.path)) reasons.add(en('Fichier d’environnement'));
    if (userGlobs(f.path)) reasons.add(en('Déclaré sensible (configuration DiffBoard)'));
    const mod = modules.get(f.module);
    if (mod?.critical || criticalGlobs(f.path)) reasons.add(`${tr('Zone critique', 'Critical area')}${mod ? ` (${mod.name})` : ''}`);
    if (reasons.size) out.push({ file: f.path, reason: [...reasons].join(' · ') });
  }
  return out.sort((a, b) => cmp(a.file, b.file));
}

// ───────────────────────────── analyse ─────────────────────────────

interface Hit {
  rule: Pick<Rule, 'id' | 'category' | 'severity' | 'title' | 'advice'>;
  line: number;
  text: string;
  count: number;
}

/** Lignes supprimées avec la position correspondante dans la version head. */
function removedWithHeadLine(f: FileChange): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  for (const h of f.hunks) {
    let next = h.newStart;
    for (const l of h.lines) {
      if (l.type === 'del') out.push({ line: Math.max(1, next), text: l.text });
      else next = (l.newLine ?? next) + 1;
    }
  }
  return out;
}

export async function analyzeSecurity(ctx: AnalysisContext): Promise<SecurityResult> {
  const findings: Finding[] = [];
  const signals: SecuritySignal[] = [];
  const emit = (f: FileChange, key: string, rule: Hit['rule'], extra: { line?: number; text?: string; count?: number; detail?: string }) => {
    const snip = extra.text === undefined ? undefined : snippet(extra.text);
    const fd = finding('security', rule.severity, `${rule.id}:${key}`, en(rule.title), { detail: extra.detail ?? snip, file: f.path, line: extra.line });
    findings.push(fd);
    signals.push({ findingId: fd.id, category: rule.category, advice: en(rule.advice), snippet: snip, occurrences: extra.count ?? 1 });
  };

  for (const f of ctx.files) {
    if (f.binary || f.kind === 'lockfile') continue;
    try {
      const lang = languageOf(f.path);
      const envFile = isEnvFile(f.path);
      const template = isEnvTemplate(f.path);

      // Fichier .env réel versionné. Ajouté : .env / .env.local / .env.production… → critical, les
      // autres (.env.development, .env.test, souvent versionnés exprès avec des valeurs factices) → warning.
      // Déjà suivi et seulement modifié : l'équipe l'assume, on le signale sans alarmer.
      if (envFile && !template && f.status !== 'deleted' && f.additions > 0) {
        const name = f.path.split('/').pop()!;
        const risky = /^\.env$/i.test(name) || /local|prod|staging|secret/i.test(name);
        emit(f, f.path, {
          id: 'env-file',
          category: 'secrets',
          severity: f.status === 'added' ? (risky ? 'critical' : 'warning') : risky ? 'warning' : 'info',
          title: f.status === 'added' ? tr(`Fichier ${name} ajouté au dépôt`, `File ${name} added to the repository`) : tr(`Fichier ${name} versionné modifié`, `Committed file ${name} changed`),
          advice: 'Un fichier .env contient d’ordinaire de vrais secrets : le retirer du dépôt (git rm --cached), l’ajouter au .gitignore, versionner un .env.example et révoquer les valeurs exposées.',
        }, { detail: tr(`${f.additions} ligne(s) ajoutée(s) ; valeurs non reproduites ici.`, `${f.additions} line(s) added; values not reproduced here.`) });
      }

      const hits = new Map<string, Hit>();
      const record = (rule: Hit['rule'], line: number, text: string) => {
        const h = hits.get(rule.id);
        if (h) h.count++;
        else hits.set(rule.id, { rule, line, text, count: 1 });
      };
      const genericScope = f.kind !== 'test' && ['source', 'config', 'infra', 'ci'].includes(f.kind) && !envFile;
      const prtLines: { line: number; text: string }[] = [];

      for (const { line, text } of addedLines(f.hunks)) {
        const comment = isComment(text, lang);
        let tokenHit = false;
        for (const rule of RULES) {
          if ((comment && !rule.comments) || !inScope(rule, f, lang)) continue;
          const m = rule.re.exec(text);
          if (!m || (rule.when && !rule.when(text))) continue;
          // Motif dans une chaîne ou une regex (fixture, motif d'un détecteur) : ce n'est pas du code exécuté.
          const at = m.index + (m[0].length - m[0].replace(/^[^\w$.@<{|%\/-]+/, '').length);
          if (rule.category !== 'secrets' && !rule.strings && LITERAL_LANGS.has(lang ?? '') && insideLiteral(text, at, lang !== 'python')) continue;
          record(rule, line, text);
          if (rule.category === 'secrets') tokenHit = true;
        }
        if (!comment && !tokenHit && genericScope) {
          const m = GENERIC_SECRET.exec(text);
          if (m && !SECRET_NAME_EXCLUDE.test(m[1]) && !isPlaceholder(m[3])) {
            record({ id: 'hardcoded-secret', category: 'secrets', severity: 'critical', title: tr(`Secret codé en dur (${m[1]})`, `Hard-coded secret (${m[1]})`), advice: REVOKE }, line, text);
          }
        }
        if (!comment && f.kind === 'ci' && /^\.github\/workflows\//.test(f.path) && /\bpull_request_target\b/.test(text)) prtLines.push({ line, text });
      }

      if (prtLines.length) {
        const head = ctx.readHead(f.path) ?? '';
        const checkoutPr = /github\.event\.pull_request\.head\.(?:sha|ref)|github\.head_ref|refs\/pull\/|github\.event\.number/.test(head);
        record(
          checkoutPr
            ? {
                id: 'gha-pull-request-target', category: 'ci', severity: 'critical', title: 'pull_request_target avec checkout du code de la PR',
                advice: 'Combinaison « pwn request » : le code non fiable de la PR s’exécute avec les secrets et un jeton en écriture. Séparer en deux workflows (pull_request puis workflow_run) ou ne pas exécuter le code de la PR.',
              }
            : {
                id: 'gha-pull-request-target', category: 'ci', severity: 'warning', title: 'Déclencheur pull_request_target',
                advice: 'Le workflow s’exécute avec les secrets et un jeton en écriture, même pour les PR venant de forks : ne jamais y exécuter le code de la PR, préférer pull_request si possible.',
              },
          prtLines[0].line,
          prtLines[0].text,
        );
        hits.get('gha-pull-request-target')!.count = prtLines.length;
      }

      // `USER root` le temps d'un `apt-get` puis `USER node` : seule compte l'identité de la dernière étape.
      if (hits.has('container-root') && !runsAsRoot(parseDockerfile(ctx.readHead(f.path))?.user)) hits.delete('container-root');

      for (const h of hits.values()) emit(f, f.path, h.rule, { line: h.line, text: h.text, count: h.count, detail: `${snippet(h.text)}${h.count > 1 ? tr(`\n(${h.count} occurrences dans ce fichier)`, `\n(${h.count} occurrences in this file)`) : ''}` });

      // Contrôles d'accès retirés sans équivalent ajouté dans le même fichier (un fichier supprimé
      // emporte la route qu'il protégeait : rien à signaler).
      if (f.kind === 'source' && isCode(f.path) && f.status !== 'deleted') {
        const added = addedLines(f.hunks).map((l) => l.text).join('\n');
        const seenTokens = new Set<string>();
        for (const { line, text } of removedWithHeadLine(f)) {
          if (isComment(text, lang)) continue;
          const token = AUTH_CHECK.exec(text)?.[0];
          if (!token || seenTokens.has(token) || added.includes(token)) continue;
          seenTokens.add(token);
          emit(f, `${f.path}:${token}`, {
            id: 'access-check-removed',
            category: 'access',
            severity: 'warning',
            title: tr(`Contrôle d'accès potentiellement retiré : ${token}`, `Access check possibly removed: ${token}`),
            advice: 'Une vérification d’authentification ou de permission disparaît sans équivalent ajouté dans ce fichier : s’assurer que la route ou l’action reste protégée (déplacée dans un middleware ?).',
          }, { line, text, detail: `− ${snippet(text)}` });
        }
      }
    } catch {
      // Un fichier inattendu ne doit jamais faire échouer le rapport.
    }
  }

  const unique = uniqueFindings(findings);
  const ids = new Set(unique.map((x) => x.id));
  const seen = new Set<string>();
  return {
    sensitiveFiles: sensitiveFiles(ctx),
    findings: unique,
    signals: signals.filter((s) => ids.has(s.findingId) && !seen.has(s.findingId) && seen.add(s.findingId)).sort((a, b) => cmp(a.findingId, b.findingId)),
  };
}
