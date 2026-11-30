// Langue du rapport : fixée une fois par exécution (CLI `--lang`, puis `lang` de .diffboard/config.yml), puis
// enregistrée dans le rapport pour que le viewer la suive. Le rapport reste déterministe à langue égale.
// ponytail: les deux textes côte à côte (`tr(fr, en)`) plutôt qu'un dictionnaire à clés ; une troisième langue
// justifierait des fichiers de traduction.

export type Lang = 'fr' | 'en';
export const LANGS: readonly Lang[] = ['fr', 'en'];

// Dans le viewer, la langue est lue sur `<html lang>` (écrit par render/html.ts) dès le chargement : les libellés
// définis en constantes de module sont évalués avant le rendu.
const htmlLang = (globalThis as { document?: { documentElement?: { lang?: string } } }).document?.documentElement?.lang;
let current: Lang = htmlLang === 'en' ? 'en' : 'fr';

export const setLang = (lang: Lang) => {
  current = lang;
};
export const getLang = (): Lang => current;

/** Texte dans la langue du rapport. */
export const tr = (fr: string, en: string): string => (current === 'en' ? en : fr);

/** `n élément(s)` accordé, dans la langue du rapport (pluriel régulier par défaut : + « s »). */
export const count = (n: number, fr: string, en: string, frPlural = `${fr}s`, enPlural = `${en}s`) =>
  `${n} ${n > 1 || (current === 'en' && n === 0) ? tr(frPlural, enPlural) : tr(fr, en)}`;

/** Format des nombres (séparateur de milliers) de la langue du rapport. */
export const formatNumber = (n: number) => new Intl.NumberFormat(current === 'en' ? 'en-US' : 'fr-FR').format(n);

/** `a, b, c et 2 autre(s)`. */
export const list = (items: string[], max = 6) =>
  items.slice(0, max).join(', ') + (items.length > max ? tr(` et ${items.length - max} autre(s)`, ` and ${items.length - max} more`) : '');

/** Liste à puces, tronquée à `max` éléments. */
export const bullets = (items: string[], max = 8) =>
  items.slice(0, max).map((s) => `• ${s}`).join('\n') + (items.length > max ? tr(`\n… et ${items.length - max} autre(s)`, `\n… and ${items.length - max} more`) : '');
