// Logique pure partagée par les onglets « Vue d'ensemble », « Guide de revue » et « Fichiers ».
// Aucune dépendance au DOM ni à Preact : testable sous Node (voir model.test.ts).
import type {
  ArchModule, ChangeStatus, FileChange, FileKind, Finding, GuideGroup, GuideItem, Severity, Spectrum,
} from '../../../../src/types/index.js';
import { tr } from '../../../../src/i18n.js';

export const SPECTRUM_META: Record<Spectrum, { label: string; icon: string }> = {
  architecture: { label: 'Architecture', icon: 'architecture' },
  ui: { label: tr('Interface', 'UI'), icon: 'ui' },
  database: { label: tr('Base de données', 'Database'), icon: 'database' },
  api: { label: tr('API & contrats', 'API & contracts'), icon: 'api' },
  dependencies: { label: tr('Dépendances', 'Dependencies'), icon: 'dependencies' },
  infra: { label: 'Infra & config', icon: 'infra' },
  security: { label: tr('Sécurité', 'Security'), icon: 'security' },
  tests: { label: 'Tests', icon: 'tests' },
};
export const SPECTRUM_ORDER = Object.keys(SPECTRUM_META) as Spectrum[];

export const GROUP_ORDER: GuideGroup[] = ['contracts', 'core', 'interface', 'config', 'tests', 'docs', 'skim'];

export const SEVERITY_RANK: Record<Severity | 'none', number> = { critical: 3, warning: 2, info: 1, none: 0 };

export const STATUS_LETTER: Record<ChangeStatus, string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' };

export function maxSeverity(list: readonly Finding[]): Severity | 'none' {
  let best: Severity | 'none' = 'none';
  for (const f of list) if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[best]) best = f.severity;
  return best;
}

export const changedLines = (f: Pick<FileChange, 'additions' | 'deletions'> | undefined) => (f ? f.additions + f.deletions : 0);

/** Fichier que le relecteur peut survoler (même règle que `reviewable()` côté CLI). */
export const isSkim = (f: FileChange) => Boolean(f.skippable) || f.binary || f.kind === 'asset';

