import { afterAll, describe, expect, it } from 'vitest';
import { analyzeArchitecture, ruleViolation, stronglyConnected } from '../src/analyzers/architecture.js';
import type { ArchitectureResult, ArchModule } from '../src/types/index.js';
import { arcDistance, channelPoints, displayableModules, moduleElements, shortLabels, visibleModules } from '../viewer/src/tabs/architecture/elements.js';
import { laneLayout, routeKey, segmentStyle } from '../viewer/src/tabs/architecture/layout.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const yaml = (...l: string[]) => l.join('\n') + '\n';
const imp = (spec: string, name = 'x') => `import { ${name} } from '${spec}';\n`;

const byId = <T extends { id: string }>(list: T[]) => Object.fromEntries(list.map((x) => [x.id, x]));
const edgeOf = (r: Awaited<ReturnType<typeof analyzeArchitecture>>, from: string, to: string) => r.edges.find((e) => e.from === from && e.to === to);

describe('analyzeArchitecture — modules', () => {
  const MAP = yaml(
    'version: 1',
    'layers:',
    '  - { id: ui, name: UI }',
    '  - { id: domain, name: Domain }',
    '  - { id: data, name: Data }',
    'modules:',
    '  - { id: web, name: Web, layer: ui, paths: ["web/**"] }',
    '  - { id: core, name: Core, layer: domain, paths: ["core/**"], critical: true, owners: ["@team/core"], description: "Business rules" }',
    '  - { id: db, name: DB, layer: data, paths: ["db/**"] }',
    '  - { id: legacy, name: Legacy, layer: domain, paths: ["legacy/**"] }',
    '  - { id: billing, name: Facturation, layer: billing, paths: ["billing/**"] }',
    '  - { id: empty, name: Vide, paths: ["nothing/**"] }',
  );
  const base = {
    '.diffboard/map.yml': MAP,
    'db/client.ts': 'export const db = 1;\n',
    'core/service.ts': imp('../db/client', 'db') + 'export const svc = () => db;\n',
    'web/page.ts': imp('../core/service', 'svc') + 'export const page = svc;\n',
    'legacy/old.ts': 'export const old = 1;\n',
  };
  const head = {
    'db/client.ts': 'export const db = 2;\n',
    'legacy/old.ts': null,
    'billing/invoice.ts': 'export const invoice = 1;\n',
    'scripts/tool.ts': 'export const tool = 1;\n',
  };

  it('computes statuses, transitive impact and counters', async () => {
    const r = await analyzeArchitecture(makeContext(base, head));
    const m = byId(r.modules);
    expect(m.db.status).toBe('modified');
    expect(m.db).toMatchObject({ additions: 1, deletions: 1, changedFiles: ['db/client.ts'], fileCount: 1, fanIn: 1, fanOut: 0 });
    expect(m.core).toMatchObject({ status: 'impacted', impactedBy: ['db'], critical: true, owners: ['@team/core'], description: 'Business rules' });
    expect(m.web).toMatchObject({ status: 'impacted', impactedBy: ['db'], fanOut: 1 });
    expect(m.legacy).toMatchObject({ status: 'deleted', fileCount: 0 });
    expect(m.billing.status).toBe('added');
    expect(m.empty).toMatchObject({ status: 'unchanged', fileCount: 0 });
    // Synthetic unmapped module, only because it contains a changed file.
    expect(m['~scripts']).toMatchObject({ unmapped: true, status: 'added', changedFiles: ['scripts/tool.ts'] });
    expect(r.modules.map((x) => x.id)).not.toContain('~.diffboard');
  });

  it('orders layers and adds referenced undeclared layers', async () => {
    const r = await analyzeArchitecture(makeContext(base, head));
    expect(r.layers).toEqual([
      { id: 'ui', name: 'UI', order: 0 },
      { id: 'domain', name: 'Domain', order: 1 },
      { id: 'data', name: 'Data', order: 2 },
      { id: 'billing', name: 'billing', order: 3 },
    ]);
  });

  it('reports unmapped files only if the project map is versioned', async () => {
    const r = await analyzeArchitecture(makeContext(base, head));
    const unmapped = r.findings.find((f) => f.id === 'architecture.unmapped');
    expect(unmapped).toMatchObject({ severity: 'info', file: 'scripts/tool.ts' });
    expect(unmapped?.detail).toContain('diffboard map --update');
    // Impact without direct change on a critical module: no “critical area” finding.
    expect(r.findings.some((f) => f.id.startsWith('architecture.critical-module'))).toBe(false);

    const auto = await analyzeArchitecture(makeContext({ 'src/a.ts': 'export const a = 1;\n' }, { 'src/a.ts': 'export const a = 2;\n', 'misc/b.ts': '' }));
    expect(auto.findings.some((f) => f.id === 'architecture.unmapped')).toBe(false);
  });

  it('produces an info for a changed critical module, with its owners', async () => {
    const r = await analyzeArchitecture(makeContext(base, { 'core/service.ts': imp('../db/client', 'db') + 'export const svc = () => db + 1;\n' }));
    const f = r.findings.find((x) => x.id === 'architecture.critical-module:core');
    expect(f).toMatchObject({ severity: 'info', title: 'Critical area changed: Core', file: 'core/service.ts' });
    expect(f?.detail).toContain('@team/core');
    expect(byId(r.modules).core.findingIds).toEqual(['architecture.critical-module:core']);
  });
});

