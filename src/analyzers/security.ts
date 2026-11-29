import type { AnalysisContext } from '../context.js';
import type { SecurityResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « security ».
export async function analyzeSecurity(_ctx: AnalysisContext): Promise<SecurityResult> {
  return { sensitiveFiles: [], findings: [] };
}
