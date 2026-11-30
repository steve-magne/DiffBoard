import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, it } from 'vitest';
import { analyzeUi, concreteRoute, cssBlocks, cssTokens, propsOf, routesToCapture } from '../src/analyzers/ui.js';
import { capture, freezeCss, routeSlug, type CaptureManifest } from '../src/capture.js';
import { DEFAULT_CONFIG, type UiCaptureConfig } from '../src/map/project.js';
import type { UiResult, UiRoute } from '../src/types/index.js';
import { compareImages, findRegions } from '../src/visual.js';
import { fmtMismatch, isColor, routeMatches, routeTree, thumbAspect, thumbOffset, zoomFor } from '../viewer/src/tabs/ui/model.js';
import { cleanup, makeContext, makeRepo, type Files } from './helpers.js';

const dirs: string[] = [];
afterAll(() => {
  cleanup();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'diffboard-ui-'));
  dirs.push(d);
  return d;
};

const lines = (...l: string[]) => l.join('\n') + '\n';
const pkg = (deps: Record<string, string>) => JSON.stringify({ name: 'app', dependencies: deps });
const routeMap = (r: UiResult) => Object.fromEntries(r.routes.map((x) => [x.route, x]));
const statuses = (r: UiResult) => Object.fromEntries(r.routes.map((x) => [x.route, x.status]));

// ───────────────────────────── Next.js App Router ─────────────────────────────

