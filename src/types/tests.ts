import type { Finding } from './core.js';

export interface TestFileChange {
  file: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  /** Cas de test ajoutés / supprimés (it/test/def test_…). */
  casesAdded: string[];
  casesRemoved: string[];
  /** Fichiers source couverts (import direct ou convention de nommage). */
  covers: string[];
}

export interface UntestedChange {
  file: string;
  additions: number;
  /** Un fichier de test associé existe dans le dépôt (mais n'a pas été modifié). */
  testFile?: string;
}

export interface TestsResult {
  changedTests: TestFileChange[];
  untested: UntestedChange[];
  /** Lignes de test ajoutées / lignes de source ajoutées. */
  ratio: number;
  /** Tests désactivés ou focalisés ajoutés (.skip, .only, xit, @Disabled…). */
  disabled: { file: string; line: number; text: string }[];
  findings: Finding[];
}
