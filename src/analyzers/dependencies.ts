import type { AnalysisContext } from '../context.js';
import type { DependenciesResult, DependencyChange, Ecosystem, FileChange, Finding, Lockfile, Manifest } from '../types/index.js';
import { diffLockPackages, readLockPackages } from './deps/lockfiles.js';
import { declaredDeps, depKey, manifestKind, type DeclaredDep, type ManifestKind } from './deps/manifests.js';
import { usageIndex } from './deps/usage.js';
import { compareVersions, isPrerelease, isShaRef, isZeroMajorBreak, unpinnedReason } from './deps/versions.js';
import { cmp, finding, uniqueFindings } from './util.js';

// Spectre « dépendances » : diff des manifestes (npm, Python, Go, Cargo, Maven, Gradle, Composer,
// Bundler, NuGet, actions GitHub), estimation des lockfiles et constats pour le relecteur.

/** Ordre d'affichage : ce qui mérite l'attention d'abord (majeures, rétrogradations, retraits…). */
function rank(c: DependencyChange): number {
  if (c.bump === 'major') return 0;
  if (c.kind === 'downgraded') return 1;
  if (c.bump === 'prerelease') return 2;
  if (c.kind === 'removed') return 3;
  if (c.kind === 'added') return 4;
  return c.bump === 'minor' ? 5 : c.bump === 'patch' ? 6 : 7;
}

const sortChanges = (list: DependencyChange[]) =>
  list.sort((a, b) => rank(a) - rank(b) || Number(a.dev) - Number(b.dev) || cmp(a.name, b.name));

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const list = (items: string[], max = 6) => items.slice(0, max).join(', ') + (items.length > max ? ` et ${items.length - max} autre(s)` : '');

/** Clé de la même dépendance de l'autre côté prod / dev. */
const otherKey = (d: DeclaredDep) => depKey({ name: d.name, dev: !d.dev });

