import semver, { type SemVer } from 'semver';
import type { DependencyChange, Ecosystem } from '../../types/index.js';

// Comparaison de versions tolérante, tous écosystèmes confondus : on ramène chaque contrainte
// (`^1.2.3`, `==1.2`, `~> 7.0`, `v1.9.0`, `[1.0,2.0)`) à sa version minimale. ponytail: approximation
// suffisante pour classer une montée de version ; les sémantiques fines (PEP 440, Maven) sont ignorées.

const LOCAL = /^(workspace:|link:|portal:|path:|catalog:)/;
const GIT = /^(git\+|git:|git@|github:|gitlab:|bitbucket:)/;
const URL_RE = /^https?:/;

/** Contrainte → version minimale, ou undefined si ce n'est pas une version (tag, URL, `*`…). */
export function toSemver(spec: string | undefined): SemVer | undefined {
  const raw = (spec ?? '').trim();
  if (!raw || /^(\*|x|latest)$/i.test(raw) || LOCAL.test(raw) || GIT.test(raw) || URL_RE.test(raw) || raw.startsWith('file:')) return undefined;
  const s = raw.replace(/^npm:(@?[^@]+)@/, '').replace(/^[=v]+\s*/, '');
  try {
    const range = semver.validRange(s, { loose: true });
    if (range) {
      const min = semver.minVersion(range);
      if (min && min.version !== '0.0.0') return min;
    }
  } catch {
    /* contrainte non semver : on tente la coercition */
  }
  return semver.coerce(s, { includePrerelease: true }) ?? undefined;
}

export function isPrerelease(spec: string | undefined): boolean {
  if (!spec) return false;
  if (toSemver(spec)?.prerelease.length) return true;
  // PEP 440 (1.0rc1, 2.0b3, 1.1.dev2), Maven (-SNAPSHOT, -M1)…
  return /\d[._-]?(a|b|rc|alpha|beta|pre|preview|dev|snapshot|canary|nightly|m)\d*(?![\w])/i.test(spec);
}

export type VersionDelta = Pick<DependencyChange, 'kind' | 'bump'>;

/** Nature du passage de `from` à `to` (les deux présents et différents). */
export function compareVersions(from: string, to: string): VersionDelta {
  const a = toSemver(from);
  const b = toSemver(to);
  if (!a || !b) return { kind: 'changed', bump: 'unknown' };
  const c = semver.compare(a, b);
  if (c === 0) return { kind: 'changed' }; // ex. `^1.2.3` → `~1.2.3` : même plancher, plage différente
  const d = semver.diff(a, b);
  const bump = d === 'major' || d === 'premajor' ? 'major' : d === 'minor' || d === 'preminor' ? 'minor' : d === 'patch' || d === 'prepatch' ? 'patch' : 'prerelease';
  return { kind: c < 0 ? 'upgraded' : 'downgraded', bump };
}

/** Une montée « mineure » en 0.x casse l'API selon semver (`^0.3` n'accepte pas `0.4`). */
export function isZeroMajorBreak(from: string | undefined, to: string | undefined): boolean {
  const a = toSemver(from);
  const b = toSemver(to);
  return !!a && !!b && a.major === 0 && b.major === 0 && a.minor !== b.minor;
}

/** Raison pour laquelle une contrainte n'est pas reproductible, sinon undefined. */
export function unpinnedReason(spec: string, ecosystem: Ecosystem): string | undefined {
  const s = spec.trim();
  if (ecosystem === 'actions' || ecosystem === 'go' || LOCAL.test(s)) return undefined;
  if (GIT.test(s)) return 'installée depuis un dépôt git';
  if (URL_RE.test(s)) return 'installée depuis une URL';
  if (s.startsWith('file:')) return 'installée depuis un chemin local (file:)';
  if (/^(\*|x|latest|release)$/i.test(s) || /^latest\./i.test(s)) return `version non figée (« ${s} »)`;
  if (s === '' && (ecosystem === 'npm' || ecosystem === 'composer' || ecosystem === 'cargo')) return 'aucune contrainte de version';
  if ((ecosystem === 'gradle' || ecosystem === 'maven') && /\+$/.test(s)) return `version dynamique (« ${s} »)`;
  if (ecosystem === 'composer' && /^dev-/.test(s)) return `branche de développement (« ${s} »)`;
  if (ecosystem === 'npm' && !/^npm:/.test(s) && !semver.validRange(s, { loose: true })) {
    if (/^[\w.-]+\/[\w.-]+(#.*)?$/.test(s)) return 'installée depuis GitHub';
    return `étiquette de distribution (« ${s} ») au lieu d'une version`;
  }
  return undefined;
}

/** Référence d'action GitHub épinglée par SHA de commit complet. */
export const isShaRef = (ref: string | undefined) => !!ref && /^[0-9a-f]{40}$/i.test(ref);