describe('analyzeArchitecture — dependencies and rules', () => {
  const MAP = yaml(
    'version: 1',
    'layers: [{ id: ui, name: UI }, { id: domain, name: Domain }, { id: data, name: Data }]',
    'modules:',
    '  - { id: web, name: Web, layer: ui, paths: ["web/**"] }',
    '  - { id: admin, name: Admin, layer: ui, paths: ["admin/**"] }',
    '  - { id: core, name: Core, layer: domain, paths: ["core/**"] }',
    '  - { id: db, name: DB, layer: data, paths: ["db/**"] }',
    '  - { id: cache, name: Cache, layer: data, paths: ["cache/**"] }',
    '  - { id: vault, name: Coffre, layer: data, paths: ["vault/**"], critical: true }',
    'rules:',
    '  - { from: ui, to: data, reason: "The UI goes through the domain." }',
    '  - { from: web, to: cache, allow: true }',
  );
  const base = {
    '.diffboard/map.yml': MAP,
    'db/client.ts': 'export const db = 1;\n',
    'cache/store.ts': 'export const store = 1;\n',
    'vault/secret.ts': 'export const secret = 1;\n',
    'core/svc.ts': imp('../db/client', 'db'),
    'admin/a.ts': imp('../db/client', 'db'),
    'admin/b.ts': 'export const b = 1;\n',
    'web/old.ts': imp('../core/svc', 'svc'),
  };
  const head = {
    'web/page.ts': '// Page\n' + imp('../db/client', 'db') + imp('../cache/store', 'store') + imp('../vault/secret', 'secret'),
    'web/old.ts': null,
    'admin/b.ts': imp('../db/client', 'db') + 'export const b = 1;\n',
  };

  it('aggregates module edges with status, weight and examples', async () => {
    const r = await analyzeArchitecture(makeContext(base, head));
    expect(edgeOf(r, 'web', 'db')).toMatchObject({ status: 'added', weight: 1, newImports: 1, imports: [['web/page.ts', 'db/client.ts']], violation: 'The UI goes through the domain.' });
    expect(edgeOf(r, 'web', 'core')).toMatchObject({ status: 'removed', weight: 1, removedImports: 1 });
    expect(edgeOf(r, 'admin', 'db')).toMatchObject({ status: 'unchanged', weight: 2, newImports: 1 });
    expect(edgeOf(r, 'admin', 'db')?.imports?.[0]).toEqual(['admin/b.ts', 'db/client.ts']); // nouveaux d'abord
    expect(edgeOf(r, 'core', 'db')).toMatchObject({ status: 'unchanged', weight: 1 });
    expect(edgeOf(r, 'core', 'db')?.violation).toBeUndefined();
    // Explicit exception more specific than the ban between layers.
    expect(edgeOf(r, 'web', 'cache')?.violation).toBeUndefined();
  });

  it('only reports new violations, critical if the target is critical', async () => {
    const r = await analyzeArchitecture(makeContext(base, head));
    const rules = r.findings.filter((f) => f.id.startsWith('architecture.rule:'));
    expect(rules.map((f) => [f.id, f.severity])).toEqual([
      ['architecture.rule:admin->db', 'warning'],
      ['architecture.rule:web->db', 'warning'],
      ['architecture.rule:web->vault', 'critical'],
    ]);
    const web = rules.find((f) => f.id === 'architecture.rule:web->db')!;
    expect(web).toMatchObject({ title: 'New forbidden dependency: Web → DB', file: 'web/page.ts', line: 2 });
    expect(rules.find((f) => f.id === 'architecture.rule:admin->db')!.title).toMatch(/^New imports/);

    // Without a new import, the pre-existing admin → db violation is not blamed on the PR.
    const quiet = await analyzeArchitecture(makeContext(base, { 'web/old.ts': imp('../core/svc', 'svc') + '// commentaire\n' }));
    expect(quiet.findings.filter((f) => f.id.startsWith('architecture.rule:'))).toEqual([]);
    expect(edgeOf(quiet, 'admin', 'db')?.violation).toBeDefined();
  });

  it('builds the file graph: changed, impacted, context', async () => {
    const r = await analyzeArchitecture(makeContext(base, { 'core/svc.ts': imp('../db/client', 'db') + 'export const svc = 2;\n', 'web/old.ts': imp('../core/svc', 'svc') }));
    const nodes = byId(r.fileGraph.nodes);
    expect(nodes['core/svc.ts']).toMatchObject({ status: 'changed', change: 'modified', module: 'core' });
    expect(nodes['web/old.ts'].status).toBe('impacted');
    expect(nodes['db/client.ts'].status).toBe('context');
    expect(r.fileGraph.edges).toEqual([
      { from: 'core/svc.ts', to: 'db/client.ts', status: 'unchanged' },
      { from: 'web/old.ts', to: 'core/svc.ts', status: 'unchanged' },
    ]);
    expect(r.blastRadius).toEqual([{ file: 'core/svc.ts', dependents: ['web/old.ts'], total: 1, modules: ['web'], direct: 1 }]);
  });
});