function diffDeps(before: Map<string, DeclaredDep>, after: Map<string, DeclaredDep>, ecosystem: Ecosystem): DependencyChange[] {
  const changes: DependencyChange[] = [];
  // Passage prod ↔ dev (devDependencies → dependencies…) : un déplacement, ni un ajout ni un retrait.
  const moved = new Map<string, DeclaredDep>();
  for (const [key, b] of after) {
    const a = before.get(otherKey(b));
    if (!before.has(key) && a && !after.has(otherKey(b))) moved.set(key, a);
  }
  const movedFrom = new Set(moved.values());
  for (const [key, b] of after) {
    const a = before.get(key) ?? moved.get(key);
    const { name } = b;
    if (!a) {
      changes.push({ name, to: b.version, kind: 'added', dev: b.dev, section: b.section, line: b.line });
      continue;
    }
    if (a.version !== b.version) {
      changes.push({ name, from: a.version, to: b.version, ...compareVersions(a.version, b.version), dev: b.dev, section: b.section, line: b.line });
    } else if (a.dev !== b.dev || (a.section !== b.section && ecosystem !== 'go')) {
      // dependencies → peerDependencies à version égale : les consommateurs doivent désormais l'installer.
      // (`// indirect` de go.mod n'est qu'une annotation tenue par `go mod tidy`.)
      changes.push({ name, from: a.version, to: b.version, kind: 'changed', dev: b.dev, section: b.section, note: `${a.section} → ${b.section}`, line: b.line });
    }
  }
  for (const [key, a] of before) {
    if (!after.has(key) && !movedFrom.has(a)) changes.push({ name: a.name, from: a.version, kind: 'removed', dev: a.dev, section: a.section, line: a.line });
  }
  return sortChanges(changes);
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

/** Lockfile associé au manifeste (même dossier, puis dossiers parents). */
function findLock(headPaths: Set<string>, file: string, kind: ManifestKind): string | undefined {
  let dir = dirOf(file);
  for (;;) {
    for (const lock of kind.locks) if (headPaths.has(dir + lock)) return dir + lock;
    if (!dir) return undefined;
    dir = dirOf(dir.slice(0, -1));
  }
}

const LOCK_COMMAND: Record<string, string> = {
  'package-lock.json': 'npm install', 'npm-shrinkwrap.json': 'npm install', 'yarn.lock': 'yarn install', 'pnpm-lock.yaml': 'pnpm install',
  'bun.lock': 'bun install', 'bun.lockb': 'bun install', 'poetry.lock': 'poetry lock', 'uv.lock': 'uv lock', 'pdm.lock': 'pdm lock',
  'Pipfile.lock': 'pipenv lock', 'go.sum': 'go mod tidy', 'Cargo.lock': 'cargo update --workspace', 'composer.lock': 'composer update --lock',
  'Gemfile.lock': 'bundle install', 'packages.lock.json': 'dotnet restore --use-lock-file', 'gradle.lockfile': 'gradle dependencies --write-locks',
};

const declares = (deps: Map<string, DeclaredDep>, name: string) => deps.has(depKey({ name, dev: false })) || deps.has(depKey({ name, dev: true }));

/** La dépendance est-elle encore déclarée par un manifeste parent (monorepo, hoisting) ? */
function declaredAbove(ctx: AnalysisContext, headPaths: Set<string>, file: string, kind: ManifestKind, name: string): boolean {
  const base = file.slice(dirOf(file).length);
  let dir = dirOf(file);
  while (dir) {
    dir = dirOf(dir.slice(0, -1));
    const parent = dir + base;
    if (parent !== file && headPaths.has(parent) && declares(declaredDeps(kind, ctx.readHead(parent)), name)) return true;
  }
  return false;
}

export async function analyzeDependencies(ctx: AnalysisContext): Promise<DependenciesResult> {
  const manifests: Manifest[] = [];
  const lockfiles: Lockfile[] = [];
  const findings: Finding[] = [];
  const headSet = new Set(ctx.headPaths);
  const changed = new Set(ctx.files.map((f) => f.path));

  const analyzeFile = (f: FileChange) => {
    if (f.binary) return;
    if (f.kind === 'lockfile') {
      const before = f.status === 'added' ? undefined : readLockPackages(f.oldPath ?? f.path, ctx.readBase(f.oldPath ?? f.path));
      const after = f.status === 'deleted' ? undefined : readLockPackages(f.path, ctx.readHead(f.path));
      const delta = diffLockPackages(before, after);
      lockfiles.push({
        file: f.path,
        additions: f.additions,
        deletions: f.deletions,
        ...(delta && { packagesChanged: delta.added + delta.removed + delta.updated, packagesAdded: delta.added, packagesRemoved: delta.removed, packagesUpdated: delta.updated }),
      });
      return;
    }

    const headText = f.status === 'deleted' ? undefined : ctx.readHead(f.path);
    const baseText = f.status === 'added' ? undefined : ctx.readBase(f.oldPath ?? f.path);
    const kind = manifestKind(f.path, headText ?? baseText);
    if (!kind) return;
    const declared = declaredDeps(kind, headText);
    const changes = diffDeps(declaredDeps(kind, baseText), declared, kind.ecosystem);
    if (!changes.length) return;
    const status = f.status === 'added' || f.status === 'deleted' ? f.status : 'modified';
    manifests.push({ file: f.path, ecosystem: kind.ecosystem, status, changes });
    const at = (c: DependencyChange) => ({ file: f.path, line: c.line });

    // ── Constats par dépendance ──
    let usage: ReturnType<typeof usageIndex> | null = null;
    const usersOf = (name: string) => {
      if (usage === null) usage = usageIndex(ctx, f.path, kind.ecosystem);
      return usage?.(name);
    };
    for (const c of changes) {
      const fromTo = `${c.from ?? '—'} → ${c.to ?? '—'}`;
      // Retirée des peerDependencies mais toujours en devDependencies (ou l'inverse) : encore installée.
      if (c.kind === 'removed' && status !== 'deleted' && !declares(declared, c.name)) {
        const users = usersOf(c.name);
        if (users?.length && !declaredAbove(ctx, headSet, f.path, kind, c.name)) {
          findings.push(
            finding('dependencies', 'critical', `removed-used:${f.path}:${c.name}`, `« ${c.name} » est retirée mais encore importée`, {
              detail: `Retirée de ${f.path} alors que ${plural(users.length, 'fichier')} l'importe(nt) encore : ${list(users)}. L'installation propre (CI, production) cassera ces imports.`,
              ...at(c),
            }),
          );
        }
      }
      if (c.kind === 'upgraded' && (c.bump === 'major' || isZeroMajorBreak(c.from, c.to)) && kind.ecosystem !== 'actions') {
        const users = usersOf(c.name);
        const exposure = users?.length ? ` Importée par ${plural(users.length, 'fichier')} : ${list(users, 5)}.` : '';
        const zero = c.bump !== 'major';
        findings.push(
          finding('dependencies', c.dev ? 'info' : 'warning', `major:${f.path}:${c.name}`, `${c.name} : montée de version ${zero ? '0.x (incompatible selon semver)' : 'majeure'} ${fromTo}`, {
            detail: `${zero ? 'En 0.x, une version mineure peut casser l’API.' : 'Une version majeure peut contenir des changements cassants.'} Lisez le changelog et le guide de migration.${exposure}${c.dev ? ' Dépendance de développement : la CI devrait révéler une incompatibilité.' : ''}`,
            ...at(c),
          }),
        );
      }
      if (c.kind === 'downgraded') {
        findings.push(
          finding('dependencies', 'warning', `downgrade:${f.path}:${c.name}`, `${c.name} : rétrogradation ${fromTo}`, {
            detail: 'Revenir à une version antérieure réintroduit potentiellement des bugs ou failles corrigés. Vérifiez que c’est intentionnel (incompatibilité, régression connue).',
            ...at(c),
          }),
        );
      }
      if (c.to !== undefined && c.kind !== 'removed') {
        const reason = unpinnedReason(c.to, kind.ecosystem);
        if (reason && (c.from === undefined || !unpinnedReason(c.from, kind.ecosystem))) {
          findings.push(
            finding('dependencies', 'warning', `unpinned:${f.path}:${c.name}`, `${c.name} : ${reason}`, {
              detail: `Contrainte « ${c.to || '(vide)'} » : deux installations peuvent obtenir du code différent, et la source échappe au registre. Préférez une version publiée et figée.`,
              ...at(c),
            }),
          );
        }
        if (kind.ecosystem !== 'actions' && isPrerelease(c.to) && !isPrerelease(c.from)) {
          findings.push(
            finding('dependencies', 'warning', `prerelease:${f.path}:${c.name}`, `${c.name} : version de pré-publication ${c.to}`, {
              detail: 'Une version alpha/bêta/RC n’offre aucune garantie de stabilité et peut changer sans préavis. À éviter en production, sauf besoin explicite.',
              ...at(c),
            }),
          );
        }
      }
    }

    // ── Constats groupés par manifeste ──
    const newProd = changes.filter((c) => c.kind === 'added' && !c.dev && kind.ecosystem !== 'actions');
    if (newProd.length && status !== 'added') {
      findings.push(
        finding('dependencies', 'info', `new-prod:${f.path}`, `${plural(newProd.length, 'nouvelle dépendance', 'nouvelles dépendances')} de production : ${list(newProd.map((c) => c.name), 4)}`, {
          detail: `${newProd.map((c) => `${c.name}${c.to ? ` ${c.to}` : ''}`).join(', ')}.\nVérifiez la licence, la maintenance, la surface de sécurité et le poids ajouté.`,
          file: f.path,
        }),
      );
    }
    if (kind.ecosystem === 'actions') {
      const loose = changes.filter((c) => c.kind !== 'removed' && c.to !== undefined && c.to.split(', ').some((v) => !isShaRef(v)) && (c.kind === 'added' || c.to !== c.from));
      if (loose.length) {
        findings.push(
          finding('dependencies', 'info', `action-unpinned:${f.path}`, `${plural(loose.length, 'action GitHub ajoutée ou mise à jour', 'actions GitHub ajoutées ou mises à jour')} sans épinglage par SHA`, {
            detail: `${loose.map((c) => `${c.name}@${c.to || '(aucune référence)'}`).join(', ')}.\nUne étiquette peut être déplacée par l’auteur de l’action : épinglez un SHA de commit complet (avec la version en commentaire) pour une CI reproductible.`,
            file: f.path,
          }),
        );
      }
    }
    if (status === 'modified' && kind.locks.length) {
      const lock = findLock(headSet, f.path, kind);
      if (lock && !changed.has(lock)) {
        const lockName = lock.slice(dirOf(lock).length);
        findings.push(
          finding('dependencies', 'warning', `lock-stale:${f.path}`, `${f.path} modifié sans mise à jour de ${lockName}`, {
            detail: `Les dépendances déclarées changent (${plural(changes.length, 'changement')}) mais ${lock} n'a pas été régénéré : l'installation reproductible (CI, image Docker) échouera ou divergera. Lancez « ${LOCK_COMMAND[lockName] ?? 'la commande de verrouillage'} » et committez le résultat.`,
            file: f.path,
          }),
        );
      }
    }
  };

  for (const f of ctx.files) {
    try {
      analyzeFile(f);
    } catch {
      /* contenu inattendu : ce fichier est ignoré, le rapport reste produit */
    }
  }

  manifests.sort((a, b) => cmp(a.file, b.file));
  lockfiles.sort((a, b) => cmp(a.file, b.file));
  return { manifests, lockfiles, findings: uniqueFindings(findings) };
}