describe('analyzeUi — Next.js App Router', () => {
  const base: Files = {
    'package.json': pkg({ next: '15.0.0', react: '19.0.0' }),
    'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['./*'] } } }),
    'app/layout.tsx': lines("import '@/styles/globals.css';", 'export default function RootLayout({ children }) { return <html><body>{children}</body></html>; }'),
    'app/page.tsx': lines("import { ProductCard } from '@/components/ProductCard';", 'export default function Home() { return <ProductCard product={{}} compact />; }'),
    'app/(shop)/products/[id]/page.tsx': lines("import { PriceTag } from '@/components/PriceTag';", 'export default function Product() { return <PriceTag cents={1} />; }'),
    'app/@modal/login/page.tsx': 'export default function Login() { return null; }\n',
    'app/blog/[...slug]/page.tsx': 'export default function Post() { return null; }\n',
    'app/dashboard/layout.tsx': 'export default function DashLayout({ children }) { return <section>{children}</section>; }\n',
    'app/dashboard/page.tsx': 'export default function Dash() { return null; }\n',
    'app/dashboard/stats/page.tsx': 'export default function Stats() { return null; }\n',
    'app/old/page.tsx': 'export default function Old() { return null; }\n',
    'app/api/orders/route.ts': 'export async function GET() { return Response.json([]); }\n',
    'app/_private/page.tsx': 'export default function Hidden() { return null; }\n',
    'components/PriceTag.tsx': lines('export function PriceTag({ cents }: { cents: number }) {', '  return <span>{cents}</span>;', '}'),
    'components/ProductCard.tsx': lines(
      "import { PriceTag } from './PriceTag';",
      'interface ProductCardProps { product: { price: number }; compact?: boolean }',
      'export function ProductCard({ product, compact }: ProductCardProps) {',
      '  return <article className={compact ? "c" : ""}><PriceTag cents={product.price} /></article>;',
      '}',
    ),
    'styles/globals.css': lines(':root {', '  --color-primary: #2563eb;', '  --radius: 8px;', '}', '.btn { color: var(--color-primary); }'),
  };
  const head: Files = {
    'components/PriceTag.tsx': lines('export function PriceTag({ cents, discount }: { cents: number; discount?: number }) {', '  return <span>{cents - (discount ?? 0)}</span>;', '}'),
    'components/ProductCard.tsx': lines(
      "import { PriceTag } from './PriceTag';",
      'interface ProductCardProps { product: { price: number } }',
      'export function ProductCard({ product }: ProductCardProps) {',
      '  return <article><PriceTag cents={product.price} /></article>;',
      '}',
    ),
    'styles/globals.css': lines(':root {', '  --color-primary: #7c3aed;', '  --radius: 8px;', '  --gap: 4px;', '}', '.btn { color: var(--color-primary); }'),
    'app/old/page.tsx': null,
    'app/new/page.tsx': 'export default function New() { return null; }\n',
  };

  it('détecte les routes, leurs statuts et ce qui les impacte', async () => {
    const ui = await analyzeUi(makeContext(base, head));
    expect(ui.frameworks).toEqual(['Next.js', 'React']);
    // Groupes « (shop) » et slots « @modal » retirés, segments dynamiques conservés, API et dossiers privés ignorés.
    expect(statuses(ui)).toEqual({
      '/': 'impacted',
      '/blog/[...slug]': 'impacted',
      '/dashboard': 'impacted',
      '/dashboard/stats': 'impacted',
      '/login': 'impacted',
      '/new': 'added',
      '/old': 'deleted',
      '/products/[id]': 'impacted',
    });
    const r = routeMap(ui);
    expect(r['/'].via).toEqual(['components/ProductCard.tsx', 'components/PriceTag.tsx', 'styles/globals.css']);
    expect(r['/products/[id]'].file).toBe('app/(shop)/products/[id]/page.tsx');
    // La feuille globale est importée par le layout racine : toutes les pages sont concernées.
    expect(r['/blog/[...slug]'].via).toEqual(['styles/globals.css']);
    expect(r['/old'].via).toEqual([]);
  });

  it('décrit les composants et les props ajoutées / retirées', async () => {
    const ui = await analyzeUi(makeContext(base, head));
    expect(ui.components.map((c) => [c.name, c.status, c.propsAdded, c.propsRemoved, c.usedBy])).toEqual([
      ['PriceTag', 'modified', ['discount'], [], ['/', '/products/[id]']],
      ['ProductCard', 'modified', [], ['compact'], ['/']],
    ]);
  });

  it('extrait les variables CSS modifiées et produit des constats utiles', async () => {
    const ui = await analyzeUi(makeContext(base, head));
    expect(ui.styles).toHaveLength(1);
    expect(ui.styles[0].selectors).toEqual([':root']);
    expect(ui.styles[0].tokens).toEqual([
      { name: '--color-primary', scope: ':root', before: '#2563eb', after: '#7c3aed' },
      { name: '--gap', scope: ':root', before: undefined, after: '4px' },
    ]);
    const ids = ui.findings.map((f) => `${f.severity} ${f.id}`).sort();
    expect(ids).toEqual([
      'info ui.many-routes',
      'warning ui.global-token:styles/globals.css',
      'warning ui.props-removed:components/ProductCard.tsx#ProductCard',
      'warning ui.route-deleted:/old',
    ]);
    const token = ui.findings.find((f) => f.id === 'ui.global-token:styles/globals.css')!;
    expect(token.title).toBe('Variable CSS globale modifiée : --color-primary');
    expect(token.detail).toContain('--color-primary : #2563eb → #7c3aed');
    expect(token.line).toBe(2);
  });

  it('un layout modifié impacte uniquement les routes de son dossier', async () => {
    const ui = await analyzeUi(
      makeContext(base, { 'app/dashboard/layout.tsx': 'export default function DashLayout({ children }) { return <main>{children}</main>; }\n' }),
    );
    expect(statuses(ui)).toEqual({ '/dashboard': 'impacted', '/dashboard/stats': 'impacted' });
    expect(routeMap(ui)['/dashboard'].via).toEqual(['app/dashboard/layout.tsx']);
    expect(ui.components).toEqual([]); // un layout n'est pas listé comme composant
  });

  it('est déterministe', async () => {
    const a = await analyzeUi(makeContext(base, head));
    const b = await analyzeUi(makeContext(base, head));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

// ───────────────────────────── Autres conventions ─────────────────────────────

describe('analyzeUi — conventions de routage', () => {
  it('Next.js Pages Router : _app enveloppe les pages, api/ et _document ignorés', async () => {
    const files: Files = {
      'package.json': pkg({ next: '14.0.0' }),
      'src/pages/_app.tsx': 'export default function App({ Component }) { return <Component />; }\n',
      'src/pages/_document.tsx': 'export default function Doc() { return null; }\n',
      'src/pages/_error.tsx': 'export default function Err() { return null; }\n',
      'src/pages/index.tsx': 'export default function Home() { return null; }\n',
      'src/pages/blog/[slug].tsx': 'export default function Post() { return null; }\n',
      'src/pages/api/hello.ts': 'export default function handler() {}\n',
    };
    const ui = await analyzeUi(makeContext(files, { 'src/pages/_app.tsx': 'export default function App({ Component }) { return <main><Component /></main>; }\n' }));
    expect(statuses(ui)).toEqual({ '/': 'impacted', '/blog/[slug]': 'impacted' });
  });

  it('SvelteKit : +page.svelte, groupes et matchers de paramètres', async () => {
    const files: Files = {
      'package.json': pkg({ '@sveltejs/kit': '2.0.0', svelte: '5.0.0' }),
      'src/routes/+page.svelte': '<h1>Accueil</h1>\n',
      'src/routes/(app)/settings/+page.svelte': '<script>\n  import Button from "../../../lib/Button.svelte";\n</script>\n<Button label="ok" />\n',
      'src/routes/blog/[slug=int]/+page.svelte': '<p>post</p>\n',
      'src/lib/Button.svelte': '<script>\n  export let label;\n</script>\n<button>{label}</button>\n',
    };
    const ui = await analyzeUi(
      makeContext(files, {
        'src/lib/Button.svelte': '<script>\n  export let text;\n  export let kind = "primary";\n</script>\n<button class={kind}>{text}</button>\n',
        'src/routes/about/+page.svelte': '<h1>À propos</h1>\n',
      }),
    );
    expect(ui.frameworks).toContain('SvelteKit');
    expect(statuses(ui)).toEqual({ '/about': 'added', '/settings': 'impacted' });
    expect(ui.components.map((c) => [c.name, c.propsAdded, c.propsRemoved, c.usedBy])).toEqual([['Button', ['kind', 'text'], ['label'], ['/settings']]]);
    // Sans import ailleurs que dans la page, les props retirées restent un avertissement (la page l'utilise).
    expect(ui.findings.map((f) => f.id)).toContain('ui.props-removed:src/lib/Button.svelte#Button');
  });

  it('Nuxt : pages/*.vue (Nuxt 2 et 3) et defineProps', async () => {
    const files: Files = {
      'package.json': pkg({ nuxt: '3.0.0', vue: '3.0.0' }),
      'pages/index.vue': '<template><div /></template>\n',
      'pages/users/_id.vue': '<template><div /></template>\n',
      'pages/users/[id]/edit.vue': '<template><div /></template>\n',
      'components/UserCard.vue': lines('<script setup lang="ts">', 'defineProps<{ name: string; age?: number }>()', '</script>', '<template><div /></template>'),
    };
    const ui = await analyzeUi(
      makeContext(files, {
        'pages/users/[id]/edit.vue': '<template><form /></template>\n',
        'components/UserCard.vue': lines('<script setup lang="ts">', 'defineProps<{ name: string; avatar: string }>()', '</script>', '<template><div /></template>'),
      }),
    );
    expect(statuses(ui)).toEqual({ '/users/[id]/edit': 'modified' });
    expect(ui.routes[0].file).toBe('pages/users/[id]/edit.vue');
    expect(ui.components.map((c) => [c.name, c.propsAdded, c.propsRemoved])).toEqual([['UserCard', ['avatar'], ['age']]]);
  });

  it('Astro : src/pages, fichiers « _ » ignorés', async () => {
    const files: Files = {
      'package.json': pkg({ astro: '4.0.0' }),
      'src/pages/index.astro': '---\n---\n<h1>Hi</h1>\n',
      'src/pages/blog/[slug].astro': '---\n---\n<h1>Post</h1>\n',
      'src/pages/_draft.astro': '---\n---\n',
    };
    const ui = await analyzeUi(makeContext(files, { 'src/pages/blog/[slug].astro': '---\n---\n<h1>Article</h1>\n', 'src/pages/_draft.astro': '---\n---\n<p />\n' }));
    expect(statuses(ui)).toEqual({ '/blog/[slug]': 'modified' });
  });

  it('Remix : routes « plates » et routes imbriquées', async () => {
    const files: Files = {
      'package.json': pkg({ '@remix-run/react': '2.0.0', react: '18.0.0' }),
      'app/root.tsx': 'export default function Root() { return null; }\n',
      'app/routes/_index.tsx': 'export default function Index() { return null; }\n',
      'app/routes/posts.tsx': 'export default function Posts() { return null; }\n',
      'app/routes/posts.$id.tsx': 'export default function Post() { return null; }\n',
      'app/routes/_auth.login.tsx': 'export default function Login() { return null; }\n',
    };
    const ui = await analyzeUi(makeContext(files, { 'app/routes/posts.tsx': 'export default function Posts() { return <main />; }\n' }));
    // posts.tsx est la page /posts et le layout de /posts/:id.
    expect(statuses(ui)).toEqual({ '/posts': 'modified', '/posts/:id': 'impacted' });
  });

  it('React Router : routes déclarées dans le code (JSX et objets)', async () => {
    const files: Files = {
      'package.json': pkg({ react: '18.0.0', 'react-router-dom': '6.0.0' }),
      'src/App.tsx': lines(
        "import { Routes, Route } from 'react-router-dom';",
        "import Settings from './pages/Settings';",
        "import { UserPage } from './pages/UserPage';",
        'export const routes = [{ path: "/users/:id", element: <UserPage /> }];',
        'export function App() { return <Routes><Route path="/settings" element={<Settings />} /><Route path="*" element={<p />} /></Routes>; }',
      ),
      'src/pages/Settings.tsx': 'export default function Settings() { return <p>a</p>; }\n',
      'src/pages/UserPage.tsx': "import { Avatar } from '../ui/Avatar';\nexport function UserPage() { return <Avatar />; }\n",
      'src/ui/Avatar.tsx': 'export function Avatar() { return <img />; }\n',
    };
    const ui = await analyzeUi(
      makeContext(files, { 'src/pages/Settings.tsx': 'export default function Settings() { return <p>b</p>; }\n', 'src/ui/Avatar.tsx': 'export function Avatar() { return <img alt="" />; }\n' }),
    );
    expect(ui.frameworks).toEqual(['React', 'React Router']);
    expect(ui.routes.map((r) => [r.route, r.status, r.file])).toEqual([
      ['/settings', 'modified', 'src/pages/Settings.tsx'],
      ['/users/:id', 'impacted', 'src/pages/UserPage.tsx'],
    ]);
  });

  it('site statique : pages HTML et feuilles de style référencées', async () => {
    const files: Files = {
      'index.html': '<link rel="stylesheet" href="css/site.css"><h1>Accueil</h1>\n',
      'about/index.html': '<link rel="stylesheet" href="/css/site.css"><h1>À propos</h1>\n',
      'contact.html': '<h1>Contact</h1>\n',
      'css/site.css': 'h1 { color: red; }\n',
      'docs/guide.html': '<p>doc</p>\n',
    };
    const ui = await analyzeUi(makeContext(files, { 'css/site.css': 'h1 { color: blue; }\n' }));
    expect(statuses(ui)).toEqual({ '/': 'impacted', '/about': 'impacted' });
    expect(ui.styles[0]).toMatchObject({ file: 'css/site.css', selectors: ['h1'], usedBy: ['/', '/about'] });
  });

  it('monorepo : une route par application, même quand deux apps servent la même URL', async () => {
    const page = (name: string, button = false) =>
      (button ? "import { Button } from '../../../packages/ui/Button';\n" : '') + `export default function ${name}() { return ${button ? '<Button />' : 'null'}; }\n`;
    const files: Files = {
      'apps/web/package.json': pkg({ next: '15.0.0', react: '19.0.0' }),
      'apps/admin/package.json': pkg({ next: '15.0.0', react: '19.0.0' }),
      'apps/web/app/page.tsx': page('Home'),
      'apps/web/app/settings/page.tsx': page('Settings'),
      'apps/admin/app/page.tsx': page('AdminHome', true),
      'apps/admin/app/settings/page.tsx': page('AdminSettings'),
      'packages/ui/Button.tsx': 'export function Button() { return <button />; }\n',
    };
    const ui = await analyzeUi(
      makeContext(files, {
        'apps/admin/app/settings/page.tsx': null,
        'apps/web/app/page.tsx': 'export default function Home() { return <main />; }\n',
        'packages/ui/Button.tsx': 'export function Button() { return <button type="button" />; }\n',
      }),
    );
    expect(ui.routes.map((r) => [r.app, r.route, r.status, r.file])).toEqual([
      ['apps/admin', '/', 'impacted', 'apps/admin/app/page.tsx'],
      ['apps/admin', '/settings', 'deleted', 'apps/admin/app/settings/page.tsx'],
      ['apps/web', '/', 'modified', 'apps/web/app/page.tsx'],
    ]);
    expect(ui.components.map((c) => [c.name, c.usedBy])).toEqual([['Button', ['apps/admin:/']]]);
    expect(ui.findings.map((f) => f.id)).toContain('ui.route-deleted:apps/admin:/settings');
    // Hors monorepo, aucune route ne porte d'application.
    const single = await analyzeUi(makeContext({ 'package.json': pkg({ next: '15.0.0' }), 'app/page.tsx': page('Home') }, { 'app/page.tsx': page('Home2') }));
    expect(single.routes.map((r) => 'app' in r)).toEqual([false]);
  });

  it('tri par unités de code, indépendant de la locale (majuscules avant minuscules)', async () => {
    const files: Files = {
      'styles/app.css': 'a { color: red; }\n',
      'styles/Button.css': 'b { color: red; }\n',
      'components/badge.tsx': 'export function Badge() { return null; }\n',
      'components/Card.tsx': 'export function Card() { return null; }\n',
    };
    const ui = await analyzeUi(
      makeContext(files, Object.fromEntries(Object.entries(files).map(([p, c]) => [p, String(c).replace('null', '<i />').replace('red', 'blue')]))),
    );
    expect(ui.styles.map((x) => x.file)).toEqual(['styles/Button.css', 'styles/app.css']);
    expect(ui.components.map((c) => c.file)).toEqual(['components/Card.tsx', 'components/badge.tsx']);
  });

  it('ignore proprement les contenus invalides', async () => {
    const files: Files = {
      'package.json': '{ invalide',
      'app/page.tsx': 'export default function Home( { return <div>; \n',
      'components/Broken.tsx': 'export const Broken = ({ a, b: { c } = ',
      'styles/x.scss': '.a { .b { color: red; \n',
    };
    const ui = await analyzeUi(makeContext(files, { 'components/Broken.tsx': 'export const Broken = (({ ', 'styles/x.scss': '.a { .b { color: blue; } $x: 1px; \n' }));
    expect(ui.components.map((c) => c.name)).toEqual(['Broken']);
    expect(ui.styles[0].file).toBe('styles/x.scss');
  });
});

// ───────────────────────────── Parsers ─────────────────────────────

describe('propsOf', () => {
  it.each([
    ['déstructuration typée', 'export function A({ a, b = 1, ...rest }: { a: string; b?: number }) {}', ['a', 'b']],
    ['interface XxxProps', 'interface AProps { x: string; "data-id"?: string; onClick(): void }\nexport const A = (props: AProps) => null;', ['data-id', 'onClick', 'x']],
    ['React.FC<Props>', 'type Props = { size: number };\nexport const A: React.FC<Props> = ({ size }) => null;', ['size']],
    ['forwardRef', 'type P = { label: string };\nexport const A = forwardRef<HTMLButtonElement, P>(function A(props, ref) { return null; });', ['label']],
    ['memo(...)', 'export const A = memo(({ title, subtitle }: Props) => null);', ['subtitle', 'title']],
  ])('%s', (_label, src, expected) => {
    expect(propsOf('A.tsx', src, 'A')).toEqual(expected);
  });

  it('Vue (options) et Svelte 5 ($props)', () => {
    expect(propsOf('A.vue', "<script>export default { props: ['a', 'b'] }</script>", 'A')).toEqual(['a', 'b']);
    expect(propsOf('A.vue', '<script setup>defineProps({ msg: String, count: { type: Number } })</script>', 'A')).toEqual(['count', 'msg']);
    expect(propsOf('A.svelte', '<script>\n  let { x, y = 2 } = $props();\n</script>', 'A')).toEqual(['x', 'y']);
  });

  it('props inconnues → undefined (pas de faux positif)', () => {
    expect(propsOf('A.tsx', 'export const A = withStyles(Base);', 'A')).toBeUndefined();
  });
});

describe('CSS / SCSS', () => {
  it('résout l’imbrication SCSS et les lignes des blocs', () => {
    const src = lines('.card {', '  color: red;', '  &:hover { color: blue; }', '  .title {', '    font-weight: 600;', '  }', '}', '@media (max-width: 600px) {', '  .card { padding: 0; }', '}');
    const blocks = cssBlocks(src, 'scss').map((b) => [b.full, b.start, b.end]);
    expect(blocks).toEqual([
      ['.card', 1, 7],
      ['.card:hover', 3, 3],
      ['.card .title', 4, 6],
      ['@media (max-width: 600px)', 8, 10],
      ['@media (max-width: 600px) .card', 9, 9],
    ]);
  });

  it('variables CSS par portée et variables SCSS', () => {
    const src = lines('$space: 4px;', ':root { --a: 1px; --b: red }', '[data-theme=dark] { --b: blue; }', '/* --c: 2px; */');
    const tokens = [...cssTokens(src, 'scss').values()].map((t) => [t.name, t.scope, t.value]);
    expect(tokens).toEqual([
      ['--a', ':root', '1px'],
      ['--b', ':root', 'red'],
      ['--b', '[data-theme=dark]', 'blue'],
      ['$space', '', '4px'],
    ]);
  });

  it('variable CSS retirée : un nom plus long (--x-dark) n’est pas une utilisation de --x', async () => {
    const root = (...decls: string[]) => lines(':root {', ...decls, '}');
    const base: Files = {
      'styles/globals.css': root('  --color-primary: #2563eb;', '  --color-primary-dark: #1e40af;'),
      'components/Button.module.css': '.btn { color: var(--color-primary-dark); }\n',
    };
    const head: Files = { 'styles/globals.css': root('  --color-primary-dark: #1e40af;') };
    const detail = async (extra: Files) => (await analyzeUi(makeContext({ ...base, ...extra }, head))).findings.find((f) => f.id === 'ui.global-token:styles/globals.css')?.detail;
    expect(await detail({})).toContain('--color-primary : #2563eb → supprimée');
    expect(await detail({})).not.toContain('encore utilisée');
    expect(await detail({ 'components/Card.module.css': '.card { border-color: var( --color-primary, red); }\n' })).toContain('--color-primary est encore utilisée dans 1 fichier.');
  });

  it('sélecteurs touchés (base et head) dans une PR', async () => {
    const ui = await analyzeUi(
      makeContext(
        { 'src/app.scss': lines('$gap: 4px;', '.nav {', '  display: flex;', '  a { color: red; }', '}', '.old { margin: 0; }') },
        { 'src/app.scss': lines('$gap: 8px;', '.nav {', '  display: flex;', '  a { color: blue; }', '}') },
      ),
    );
    expect(ui.styles[0].selectors).toEqual(['.nav a', '.old']);
    expect(ui.styles[0].tokens).toEqual([{ name: '$gap', scope: '', before: '4px', after: '8px' }]);
    // Variable SCSS de premier niveau = globale.
    expect(ui.findings.map((f) => f.id)).toEqual(['ui.global-token:src/app.scss']);
  });
});

