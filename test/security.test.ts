import { afterAll, describe, expect, it } from 'vitest';
import { analyzeSecurity, mask, redact, snippet } from '../src/analyzers/security.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
// Jetons factices assemblés à l'exécution : rien qui ressemble à un vrai secret dans le dépôt.
const STRIPE = ['sk', 'live', '51Hd8kQ2eZvKYlo2C0testKey9xYz'].join('_');
const AWS = ['AKIA', 'IOSFODNN7EXAMPLQ'].join('');
const GH = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');

type Result = Awaited<ReturnType<typeof analyzeSecurity>>;
const run = (base: Record<string, string | null>, head: Record<string, string | null>) => analyzeSecurity(makeContext(base, head));
const ids = (r: Result) => r.findings.map((f) => `${f.severity} ${f.id}`).sort();
const signal = (r: Result, id: string) => r.signals.find((s) => s.findingId === id);

describe('masquage', () => {
  it('ne recopie jamais un secret', () => {
    expect(mask(STRIPE)).toBe('sk_l****');
    expect(redact(`const k = '${STRIPE}';`)).toBe("const k = 'sk_l****';");
    expect(redact(`password: "Sup3rS3cretValue!"`)).toBe('password: "Sup3****"');
    expect(redact('postgres://admin:hunter2pass@db.internal:5432/app')).toBe('postgres://admin:hunt****@db.internal:5432/app');
    expect(snippet(`  x = '${'a'.repeat(200)}'`)).toHaveLength(120);
  });
});

describe('analyzeSecurity — secrets', () => {
  it('jetons connus (critical), masqués dans le détail et l’extrait', async () => {
    const r = await run(
      { 'src/config.ts': 'export {};\n' },
      { 'src/config.ts': lines(`export const stripe = '${STRIPE}';`, `export const aws = "${AWS}";`, `// ancien jeton : ${GH}`, `export const again = '${STRIPE}';`) },
    );
    expect(ids(r)).toEqual(['critical security.aws-key:src/config.ts', 'critical security.github-token:src/config.ts', 'critical security.stripe-key:src/config.ts']);
    const stripe = r.findings.find((f) => f.id === 'security.stripe-key:src/config.ts')!;
    expect(stripe.line).toBe(1);
    expect(JSON.stringify(r)).not.toContain(STRIPE);
    expect(JSON.stringify(r)).not.toContain(AWS);
    expect(JSON.stringify(r)).not.toContain(GH);
    expect(signal(r, stripe.id)).toMatchObject({ category: 'secrets', occurrences: 2, snippet: "export const stripe = 'sk_l****';" });
  });

  it('affectations génériques : littéral long oui, placeholders / env / tests non', async () => {
    const r = await run(
      { 'src/db.ts': 'export {};\n', 'src/db.test.ts': 'export {};\n' },
      {
        'src/db.ts': lines(
          "const dbPassword = 'Zx9!kLm2#qRt7';",
          "const apiKey = process.env.API_KEY ?? '';",
          "const token = 'changeme-please';",
          "const secret = '<your-secret-here>';",
          "const passwordField = 'user_password_input';",
          "const authToken = '${AUTH_TOKEN}';",
          "// const password = 'Zx9!kLm2#qRt7';",
        ),
        'src/db.test.ts': "const password = 'Zx9!kLm2#qRt7';\n",
      },
    );
    expect(ids(r)).toEqual(['critical security.hardcoded-secret:src/db.ts']);
    expect(r.findings[0]).toMatchObject({ line: 1, title: 'Secret codé en dur (dbPassword)' });
    expect(r.findings[0].detail).not.toContain('Zx9!kLm2');
  });

  it('jetons d’exemple de documentation ignorés', async () => {
    const r = await run({ 'README.md': 'x\n' }, { 'README.md': lines('x', 'aws_access_key_id = AKIAIOSFODNN7EXAMPLE', 'STRIPE_KEY=sk_live_xxxxxxxxxxxxxxxxxxxx') });
    expect(r.findings).toEqual([]);
  });

  it('fichier .env réel ajouté (critical), modèle .env.example ignoré', async () => {
    const r = await run({ 'README.md': 'x\n' }, { '.env': 'DATABASE_URL=postgres://u:p@prod/db\n', '.env.example': 'DATABASE_URL=\n' });
    expect(ids(r)).toEqual(['critical security.env-file:.env']);
    expect(r.findings[0].detail).not.toContain('postgres');
    expect(r.sensitiveFiles).toEqual([{ file: '.env', reason: 'Fichier d’environnement' }]);

    // .env.development déjà versionné et seulement modifié : signalé sans alarme.
    const dev = await run({ '.env.development': 'API_URL=http://localhost\n' }, { '.env.development': 'API_URL=http://localhost\nFLAG=1\n' });
    expect(ids(dev)).toEqual(['info security.env-file:.env.development']);
  });
});

