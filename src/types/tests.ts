import type { Finding } from './core.js';

export interface TestFileChange {
  file: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  /** Added / removed test cases (it/test/def test_…). */
  casesAdded: string[];
  casesRemoved: string[];
  /** Covered source files (direct import or naming convention). */
  covers: string[];
  /** Number of test cases in the final version of the file (base if deleted). */
  cases?: number;
  /** Modules replaced by a mock (vi.mock / jest.mock): imported but not really exercised. */
  mocked?: string[];
}

export interface UntestedChange {
  file: string;
  additions: number;
  /** A matching test file exists in the repository (but was not changed). */
  testFile?: string;
  /** The file belongs to a critical area of the project map. */
  critical?: boolean;
}

/** Disabled (`skip`), focused (`only`: only this test runs) or to-be-written (`todo`) test. */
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
  /** Added test lines / added source lines. */
  ratio: number;
  /** Disabled or focused tests added (.skip, .only, xit, @Disabled…). */
  disabled: DisabledTest[];
  findings: Finding[];
  /** Numerator and denominator of `ratio`. */
  testAdditions?: number;
  sourceAdditions?: number;
  /** Changed (regenerated) snapshot files. */
  snapshots?: string[];
}
