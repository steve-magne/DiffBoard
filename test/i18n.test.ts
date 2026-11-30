import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { base, head } from '../scripts/demo-fixture.mjs';
import { setLang } from '../src/i18n.js';
import { renderMarkdown } from '../src/render/markdown.js';
import { allFindings } from '../src/summary.js';
import { SPECTRA } from '../src/types/index.js';
import { cleanup, makeReport } from './helpers.js';

afterAll(cleanup);
afterEach(() => setLang('fr'));

// Vocabulaire propre aux textes de DiffBoard : absent des données (françaises) du dépôt de démo.
const FRENCH = /\b(retirée?s?|ajoutée?s?|modifiée?s?|supprimée?s?|fichiers?|vérifie[rz]|nouvel(le)?s?|nouveaux?|encore|sans|avec|dépendances?|à survoler|risque|aucune?)\b/i;

describe('rapport en anglais', () => {
  it('aucun texte de DiffBoard ne reste en français (démo : tous les spectres)', async () => {
    setLang('en');
    const { report } = await makeReport(base, head);
    expect(report.lang).toBe('en');
    const texts = [
      ...allFindings(report).flatMap((f) => [f.title, f.detail?.split('\n').filter((l) => !/[{}();=]/.test(l)).join('\n') ?? '']),
      ...SPECTRA.map((s) => report.summary.spectra[s].headline),
      ...report.summary.risk.factors.flatMap((f) => [f.label, f.detail]),
      ...report.guide.flatMap((g) => g.reasons),
      ...report.infra.items.flatMap((i) => i.facts),
      ...report.security.signals.map((s) => s.advice),
      ...report.security.sensitiveFiles.map((s) => s.reason),
      ...report.api.specs.flatMap((s) => s.changes.map((c) => c.detail)),
      renderMarkdown(report, 'https://example.com/pr-1/'),
    ];
    expect(texts.filter((t) => FRENCH.test(t))).toEqual([]);
  });

  it('français par défaut', async () => {
    const { report } = await makeReport({ 'a.ts': 'export const a = 1;\n' }, { 'a.ts': 'export const a = 2;\n' });
    expect(report.lang).toBe('fr');
    expect(renderMarkdown(report)).toContain('synthèse d’impact');
  });
});
