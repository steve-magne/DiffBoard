import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Report } from '../../src/types/index.js';
import { Icon } from './components/icons';
import { Count, Delta, PrFiles } from './components/ui';
import { fmt, RISK_LABEL } from './format';
import { languagesOf, LensContext, PERSONAS, type Lens } from './lens';
import { href, scrollToSection, sectionId, usePersistentState, useRoute, type Route } from './router';
import { ALL_TABS, FILES_TAB, MAIN_TABS, SPECTRUM_TABS, type TabDef } from './tabs';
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

function NavItem({ tab, active, report, collapsed }: { tab: TabDef; active: boolean; report: Report; collapsed: boolean }) {
  const status = tab.spectrum ? report.summary.spectra[tab.spectrum] : undefined;
  let badge = null;
  if (tab.id === 'files') badge = <Count n={report.summary.files} />;
  else if (tab.id === 'guide') badge = <Count n={report.guide.filter((g) => g.group !== 'skim').length} />;
  else if (status && status.count) badge = <Count n={status.count} severity={status.severity} />;
  return (
    <a
      class={`nav-item ${active ? 'active' : ''} ${status && !status.touched ? 'dim' : ''}`}
      href={href(tab.id)}
      aria-current={active ? 'page' : undefined}
      // Lien déjà courant (#/files après défilement) : pas de hashchange, on défile nous-mêmes.
      onClick={() => scrollToSection(tab.id)}
      title={collapsed ? [tab.label, status?.headline].filter(Boolean).join(' — ') : status?.headline}
    >
      <Icon name={tab.icon} />
      <span class="label">{tab.label}</span>
      {badge}
    </a>
  );
}

/** Lentille de revue : persona ou langage ; restreint les points d'attention et le guide. */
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

/** Section dont le haut a franchi la barre supérieure : élément actif du menu pendant le défilement. */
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

/** Nom de branche lisible, ou SHA court quand la ref est un SHA ou HEAD. */
const refLabel = (c: Report['head']) => (c.ref && c.ref !== 'HEAD' && !/^[0-9a-f]{40}$/i.test(c.ref) ? c.ref : c.shortSha);

export function App({ report }: { report: Report }) {
  const route = useRoute();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('diffboard:sidebar') === 'collapsed';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('diffboard:sidebar', collapsed ? 'collapsed' : 'open');
    } catch {
      /* ignore */
    }
  }, [collapsed]);
  const toggleLabel = collapsed ? tr('Déplier la barre latérale', 'Expand sidebar') : tr('Réduire la barre latérale', 'Collapse sidebar');
  const tab = ALL_TABS.find((t) => t.id === route.tab) ?? ALL_TABS[0];
  const inView = useSectionInView(tab.id);
  // Chaque section garde la dernière URL qui la visait (fichier ouvert, module choisi) quand on navigue ailleurs ;
  // sauf l'Interface : son comparateur plein écran suit l'URL courante et se ferme dès qu'on la quitte.
  const sectionRoutes = useRef<Record<string, Route>>({});
  for (const t of ALL_TABS) {
    const last = sectionRoutes.current[t.id];
    if (t.id === tab.id) sectionRoutes.current[t.id] = route;
    else if (!last || (t.id === 'ui' && last.params.toString())) sectionRoutes.current[t.id] = emptyRoute(t.id);
  }
  const { pr, base, head, summary } = report;
  const title = pr?.title ?? head.subject ?? `${refLabel(base)} → ${refLabel(head)}`;
  const prFiles = useMemo(() => new Set(report.files.map((f) => f.path)), [report]);
  const languages = useMemo(() => languagesOf(report.files), [report]);
  // ponytail: lentille mémorisée dans ce navigateur, pas dans l'URL ; l'ajouter au hash si on veut la partager.
  const [savedLens, setLens] = usePersistentState<Lens>('diffboard:lens', '');
  const lens = savedLens in PERSONAS || languages.includes(savedLens.replace(/^lang:/, '')) ? savedLens : '';

  useEffect(() => {
    document.title = `${pr?.number ? `#${pr.number} ` : ''}${title} · DiffBoard`;
  }, [title]);
  // Effet de mise en page : il passe avant les `useEffect` des sections (enfants), donc avant le défilement
  // de DiffView vers la ligne d'un lien `#/files?f=…&l=N` venu d'une autre section ou ouvert directement.
  // Le comparateur de captures (`#/ui?shot=…`) se superpose à la page : elle ne bouge pas dessous.
  useLayoutEffect(() => {
    if (!(tab.id === 'ui' && route.params.has('shot'))) scrollToSection(tab.id);
  }, [tab.id]);

  return (
    <div class={`app ${collapsed ? 'collapsed' : ''}`}>
      <header class="topbar">
        <a class="brand" href={href('overview')} style={{ color: 'var(--text)', textDecoration: 'none' }}>
          <span class="brand-mark">
            <Icon name="layers" size={14} />
          </span>
          DiffBoard
        </a>
        <div class="topbar-title">
          <span class="title">
            {pr?.number && (
              <a href={pr.url} target="_blank" rel="noreferrer" class="muted">
                #{pr.number}{' '}
              </a>
            )}
            {title}
          </span>
          <span class="sub">
            <span>{report.repo.name}</span>
            <span class="row" style={{ gap: 4 }}>
              <Icon name="branch" size={13} />
              <code>{refLabel(base)}</code> ← <code>{refLabel(head)}</code>
            </span>
            <span class="row" style={{ gap: 4 }}>
              <Icon name="commit" size={13} />
              {fmt(report.commits.length)} commit{report.commits.length !== 1 ? 's' : ''} · <code>{head.shortSha}</code>
            </span>
          </span>
        </div>
        <div class="topbar-actions">
          <LensSelect value={lens} languages={languages} onChange={setLens} />
          <Delta additions={summary.additions} deletions={summary.deletions} />
          <a class={`badge ${{ low: 'ok', medium: 'info', high: 'warning', critical: 'critical' }[summary.risk.level]}`} href={href('overview')} title={tr('Score de risque', 'Risk score')}>
            {tr('Risque', 'Risk')} {RISK_LABEL[summary.risk.level]} · {summary.risk.score}
          </a>
          <ThemeToggle />
        </div>
      </header>
      <nav class="sidebar" aria-label={tr('Sections du rapport', 'Report sections')}>
        <button class="btn icon sidebar-toggle" onClick={() => setCollapsed(!collapsed)} title={toggleLabel} aria-label={toggleLabel} aria-expanded={!collapsed}>
          <Icon name="panel" />
        </button>
        {MAIN_TABS.map((t) => <NavItem key={t.id} tab={t} active={t.id === inView} report={report} collapsed={collapsed} />)}
        <div class="nav-section">{tr('Spectres', 'Spectra')}</div>
        {SPECTRUM_TABS.map((t) => <NavItem key={t.id} tab={t} active={t.id === inView} report={report} collapsed={collapsed} />)}
        <div class="nav-section">Code</div>
        <NavItem tab={FILES_TAB} active={inView === 'files'} report={report} collapsed={collapsed} />
      </nav>
      <main class="main">
        <PrFiles.Provider value={prFiles}>
          <LensContext.Provider value={lens}>
            {ALL_TABS.map((t) => (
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