// ───────────────────────────── Routes à capturer ─────────────────────────────

describe('routesToCapture', () => {
  const r = (route: string, status: UiRoute['status'], via = 0): UiRoute => ({ route, file: 'x', status, via: Array.from({ length: via }, (_, i) => `f${i}`) });
  const ui: UiResult = {
    frameworks: [],
    routes: [r('/a', 'impacted', 1), r('/b/[id]', 'modified'), r('/c', 'deleted'), r('/d/:slug', 'impacted', 3), r('/', 'added'), r('/b/[id]', 'modified')],
    components: [],
    styles: [],
    screenshots: [],
    findings: [],
  };
  const config: UiCaptureConfig = { ...DEFAULT_CONFIG.ui, params: { slug: 'demo' } };

  it('modifiées d’abord, puis impactées par nombre de causes ; paramètres substitués ; sans doublon', () => {
    expect(routesToCapture(ui, config)).toEqual(['/', '/b/1', '/d/demo', '/a']);
  });

  it('respecte maxRoutes et config.routes', () => {
    expect(routesToCapture(ui, { ...config, maxRoutes: 2 })).toEqual(['/', '/b/1']);
    expect(routesToCapture(ui, { ...config, routes: ['/x/[slug]', '/y'] })).toEqual(['/x/demo', '/y']);
  });

  it('monorepo : URL dédoublonnées quel que soit l’application, ordre déterministe', () => {
    const app = (route: string, a: string): UiRoute => ({ ...r(route, 'modified'), app: a });
    const routes = [app('/settings', 'apps/web'), app('/', 'apps/web'), app('/settings', 'apps/admin'), r('/x', 'impacted', 1)];
    expect(routesToCapture({ routes }, config)).toEqual(['/', '/settings', '/x']);
    expect(routesToCapture({ routes: [...routes].reverse() }, config)).toEqual(['/', '/settings', '/x']);
  });

  it('concreteRoute', () => {
    expect(concreteRoute('/blog/[...slug]/[[...opt]]/:id?/*', { slug: 'a' })).toBe('/blog/a/1/1/1');
  });
});

