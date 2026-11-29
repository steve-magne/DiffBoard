import type { AnalysisContext } from '../context.js';
import type { ArchitectureResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « architecture ».
export async function analyzeArchitecture(_ctx: AnalysisContext): Promise<ArchitectureResult> {
  return { layers: [], modules: [], edges: [], fileGraph: { nodes: [], edges: [] }, blastRadius: [], newCycles: [], findings: [] };
}
