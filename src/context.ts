import picomatch from 'picomatch';
import { createClassifier, isCode, isIndentSensitive, languageOf, packageRoots, parseGitattributes, SKIP_REASONS } from './classify.js';
import { parsePatch, type PatchChunk } from './diff.js';
import {
  branchName, commitsBetween, diffNameStatus, diffNumstatIgnoringWhitespace, diffPatch, listTree, mergeBase, readBlob, readBlobs, resolveCommit,
} from './git.js';
import { createResolverEnv, fileDeps, isGraphFile, withReverse, type ImportGraph, type ResolverEnv } from './graph/imports.js';
import { diffSymbols } from './graph/symbols.js';
import { createModuleResolver, loadProject, type Config, type ProjectMap } from './map/project.js';
import type { ChangeStatus, CommitInfo, FileChange, FileKind, PullRequestInfo } from './types/index.js';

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
  /**
   * Fichiers modifiés par la PR (hors `ignore`), avec leurs hunks COMPLETS : la troncature (`limits.*`) et le
   * masquage des secrets ne s'appliquent qu'à la copie sérialisée dans `report.files` (voir report.ts).
   */
  files: FileChange[];
  fileByPath: Map<string, FileChange>;
  /** Tous les fichiers suivis, triés. */
  headPaths: string[];
  basePaths: string[];
  map: ProjectMap;
  mapSource: 'file' | 'auto';
  config: Config;
  moduleOf: (path: string) => string;
  /** Nature d'un fichier du head (globs `generated`, `.gitattributes` et racines de paquets compris). */
  classify: (path: string, head?: string) => FileKind;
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
  // Racines des paquets : leurs dossiers dist/, build/… sont générés, un `src/commands/build/` ne l'est pas.
  const headRoots = new Set(packageRoots(headPaths));
  const baseRoots = new Set(packageRoots(basePaths));

  const nameStatus = diffNameStatus(root, base.sha, head.sha);
  const changedPaths = new Set(nameStatus.flatMap((n) => [n.path, n.oldPath].filter(Boolean) as string[]));

  const headPreload = headPaths.filter((p) => MANIFEST.test(p) || p.startsWith('.diffboard/') || isGraphFile(p, headRoots) || changedPaths.has(p));
  const readHead = createReader(root, headTree, headPreload);
  const readBase = createReader(root, baseTree, basePaths.filter((p) => MANIFEST.test(p) || changedPaths.has(p)));

  const { map, config, mapSource } = loadProject(headPaths, readHead);
  const moduleOf = createModuleResolver(map);
  const attrs = parseGitattributes(readHead('.gitattributes'));
  const classify = createClassifier({ generatedGlobs: [...config.generated, ...attrs.generated], vendoredGlobs: attrs.vendored, packageRoots: headRoots });
  const ignored = config.ignore.length ? picomatch(config.ignore, { dot: true }) : () => false;

  // ── Fichiers modifiés ──
  const chunks = parsePatch(diffPatch(root, base.sha, head.sha));
  const ws = diffNumstatIgnoringWhitespace(root, base.sha, head.sha);
  const files: FileChange[] = [];
  let next = 0;
  for (const ns of nameStatus) {
    // Un bloc de patch par entrée, dans le même ordre ; un changement de type (T : fichier ↔ lien) en produit
    // deux (suppression puis création, même en-tête) qu'on fusionne pour ne pas décaler les fichiers suivants.
    let chunk: PatchChunk | undefined = chunks[next++];
    if (ns.status === 'T' && chunk && chunks[next]?.header === chunk.header) {
      const second = chunks[next++];
      chunk = { ...chunk, binary: chunk.binary || second.binary, hunks: [...chunk.hunks, ...second.hunks], additions: chunk.additions + second.additions, deletions: chunk.deletions + second.deletions };
    }
    if (ignored(ns.path)) continue;
    const status = STATUS[ns.status] ?? 'modified';
    const headText = status === 'deleted' ? undefined : readHead(ns.path);
    const binary = chunk?.binary ?? false;
    const additions = chunk?.additions ?? 0;
    const deletions = chunk?.deletions ?? 0;
    const kind = classify(ns.path, headText ?? readBase(ns.oldPath ?? ns.path));
    const wsCount = ws.get(ns.path);
    // `git diff -w` ignore aussi l'indentation : jamais « formatage pur » là où elle porte le sens (Python, YAML…).
    const whitespaceOnly = !binary && status !== 'deleted' && status !== 'added' && additions + deletions > 0 && (wsCount === undefined || wsCount === 0) && !isIndentSensitive(ns.path);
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
    files.push(file);
  }

  // ── Graphes d'imports (head complet, base incrémentale) ──
  const envHead = createResolverEnv(headPaths, readHead);
  const envBase = createResolverEnv(basePaths, readBase);
  const headDeps = new Map<string, Set<string>>();
  for (const p of headPaths) {
    if (!isGraphFile(p, headRoots)) continue;
    const text = readHead(p);
    if (text !== undefined && text.length <= MAX_GRAPH_FILE) headDeps.set(p, fileDeps(envHead, p, text));
  }
  const baseSet = new Set(basePaths);
  // Pour un fichier inchangé, les dépendances du head valent pour la base si la résolution ne peut pas différer :
  // toutes leurs cibles existent dans la base, aucun fichier résolvable n'a disparu (une cible prioritaire de la
  // base, ex. db.js renommé en db.ts) et aucun manifeste (alias, paquets) n'a changé. Sinon on résout à nouveau
  // avec l'environnement de la base ; le contenu est celui du head (même blob), déjà en cache.
  const resolvable = (p: string) => isGraphFile(p) || p.endsWith('.json');
  const sameResolution = !nameStatus.some(
    (n) => ((n.status === 'D' || n.status === 'R') && resolvable(n.oldPath ?? n.path)) || MANIFEST.test(n.path) || MANIFEST.test(n.oldPath ?? ''),
  );
  const baseDeps = new Map<string, Set<string>>();
  for (const p of basePaths) {
    if (!isGraphFile(p, baseRoots)) continue;
    const same = headTree.get(p) === baseTree.get(p) && headDeps.has(p);
    if (same) {
      const deps = headDeps.get(p)!;
      baseDeps.set(p, sameResolution && [...deps].every((t) => baseSet.has(t)) ? new Set(deps) : fileDeps(envBase, p, readHead(p)!));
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
    classify,
    readHead,
    readBase,
    graph: { head: withReverse(headDeps), base: withReverse(baseDeps) },
    env: { head: envHead, base: envBase },
    options,
  };
}