describe('analyzeArchitecture — cycles, blast radius, broken imports', () => {
  const MAP = yaml(
    'version: 1',
    'layers: [{ id: app, name: App }]',
    'modules:',
    ...['a', 'b', 'c', 'd', 'lib', 'app'].map((id) => `  - { id: ${id}, name: ${id.toUpperCase()}, layer: app, paths: ["${id}/**"] }`),
  );

  it('detects introduced cycles, not pre-existing ones', async () => {
    const base = {
      '.diffboard/map.yml': MAP,
      'a/x.ts': imp('../b/y'),
      'a/z.ts': 'export const z = 1;\n',
      'b/y.ts': 'export const x = 1;\n',
      'c/p.ts': imp('../d/q'),
      'd/q.ts': imp('../c/p'),
    };
    const r = await analyzeArchitecture(makeContext(base, { 'b/y.ts': imp('../a/z', 'z') + 'export const x = z;\n' }));
    expect(r.newCycles).toEqual([['a', 'b']]);
    const f = r.findings.find((x) => x.id === 'architecture.cycle:a,b');
    expect(f).toMatchObject({ severity: 'warning', title: 'New dependency cycle: A ⇄ B', file: 'b/y.ts' });
  });

  it('measures the blast radius and reports heavily used files', async () => {
    const base: Record<string, string> = { '.diffboard/map.yml': MAP, 'lib/core.ts': 'export const x = 1;\n', 'lib/mid.ts': imp('./core') };
    for (let i = 0; i < 30; i++) base[`app/f${String(i).padStart(2, '0')}.ts`] = imp(i < 5 ? '../lib/core' : '../lib/mid');
    const r = await analyzeArchitecture(makeContext(base, { 'lib/core.ts': 'export const x = 2;\n' }));
    const [b] = r.blastRadius;
    expect(b).toMatchObject({ file: 'lib/core.ts', total: 31, direct: 6, modules: ['app', 'lib'] });
    // Closest first: sorted direct dependents, then the next level.
    expect(b.dependents.slice(0, 6)).toEqual(['app/f00.ts', 'app/f01.ts', 'app/f02.ts', 'app/f03.ts', 'app/f04.ts', 'lib/mid.ts']);
    expect(r.findings.find((f) => f.id === 'architecture.blast:lib/core.ts')).toMatchObject({ severity: 'warning', file: 'lib/core.ts' });
    expect(byId(r.modules).app).toMatchObject({ status: 'impacted', impactedBy: ['lib'] });
  });

  it('reports imports to a deleted or renamed file', async () => {
    const same = 'export const keep = "identique";\n'.repeat(4);
    const base = {
      '.diffboard/map.yml': MAP,
      'lib/gone.ts': 'export const x = 1;\n',
      'lib/old-name.ts': same,
      'lib/moved.ts': same + '// moved\n',
      'app/keep.ts': '// header\n' + imp('../lib/gone'),
      'app/r.ts': imp('../lib/old-name', 'keep'),
      'app/ok.ts': imp('../lib/moved', 'keep'),
    };
    const head = {
      'lib/gone.ts': null,
      'lib/old-name.ts': null,
      'lib/new-name.ts': same,
      'lib/moved.ts': null,
      'lib/moved/index.ts': same + '// moved\n',
    };
    const r = await analyzeArchitecture(makeContext(base, head));
    const broken = r.findings.filter((f) => f.id.startsWith('architecture.broken-import'));
    expect(broken.map((f) => [f.id, f.severity, f.file, f.line])).toEqual([
      ['architecture.broken-import:app/keep.ts->lib/gone.ts', 'critical', 'app/keep.ts', 2],
      ['architecture.broken-import:app/r.ts->lib/old-name.ts', 'critical', 'app/r.ts', 1],
    ]);
    expect(broken[1].detail).toContain('renamed to lib/new-name.ts');
  });

  it('shows an unmapped folder caught in a new cycle, without counting the others', async () => {
    const map = yaml(
      'version: 1',
      'layers: [{ id: app, name: App }, { id: app, name: Doublon }]',
      'modules:',
      '  - { id: a, name: A, layer: app, paths: ["a/**"] }',
      '  - { id: b, name: B, layer: app, paths: ["b/**"] }',
    );
    const base = {
      '.diffboard/map.yml': map,
      'a/x.ts': 'export const x = 1;\n',
      'b/y.ts': imp('../a/x'),
      'tools/t.ts': imp('../b/y'),
      'scripts/s.ts': imp('../a/x'),
    };
    // New file of “a” importing “tools”: a → ~tools → b → a, without an impacted file.
    const r = await analyzeArchitecture(makeContext(base, { 'a/new.ts': imp('../tools/t') }));
    expect(r.newCycles).toEqual([['a', 'b', '~tools']]);
    const m = byId(r.modules);
    expect(m['~tools']).toMatchObject({ unmapped: true, status: 'unchanged', findingIds: ['architecture.cycle:a,b,~tools'] });
    expect(m['~scripts']).toBeUndefined();
    // “scripts” also imports “a” but is not displayed: it does not count in the coupling.
    expect(m.a).toMatchObject({ status: 'modified', fanIn: 1, fanOut: 1 });
    expect(edgeOf(r, 'a', '~tools')?.status).toBe('added');
    expect(r.layers).toEqual([{ id: 'app', name: 'App', order: 0 }]);
  });

  it('warns when the PR relaxes the project map', async () => {
    const strict = yaml(
      'version: 1',
      'layers: [{ id: ui, name: UI }, { id: data, name: Data }]',
      'modules:',
      '  - { id: web, name: Web, layer: ui, paths: ["web/**"] }',
      '  - { id: pay, name: Payment, layer: data, paths: ["pay/**"], critical: true }',
      'rules:',
      '  - { from: ui, to: data, reason: "Go through the domain" }',
    );
    const relaxed = strict.replace(', critical: true', '').replace(/rules:[\s\S]*$/, 'rules: []\n');
    const r = await analyzeArchitecture(makeContext({ '.diffboard/map.yml': strict, 'web/a.ts': '' }, { '.diffboard/map.yml': relaxed, 'web/a.ts': imp('../pay/x') }));
    const f = r.findings.find((x) => x.id === 'architecture.map-relaxed');
    expect(f?.severity).toBe('warning');
    expect(f?.detail).toContain('Rule removed: ui → data');
    expect(f?.detail).toContain('Module no longer marked critical: Payment');
  });

  it('is deterministic', async () => {
    const base = { '.diffboard/map.yml': MAP, 'a/x.ts': imp('../b/y'), 'b/y.ts': '', 'c/p.ts': imp('../a/x') };
    const head = { 'b/y.ts': imp('../c/p'), 'd/n.ts': imp('../a/x') };
    const one = await analyzeArchitecture(makeContext(base, head));
    const two = await analyzeArchitecture(makeContext(base, head));
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));
    expect(one.newCycles).toEqual([['a', 'b', 'c']]);
  });
});

