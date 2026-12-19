// Review lenses: a persona (DBA, security…) or a technology (language) restricts the points of attention and the
// guide to what concerns it. Purely presentational: the JSON report does not change.
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { FileChange, FileKind, Finding, Spectrum } from '../../src/types/index.js';
import { tr } from '../../src/i18n.js';

interface Persona {
  label: string;
  spectra: Spectrum[];
  /** File natures concerning the persona even without a finding. */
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

/** `''` (none), persona id, or `lang:<language>`. */
export type Lens = string;

export const LensContext = createContext<Lens>('');
export const useLens = () => useContext(LensContext);

export function findingInLens(lens: Lens, f: Finding, fileByPath: ReadonlyMap<string, FileChange>): boolean {
  if (!lens) return true;
  if (lens.startsWith('lang:')) return !!f.file && fileByPath.get(f.file)?.language === lens.slice(5);
  return PERSONAS[lens]?.spectra.includes(f.spectrum) ?? true;
}

/** Guide file concerned by the lens: one of its findings is, or its nature (persona) / language. */
export function fileInLens(lens: Lens, file: FileChange | undefined, findings: readonly Finding[], fileByPath: ReadonlyMap<string, FileChange>): boolean {
  if (!lens) return true;
  if (lens.startsWith('lang:')) return file?.language === lens.slice(5);
  return (!!file && !!PERSONAS[lens]?.kinds.includes(file.kind)) || findings.some((f) => findingInLens(lens, f, fileByPath));
}

/** Languages present in the PR, sorted: options of the technology lens. */
export const languagesOf = (files: readonly FileChange[]) => [...new Set(files.map((f) => f.language).filter((l): l is string => !!l))].sort();
