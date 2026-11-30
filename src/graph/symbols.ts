import { languageOf } from '../classify.js';
import type { SymbolChange } from '../types/index.js';

export interface ExportedSymbol {
  name: string;
  kind: string;
  line: number;
  /** Ligne de déclaration normalisée : sert à détecter un changement de signature. */
  signature: string;
}

const FUNCTION_KINDS = new Set(['function', 'def', 'func', 'fn', 'method', 'fun']);
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/\s*\{$/, '').replace(/[;,]$/, '');

/**
 * Forme canonique d'une signature pour la comparaison : un reformatage (Prettier, gofmt, black) qui change
 * les guillemets, les espaces autour de la ponctuation ou les virgules finales n'est pas une modification.
 * ponytail: `'a'` et `"a"` sont confondus dans tous les langages ; un littéral char dans une signature est rare.
 */
export const sameSignature = (a: string | undefined, b: string | undefined) => {
  const canon = (s: string) => s.replace(/['`]/g, '"').replace(/\s*([^\w\s$])\s*/g, '$1').replace(/,([)\]}>])/g, '$1');
  return a === b || (a !== undefined && b !== undefined && canon(a) === canon(b));
};

/** Symboles publics d'un fichier, par analyse lexicale ligne à ligne. */
export function extractExports(file: string, content: string): ExportedSymbol[] {
  const lang = languageOf(file);
  const lines = content.split('\n');
  const out: ExportedSymbol[] = [];
  // Déclaration repliée sur plusieurs lignes (Prettier, black) : lue jusqu'à la parenthèse fermante.
  // ponytail: parenthèses dans une chaîne non gérées, plafond de 30 lignes.
  const declaration = (i: number) => {
    let text = lines[i];
    const depth = (s: string) => (s.match(/\(/g)?.length ?? 0) - (s.match(/\)/g)?.length ?? 0);
    for (let j = i + 1, d = depth(text); d > 0 && j < lines.length && j < i + 30; j++) {
      text += ` ${lines[j].trim()}`;
      d += depth(lines[j]);
    }
    return norm(text);
  };
  // Seules les fonctions ont une liste de paramètres à lire : `export const h = wrap((req) => {` engloberait le corps.
  const params = (kind: string, i: number) => FUNCTION_KINDS.has(kind) || /=\s*(?:async\s*)?\(\s*$/.test(lines[i]);
  const add = (name: string, kind: string, i: number) => {
    if (!out.some((s) => s.name === name)) out.push({ name, kind, line: i + 1, signature: params(kind, i) ? declaration(i) : norm(lines[i]) });
  };

  lines.forEach((line, i) => {
    let m: RegExpMatchArray | null;
    switch (lang) {
      case 'typescript':
      case 'javascript':
      case 'vue':
      case 'svelte':
        if ((m = line.match(/^\s*export\s+(?:declare\s+)?(default\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|class|const|let|var|interface|type|enum|namespace)\s+([\w$]+)/))) {
          add(m[3], m[2].replace('*', ''), i);
        } else if ((m = line.match(/^\s*export\s+default\s+(?!function|class|async)/))) {
          add('default', 'default', i);
        } else if ((m = line.match(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/))) {
          for (const part of m[1].split(',')) {
            const name = part.trim().split(/\s+as\s+/).pop()?.trim();
            if (name && /^[\w$]+$/.test(name)) add(name, 'reexport', i);
          }
        } else if ((m = line.match(/^\s*(?:module\.)?exports\.([\w$]+)\s*=/))) {
          add(m[1], 'cjs', i);
        }
        break;
      case 'python':
        if ((m = line.match(/^(?:async\s+)?def\s+([A-Za-z]\w*)\s*\(/))) add(m[1], 'def', i);
        else if ((m = line.match(/^class\s+([A-Za-z]\w*)/))) add(m[1], 'class', i);
        break;
      case 'go':
        if ((m = line.match(/^func\s+(\([^)]*\)\s*)?([A-Z]\w*)\s*[[(]/))) add(m[2], m[1] ? 'method' : 'func', i);
        else if ((m = line.match(/^type\s+([A-Z]\w*)\s+(struct|interface|\w+)/))) add(m[1], m[2] === 'struct' || m[2] === 'interface' ? m[2] : 'type', i);
        else if ((m = line.match(/^(?:var|const)\s+([A-Z]\w*)/))) add(m[1], 'var', i);
        break;
      case 'rust':
        if ((m = line.match(/^\s*pub\s+(?:async\s+)?(?:unsafe\s+)?(fn|struct|enum|trait|type|const|static|mod)\s+(\w+)/))) add(m[2], m[1], i);
        break;
      case 'java':
      case 'kotlin':
      case 'scala':
      case 'csharp':
        if ((m = line.match(/^\s*public\s+(?:static\s+|final\s+|abstract\s+|sealed\s+|partial\s+)*(class|interface|enum|record|struct)\s+(\w+)/))) add(m[2], m[1], i);
        else if ((m = line.match(/^\s*public\s+(?:static\s+|final\s+|abstract\s+|synchronized\s+|async\s+|override\s+|virtual\s+)*[\w<>[\],.? ]+\s+(\w+)\s*\(/))) add(m[1], 'method', i);
        else if (lang === 'kotlin' && (m = line.match(/^(?:fun|class|object|interface)\s+(\w+)/))) add(m[1], 'fun', i);
        break;
      case 'ruby':
        if ((m = line.match(/^\s*(class|module)\s+([A-Z]\w*)/))) add(m[2], m[1], i);
        break;
      case 'php':
        if ((m = line.match(/^\s*(?:final\s+|abstract\s+)?(class|interface|trait|enum)\s+(\w+)/))) add(m[2], m[1], i);
        else if ((m = line.match(/^\s*public\s+(?:static\s+)?function\s+(\w+)/))) add(m[1], 'method', i);
        break;
    }
  });
  return out;
}

export function diffSymbols(file: string, before: string | undefined, after: string | undefined): SymbolChange[] {
  const a = new Map(extractExports(file, before ?? '').map((s) => [s.name, s]));
  const b = new Map(extractExports(file, after ?? '').map((s) => [s.name, s]));
  const changes: SymbolChange[] = [];
  for (const [name, s] of b) {
    const old = a.get(name);
    if (!old) changes.push({ name, kind: s.kind, change: 'added', line: s.line });
    else if (!sameSignature(old.signature, s.signature)) changes.push({ name, kind: s.kind, change: 'modified', line: s.line });
  }
  for (const [name, s] of a) if (!b.has(name)) changes.push({ name, kind: s.kind, change: 'removed' });
  return changes;
}
