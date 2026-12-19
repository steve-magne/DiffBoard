import { describe, expect, it } from 'vitest';
import { viewerRoutes } from '../scripts/viewer-routes.mjs';

describe('viewer mockups to capture', () => {
  it('one sheet per touched file, on the dataset that fills it', () => {
    // Files of PR #22 (Cloud architecture sheet).
    const files = ['src/analyzers/cloud.ts', 'src/analyzers/infra.ts', 'src/render/markdown.ts', 'src/summary.ts', 'src/types/infra.ts', 'viewer/src/app.tsx', 'viewer/src/tabs/Cloud.tsx', 'viewer/src/tabs/Cloud.css', 'README.md', 'test/cloud.test.ts'];
    expect(viewerRoutes(files)).toEqual(['/viewer/?section=overview', '/viewer/aws/?section=infra', '/viewer/aws/?section=cloud']);
  });

  it('nothing to capture outside the viewer and the analyzers', () => {
    expect(viewerRoutes(['README.md', 'bench/baseline.json', '.github/workflows/ci.yml'])).toEqual([]);
  });
});
