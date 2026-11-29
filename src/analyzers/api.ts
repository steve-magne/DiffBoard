import type { AnalysisContext } from '../context.js';
import type { ApiResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « api ».
export async function analyzeApi(_ctx: AnalysisContext): Promise<ApiResult> {
  return { specs: [], endpoints: [], publicApi: [], findings: [] };
}
