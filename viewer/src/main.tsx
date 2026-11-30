import './styles.css'; // en premier : les CSS des onglets surchargent les styles de base
import { render } from 'preact';
import { setLang, tr } from '../../src/i18n.js';
import type { Report } from '../../src/types/index.js';

async function loadReport(): Promise<Report> {
  const text = document.getElementById('diffboard-data')?.textContent?.trim() ?? '';
  if (text.startsWith('{')) return JSON.parse(text);
  // Mode développement (`npm run dev`) : rapport d'exemple généré par `npm run demo`.
  const res = await fetch('/dev-report.json');
  if (!res.ok) throw new Error(tr('Aucune donnée de rapport. Lancez `npm run demo` pour générer viewer/public/dev-report.json.', 'No report data. Run `npm run demo` to generate viewer/public/dev-report.json.'));
  return res.json();
}

// L'application est importée après le choix de la langue : ses libellés sont des constantes de module.
loadReport()
  .then(async (report) => {
    setLang(report.lang ?? 'fr');
    document.documentElement.lang = report.lang ?? 'fr';
    const { App } = await import('./app');
    render(<App report={report} />, document.getElementById('app')!);
  })
  .catch((err) =>
    render(
      <div class="empty" style={{ padding: 80 }}>
        <strong>{tr('Rapport illisible', 'Unreadable report')}</strong>
        <div>{String(err?.message ?? err)}</div>
      </div>,
      document.getElementById('app')!,
    ),
  );