// ───────────────────────────── Diff visuel ─────────────────────────────

/** PNG blanc de `w`×`h` avec des rectangles noirs. */
function png(w: number, h: number, rects: [number, number, number, number][] = []): Buffer {
  const img = new PNG({ width: w, height: h });
  img.data.fill(255);
  for (const [x0, y0, rw, rh] of rects) {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) {
        const i = (y * w + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      }
    }
  }
  return PNG.sync.write(img);
}

describe('compareImages', () => {
  it('images identiques → aucune différence', () => {
    const d = compareImages(png(64, 48, [[10, 10, 8, 8]]), png(64, 48, [[10, 10, 8, 8]]), { threshold: 0.1 });
    expect(d).toMatchObject({ width: 64, height: 48, diffPixels: 0, mismatch: 0, regions: [] });
  });

  it('localise les zones différentes', () => {
    const d = compareImages(png(200, 100), png(200, 100, [[20, 20, 10, 10], [150, 60, 20, 20]]), { threshold: 0.1 });
    expect(d.diffPixels).toBe(500);
    expect(d.mismatch).toBeCloseTo(500 / 20000);
    // Deux zones éloignées, alignées sur la grille de 16 px avec une marge de 4 px.
    expect(d.regions).toEqual([
      { x: 12, y: 12, w: 24, h: 24 },
      { x: 140, y: 44, w: 40, h: 40 },
    ]);
    expect(PNG.sync.read(d.diffPng).width).toBe(200);
  });

  it('tailles différentes : la plus petite image est complétée en blanc', () => {
    const d = compareImages(png(100, 50), png(100, 80, [[0, 60, 100, 20]]), { threshold: 0.1 });
    expect([d.width, d.height, d.diffPixels]).toEqual([100, 80, 2000]);
    expect(d.regions).toHaveLength(1);
  });
});