describe('incremental base graph', () => {
  const MAP = yaml(
    'version: 1',
    'layers: [{ id: ui, name: UI }, { id: data, name: Data }]',
    'modules:',
    '  - { id: web, name: Web, layer: ui, paths: ["ui/**"] }',
    '  - { id: db, name: DB, layer: data, paths: ["data/**"] }',
    'rules:',
    '  - { from: ui, to: data }',
  );
  const DB = 'export const db = 1;\nexport const pool = 2;\nexport const query = 3;\n';

  it('does not present an existing violation as new after a JS → TS rename', async () => {
    const ctx = makeContext(
      { '.diffboard/map.yml': MAP, 'data/db.js': DB, 'ui/page.ts': imp('../data/db', 'db') },
      { 'data/db.js': null, 'data/db.ts': DB },
    );
    expect([...ctx.graph.base.deps.get('ui/page.ts')!]).toEqual(['data/db.js']);
    expect([...ctx.graph.head.deps.get('ui/page.ts')!]).toEqual(['data/db.ts']);
    const r = await analyzeArchitecture(ctx);
    expect(edgeOf(r, 'web', 'db')?.status).toBe('unchanged');
    expect(edgeOf(r, 'web', 'db')?.newImports ?? 0).toBe(0);
    expect(r.findings.filter((f) => f.id.startsWith('architecture.rule:'))).toEqual([]);
  });

  it('recomputes resolution when a higher-priority target disappears', () => {
    // ui/page.ts (unchanged) imports '../data/db': db.ts in the base, db/index.ts at the head.
    const ctx = makeContext(
      { 'data/db.ts': DB, 'data/db/index.ts': DB, 'ui/page.ts': imp('../data/db', 'db') },
      { 'data/db.ts': null },
    );
    expect([...ctx.graph.base.deps.get('ui/page.ts')!]).toEqual(['data/db.ts']);
    expect([...ctx.graph.head.deps.get('ui/page.ts')!]).toEqual(['data/db/index.ts']);
  });
});