/** Tri : sévérité décroissante, puis spectre, fichier, ligne et id (stable). */
export function compareFindings(a: Finding, b: Finding): number {
  return (
    SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
    SPECTRUM_ORDER.indexOf(a.spectrum) - SPECTRUM_ORDER.indexOf(b.spectrum) ||
    (a.file ?? '').localeCompare(b.file ?? '') ||
    (a.line ?? 0) - (b.line ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

type SpectrumResults = Partial<Record<Spectrum, { findings?: Finding[] } | undefined>>;

/** Constats de tous les spectres, dédoublonnés et triés. Tolère un spectre absent ou incomplet. */
export function collectFindings(results: SpectrumResults): Finding[] {
  const seen = new Map<string, Finding>();
  for (const s of SPECTRUM_ORDER) {
    const list = results[s]?.findings;
    if (!Array.isArray(list)) continue;
    for (const f of list) if (f && !seen.has(f.id)) seen.set(f.id, f);
  }
  return [...seen.values()].sort(compareFindings);
}

export function findingsByFile(findings: readonly Finding[]): Map<string, Finding[]> {
  const map = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!f.file) continue;
    const list = map.get(f.file);
    if (list) list.push(f);
    else map.set(f.file, [f]);
  }
  return map;
}

/** Libellé lisible d'un module : nom de la cartographie, sinon dossier non cartographié (`~app` → `app/`). */
export function moduleNamer(modules: readonly Pick<ArchModule, 'id' | 'name'>[] | undefined) {
  const names = new Map((modules ?? []).map((m) => [m.id, m.name] as const));
  return (id: string): string => {
    const name = names.get(id);
    if (name) return name;
    if (!id.startsWith('~')) return id;
    const dir = id.slice(1);
    return dir === '(racine)' ? tr('Racine du dépôt', 'Repository root') : `${dir}/`;
  };
}

// ───────────── Liste de fichiers (onglet Fichiers) ─────────────

export interface FileFilter {
  query: string;
  kind: FileKind | '';
  status: ChangeStatus | '';
  hideSkim: boolean;
  withFindings: boolean;
  module?: string;
}

export const EMPTY_FILTER: FileFilter = { query: '', kind: '', status: '', hideSkim: false, withFindings: false };

/** Filtre combiné ; la recherche accepte plusieurs termes (tous requis), sur le chemin et l'ancien chemin. */
export function filterFiles(files: readonly FileChange[], filter: FileFilter, findings: Map<string, Finding[]>): FileChange[] {
  const terms = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return files.filter((f) => {
    if (filter.module && f.module !== filter.module) return false;
    if (filter.kind && f.kind !== filter.kind) return false;
    if (filter.status && f.status !== filter.status) return false;
    if (filter.hideSkim && isSkim(f)) return false;
    if (filter.withFindings && !findings.get(f.path)?.length) return false;
    if (terms.length) {
      const hay = `${f.path} ${f.oldPath ?? ''}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

export interface FileGroup {
  id: string;
  label: string;
  files: FileChange[];
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/**
 * Regroupe par dossier (racine en premier) ou par module (ordre alphabétique des libellés).
 * ponytail: dossiers « à plat » (un groupe par dossier complet, pas d'arbre repliable) ; suffisant tant que les
 * chemins restent lisibles, un arbre compacté façon GitHub serait la piste si les PR très profondes gênent.
 */
export function groupFiles(files: readonly FileChange[], by: 'dir' | 'module', moduleName: (id: string) => string): FileGroup[] {
  const groups = new Map<string, FileGroup>();
  for (const f of files) {
    const id = by === 'dir' ? dirOf(f.path) : f.module;
    let g = groups.get(id);
    if (!g) {
      g = { id, label: by === 'dir' ? (id ? `${id}/` : tr('Racine du dépôt', 'Repository root')) : moduleName(id), files: [] };
      groups.set(id, g);
    }
    g.files.push(f);
  }
  const list = [...groups.values()];
  for (const g of list) g.files.sort((a, b) => a.path.localeCompare(b.path));
  return list.sort((a, b) => (by === 'dir' ? a.id.localeCompare(b.id) : a.label.localeCompare(b.label, 'fr') || a.id.localeCompare(b.id)));
}

// ───────────── Guide de revue ─────────────

export interface GuideSection {
  group: GuideGroup;
  items: GuideItem[];
}

export function guideSections(guide: readonly GuideItem[]): GuideSection[] {
  return GROUP_ORDER.map((group) => ({
    group,
    items: guide.filter((g) => g.group === group).sort((a, b) => a.order - b.order),
  })).filter((s) => s.items.length > 0);
}

export interface ReviewProgress {
  /** Fichiers à relire (hors « À survoler »). */
  total: number;
  done: number;
  /** Estimation du temps restant, proportionnelle aux lignes restantes. */
  remainingMinutes: number;
}

/**
 * ponytail: temps restant = temps estimé × part des lignes non relues ; ignore le coût fixe par fichier du calcul
 * côté CLI. Assez juste pour un ordre de grandeur ; exposer le détail de `reviewMinutes` permettrait d'être exact.
 */
export function reviewProgress(
  guide: readonly GuideItem[],
  fileByPath: Map<string, FileChange>,
  reviewed: ReadonlySet<string>,
  reviewMinutes: number,
): ReviewProgress {
  const items = guide.filter((g) => g.group !== 'skim');
  const left = items.filter((g) => !reviewed.has(g.path));
  const lines = (list: GuideItem[]) => list.reduce((n, g) => n + changedLines(fileByPath.get(g.path)), 0);
  const totalLines = lines(items);
  const ratio = totalLines ? lines(left) / totalLines : items.length ? left.length / items.length : 0;
  return {
    total: items.length,
    done: items.length - left.length,
    remainingMinutes: left.length ? Math.max(1, Math.ceil(reviewMinutes * ratio)) : 0,
  };
}

/** Élément suivant/précédent d'une liste ordonnée ; sans élément courant, on part du premier. */
export function stepThrough<T>(list: readonly T[], current: T | undefined, delta: 1 | -1): T | undefined {
  if (!list.length) return undefined;
  const i = current === undefined ? -1 : list.indexOf(current);
  if (i < 0) return list[0];
  return list[Math.min(list.length - 1, Math.max(0, i + delta))];
}

/** Texte brut de la description de PR : sans commentaires HTML (gabarits), espaces normalisés. */
export function cleanBody(body: string | undefined): string {
  if (!body) return '';
  return body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface BodyLine {
  text: string;
  /** Ligne de titre Markdown (`## …`). */
  heading?: boolean;
  /** Élément de liste à puces. */
  item?: boolean;
}

/**
 * Description de PR (Markdown) réduite à des lignes de texte brut lisibles : titres repérés, puces normalisées,
 * liens, images, balises HTML et emphase retirés. Le résultat est affiché comme du texte, jamais interprété.
 * ponytail: pas de vrai parseur Markdown (tableaux, citations imbriquées restent bruts) ; suffisant pour un aperçu,
 * un rendu complet demanderait un parseur sûr (sans HTML) côté viewer.
 */
export function bodyLines(body: string | undefined): BodyLine[] {
  const out: BodyLine[] = [];
  let fence = false;
  for (const raw of cleanBody(body).split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (!fence && /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(raw)) continue; // séparateur horizontal
    const text = fence
      ? raw
      : raw
          .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
          .replace(/<\/?[a-z][^>]*>/gi, '')
          .replace(/(\*\*|__)(.+?)\1/g, '$2')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/^\s{0,3}>\s?/, '')
          .trimEnd();
    const heading = fence ? null : /^\s{0,3}#{1,6}\s+(.*?)[\s#]*$/.exec(text);
    const item = fence ? null : /^\s*[-*+]\s+(.*)$/.exec(text);
    const line: BodyLine = heading ? { text: heading[1], heading: true } : item ? { text: item[1], item: true } : { text };
    // Une seule ligne vide entre deux blocs, aucune en tête.
    if (!line.text && (!out.length || !out[out.length - 1].text)) continue;
    out.push(line);
  }
  while (out.length && !out[out.length - 1].text) out.pop();
  return out;
}

/** Aperçu borné : au plus `maxLines` lignes non vides et `maxChars` caractères (dernière ligne coupée sur un mot). */
export function previewLines(lines: readonly BodyLine[], maxLines: number, maxChars: number): { lines: BodyLine[]; truncated: boolean } {
  const kept: BodyLine[] = [];
  let count = 0;
  let chars = 0;
  for (const l of lines) {
    if (count >= maxLines || chars >= maxChars) break;
    let text = l.text;
    if (chars + text.length > maxChars) {
      const cut = text.slice(0, maxChars - chars);
      const space = cut.lastIndexOf(' ');
      text = `${(space > cut.length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
    }
    kept.push({ ...l, text });
    chars += text.length;
    if (l.text) count++;
  }
  while (kept.length && !kept[kept.length - 1].text) kept.pop();
  const truncated = kept.length < lines.length || kept.some((l, i) => l.text !== lines[i].text);
  return { lines: kept, truncated };
}

/** N'accepte que les liens http(s) (URL de PR, de dépôt) : jamais de `javascript:` issu des données. */
export const safeUrl = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);
