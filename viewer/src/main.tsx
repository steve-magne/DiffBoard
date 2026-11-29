import { render } from 'preact';
import type { Report } from '../../src/types/index.js';
import { App } from './app';
import './styles.css';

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
  .catch((err) => {
    document.getElementById('app')!.innerHTML = `<div class="empty" style="padding:80px"><strong>Rapport illisible</strong><div>${String(err.message ?? err)}</div></div>`;
  });
