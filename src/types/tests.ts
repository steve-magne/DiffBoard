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
  /** Nombre de cas de test dans la version finale du fichier (base si supprimé). */
  cases?: number;
  /** Modules remplacés par un mock (vi.mock / jest.mock) : importés mais pas réellement exercés. */
  mocked?: string[];
}

export interface UntestedChange {
  file: string;
  additions: number;
  /** Un fichier de test associé existe dans le dépôt (mais n'a pas été modifié). */
  testFile?: string;
  /** Le fichier appartient à une zone critique de la cartographie. */
  critical?: boolean;
}

/** Test désactivé (`skip`), focalisé (`only` : seul ce test s'exécute) ou à écrire (`todo`). */
export type DisabledKind = 'skip' | 'only' | 'todo';

export interface DisabledTest {
  file: string;
  line: number;
  text: string;
  kind?: DisabledKind;
}

export interface TestsResult {
  changedTests: TestFileChange[];
  untested: UntestedChange[];
  /** Lignes de test ajoutées / lignes de source ajoutées. */
  ratio: number;
  /** Tests désactivés ou focalisés ajoutés (.skip, .only, xit, @Disabled…). */
  disabled: DisabledTest[];
  findings: Finding[];
  /** Numérateur et dénominateur de `ratio`. */
  testAdditions?: number;
  sourceAdditions?: number;
  /** Fichiers de snapshots modifiés (régénérés). */
  snapshots?: string[];
}
