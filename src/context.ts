import picomatch from 'picomatch';
import { createClassifier, isCode, languageOf, parseGitattributes, SKIP_REASONS } from './classify.js';
import { parsePatch, truncateHunks } from './diff.js';
import {
  branchName, commitsBetween, diffNameStatus, diffNumstatIgnoringWhitespace, diffPatch, listTree, mergeBase, readBlob, readBlobs, resolveCommit,
} from './git.js';
import { createResolverEnv, fileDeps, isGraphFile, withReverse, type ImportGraph, type ResolverEnv } from './graph/imports.js';
import { diffSymbols } from './graph/symbols.js';
import { createModuleResolver, loadProject, type Config, type ProjectMap } from './map/project.js';
import type { ChangeStatus, CommitInfo, FileChange, PullRequestInfo } from './types/index.js';

export interface BuildOptions {
  root: string;
  base: string;
  head: string;
  /** Comparer à la merge-base (sémantique « trois points » des PR GitHub). Défaut : true. */
  mergeBase?: boolean;
  pr?: PullRequestInfo;
  /** Noms affichés des branches (ex. fournis par l'événement de PR quand base/head sont des SHA). */
  baseRef?: string;
  headRef?: string;
  /** Dossiers de captures d'écran (produits par `diffboard capture`). */
  shotsBase?: string;
  shotsHead?: string;
  /** Dossier de sortie du rapport (les images de diff visuel y sont écrites). */
  outDir?: string;
}

export interface AnalysisContext {
  root: string;
  base: CommitInfo;
  head: CommitInfo;
  commits: CommitInfo[];
  /** Fichiers modifiés par la PR (hors `ignore`). */
  files: FileChange[];
  fileByPath: Map<string, FileChange>;
  /** Tous les fichiers suivis, triés. */
  headPaths: string[];
  basePaths: string[];
  map: ProjectMap;
  mapSource: 'file' | 'auto';
  config: Config;
  moduleOf: (path: string) => string;
  /** Contenu texte d'un fichier au head / à la base (undefined si absent ou binaire). */
  readHead: (path: string) => string | undefined;
  readBase: (path: string) => string | undefined;
  graph: { head: ImportGraph; base: ImportGraph };
  env: { head: ResolverEnv; base: ResolverEnv };
  options: BuildOptions;
}

const MANIFEST = /(^|\/)(package\.json|[tj]sconfig[^/]*\.json|go\.mod|go\.work|composer\.json|pyproject\.toml|setup\.py|setup\.cfg|pnpm-workspace\.yaml|lerna\.json|Cargo\.toml|\.gitattributes)$/;
const MAX_GRAPH_FILE = 1024 * 1024;

function decode(buf: Buffer | undefined): string | undefined {
  if (!buf) return undefined;
  if (buf.subarray(0, 8000).includes(0)) return undefined; // binaire
  return buf.toString('utf8');
}

function createReader(root: string, tree: Map<string, string>, preload: string[]) {
  const cache = new Map<string, string | undefined>();
  const blobs = readBlobs(root, preload.map((p) => tree.get(p)!).filter(Boolean));
  for (const p of preload) {
    const id = tree.get(p);
    if (id) cache.set(p, decode(blobs.get(id)));
  }
  return (p: string): string | undefined => {
    if (cache.has(p)) return cache.get(p);
    const id = tree.get(p);
    const text = id ? decode(readBlob(root, id)) : undefined;
    cache.set(p, text);
    return text;
  };
}

const STATUS: Record<string, ChangeStatus> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'added', T: 'modified' };

