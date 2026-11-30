// Lentilles de revue : une persona (DBA, sécurité…) ou une technologie (langage) restreint les points d'attention et le
// guide à ce qui la concerne. Purement présentationnel : le rapport JSON ne change pas.
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { FileChange, FileKind, Finding, Spectrum } from '../../src/types/index.js';
import { tr } from '../../src/i18n.js';

interface Persona {
  label: string;
  spectra: Spectrum[];
  /** Natures de fichiers qui concernent la persona même sans constat. */
  kinds: FileKind[];
}

export const PERSONAS: Record<string, Persona> = {
  'tech-lead': { label: 'Tech lead', spectra: ['architecture', 'api', 'tests'], kinds: [] },
  security: { label: tr('Sécurité', 'Security'), spectra: ['security', 'dependencies', 'infra'], kinds: [] },
  dba: { label: 'DBA', spectra: ['database', 'api'], kinds: ['migration', 'schema'] },
  frontend: { label: 'Front-end', spectra: ['ui', 'api'], kinds: ['style', 'asset', 'i18n'] },
  qa: { label: 'QA', spectra: ['tests', 'ui'], kinds: ['test'] },
  devops: { label: 'DevOps', spectra: ['infra', 'dependencies', 'security'], kinds: ['ci', 'infra', 'config', 'lockfile'] },
};

/** `''` (aucune), id de persona, ou `lang:<langage>`. */
export type Lens = string;

export const LensContext = createContext<Lens>('');
export const useLens = () => useContext(LensContext);

export function findingInLens(lens: Lens, f: Finding, fileByPath: ReadonlyMap<string, FileChange>): boolean {
  if (!lens) return true;
  if (lens.startsWith('lang:')) return !!f.file && fileByPath.get(f.file)?.language === lens.slice(5);
  return PERSONAS[lens]?.spectra.includes(f.spectrum) ?? true;
}

/** Fichier du guide concerné par la lentille : un de ses constats l'est, ou sa nature (persona) / son langage. */
export function fileInLens(lens: Lens, file: FileChange | undefined, findings: readonly Finding[], fileByPath: ReadonlyMap<string, FileChange>): boolean {
  if (!lens) return true;
  if (lens.startsWith('lang:')) return file?.language === lens.slice(5);
  return (!!file && !!PERSONAS[lens]?.kinds.includes(file.kind)) || findings.some((f) => findingInLens(lens, f, fileByPath));
}

/** Langages présents dans la PR, triés : options de la lentille technologie. */
export const languagesOf = (files: readonly FileChange[]) => [...new Set(files.map((f) => f.language).filter((l): l is string => !!l))].sort();