describe('primitives', () => {
  it('ruleViolation: the most specific rule wins', () => {
    const rules = [
      { from: 'ui', to: 'data', reason: 'interdit' },
      { from: 'web', to: 'db', allow: true },
      { from: '*', to: 'secrets' },
    ];
    expect(ruleViolation(rules, { id: 'web', layer: 'ui' }, { id: 'cache', layer: 'data' })).toBe('interdit');
    expect(ruleViolation(rules, { id: 'web', layer: 'ui' }, { id: 'db', layer: 'data' })).toBeUndefined();
    expect(ruleViolation(rules, { id: 'core', layer: 'domain' }, { id: 'secrets' })).toMatch(/forbidden/);
    expect(ruleViolation(rules, { id: 'core', layer: 'domain' }, { id: 'db', layer: 'data' })).toBeUndefined();
  });

  it('stronglyConnected: components of more than one node, sorted', () => {
    const adj = new Map(Object.entries({ a: ['b'], b: ['c'], c: ['a', 'd'], d: [], e: ['f'], f: ['e'], g: ['g'] }).map(([k, v]) => [k, new Set(v)]));
    expect(stronglyConnected(adj)).toEqual([['a', 'b', 'c'], ['e', 'f']]);
  });
});

describe('laneLayout (viewer)', () => {
  it('arranges modules by lane and reduces crossings', () => {
    const nodes = [
      { id: 'top-a', lane: 'ui', width: 100 },
      { id: 'top-b', lane: 'ui', width: 100 },
      { id: 'bot-a', lane: 'data', width: 100 },
      { id: 'bot-b', lane: 'data', width: 100 },
    ];
    // top-a → bot-b and top-b → bot-a: alphabetical order crosses, the heuristic uncrosses.
    const out = laneLayout(nodes, [['top-a', 'bot-b'], ['top-b', 'bot-a']], ['ui', 'data']);
    const x = (id: string) => out.positions.get(id)!.x;
    const y = (id: string) => out.positions.get(id)!.y;
    expect(y('top-a')).toBeLessThan(y('bot-a'));
    expect(Math.sign(x('top-a') - x('top-b'))).toBe(Math.sign(x('bot-b') - x('bot-a')));
    expect(out.lanes.map((l) => l.id)).toEqual(['ui', 'data']);
  });

  it('folds a lane that is too long over several rows', () => {
    const nodes = Array.from({ length: 25 }, (_, i) => ({ id: `m${i}`, lane: 'x', width: 120 }));
    const out = laneLayout(nodes, [], ['x'], { maxPerRow: 10 });
    expect(new Set([...out.positions.values()].map((p) => p.y)).size).toBe(3);
    expect(out.lanes[0].height).toBeGreaterThan(laneLayout(nodes.slice(0, 5), [], ['x']).lanes[0].height);
  });
});

