import './styles.css'; // en premier : les CSS des onglets surchargent les styles de base
import { render } from 'preact';
import type { Report } from '../../src/types/index.js';
import { App } from './app';

async function loadReport(): Promise<Report> {
  const text = document.getElementById('diffboard-data')?.textContent?.trim() ?? '';
  if (text.startsWith('{')) return JSON.parse(text);
  // Mode développement (`npm run dev`) : rapport d'exemple généré par `npm run demo`.
  const res = await fetch('/dev-report.json');
  if (!res.ok) throw new Error('Aucune donnée de rapport. Lancez `npm run demo` pour générer viewer/public/dev-report.json.');
  return res.json();
}

loadReport()
  .then((report) => render(<App report={report} />, document.getElementById('app')!))
  .catch((err) =>
    render(
      <div class="empty" style={{ padding: 80 }}>
        <strong>Rapport illisible</strong>
        <div>{String(err?.message ?? err)}</div>
      </div>,
      document.getElementById('app')!,
    ),
  );
