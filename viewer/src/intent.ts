import type { FileChange } from '../../src/types/index.js';

// Checks the PR description (what the author, often an agent, says was done) against the real diff.
// ponytail: only items quoted between `backticks` are checked, by mere presence; a free sentence
// (“the PR comment shows…”) is not understood. Go through a symbol index if needed.

export interface Claim {
  text: string;
  /** File of the PR designated by the quote (path or file name). */
  file?: string;
  /** Found in the diff: modified file, or text present in a hunk (changed lines and their context). */
  found: boolean;
}

export interface IntentCheck {
  claims: Claim[];
  /** Modified code files that the description never quotes: to review first. */
  unmentioned: FileChange[];
}

const CODE_KINDS = new Set(['source', 'style', 'migration', 'schema', 'infra']);
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
/** Generic names (`modules/agent/main.tf`, `app/page.tsx`): the folder identifies the file. */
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
    if (/\s/.test(t)) continue; // command or sentence: cannot be checked by presence
    const f = fileFor(t, files);
    claims.push(f ? { text: t, file: f.path, found: true } : { text: t, found: changed.includes(t) });
  }
  // A file is “quoted” if its path, its name or its name without extension (≥ 3 letters) appears in the text.
  const lower = text.toLowerCase();
  const unmentioned = files.filter((f) => {
    if (!CODE_KINDS.has(f.kind) || f.skippable) return false;
    const s = stem(f.path).toLowerCase();
    return !lower.includes(base(f.path).toLowerCase()) && !(s.length >= 3 && new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower));
  });
  return { claims, unmentioned };
}
