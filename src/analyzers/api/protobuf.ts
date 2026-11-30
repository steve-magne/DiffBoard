import type { ApiSpecChange } from '../../types/index.js';
import { tr } from '../../i18n.js';

// Diff de fichiers Protobuf : messages (par numéro de champ, ce qui compte sur le fil), enums et
// services gRPC. ponytail: `extend`, options et imports entre fichiers ne sont pas interprétés.

interface ProtoField {
  name: string;
  type: string;
  label: string;
}

interface ProtoFile {
  messages: Map<string, { fields: Map<number, ProtoField>; reserved: Set<number> }>;
  enums: Map<string, Map<string, number>>;
  services: Map<string, Map<string, string>>;
}

function matchBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return i;
  }
  return s.length;
}

function reservedNumbers(stmt: string): number[] {
  const out: number[] = [];
  for (const part of stmt.split(',')) {
    const r = part.trim().match(/^(\d+)(?:\s+to\s+(\d+|max))?$/);
    if (!r) continue;
    const from = Number(r[1]);
    const to = r[2] === undefined ? from : r[2] === 'max' ? from + 1000 : Number(r[2]);
    for (let n = from; n <= Math.min(to, from + 10000); n++) out.push(n);
  }
  return out;
}

function parseMessage(body: string) {
  const fields = new Map<number, ProtoField>();
  const reserved = new Set<number>();
  for (const raw of body.split(';')) {
    const stmt = raw.trim().replace(/\s+/g, ' ');
    const res = stmt.match(/^reserved (.+)$/);
    if (res) {
      reservedNumbers(res[1]).forEach((n) => reserved.add(n));
      continue;
    }
    const f = stmt.match(/^(?:(repeated|optional|required) )?(map ?<[^>]+>|[\w.]+) (\w+) ?= ?(\d+)/);
    if (f && f[2] !== 'option') fields.set(Number(f[4]), { name: f[3], type: f[2].replace(/\s/g, ''), label: f[1] ?? '' });
  }
  return { fields, reserved };
}

