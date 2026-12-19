import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Report } from '../../src/types/index.js';
import { Icon } from './components/icons';
import { Count, PrFiles } from './components/ui';
import { languagesOf, LensContext, PERSONAS, type Lens } from './lens';
import { href, scrollToSection, sectionId, usePersistentState, useRoute, type Route } from './router';
import { ALL_TABS, type TabDef } from './tabs';
import { tr } from '../../src/i18n.js';

function ThemeToggle() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('diffboard:theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button class="btn icon" onClick={() => setTheme(next)} title={next === 'dark' ? tr('Thème sombre', 'Dark theme') : tr('Thème clair', 'Light theme')} aria-label={tr('Changer de thème', 'Toggle theme')}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

/** Short labels of the band: the eleven sheets fit from 1280 px; the full name stays in the tooltip. */
const SHORT_LABEL: Record<string, string> = { overview: tr('Synthèse', 'Summary'), guide: tr('Guide', 'Guide'), database: tr('Données', 'Data'), api: 'API', infra: 'Infra', cloud: 'Cloud' };

function NavItem({ tab, active, report }: { tab: TabDef; active: boolean; report: Report }) {
  const status = tab.spectrum ? report.summary.spectra[tab.spectrum] : undefined;
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  let badge = null;
  if (tab.id === 'files') badge = <Count n={report.summary.files} />;
  else if (tab.id === 'guide') badge = <Count n={report.guide.filter((g) => g.group !== 'skim').length} />;
  else if (tab.count) badge = tab.count(report) ? <Count n={tab.count(report)} /> : null;
  else if (status && status.count) badge = <Count n={status.count} severity={status.severity} />;
  return (
    <a
      ref={ref}
      class={`nav-item ${active ? 'active' : ''} ${status && !status.touched ? 'dim' : ''}`}
      href={href(tab.id)}
      aria-current={active ? 'page' : undefined}
      // Link already current (#/files after scrolling): no hashchange, so scroll ourselves.
      onClick={() => scrollToSection(tab.id)}
      title={[tab.label, status?.headline].filter(Boolean).join(' — ')}
    >
      <Icon name={tab.icon} />
      <span class="label">{SHORT_LABEL[tab.id] ?? tab.label}</span>
      {badge}
    </a>
  );
}

/** Brand: a line circled by a revision cloud. */
const BrandMark = () => (
  <svg class="brand-mark" viewBox="0 0 26 20" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
    <path d="M5 6.5a3 3 0 0 1 5-2.2 3 3 0 0 1 5 0 3 3 0 0 1 5 1 3 3 0 0 1 1.5 5 3 3 0 0 1-2 4.6 3 3 0 0 1-5 .8 3 3 0 0 1-5 0 3 3 0 0 1-5-1.4 3 3 0 0 1-.8-5A3 3 0 0 1 5 6.5Z" />
    <path d="M8 10h10" stroke-width="2" />
  </svg>
);

/** Review lens: persona or language; restricts the points of attention and the guide. */
function LensSelect({ value, languages, onChange }: { value: Lens; languages: string[]; onChange: (v: Lens) => void }) {
  const label = tr('Lentille de revue', 'Review lens');
  return (
    <select class="lens-select" value={value} onChange={(e) => onChange(e.currentTarget.value)} aria-label={label} title={label}>
      <option value="">{tr('Toute la PR', 'Whole PR')}</option>
      <optgroup label="Persona">
        {Object.entries(PERSONAS).map(([id, p]) => (
          <option key={id} value={id}>
            {p.label}
          </option>
        ))}
      </optgroup>
      {languages.length > 0 && (
        <optgroup label={tr('Technologie', 'Technology')}>
          {languages.map((l) => (
            <option key={l} value={`lang:${l}`}>
              {l}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

/** Section whose top has crossed the top bar: active menu item while scrolling. */
function useSectionInView(initial: string): string {
  const [current, setCurrent] = useState(initial);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        let id = ALL_TABS[0].id;
        for (const t of ALL_TABS) if ((document.getElementById(sectionId(t.id))?.getBoundingClientRect().top ?? Infinity) <= 120) id = t.id;
        setCurrent(id);
      });
    };
    update();
    addEventListener('scroll', update, { passive: true });
    addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('scroll', update);
      removeEventListener('resize', update);
    };
  }, []);
  return current;
}

const emptyRoute = (tab: string): Route => ({ tab, params: new URLSearchParams() });

/** Mockup of a single sheet (`?section=cloud`), without the band: before / after captures of the viewer PRs. */
const ONLY = new URLSearchParams(location.search).get('section');

/** Readable branch name, or short SHA when the ref is a SHA or HEAD. */
const refLabel = (c: Report['head']) => (c.ref && c.ref !== 'HEAD' && !/^[0-9a-f]{40}$/i.test(c.ref) ? c.ref : c.shortSha);

export function App({ report }: { report: Report }) {
  const route = useRoute();
  const shown = useMemo(() => ALL_TABS.filter((t) => !t.when || t.when(report)), [report]);
  const tabs = ONLY ? shown.filter((t) => t.id === ONLY) : shown;
  const tab = tabs.find((t) => t.id === route.tab) ?? tabs[0] ?? shown[0];
  const inView = useSectionInView(tab.id);
  // Each section keeps the last URL that targeted it (open file, chosen module) when navigating elsewhere;
  // except UI: its full-screen comparator follows the current URL and closes as soon as it is left.
  const sectionRoutes = useRef<Record<string, Route>>({});
  for (const t of tabs) {
    const last = sectionRoutes.current[t.id];
    if (t.id === tab.id) sectionRoutes.current[t.id] = route;
    else if (!last || (t.id === 'ui' && last.params.toString())) sectionRoutes.current[t.id] = emptyRoute(t.id);
  }
  const { pr, base, head } = report;
  const title = pr?.title ?? head.subject ?? `${refLabel(base)} → ${refLabel(head)}`;
  const prFiles = useMemo(() => new Set(report.files.map((f) => f.path)), [report]);
  const languages = useMemo(() => languagesOf(report.files), [report]);
  // ponytail: lens remembered in this browser, not in the URL; add it to the hash to make it shareable.
  const [savedLens, setLens] = usePersistentState<Lens>('diffboard:lens', '');
  const lens = savedLens in PERSONAS || languages.includes(savedLens.replace(/^lang:/, '')) ? savedLens : '';

  useEffect(() => {
    document.title = `${pr?.number ? `#${pr.number} ` : ''}${title} · DiffBoard`;
  }, [title]);
  // Layout effect: it runs before the `useEffect`s of the sections (children), hence before DiffView scrolls
  // to the line of a `#/files?f=…&l=N` link coming from another section or opened directly.
  // The screenshot comparator (`#/ui?shot=…`) overlays the page: the page does not move underneath.
  useLayoutEffect(() => {
    if (!(tab.id === 'ui' && route.params.has('shot'))) scrollToSection(tab.id);
  }, [tab.id]);

  return (
    <div class="app">
      {ONLY && !tabs.length && <p class="empty">{tr(`Planche « ${ONLY} » absente de ce rapport.`, `Sheet “${ONLY}” is not in this report.`)}</p>}
      {!ONLY && <header class="topbar">
        <a class="brand" href={href('overview')}>
          <BrandMark />
          DiffBoard
        </a>
        <nav class="sidebar sheets" aria-label={tr('Planches du rapport', 'Report sheets')}>
          {tabs.map((t) => <NavItem key={t.id} tab={t} active={t.id === inView} report={report} />)}
        </nav>
        <div class="topbar-actions">
          <LensSelect value={lens} languages={languages} onChange={setLens} />
          <ThemeToggle />
        </div>
      </header>}
      <main class="main">
        <PrFiles.Provider value={prFiles}>
          <LensContext.Provider value={lens}>
            {tabs.map((t) => (
              <section key={t.id} id={sectionId(t.id)} class="section" aria-label={t.label}>
                <t.component report={report} route={sectionRoutes.current[t.id]} />
              </section>
            ))}
          </LensContext.Provider>
        </PrFiles.Provider>
      </main>
    </div>
  );
}
