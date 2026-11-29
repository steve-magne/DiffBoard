import type { AnalysisContext } from '../context.js';
import type { DatabaseResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « database ».
export async function analyzeDatabase(_ctx: AnalysisContext): Promise<DatabaseResult> {
  return { engines: [], migrations: [], tables: [], usages: [], findings: [] };
}
