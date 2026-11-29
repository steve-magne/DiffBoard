import type { AnalysisContext } from '../context.js';
import type { UiCaptureConfig } from '../map/project.js';
import type { UiResult } from '../types/index.js';

// TODO(workflow): implémentation du spectre « ui ».
export async function analyzeUi(_ctx: AnalysisContext): Promise<UiResult> {
  return { frameworks: [], routes: [], components: [], styles: [], screenshots: [], findings: [] };
}

/** Routes concrètes à capturer pour une PR : routes impactées, segments dynamiques substitués. */
export function routesToCapture(_ui: UiResult, _config: UiCaptureConfig): string[] {
  return [];
}
