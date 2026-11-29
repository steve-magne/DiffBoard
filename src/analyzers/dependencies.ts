import type { AnalysisContext } from '../context.js';
import type { DependenciesResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « dependencies ».
export async function analyzeDependencies(_ctx: AnalysisContext): Promise<DependenciesResult> {
  return { manifests: [], lockfiles: [], findings: [] };
}
