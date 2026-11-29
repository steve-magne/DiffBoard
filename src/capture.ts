import type { UiCaptureConfig } from './map/project.js';

export interface CaptureOptions {
  /** URL de l'application démarrée, ex. http://localhost:3000 */
  baseUrl: string;
  /** Routes à capturer (segments dynamiques déjà substitués). */
  routes: string[];
  outDir: string;
  config: UiCaptureConfig;
}

export interface CaptureManifestEntry {
  route: string;
  viewport: string;
  file: string; // relatif à outDir
  width: number;
  height: number;
  error?: string;
}

export interface CaptureManifest {
  baseUrl: string;
  entries: CaptureManifestEntry[];
}

// TODO(workflow): captures Playwright (dépendance optionnelle), écrit outDir/manifest.json.
export async function capture(_opts: CaptureOptions): Promise<CaptureManifest> {
  throw new Error('capture non implémentée');
}
