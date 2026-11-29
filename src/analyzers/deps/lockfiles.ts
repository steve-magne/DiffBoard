import { parseJsonc } from '../../graph/imports.js';

// Estimation du nombre de paquets changés dans un lockfile : on extrait « clé → versions » de chaque
// côté puis on compare. ponytail: yarn.lock et pnpm-lock sont lus ligne à ligne (en-têtes de paquets),
// sans interpréter les plages ; c'est un ordre de grandeur pour le relecteur, pas un audit.

/** Paquet (ou chemin `node_modules/…` pour npm) → versions résolues. */
export type LockPackages = Map<string, Set<string>>;

function add(map: LockPackages, key: string, version: string | undefined) {
  if (!key || !version) return;
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(version);
}

function npmLock(text: string): LockPackages | undefined {
  const json = JSON.parse(text);
  const out: LockPackages = new Map();
  if (json?.packages && typeof json.packages === 'object') {
    // lockfileVersion 2/3 : une entrée par chemin d'installation.
    for (const [path, info] of Object.entries<any>(json.packages)) if (path) add(out, path, info?.version);
    return out;
  }
  // lockfileVersion 1 : arbre `dependencies` imbriqué.
  const walk = (deps: any, prefix: string) => {
    for (const [name, info] of Object.entries<any>(deps ?? {})) {
      const path = `${prefix}node_modules/${name}`;
      add(out, path, info?.version);
      if (info?.dependencies) walk(info.dependencies, `${path}/`);
    }
  };
  walk(json?.dependencies, '');
  return out;
}

function yarnLock(text: string): LockPackages {
  const out: LockPackages = new Map();
  let names: string[] = [];
  for (const line of text.split('\n')) {
    if (/^\S.*:\s*$/.test(line) && !line.startsWith('#') && !line.startsWith('__metadata')) {
      // `"@babel/core@^7.0.0", "@babel/core@^7.1.0":` → @babel/core
      names = [...new Set(line.replace(/:\s*$/, '').split(',').map((s) => s.trim().replace(/^"|"$/g, '').replace(/^(@?[^@]+)@.*$/, '$1')))];
      continue;
    }
    const v = line.match(/^\s+version:?\s+"?([^"\s]+)"?/);
    if (v) for (const n of names) add(out, n, v[1]);
  }
  return out;
}

function pnpmLock(text: string): LockPackages {
  const out: LockPackages = new Map();
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inPackages = /^packages:\s*$/.test(line);
    if (!inPackages) continue;
    // v5 `/lodash/4.17.21:`, v6 `/lodash@4.17.21:`, v9 `lodash@4.17.21:` (avec ou sans guillemets)
    const m = line.match(/^ {2}['"]?\/?((?:@[^/@'"]+\/)?[^/@'"(\s]+)[@/]([^:('"\s]+)/);
    if (m) add(out, m[1], m[2]);
  }
  return out;
}

function tomlPackages(text: string): LockPackages {
  const out: LockPackages = new Map();
  for (const m of text.matchAll(/\[\[package\]\]\s*\nname\s*=\s*"([^"]+)"\s*\nversion\s*=\s*"([^"]+)"/g)) add(out, m[1], m[2]);
  return out;
}

function composerLock(text: string): LockPackages {
  const json = JSON.parse(text);
  const out: LockPackages = new Map();
  for (const p of [...(json?.packages ?? []), ...(json?.['packages-dev'] ?? [])]) add(out, p?.name, p?.version);
  return out;
}

function pipfileLock(text: string): LockPackages {
  const json = JSON.parse(text);
  const out: LockPackages = new Map();
  for (const section of ['default', 'develop']) {
    for (const [name, info] of Object.entries<any>(json?.[section] ?? {})) add(out, name.toLowerCase(), info?.version ?? info?.ref ?? '*');
  }
  return out;
}

function gemfileLock(text: string): LockPackages {
  const out: LockPackages = new Map();
  for (const m of text.matchAll(/^ {4}([\w.-]+) \(([^)]+)\)$/gm)) add(out, m[1], m[2]);
  return out;
}

function goSum(text: string): LockPackages {
  const out: LockPackages = new Map();
  for (const m of text.matchAll(/^(\S+) (v[^\s/]+)(?:\/go\.mod)? h1:/gm)) add(out, m[1], m[2]);
  return out;
}

function nugetLock(text: string): LockPackages {
  const json = JSON.parse(text);
  const out: LockPackages = new Map();
  for (const deps of Object.values<any>(json?.dependencies ?? {})) {
    for (const [name, info] of Object.entries<any>(deps ?? {})) add(out, name, info?.resolved);
  }
  return out;
}

function gradleLock(text: string): LockPackages {
  const out: LockPackages = new Map();
  for (const m of text.matchAll(/^([\w.-]+:[\w.-]+):([^=\s]+)=/gm)) add(out, m[1], m[2]);
  return out;
}

const READERS: Record<string, (text: string) => LockPackages | undefined> = {
  'package-lock.json': npmLock,
  'npm-shrinkwrap.json': npmLock,
  'yarn.lock': yarnLock,
  'pnpm-lock.yaml': pnpmLock,
  'cargo.lock': tomlPackages,
  'poetry.lock': tomlPackages,
  'uv.lock': tomlPackages,
  'pdm.lock': tomlPackages,
  'composer.lock': composerLock,
  'pipfile.lock': pipfileLock,
  'gemfile.lock': gemfileLock,
  'go.sum': goSum,
  'packages.lock.json': nugetLock,
  'gradle.lockfile': gradleLock,
  // bun.lock est du JSONC ; bun.lockb est binaire (non lu).
  'bun.lock': (text) => {
    const out: LockPackages = new Map();
    const doc = parseJsonc(text);
    for (const [name, entry] of Object.entries<any>(doc?.packages ?? {})) {
      const id = Array.isArray(entry) ? String(entry[0] ?? '') : '';
      add(out, name, id.slice(id.lastIndexOf('@') + 1) || undefined);
    }
    return out;
  },
};

export function readLockPackages(file: string, text: string | undefined): LockPackages | undefined {
  if (text === undefined) return undefined;
  const reader = READERS[file.slice(file.lastIndexOf('/') + 1).toLowerCase()];
  if (!reader) return undefined;
  try {
    return reader(text);
  } catch {
    return undefined; // lockfile illisible (conflit de fusion, format inconnu) : pas d'estimation
  }
}

export interface LockDelta {
  added: number;
  removed: number;
  updated: number;
}

export function diffLockPackages(before: LockPackages | undefined, after: LockPackages | undefined): LockDelta | undefined {
  if (!before && !after) return undefined;
  const a = before ?? new Map();
  const b = after ?? new Map();
  const delta: LockDelta = { added: 0, removed: 0, updated: 0 };
  for (const [key, versions] of b) {
    const old = a.get(key);
    if (!old) delta.added++;
    else if (old.size !== versions.size || [...versions].some((v) => !old.has(v))) delta.updated++;
  }
  for (const key of a.keys()) if (!b.has(key)) delta.removed++;
  return delta;
}
