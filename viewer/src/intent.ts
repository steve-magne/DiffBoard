import type { FileChange } from '../../src/types/index.js';

// Confronte la description de la PR (ce que l'auteur, souvent un agent, dit avoir fait) au diff réel.
// ponytail: seuls les éléments cités entre `backticks` sont vérifiés, par simple présence ; une phrase libre
// (« le commentaire de PR affiche… ») n'est pas comprise. Passer par un index de symboles si besoin.

export interface Claim {
  text: string;
  /** Fichier de la PR désigné par la citation (chemin ou nom de fichier). */
  file?: string;
  /** Retrouvé dans le diff : fichier modifié, ou texte présent dans un hunk (lignes modifiées et leur contexte). */
  found: boolean;
}

export interface IntentCheck {
  claims: Claim[];
  /** Fichiers de code modifiés que la description ne cite jamais : à relire en priorité. */
  unmentioned: FileChange[];
}

const CODE_KINDS = new Set(['source', 'style', 'migration', 'schema', 'infra']);
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
/** Noms génériques (`modules/agent/main.tf`, `app/page.tsx`) : c'est le dossier qui identifie le fichier. */
const GENERIC = /^(main|index|mod|__init__|handler|route|page|layout|default|variables|outputs)$/;
const stem = (p: string) => {
  const s = base(p).replace(/\.[^.]+$/, '');
  return GENERIC.test(s) ? base(p.slice(0, Math.max(0, p.lastIndexOf('/')))) || s : s;
};

function fileFor(token: string, files: FileChange[]): FileChange | undefined {
  const t = token.replace(/^\.?\//, '');
  return files.find((f) => f.path === t || f.path.endsWith(`/${t}`)) ?? (t.includes('/') ? undefined : files.find((f) => base(f.path) === t));
}

export function checkIntent(body: string | undefined, files: FileChange[]): IntentCheck {
  const text = body ?? '';
  const tokens = [...new Set([...text.matchAll(/`([^`\n]{2,80})`/g)].map((m) => m[1].trim()))];
  const changed = files.map((f) => f.hunks.flatMap((h) => h.lines.map((l) => l.text)).join('\n')).join('\n');
  const claims: Claim[] = [];
  for (const t of tokens) {
    if (/\s/.test(t)) continue; // commande ou phrase : invérifiable par présence
    const f = fileFor(t, files);
    claims.push(f ? { text: t, file: f.path, found: true } : { text: t, found: changed.includes(t) });
  }
  // Un fichier est « cité » si son chemin, son nom ou son nom sans extension (≥ 3 lettres) apparaît dans le texte.
  const lower = text.toLowerCase();
  const unmentioned = files.filter((f) => {
    if (!CODE_KINDS.has(f.kind) || f.skippable) return false;
    const s = stem(f.path).toLowerCase();
    return !lower.includes(base(f.path).toLowerCase()) && !(s.length >= 3 && new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower));
  });
  return { claims, unmentioned };
}