describe('findRegions', () => {
  const mask = (w: number, h: number, pts: [number, number][]) => {
    const m = new Uint8Array(w * h);
    for (const [x, y] of pts) m[y * w + x] = 1;
    return m;
  };

  it('fusionne les zones proches et plafonne le nombre de zones', () => {
    // Deux points dans des cellules voisines → une seule zone.
    expect(findRegions(mask(64, 64, [[1, 1], [17, 1]]), 64, 64, { margin: 0 })).toEqual([{ x: 0, y: 0, w: 32, h: 16 }]);
    // 64 points éparpillés, 5 zones max → regroupement par dilatation.
    const pts: [number, number][] = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) pts.push([x * 40, y * 40]);
    const regions = findRegions(mask(320, 320, pts), 320, 320, { maxRegions: 5 });
    expect(regions.length).toBeGreaterThan(0);
    expect(regions.length).toBeLessThanOrEqual(5);
  });
});

// ───────────────────────────── Captures dans le rapport ─────────────────────────────

describe('analyzeUi — captures', () => {
  function shotsDir(entries: { route: string; viewport?: string; img?: Buffer; error?: string }[]): string {
    const dir = tempDir();
    const manifest: CaptureManifest = { baseUrl: 'http://localhost', entries: [] };
    for (const e of entries) {
      const viewport = e.viewport ?? 'desktop';
      const file = `${routeSlug(e.route)}@${viewport}.png`;
      if (e.img) writeFileSync(path.join(dir, file), e.img);
      manifest.entries.push({ route: e.route, viewport, file, width: 0, height: 0, ...(e.error ? { error: e.error } : {}) });
    }
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    return dir;
  }

  it('apparie base et head, écrit les images et classe chaque capture', async () => {
    const ctx = makeContext({ 'index.html': '<h1>a</h1>\n' }, { 'index.html': '<h1>b</h1>\n' });
    ctx.options.outDir = tempDir();
    ctx.options.shotsBase = shotsDir([
      { route: '/', img: png(100, 100) },
      { route: '/same', img: png(100, 100, [[5, 5, 5, 5]]) },
      { route: '/gone', img: png(100, 100) },
      { route: '/new', error: 'HTTP 404' },
    ]);
    ctx.options.shotsHead = shotsDir([
      { route: '/', img: png(100, 100, [[10, 10, 30, 30]]) },
      { route: '/same', img: png(100, 100, [[5, 5, 5, 5]]) },
      { route: '/gone', error: 'HTTP 500' },
      { route: '/new', img: png(100, 60) },
    ]);
    const ui = await analyzeUi(ctx);
    expect(ui.screenshots.map((s) => [s.id, s.status, s.mismatch, s.base, s.head, s.diff, s.error])).toEqual([
      ['index@desktop', 'changed', 0.09, 'shots/index@desktop.base.png', 'shots/index@desktop.head.png', 'shots/index@desktop.diff.png', undefined],
      ['new@desktop', 'added', 0, undefined, 'shots/new@desktop.head.png', undefined, undefined],
      ['gone@desktop', 'removed', 0, 'shots/gone@desktop.base.png', undefined, undefined, 'HTTP 500'],
      ['same@desktop', 'unchanged', 0, 'shots/same@desktop.base.png', 'shots/same@desktop.head.png', undefined, undefined],
    ]);
    expect(ui.screenshots[0].regions).toEqual([{ x: 0, y: 0, w: 52, h: 52 }]); // cellules 0 à 2, marge de 4 px
    expect(ui.screenshots[1]).toMatchObject({ width: 100, height: 60 });
    for (const s of ui.screenshots) for (const f of [s.base, s.head, s.diff]) if (f) expect(existsSync(path.join(ctx.options.outDir!, f))).toBe(true);
    expect(ui.findings.map((f) => `${f.severity} ${f.id}`).sort()).toEqual(['info ui.shot-diff:/', 'warning ui.shot-error:/gone']);
  });

  it('une petite différence réelle (un prix) suffit pour « changée » ; quelques pixels isolés restent du bruit', async () => {
    const ctx = makeContext({ 'index.html': '<h1>a</h1>\n' }, { 'index.html': '<h1>b</h1>\n' });
    ctx.options.outDir = tempDir();
    ctx.options.shotsBase = shotsDir([{ route: '/pricing', img: png(1280, 800) }, { route: '/noise', img: png(1280, 800) }]);
    ctx.options.shotsHead = shotsDir([
      { route: '/pricing', img: png(1280, 800, [[600, 300, 30, 14]]) }, // 420 px, soit 0,04 % de l'image
      { route: '/noise', img: png(1280, 800, [[10, 10, 3, 3]]) }, // 9 px
    ]);
    const ui = await analyzeUi(ctx);
    expect(ui.screenshots.map((s) => [s.route, s.status, s.mismatch, s.regions.length, s.diff])).toEqual([
      ['/pricing', 'changed', 0.000410, 1, 'shots/pricing@desktop.diff.png'],
      ['/noise', 'unchanged', 0.000009, 0, undefined],
    ]);
    expect(ui.findings).toEqual([]); // sous 5 % : pas de constat « rendu très différent »
  });

  it('capture en échec : silencieuse pour une page supprimée, signalée si une autre app du monorepo sert encore l’URL', async () => {
    const page = (name: string) => `export default function ${name}() { return null; }\n`;
    const run = async (files: Files, head: Files) => {
      const ctx = makeContext({ 'package.json': pkg({ next: '15.0.0' }), ...files }, head);
      ctx.options.outDir = tempDir();
      ctx.options.shotsBase = shotsDir([{ route: '/settings', img: png(10, 10) }]);
      ctx.options.shotsHead = shotsDir([{ route: '/settings', error: 'HTTP 404' }]);
      return (await analyzeUi(ctx)).findings.map((f) => f.id);
    };
    expect(await run({ 'app/settings/page.tsx': page('S') }, { 'app/settings/page.tsx': null })).toEqual(['ui.route-deleted:/settings']);
    const mono = { 'apps/web/app/settings/page.tsx': page('S'), 'apps/admin/app/settings/page.tsx': page('A') };
    expect((await run(mono, { 'apps/admin/app/settings/page.tsx': null })).sort()).toEqual(['ui.route-deleted:apps/admin:/settings', 'ui.shot-error:/settings']);
  });

  it('manifeste absent ou invalide : constat informatif, pas d’échec', async () => {
    const ctx = makeContext({ 'index.html': '<h1>a</h1>\n' }, { 'index.html': '<h1>b</h1>\n' });
    const bad = tempDir();
    writeFileSync(path.join(bad, 'manifest.json'), '{ pas du json');
    ctx.options.shotsBase = bad;
    ctx.options.shotsHead = shotsDir([{ route: '/', img: png(10, 10) }]);
    ctx.options.outDir = tempDir();
    const ui = await analyzeUi(ctx);
    expect(ui.screenshots.map((s) => s.status)).toEqual(['added']);
    expect(ui.findings.map((f) => f.id)).toEqual(['ui.shots-manifest:base']);
  });
});

