import type { AnalysisContext } from '../context.js';
import type { TestsResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « tests ».
export async function analyzeTests(_ctx: AnalysisContext): Promise<TestsResult> {
  return { changedTests: [], untested: [], ratio: 0, disabled: [], findings: [] };
}