describe('analyzeSecurity — code dangereux', () => {
  it('XSS, eval, commandes, SQL, TLS, CORS, crypto faible', async () => {
    const r = await run(
      { 'src/app.ts': 'export {};\n', 'app/views.py': 'x = 1\n' },
      {
        'src/app.ts': lines(
          'el.innerHTML = html;',
          'const out = <div dangerouslySetInnerHTML={{ __html: body }} />;',
          'eval(code);',
          'const f = new Function("a", body);',
          'exec(`git log ${branch}`);',
          'db.query(`SELECT * FROM users WHERE id = ${id}`);',
          'db.query("SELECT * FROM users WHERE id = ?", [id]);',
          'const agent = new https.Agent({ rejectUnauthorized: false });',
          "res.setHeader('Access-Control-Allow-Origin', '*');",
          "const hash = crypto.createHash('md5').update(password).digest('hex');",
          'const resetToken = Math.random().toString(36);',
          'const jitter = Math.random() * 100;',
          'node.textContent = value;',
        ),
        'app/views.py': lines('import subprocess', 'subprocess.run(cmd, shell=True)', 'data = pickle.loads(payload)', 'cfg = yaml.load(text)', 'ok = yaml.load(text, Loader=yaml.SafeLoader)', 'requests.get(url, verify=False)', 'cursor.execute(f"SELECT * FROM t WHERE id = {id}")'),
      },
    );
    expect(ids(r)).toEqual([
      'critical security.tls-disabled:app/views.py',
      'critical security.tls-disabled:src/app.ts',
      'warning security.command-injection:src/app.ts',
      'warning security.cors-wildcard:src/app.ts',
      'warning security.dangerously-set-inner-html:src/app.ts',
      'warning security.eval:src/app.ts',
      'warning security.inner-html:src/app.ts',
      'warning security.new-function:src/app.ts',
      'warning security.shell-true:app/views.py',
      'warning security.sql-concat:app/views.py',
      'warning security.sql-concat:src/app.ts',
      'warning security.unsafe-deserialization:app/views.py',
      'warning security.weak-hash:src/app.ts',
      'warning security.weak-random:src/app.ts',
      'warning security.yaml-load:app/views.py',
    ]);
    expect(r.findings.find((f) => f.id === 'security.sql-concat:src/app.ts')!.line).toBe(6);
    expect(signal(r, 'security.weak-random:src/app.ts')).toMatchObject({ occurrences: 1, category: 'code' });
  });

  it('seules les lignes ajoutées comptent', async () => {
    const r = await run({ 'src/a.ts': lines('eval(x);', 'export {};') }, { 'src/a.ts': lines('eval(x);', 'export const y = 1;') });
    expect(r.findings).toEqual([]);
  });
});

describe('analyzeSecurity — CI et conteneurs', () => {
  const wf = (...extra: string[]) => lines('name: CI', 'on: [pull_request_target]', 'permissions: write-all', 'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', ...extra);

  it('pull_request_target seul : warning ; avec checkout du code de la PR : critical', async () => {
    const base = { '.github/workflows/ci.yml': lines('on: [push]', 'jobs: {}') };
    const plain = await run(base, { '.github/workflows/ci.yml': wf('      - run: npm test') });
    expect(ids(plain)).toEqual(['warning security.gha-pull-request-target:.github/workflows/ci.yml', 'warning security.gha-write-all:.github/workflows/ci.yml']);
    expect(plain.findings.find((f) => f.id.includes('pull-request-target'))!.line).toBe(2);

    const pwn = await run(base, {
      '.github/workflows/ci.yml': wf('        with: { ref: "${{ github.event.pull_request.head.sha }}" }', '      - run: curl -sSL https://get.example.sh | bash', '      - run: echo ${{ secrets.NPM_TOKEN }}'),
    });
    expect(ids(pwn)).toEqual([
      'critical security.gha-pull-request-target:.github/workflows/ci.yml',
      'warning security.curl-pipe-shell:.github/workflows/ci.yml',
      'warning security.gha-secret-echo:.github/workflows/ci.yml',
      'warning security.gha-write-all:.github/workflows/ci.yml',
    ]);
    expect(pwn.sensitiveFiles).toEqual([{ file: '.github/workflows/ci.yml', reason: 'Pipeline CI/CD (secrets et permissions)' }]);
  });

  it('USER root, --privileged, hostNetwork', async () => {
    const r = await run(
      { Dockerfile: 'FROM node:22\n', 'k8s/pod.yaml': 'apiVersion: v1\nkind: Pod\nmetadata: { name: p }\n', 'docker-compose.yml': 'services: {}\n' },
      {
        Dockerfile: lines('FROM node:22', 'USER root', 'RUN chmod 777 /app'),
        'k8s/pod.yaml': lines('apiVersion: v1', 'kind: Pod', 'metadata: { name: p }', 'spec:', '  hostNetwork: true', '  containers: [{ name: c, image: x, securityContext: { privileged: true } }]'),
        'docker-compose.yml': lines('services:', '  agent:', '    image: x', '    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]'),
      },
    );
    expect(ids(r)).toEqual([
      'warning security.chmod-777:Dockerfile',
      'warning security.container-host-namespace:k8s/pod.yaml',
      'warning security.container-privileged:k8s/pod.yaml',
      'warning security.container-root:Dockerfile',
      'warning security.docker-socket:docker-compose.yml',
    ]);
    expect(signal(r, 'security.container-root:Dockerfile')!.category).toBe('container');
  });
});