// ───────────────────────────── Capture Playwright ─────────────────────────────

describe('capture', () => {
  it('freezeCss masque chaque sélecteur séparément', () => {
    expect(freezeCss(['.clock', ' ', '#ad']).split('\n').slice(1)).toEqual(['.clock { visibility: hidden !important; }', '#ad { visibility: hidden !important; }']);
    expect(routeSlug('/products/[id]?x=1')).toBe('products-id-x-1');
    expect(routeSlug('/')).toBe('index');
  });

  it('capture des pages réelles (navigateur local requis)', async (t) => {
    const page = `<!doctype html><html><body style="margin:0;background:#fff">
      <div class="clock" style="position:absolute;left:0;top:0;width:40px;height:40px;background:#000"></div>
      <div style="position:absolute;left:100px;top:0;width:40px;height:40px;background:#000;animation:spin 2s infinite"></div>
      <div style="height:600px"></div>
      <style>@keyframes spin { to { transform: rotate(360deg) } }</style></body></html>`;
    const server = http.createServer((req, res) => {
      const body = req.url === '/' ? page : req.url === '/tall' ? '<body style="margin:0"><div style="height:12000px"></div></body>' : undefined;
      res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' });
      res.end(body ?? 'introuvable');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const outDir = path.join(tempDir(), 'shots');
    const config: UiCaptureConfig = { ...DEFAULT_CONFIG.ui, viewports: [{ name: 'desktop', width: 320, height: 200 }], waitUntil: 'load', delay: 0, mask: ['.clock'] };
    let manifest: CaptureManifest;
    try {
      manifest = await capture({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, routes: ['/missing', '/', '/tall', '/Z', '/'], outDir, config });
    } catch (err) {
      const msg = String((err as Error).message);
      if (/Playwright est requis|Aucun navigateur disponible/.test(msg)) return t.skip(`capture ignorée : ${msg}`);
      throw err;
    } finally {
      server.close();
    }
    // Ordre par unités de code (« /Z » avant « /missing »), indépendant de la locale.
    expect(manifest.entries.map((e) => [e.route, e.file, e.error])).toEqual([
      ['/', 'index@desktop.png', undefined],
      ['/Z', 'Z@desktop.png', 'HTTP 404'],
      ['/missing', 'missing@desktop.png', 'HTTP 404'],
      ['/tall', 'tall@desktop.png', undefined],
    ]);
    expect(manifest.entries[3]).toMatchObject({ width: 320, height: 10_000 }); // pleine page plafonnée
    const saved: CaptureManifest = JSON.parse(readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
    expect(saved).toEqual(manifest);
    const img = PNG.sync.read(readFileSync(path.join(outDir, 'index@desktop.png')));
    expect([img.width, img.height]).toEqual([320, 600]); // pleine page
    expect(manifest.entries[0]).toMatchObject({ width: 320, height: 600 });
    const px = (x: number, y: number) => img.data[(y * img.width + x) * 4];
    expect(px(20, 20)).toBe(255); // .clock masqué
    expect(px(120, 20)).toBe(0); // élément visible, animation figée
    expect(existsSync(path.join(outDir, 'missing@desktop.png'))).toBe(false);
  }, 60_000);
});

describe('diffboard capture (CLI)', () => {
  const TSX = fileURLToPath(new URL('../node_modules/.bin/tsx', import.meta.url));
  const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const run = promisify(execFile);

  it('ui.params et ui.maxRoutes s’appliquent aussi à ui.routes et --routes (navigateur local requis)', async (t) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<p>ok</p>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const config = lines(
      'ui:',
      "  routes: ['/products/[id]', '/a', '/b', '/c']",
      '  params: { id: "42" }',
      '  maxRoutes: 2',
      '  viewports: [{ name: desktop, width: 320, height: 200 }]',
      '  waitUntil: load',
      '  delay: 0',
      '  fullPage: false',
    );
    const { root } = makeRepo({ '.diffboard/config.yml': config }, {});
    const captured = async (out: string, ...args: string[]) => {
      await run(TSX, [CLI, 'capture', '--url', url, '--out', out, ...args], { cwd: root });
      return (JSON.parse(readFileSync(path.join(root, out, 'manifest.json'), 'utf8')) as CaptureManifest).entries.map((e) => e.route);
    };
    try {
      expect(await captured('from-config')).toEqual(['/a', '/products/42']);
      expect(await captured('from-flag', '--routes', '/x/[id],/y,/z')).toEqual(['/x/42', '/y']);
    } catch (err) {
      const msg = String((err as { stderr?: string }).stderr ?? (err as Error).message);
      if (/Playwright est requis|Aucun navigateur disponible/.test(msg)) return t.skip(`capture ignorée : ${msg}`);
      throw err;
    } finally {
      server.close();
    }
  }, 60_000);
});

// ───────────────────────────── Onglet Interface (logique pure du viewer) ─────────────────────────────

describe('viewer — modèle de l’onglet Interface', () => {
  const route = (r: string, status: UiRoute['status'] = 'modified'): UiRoute => ({ route: r, file: 'x', status, via: [] });

  it('routeTree : un nœud par segment, dossiers intermédiaires conservés, ordre stable', () => {
    const rows = routeTree([route('/products/[id]'), route('/'), route('/admin/users/:id', 'impacted')]);
    expect(rows.map((r) => [r.path, r.label, r.depth, r.route?.status])).toEqual([
      ['/', '/', 0, 'modified'],
      ['/admin', '/admin', 1, undefined],
      ['/admin/users', '/users', 2, undefined],
      ['/admin/users/:id', '/:id', 3, 'impacted'],
      ['/products', '/products', 1, undefined],
      ['/products/[id]', '/[id]', 2, 'modified'],
    ]);
  });

  it('routeMatches : retrouve la capture d’une route dynamique', () => {
    expect(routeMatches('/products/[id]', '/products/1')).toBe(true);
    expect(routeMatches('/users/:id?', '/users/42')).toBe(true);
    expect(routeMatches('/blog/[...slug]', '/blog/2024/hello')).toBe(true);
    expect(routeMatches('/', '/')).toBe(true);
    expect(routeMatches('/products/', '/products')).toBe(true);
    expect(routeMatches('/products/[id]', '/products')).toBe(false);
    expect(routeMatches('/products/[id]', '/products/1/edit')).toBe(false);
    expect(routeMatches('/a.b', '/axb')).toBe(false); // caractères spéciaux échappés
    expect(routeMatches('/x/[oops', '/x/1')).toBe(false);
  });

  it('vignettes : proportion par viewport et décalage vers la première zone', () => {
    expect(thumbAspect([{ width: 1280, height: 800 }, { width: 1280, height: 3000 }])).toBe(1.6);
    expect(thumbAspect([{ width: 390, height: 1200 }])).toBe(0.75);
    expect(thumbAspect([{ width: 0, height: 0 }])).toBeCloseTo(4 / 3);
    // Page de 1000×4000, vignette 1:1 (25 % visibles), zone à 2000 px → défilement juste au-dessus de la zone.
    expect(thumbOffset({ width: 1000, height: 4000, regions: [{ x: 0, y: 2000, w: 10, h: 10 }] }, 1)).toBeCloseTo(46.25);
    expect(thumbOffset({ width: 1000, height: 500, regions: [{ x: 0, y: 400, w: 10, h: 10 }] }, 1)).toBe(0);
  });

  it('formats et zoom', () => {
    expect([fmtMismatch(0), fmtMismatch(0.00001), fmtMismatch(0.0123), fmtMismatch(0.5)]).toEqual(['0 %', '< 0,01 %', '1,23 %', '50 %']);
    expect([isColor('#7c3aed'), isColor('oklch(0.7 0.1 200)'), isColor('8px'), isColor('var(--x)'), isColor('inherit')]).toEqual([true, true, false, false, false]);
    expect(zoomFor({ x: 0, y: 0, w: 100, h: 20 }, 1200, 800, 0.5)).toBe(3); // plafonné
    expect(zoomFor({ x: 0, y: 0, w: 2000, h: 2000 }, 1200, 800, 0.5)).toBe(0.5); // jamais en dessous de l’ajustement
  });
});
