import type { AnalysisContext } from '../context.js';
import type { InfraResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « infra ».
export async function analyzeInfra(_ctx: AnalysisContext): Promise<InfraResult> {
  return { items: [], envVars: [], findings: [] };
}
