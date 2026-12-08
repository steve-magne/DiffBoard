import { describe, expect, it } from 'vitest';
import { viewerRoutes } from '../scripts/viewer-routes.mjs';

describe('maquettes du viewer à capturer', () => {
  it('une planche par fichier touché, sur le jeu de données qui la remplit', () => {
    // Fichiers de la PR #22 (planche Architecture cloud).
    const files = ['src/analyzers/cloud.ts', 'src/analyzers/infra.ts', 'src/render/markdown.ts', 'src/summary.ts', 'src/types/infra.ts', 'viewer/src/app.tsx', 'viewer/src/tabs/Cloud.tsx', 'viewer/src/tabs/Cloud.css', 'README.md', 'test/cloud.test.ts'];
    expect(viewerRoutes(files)).toEqual(['/viewer/?section=overview', '/viewer/aws/?section=infra', '/viewer/aws/?section=cloud']);
  });

  it('rien à capturer hors viewer et analyseurs', () => {
    expect(viewerRoutes(['README.md', 'bench/baseline.json', '.github/workflows/ci.yml'])).toEqual([]);
  });
});