export function buildContext(options: BuildOptions): AnalysisContext {
  const { root } = options;
  const head = { ...resolveCommit(root, options.head), ref: options.headRef ?? branchName(root, options.head) };
  const baseSha = options.mergeBase === false ? resolveCommit(root, options.base).sha : mergeBase(root, options.base, head.sha);
  const base = { ...resolveCommit(root, baseSha), ref: options.baseRef ?? options.base };

  const headTree = listTree(root, head.sha);
  const baseTree = listTree(root, base.sha);
  const headPaths = [...headTree.keys()].sort();
  const basePaths = [...baseTree.keys()].sort();

  const nameStatus = diffNameStatus(root, base.sha, head.sha);
  const changedPaths = new Set(nameStatus.flatMap((n) => [n.path, n.oldPath].filter(Boolean) as string[]));

  const headPreload = headPaths.filter((p) => MANIFEST.test(p) || p.startsWith('.diffboard/') || isGraphFile(p) || changedPaths.has(p));
  const readHead = createReader(root, headTree, headPreload);
  const readBase = createReader(root, baseTree, basePaths.filter((p) => MANIFEST.test(p) || changedPaths.has(p)));

  const { map, config, mapSource } = loadProject(headPaths, readHead);
  const moduleOf = createModuleResolver(map);
  const attrs = parseGitattributes(readHead('.gitattributes'));
  const classify = createClassifier({ generatedGlobs: [...config.generated, ...attrs.generated], vendoredGlobs: attrs.vendored });
  const ignored = config.ignore.length ? picomatch(config.ignore, { dot: true }) : () => false;

  // ── Fichiers modifiés ──
  const chunks = parsePatch(diffPatch(root, base.sha, head.sha));
  const ws = diffNumstatIgnoringWhitespace(root, base.sha, head.sha);
  const files: FileChange[] = [];
  let budget = config.limits.maxDiffLines;
  nameStatus.forEach((ns, i) => {
    const chunk = chunks[i];
    if (ignored(ns.path)) return;
    const status = STATUS[ns.status] ?? 'modified';
    const headText = status === 'deleted' ? undefined : readHead(ns.path);
    const binary = chunk?.binary ?? false;
    const additions = chunk?.additions ?? 0;
    const deletions = chunk?.deletions ?? 0;
    const kind = classify(ns.path, headText ?? readBase(ns.oldPath ?? ns.path));
    const wsCount = ws.get(ns.path);
    const whitespaceOnly = !binary && status !== 'deleted' && status !== 'added' && additions + deletions > 0 && (wsCount === undefined || wsCount === 0);
    const file: FileChange = {
      path: ns.path,
      oldPath: ns.oldPath,
      status,
      kind,
      language: languageOf(ns.path),
      additions,
      deletions,
      binary,
      whitespaceOnly,
      module: moduleOf(ns.path),
      hunks: chunk?.hunks ?? [],
    };
    if (kind === 'lockfile') file.skippable = SKIP_REASONS.lockfile;
    else if (kind === 'generated') file.skippable = SKIP_REASONS.generated;
    else if (whitespaceOnly) file.skippable = SKIP_REASONS.whitespace;
    else if (status === 'renamed' && additions + deletions === 0) file.skippable = SKIP_REASONS.rename;

    if (isCode(ns.path) && !binary && (kind === 'source' || kind === 'test')) {
      const symbols = diffSymbols(ns.path, status === 'added' ? undefined : readBase(ns.oldPath ?? ns.path), headText);
      if (symbols.length) file.symbols = symbols;
    }
    // Les gros fichiers générés n'ont pas besoin de leurs hunks dans le rapport.
    const perFile = file.skippable && kind !== 'source' ? Math.min(200, config.limits.maxDiffLinesPerFile) : config.limits.maxDiffLinesPerFile;
    if (truncateHunks(file.hunks, Math.max(0, Math.min(perFile, budget)))) file.truncated = true;
    budget -= file.hunks.reduce((n, h) => n + h.lines.length, 0);
    files.push(file);
  });

  // ── Graphes d'imports (head complet, base incrémentale) ──
  const envHead = createResolverEnv(headPaths, readHead);
  const envBase = createResolverEnv(basePaths, readBase);
  const headDeps = new Map<string, Set<string>>();
  for (const p of headPaths) {
    if (!isGraphFile(p)) continue;
    const text = readHead(p);
    if (text !== undefined && text.length <= MAX_GRAPH_FILE) headDeps.set(p, fileDeps(envHead, p, text));
  }
  const baseSet = new Set(basePaths);
  const baseDeps = new Map<string, Set<string>>();
  for (const p of basePaths) {
    if (!isGraphFile(p)) continue;
    const same = headTree.get(p) === baseTree.get(p) && headDeps.has(p);
    if (same) {
      baseDeps.set(p, new Set([...headDeps.get(p)!].filter((t) => baseSet.has(t))));
    } else {
      const text = readBase(p);
      if (text !== undefined && text.length <= MAX_GRAPH_FILE) baseDeps.set(p, fileDeps(envBase, p, text));
    }
  }

  return {
    root,
    base,
    head,
    commits: commitsBetween(root, base.sha, head.sha),
    files,
    fileByPath: new Map(files.map((f) => [f.path, f])),
    headPaths,
    basePaths,
    map,
    mapSource,
    config,
    moduleOf,
    readHead,
    readBase,
    graph: { head: withReverse(headDeps), base: withReverse(baseDeps) },
    env: { head: envHead, base: envBase },
    options,
  };
}
