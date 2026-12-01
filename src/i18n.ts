// Report language: set once per run (CLI `--lang`, then `lang` of .diffboard/config.yml), then recorded in the
// report so the viewer follows it. The report stays deterministic for a given language.
// ponytail: both texts side by side (`tr(fr, en)`) rather than a keyed dictionary; a third language
// would justify translation files.

export type Lang = 'fr' | 'en';
export const LANGS: readonly Lang[] = ['fr', 'en'];

// In the viewer, the language is read from `<html lang>` (written by render/html.ts) as soon as it loads: labels
// defined as module constants are evaluated before rendering.
const htmlLang = (globalThis as { document?: { documentElement?: { lang?: string } } }).document?.documentElement?.lang;
let current: Lang = htmlLang === 'fr' ? 'fr' : 'en';

export const setLang = (lang: Lang) => {
  current = lang;
};
export const getLang = (): Lang => current;

/** Text in the report language. */
export const tr = (fr: string, en: string): string => (current === 'en' ? en : fr);

/** Agreed `n item(s)`, in the report language (regular plural by default: + “s”). */
export const count = (n: number, fr: string, en: string, frPlural = `${fr}s`, enPlural = `${en}s`) =>
  `${n} ${n > 1 || (current === 'en' && n === 0) ? tr(frPlural, enPlural) : tr(fr, en)}`;

/** Number format (thousands separator) of the report language. */
export const formatNumber = (n: number) => new Intl.NumberFormat(current === 'en' ? 'en-US' : 'fr-FR').format(n);

/** `a, b, c and 2 more`. */
export const list = (items: string[], max = 6) =>
  items.slice(0, max).join(', ') + (items.length > max ? tr(` et ${items.length - max} autre(s)`, ` and ${items.length - max} more`) : '');

/** Bullet list, truncated to `max` items. */
export const bullets = (items: string[], max = 8) =>
  items.slice(0, max).map((s) => `• ${s}`).join('\n') + (items.length > max ? tr(`\n… et ${items.length - max} autre(s)`, `\n… and ${items.length - max} more`) : '');
