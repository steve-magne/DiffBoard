import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { CommitInfo } from './types/index.js';
import { tr } from './i18n.js';

const MAX_BUFFER = 1024 * 1024 * 1024;

// Options forcées pour neutraliser la config locale de l'utilisateur (préfixes, pager, couleurs…).
const BASE_ARGS = [
  '-c', 'core.quotepath=off',
  '-c', 'diff.noprefix=false',
  '-c', 'diff.mnemonicPrefix=false',
  '-c', 'diff.external=',
  '-c', 'color.ui=false',
  // Activée, cette option écrit les lignes de contexte vides sans espace initial : les numéros de ligne décaleraient.
  '-c', 'diff.suppressBlankEmpty=false',
];

export function git(root: string, args: string[], input?: string | Buffer): string {
  return gitBuffer(root, args, input).toString('utf8');
}

export function gitBuffer(root: string, args: string[], input?: string | Buffer): Buffer {
  try {
    return execFileSync('git', [...BASE_ARGS, ...args], {
      cwd: root,
      input,
      maxBuffer: MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, GIT_PAGER: 'cat', LC_ALL: 'C' },
    });
  } catch (err) {
    const e = err as { stderr?: Buffer; message: string };
    const stderr = e.stderr?.toString().trim();
    throw new Error(`git ${args.join(' ')} ${tr('a échoué', 'failed')}${stderr ? ` : ${stderr}` : ''}`);
  }
}

export function repoRoot(cwd: string): string {
  return git(cwd, ['rev-parse', '--show-toplevel']).trim();
}

export function resolveCommit(root: string, ref: string): CommitInfo {
  const out = git(root, ['log', '-1', '--format=%H%x1f%h%x1f%cI%x1f%an%x1f%s', `${ref}^{commit}`, '--']).trim();
  const [sha, shortSha, date, author, subject] = out.split('\x1f');
  return { sha, shortSha, ref, date, author, subject };
}

/** Nom lisible d'une ref : `HEAD` → branche courante (sauf HEAD détaché). */
export function branchName(root: string, ref: string): string {
  if (ref !== 'HEAD') return ref;
  try {
    const name = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    return name && name !== 'HEAD' ? name : ref;
  } catch {
    return ref;
  }
}

export function mergeBase(root: string, a: string, b: string): string {
  return git(root, ['merge-base', a, b]).trim();
}

export function commitsBetween(root: string, base: string, head: string): CommitInfo[] {
  const out = git(root, ['log', '--format=%H%x1f%h%x1f%cI%x1f%an%x1f%s', '--no-merges', `${base}..${head}`, '--']);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, shortSha, date, author, subject] = line.split('\x1f');
      return { sha, shortSha, date, author, subject };
    });
}

/** Tous les fichiers suivis d'un commit : chemin → id de blob. */
export function listTree(root: string, sha: string): Map<string, string> {
  const out = git(root, ['ls-tree', '-r', '-z', '--full-tree', sha]);
  const tree = new Map<string, string>();
  for (const entry of out.split('\0')) {
    if (!entry) continue;
    // <mode> SP <type> SP <object> TAB <file>
    const tab = entry.indexOf('\t');
    const [, type, object] = entry.slice(0, tab).split(' ');
    if (type === 'blob') tree.set(entry.slice(tab + 1), object);
  }
  return tree;
}

/** Lit plusieurs blobs en un seul processus (`git cat-file --batch`). */
export function readBlobs(root: string, blobs: string[]): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  const unique = [...new Set(blobs)];
  if (!unique.length) return result;
  const out = gitBuffer(root, ['cat-file', '--batch'], unique.join('\n') + '\n');
  let pos = 0;
  while (pos < out.length) {
    const nl = out.indexOf(10, pos);
    if (nl < 0) break;
    const header = out.subarray(pos, nl).toString('utf8');
    pos = nl + 1;
    const parts = header.split(' ');
    if (parts[1] === 'missing') continue;
    const size = Number(parts[2]);
    result.set(parts[0], out.subarray(pos, pos + size));
    pos += size + 1; // contenu + LF final
  }
  return result;
}

export function readBlob(root: string, blob: string): Buffer {
  return gitBuffer(root, ['cat-file', 'blob', blob]);
}

export interface NameStatus {
  status: string; // A, M, D, R, C, T
  path: string;
  oldPath?: string;
}

const DIFF_ARGS = ['--no-ext-diff', '--no-textconv', '--find-renames=50%', '--no-color'];

export function diffNameStatus(root: string, base: string, head: string): NameStatus[] {
  const parts = git(root, ['diff', ...DIFF_ARGS, '-z', '--name-status', base, head, '--']).split('\0');
  const entries: NameStatus[] = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    if (!status) continue;
    if (status[0] === 'R' || status[0] === 'C') {
      const oldPath = parts[i++];
      const newPath = parts[i++];
      entries.push({ status: status[0], path: newPath, oldPath });
    } else {
      entries.push({ status: status[0], path: parts[i++] });
    }
  }
  return entries;
}

export function diffPatch(root: string, base: string, head: string): string {
  return git(root, ['diff', ...DIFF_ARGS, '-U3', '--src-prefix=a/', '--dst-prefix=b/', base, head, '--']);
}

/** Lignes modifiées en ignorant les espaces : chemin → ajouts + suppressions. */
export function diffNumstatIgnoringWhitespace(root: string, base: string, head: string): Map<string, number> {
  const parts = git(root, ['diff', ...DIFF_ARGS, '-w', '-z', '--numstat', base, head, '--']).split('\0');
  const result = new Map<string, number>();
  for (let i = 0; i < parts.length; ) {
    const entry = parts[i++];
    if (!entry) continue;
    const [add, del, file] = entry.split('\t');
    const count = add === '-' ? -1 : Number(add) + Number(del);
    if (file === '') {
      i++; // ancien chemin (renommage)
      result.set(parts[i++], count);
    } else {
      result.set(file, count);
    }
  }
  return result;
}

export function repoName(root: string): { name: string; url?: string } {
  try {
    // Identifiants retirés avant tout usage (`https://gitlab-ci-token:<jeton>@gitlab.com/…` en CI GitLab) :
    // l'URL finit dans le rapport publié.
    const remote = git(root, ['remote', 'get-url', 'origin']).trim().replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/]*@/i, '$1');
    const m = remote.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/);
    const name = m ? m[1] : path.basename(root);
    const url = /github\.com|gitlab|bitbucket/.test(remote)
      ? remote
          .replace(/^[^@/:]+@([^:/]+):/, 'https://$1/') // git@github.com:org/repo
          .replace(/^(?:ssh|git):\/\/([^/:]+)(?::\d+)?\//, 'https://$1/') // ssh://github.com/org/repo
          .replace(/\.git$/, '')
      : undefined;
    return { name, url };
  } catch {
    return { name: path.basename(root) };
  }
}

export function refExists(root: string, ref: string): boolean {
  try {
    git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** Devine la branche de base : origin/HEAD, puis main / master. */
export function defaultBase(root: string): string {
  try {
    const ref = git(root, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).trim();
    if (ref) return ref.replace('refs/remotes/', '');
  } catch {
    /* pas de remote */
  }
  for (const candidate of ['origin/main', 'main', 'origin/master', 'master', 'origin/develop', 'develop']) {
    if (refExists(root, candidate)) return candidate;
  }
  return 'HEAD~1';
}
