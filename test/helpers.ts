import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildContext, type AnalysisContext } from '../src/context.js';
import { buildReport } from '../src/report.js';

export type Files = Record<string, string | Buffer | null>;

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T10:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T10:00:00Z',
  GIT_CONFIG_NOSYSTEM: '1',
  HOME: tmpdir(),
};

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: ENV, stdio: 'pipe' }).toString();

function write(root: string, files: Files) {
  for (const [p, content] of Object.entries(files)) {
    const abs = path.join(root, p);
    if (content === null) rmSync(abs, { force: true });
    else {
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
  }
}

const roots: string[] = [];

/** Creates a git repository with a `main` commit (base) and a `feature` branch (head). */
export function makeRepo(base: Files, head: Files): { root: string; base: string; head: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'diffboard-test-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, base);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'feature');
  write(root, head);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'head');
  return { root, base: 'main', head: 'feature' };
}

export function makeContext(base: Files, head: Files): AnalysisContext {
  return buildContext(makeRepo(base, head));
}

export async function makeReport(base: Files, head: Files) {
  return buildReport(makeRepo(base, head));
}

/** Runs git in a test repository (fixed author and dates, system config ignored). */
export function gitIn(root: string, ...args: string[]): string {
  return git(root, ...args);
}

export function cleanup() {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
}