describe('laneLayout — routing of long edges', () => {
  const nodes = [
    { id: 'top', lane: 'ui', width: 120 },
    { id: 'mid', lane: 'domain', width: 120 },
    { id: 'bot', lane: 'data', width: 120 },
  ];
  const lanes = ['ui', 'domain', 'data'];

  it('routes around the modules of the intermediate lane', () => {
    const out = laneLayout(nodes, [['top', 'bot'], ['top', 'mid'], ['mid', 'bot']], lanes);
    const [p] = out.routes.get(routeKey('top', 'bot'))!;
    const mid = out.positions.get('mid')!;
    expect(out.routes.get(routeKey('top', 'mid'))).toBeUndefined(); // adjacent lanes: straight line
    expect(p.y).toBe(mid.y);
    expect(Math.abs(p.x - mid.x)).toBeGreaterThan(60); // outside the module rectangle (half width 60)
    expect([...out.positions.keys()].some((k) => k.includes('\u0000'))).toBe(false); // virtual nodes not exposed
  });

  it('gives waypoints in the edge direction', () => {
    const out = laneLayout(nodes, [['bot', 'top'], ['top', 'mid']], lanes);
    const route = out.routes.get(routeKey('bot', 'top'))!;
    expect(route).toHaveLength(1);
    const more = laneLayout([...nodes, { id: 'deep', lane: 'x', width: 120 }], [['deep', 'top']], [...lanes, 'x']).routes.get(routeKey('deep', 'top'))!;
    expect(more.map((p) => p.y)).toEqual([...more.map((p) => p.y)].sort((a, b) => b - a)); // de bas en haut
  });

  it('gives up routing when there are too many long edges', () => {
    const many = Array.from({ length: 40 }, (_, i) => [{ id: `t${i}`, lane: 'ui', width: 100 }, { id: `b${i}`, lane: 'data', width: 100 }]).flat();
    const edges = many.filter((n) => n.lane === 'ui').flatMap((t) => many.filter((n) => n.lane === 'data').slice(0, 5).map((b) => [t.id, b.id] as [string, string]));
    const out = laneLayout([...many, { id: 'mid', lane: 'domain', width: 100 }], edges, lanes);
    expect(out.routes.size).toBe(0);
  });

  it('is deterministic', () => {
    const edges: [string, string][] = [['top', 'bot'], ['bot', 'top'], ['top', 'mid']];
    expect(JSON.stringify([...laneLayout(nodes, edges, lanes).positions])).toBe(JSON.stringify([...laneLayout(nodes, edges, lanes).positions]));
  });
});

describe('segmentStyle', () => {
  // Reconstruction done by Cytoscape (edge-distances: node-position): weighted midpoint + normal (−uy, ux) × distance.
  const rebuild = (s: { x: number; y: number }, t: { x: number; y: number }, w: number, d: number) => {
    const l = Math.hypot(t.x - s.x, t.y - s.y);
    const [ux, uy] = [(t.x - s.x) / l, (t.y - s.y) / l];
    return { x: s.x + (t.x - s.x) * w - uy * d, y: s.y + (t.y - s.y) * w + ux * d };
  };

  it('finds the absolute points back', () => {
    const s = { x: 10, y: 20 };
    const t = { x: 210, y: 320 };
    const pts = [{ x: 60, y: 120 }, { x: 180, y: 200 }];
    const { weights, distances } = segmentStyle(s, t, pts);
    pts.forEach((p, i) => {
      const r = rebuild(s, t, weights[i], distances[i]);
      expect(r.x).toBeCloseTo(p.x, 1);
      expect(r.y).toBeCloseTo(p.y, 1);
    });
    expect(segmentStyle({ x: 0, y: 0 }, { x: 100, y: 0 }, [{ x: 50, y: 20 }])).toEqual({ weights: [0.5], distances: [20] });
  });
});