describe('analyzeSecurity — contrôle d’accès et fichiers sensibles', () => {
  it('vérification retirée sans équivalent : warning ; déplacée dans le fichier : rien', async () => {
    const before = lines('export async function GET(req) {', '  await requireAuth(req);', '  if (!isAdmin(user)) throw new Error();', '  return list();', '}');
    const r = await run({ 'src/routes/users.ts': before }, { 'src/routes/users.ts': lines('export async function GET(req) {', '  if (!isAdmin(user)) throw new Error("non");', '  return list();', '}') });
    expect(ids(r)).toEqual(['warning security.access-check-removed:src/routes/users.ts:requireAuth']);
    expect(r.findings[0]).toMatchObject({ title: "Contrôle d'accès potentiellement retiré : requireAuth", line: 2 });
    expect(r.findings[0].detail).toBe('− await requireAuth(req);');

    // Route supprimée : sa vérification part avec elle, rien à signaler.
    const deleted = await run({ 'src/routes/users.ts': before, 'src/a.ts': 'export {};\n' }, { 'src/routes/users.ts': null });
    expect(deleted.findings).toEqual([]);
  });

  it('fichiers sensibles : chemins, middleware, CODEOWNERS, config.sensitive et zones critiques', async () => {
    const r = await run(
      {
        '.diffboard/map.yml': lines('version: 1', 'modules:', '  - { id: billing, name: Facturation, paths: ["src/billing/**"], critical: true }'),
        '.diffboard/config.yml': lines('sensitive: ["src/legal/**"]'),
        'README.md': 'x\n',
      },
      {
        'src/auth/session.ts': 'export {};\n',
        'src/utils/passwordReset.ts': 'export {};\n',
        'middleware.ts': 'export {};\n',
        '.github/CODEOWNERS': '* @team\n',
        'src/legal/terms.ts': 'export {};\n',
        'src/billing/invoice.ts': 'export {};\n',
        'src/auth/session.test.ts': 'export {};\n',
        'src/components/Author.tsx': 'export {};\n',
      },
    );
    expect(r.sensitiveFiles).toEqual([
      { file: '.github/CODEOWNERS', reason: 'Propriétaires du code (CODEOWNERS)' },
      { file: 'middleware.ts', reason: 'Middleware (contrôle d’accès des requêtes)' },
      { file: 'src/auth/session.ts', reason: 'Authentification · Session / jetons' },
      { file: 'src/billing/invoice.ts', reason: 'Paiement · Zone critique (Facturation)' },
      { file: 'src/legal/terms.ts', reason: 'Déclaré sensible (configuration DiffBoard)' },
      { file: 'src/utils/passwordReset.ts', reason: 'Mots de passe / identifiants' },
    ]);
    expect(r.findings).toEqual([]);
  });

  it('entrée inattendue (binaire, fichier énorme) : aucun plantage', async () => {
    const r = await run({ 'a.bin': Buffer.from([0, 1, 2]).toString() }, { 'a.bin': Buffer.from([0, 3, 4, 0]).toString(), 'src/big.ts': `export const x = '${'a'.repeat(50_000)}';\n` });
    expect(r.findings).toEqual([]);
    expect(r.signals).toEqual([]);
  });
});
