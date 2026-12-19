import { languageOf, packageRoots } from '../../classify.js';
import type { AnalysisContext } from '../../context.js';
import { extractImports, isGraphFile } from '../../graph/imports.js';
import type { Ecosystem } from '../../types/index.js';
import { normalizePy } from './manifests.js';

// Who imports a third-party package in the head code? Used to detect a removed dependency still used and
// to quantify the exposure to a major bump. Only ecosystems where the package name reads in the import
// are covered (npm, Python, Go, Rust, Ruby); elsewhere nothing is concluded.

const JS = new Set(['typescript', 'javascript', 'vue', 'svelte', 'astro']);

// ponytail: most common PyPI → module aliases; other packages must have the same name.
const PY_ALIASES: Record<string, string[]> = {
  pyyaml: ['yaml'], 'beautifulsoup4': ['bs4'], pillow: ['pil'], 'scikit-learn': ['sklearn'], 'opencv-python': ['cv2'],
  'python-dateutil': ['dateutil'], attrs: ['attr', 'attrs'], 'python-dotenv': ['dotenv'], 'psycopg2-binary': ['psycopg2'],
  'pyjwt': ['jwt'], 'protobuf': ['google'], 'msgpack-python': ['msgpack'], 'python-multipart': ['multipart'],
};

/** Imported module → canonical name comparable with the name declared in the manifest. */
function moduleKey(ecosystem: Ecosystem, spec: string): string | undefined {
  switch (ecosystem) {
    case 'npm': {
      if (/^[./~#]|^@\/|^node:|^[a-z]+:/.test(spec)) return undefined;
      const parts = spec.split('/');
      return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    }
    case 'pip':
    case 'poetry':
      return spec.startsWith('.') ? undefined : spec.split('.')[0].toLowerCase();
    case 'gem':
      return spec.startsWith('.') ? undefined : spec.split('/')[0];
    default:
      return spec;
  }
}

function langsOf(ecosystem: Ecosystem): ((lang: string) => boolean) | undefined {
  switch (ecosystem) {
    case 'npm':
      return (l) => JS.has(l);
    case 'pip':
    case 'poetry':
      return (l) => l === 'python';
    case 'go':
      return (l) => l === 'go';
    case 'cargo':
      return (l) => l === 'rust';
    case 'gem':
      return (l) => l === 'ruby';
    default:
      return undefined;
  }
}

export type UsageLookup = (name: string) => string[];

/**
  * Lazy “module → head files” index limited to the files covered by the manifest (its folder, excluding
  * sub-packages having their own manifest of the same name).
 */
export function usageIndex(ctx: AnalysisContext, manifest: string, ecosystem: Ecosystem): UsageLookup | undefined {
  const accepts = langsOf(ecosystem);
  if (!accepts) return undefined;
  const dir = manifest.includes('/') ? manifest.slice(0, manifest.lastIndexOf('/') + 1) : '';
  const name = manifest.slice(dir.length);
  const headSet = new Set(ctx.headPaths);
  const ownerOf = (file: string) => {
    for (let d = file.lastIndexOf('/'); d >= 0; d = file.lastIndexOf('/', d - 1)) {
      if (headSet.has(file.slice(0, d + 1) + name)) return file.slice(0, d + 1);
      if (d === 0) break;
    }
    return '';
  };

  let index: Map<string, Set<string>> | undefined;
  const build = () => {
    const map = new Map<string, Set<string>>();
    const roots = new Set(packageRoots(ctx.headPaths));
    for (const file of ctx.headPaths) {
      if (!file.startsWith(dir) || !isGraphFile(file, roots) || !accepts(languageOf(file) ?? '')) continue;
      if (ownerOf(file) !== dir) continue;
      const text = ctx.readHead(file);
      if (!text || text.length > 1024 * 1024) continue;
      const keys = new Set<string>();
      if (ecosystem === 'cargo') {
        for (const m of text.matchAll(/\b(?:use\s+(?:::)?|extern\s+crate\s+)?([a-z_][a-z0-9_]*)::/g)) keys.add(m[1]);
        for (const m of text.matchAll(/\bextern\s+crate\s+([a-z_][a-z0-9_]*)/g)) keys.add(m[1]);
      } else {
        for (const imp of extractImports(file, text)) {
          const k = moduleKey(ecosystem, imp.spec);
          if (k) keys.add(k);
        }
      }
      for (const k of keys) {
        let set = map.get(k);
        if (!set) map.set(k, (set = new Set()));
        set.add(file);
      }
    }
    return map;
  };

  return (dep: string) => {
    index ??= build();
    const files = new Set<string>();
    const hit = (k: string) => index!.get(k)?.forEach((f) => files.add(f));
    switch (ecosystem) {
      case 'npm':
        if (!dep.startsWith('@types/')) hit(dep);
        break;
      case 'pip':
      case 'poetry': {
        const n = normalizePy(dep);
        for (const k of PY_ALIASES[n] ?? [n.replace(/-/g, '_'), n.replace(/^python-/, '').replace(/-/g, '_')]) hit(k);
        break;
      }
      case 'go':
        for (const [k, set] of index!) if (k === dep || k.startsWith(dep + '/')) set.forEach((f) => files.add(f));
        break;
      case 'cargo':
        hit(dep.replace(/-/g, '_'));
        break;
      case 'gem':
        for (const k of new Set([dep, dep.replace(/-/g, '/'), dep.replace(/-/g, '_')])) hit(k.split('/')[0]);
        break;
    }
    return [...files].sort();
  };
}