describe('graph elements (viewer)', () => {
  const mod = (id: string, layer: string, status: ArchModule['status'], fileCount = 3): ArchModule => ({
    id, name: id.toUpperCase(), layer, paths: [`${id}/**`], owners: [], critical: false, fileCount, status,
    additions: 0, deletions: 0, changedFiles: [], impactedBy: [], fanIn: 0, fanOut: 0,
  });
  const arch: ArchitectureResult = {
    layers: [{ id: 'ui', name: 'UI', order: 0 }, { id: 'domain', name: 'Domain', order: 1 }, { id: 'data', name: 'Data', order: 2 }],
    modules: [mod('web', 'ui', 'modified'), mod('core', 'domain', 'unchanged'), mod('db', 'data', 'impacted'), mod('far', 'data', 'unchanged'), mod('ghost', 'data', 'unchanged', 0)],
    edges: [
      { from: 'web', to: 'core', weight: 2, status: 'unchanged' },
      { from: 'web', to: 'db', weight: 1, status: 'added', violation: 'Interdit' },
      { from: 'core', to: 'far', weight: 1, status: 'unchanged' },
    ],
    fileGraph: { nodes: [], edges: [] },
    blastRadius: [],
    newCycles: [],
    findings: [],
  };

  it('hides empty modules and filters on impact', () => {
    expect(displayableModules(arch).map((m) => m.id)).toEqual(['web', 'core', 'db', 'far']);
    // Touched modules (web, db) + direct neighbors (core); “far” is only a neighbor of an unchanged module.
    expect([...visibleModules(arch, true)].sort()).toEqual(['core', 'db', 'web']);
    expect(visibleModules(arch, false).size).toBe(4);
  });

  it('routes the edge skipping a lane and marks the violation', () => {
    const { elements, height } = moduleElements(arch, visibleModules(arch, false));
    const edge = elements.find((e) => e.data.source === 'm:web' && e.data.target === 'm:db')!;
    expect(edge.classes).toContain('violation');
    expect(edge.classes).toContain('routed');
    expect(edge.data.sw).toHaveLength(2); // one vertical channel (two points) in the “Domain” lane
    expect(height).toBeGreaterThan(0);
    expect(elements.filter((e) => String(e.data.id).startsWith('lane-label:')).map((e) => e.data.label)).toEqual(['UI', 'Domain', 'Data']);
  });

  it('draws arcs of a same row above intermediate modules', () => {
    const [src, tgt] = [{ x: 0, y: 0 }, { x: 300, y: 0 }];
    expect(arcDistance(src, tgt, [])).toBe(34);
    // Centered 120 px module: its edges are at t = 0.3 and 0.7 → 2·0.3·0.7·d ≥ 33.
    expect(arcDistance(src, tgt, [{ x: 150, half: 60 }])).toBe(79);
    expect(arcDistance(tgt, src, [{ x: 150, half: 60 }])).toBe(79);
    expect(arcDistance(src, tgt, [{ x: 400, half: 60 }])).toBe(34); // hors de l'arc
    expect(arcDistance(src, tgt, [{ x: 20, half: 60 }])).toBe(120); // capped
  });

  it('turns waypoints into oriented vertical channels', () => {
    expect(channelPoints([{ x: 10, y: 100 }], true)).toEqual([{ x: 10, y: 80 }, { x: 10, y: 120 }]);
    expect(channelPoints([{ x: 10, y: 100 }], false)).toEqual([{ x: 10, y: 120 }, { x: 10, y: 80 }]);
  });

  it('shortens file paths unambiguously', () => {
    const labels = shortLabels(['app/checkout/page.tsx', 'app/cart/page.tsx', 'lib/db.ts', 'src/db.ts']);
    expect([...labels.values()]).toEqual(['checkout/page.tsx', 'cart/page.tsx', 'lib/db.ts', 'src/db.ts']);
  });
});