/** Retire les blocs imbriqués (message/enum/service, enregistrés à part) ; garde le contenu des `oneof`. */
function own(body: string, prefix: string, out: ProtoFile): string {
  const re = /\b(message|enum|service|oneof|extend)\s+([\w.]+)\s*\{/g;
  let result = '';
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(body, open);
    const inner = body.slice(open + 1, close);
    const name = prefix ? `${prefix}.${m[2]}` : m[2];
    result += body.slice(i, m.index);
    if (m[1] === 'oneof') result += ` ${own(inner, prefix, out)} `;
    else if (m[1] === 'message') out.messages.set(name, parseMessage(own(inner, name, out)));
    else if (m[1] === 'enum') {
      const values = new Map<string, number>();
      for (const v of inner.matchAll(/(?:^|[;{\s])(\w+)\s*=\s*(-?\d+)/g)) if (v[1] !== 'option') values.set(v[1], Number(v[2]));
      out.enums.set(name, values);
    } else if (m[1] === 'service') {
      const rpcs = new Map<string, string>();
      for (const r of inner.matchAll(/\brpc\s+(\w+)\s*\(\s*(stream\s+)?([\w.]+)\s*\)\s*returns\s*\(\s*(stream\s+)?([\w.]+)\s*\)/g)) {
        rpcs.set(r[1], `(${r[2] ? 'stream ' : ''}${r[3]}) → (${r[4] ? 'stream ' : ''}${r[5]})`);
      }
      out.services.set(name, rpcs);
    }
    i = close + 1;
    re.lastIndex = i;
  }
  return result + body.slice(i);
}

export function parseProto(text: string): ProtoFile {
  const src = text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const out: ProtoFile = { messages: new Map(), enums: new Map(), services: new Map() };
  own(src, '', out);
  return out;
}

const union = <K>(a: Map<K, unknown>, b: Map<K, unknown>) => [...new Set([...a.keys(), ...b.keys()])];
const describe = (f: ProtoField) => `${f.label ? `${f.label} ` : ''}${f.type} ${f.name}`;

export function diffProto(before: string | undefined, after: string | undefined): ApiSpecChange[] {
  const a = parseProto(before ?? '');
  const b = parseProto(after ?? '');
  const changes: ApiSpecChange[] = [];
  const push = (kind: ApiSpecChange['kind'], target: string, detail: string, breaking: boolean) => changes.push({ kind, target, detail, breaking });

  for (const name of union(a.messages, b.messages).sort()) {
    const ma = a.messages.get(name);
    const mb = b.messages.get(name);
    if (!mb) {
      push('removed', `message ${name}`, tr('Message retiré', 'Message removed'), true);
      continue;
    }
    if (!ma) {
      push('added', `message ${name}`, tr('Nouveau message', 'New message'), false);
      continue;
    }
    for (const num of union(ma.fields, mb.fields).sort((x, y) => x - y)) {
      const fa = ma.fields.get(num);
      const fb = mb.fields.get(num);
      if (!fb) {
        const reserved = mb.reserved.has(num);
        push('removed', `${name}.${fa!.name}`, reserved ? tr(`Champ n°${num} retiré (numéro réservé)`, `Field #${num} removed (number reserved)`) : tr(`Champ n°${num} retiré sans réserver son numéro : il pourra être réutilisé par erreur`, `Field #${num} removed without reserving its number: it may be reused by mistake`), !reserved);
      } else if (!fa) {
        push('added', `${name}.${fb.name}`, tr(`Nouveau champ n°${num} (${describe(fb)})`, `New field #${num} (${describe(fb)})`), false);
      } else if (fa.type !== fb.type || fa.label !== fb.label) {
        push('modified', `${name}.${fb.name}`, tr(`Numéro ${num} réutilisé avec une autre définition : ${describe(fa)} → ${describe(fb)}`, `Number ${num} reused with another definition: ${describe(fa)} → ${describe(fb)}`), true);
      } else if (fa.name !== fb.name) {
        push('modified', `${name}.${fb.name}`, tr(`Champ n°${num} renommé (${fa.name} → ${fb.name}) : compatible en binaire, cassant en JSON`, `Field #${num} renamed (${fa.name} → ${fb.name}): binary compatible, breaking in JSON`), false);
      }
    }
  }

  for (const name of union(a.enums, b.enums).sort()) {
    const ea = a.enums.get(name);
    const eb = b.enums.get(name);
    if (!eb) push('removed', `enum ${name}`, tr('Enum retirée', 'Enum removed'), true);
    else if (!ea) push('added', `enum ${name}`, tr('Nouvelle enum', 'New enum'), false);
    else {
      for (const v of union(ea, eb).sort()) {
        if (!eb.has(v)) push('removed', `${name}.${v}`, tr('Valeur retirée', 'Value removed'), true);
        else if (!ea.has(v)) push('added', `${name}.${v}`, tr(`Nouvelle valeur (${eb.get(v)})`, `New value (${eb.get(v)})`), false);
        else if (ea.get(v) !== eb.get(v)) push('modified', `${name}.${v}`, tr(`Numéro ${ea.get(v)} → ${eb.get(v)}`, `Number ${ea.get(v)} → ${eb.get(v)}`), true);
      }
    }
  }

  for (const name of union(a.services, b.services).sort()) {
    const sa = a.services.get(name);
    const sb = b.services.get(name);
    if (!sb) push('removed', `service ${name}`, tr('Service retiré', 'Service removed'), true);
    else if (!sa) push('added', `service ${name}`, tr(`Nouveau service (${sb.size} rpc)`, `New service (${sb.size} rpc)`), false);
    else {
      for (const rpc of union(sa, sb).sort()) {
        if (!sb.has(rpc)) push('removed', `${name}.${rpc}`, tr('RPC retiré', 'RPC removed'), true);
        else if (!sa.has(rpc)) push('added', `${name}.${rpc}`, tr(`Nouveau RPC ${sb.get(rpc)}`, `New RPC ${sb.get(rpc)}`), false);
        else if (sa.get(rpc) !== sb.get(rpc)) push('modified', `${name}.${rpc}`, `Signature ${sa.get(rpc)} → ${sb.get(rpc)}`, true);
      }
    }
  }
  return changes;
}
