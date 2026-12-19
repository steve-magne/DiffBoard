import { afterAll, describe, expect, it } from 'vitest';
import { analyzeSecurity, mask, redact, snippet } from '../src/analyzers/security.js';
import { finding, sortFindings } from '../src/analyzers/util.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
// Dummy tokens assembled at run time: nothing resembling a real secret in the repository.
const STRIPE = ['sk', 'live', '51Hd8kQ2eZvKYlo2C0testKey9xYz'].join('_');
const AWS = ['AKIA', 'IOSFODNN7EXAMPLQ'].join('');
const GH = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');

type Result = Awaited<ReturnType<typeof analyzeSecurity>>;
const run = (base: Record<string, string | null>, head: Record<string, string | null>) => analyzeSecurity(makeContext(base, head));
const ids = (r: Result) => r.findings.map((f) => `${f.severity} ${f.id}`).sort();
const signal = (r: Result, id: string) => r.signals.find((s) => s.findingId === id);

describe('masquage', () => {
  it('never copies a secret', () => {
    expect(mask(STRIPE)).toBe('sk_l****');
    expect(redact(`const k = '${STRIPE}';`)).toBe("const k = 'sk_l****';");
    expect(redact(`password: "Sup3rS3cretValue!"`)).toBe('password: "Sup3****"');
    expect(redact('postgres://admin:hunter2pass@db.internal:5432/app')).toBe('postgres://admin:hunt****@db.internal:5432/app');
    expect(snippet(`  x = '${'a'.repeat(200)}'`)).toHaveLength(120);
  });

  it('unquoted password: connection string, option, shell / .env assignment', () => {
    expect(redact('"Default": "Server=db;User Id=sa;Password=SqlServerPw4455;"')).toBe('"Default": "Server=db;User Id=sa;Password=SqlS****;"');
    expect(redact('Driver={ODBC};Server=db;PWD=OdbcPw998877')).toBe('Driver={ODBC};Server=db;PWD=Odbc****');
    expect(redact('mysql -u root --password=CliPw123456 app')).toBe('mysql -u root --password=CliP**** app');
    expect(redact('DB_PASSWORD=MyRealProdPass123')).toBe('DB_PASSWORD=MyRe****');
    expect(redact('ENV API_TOKEN=tok3nV4lue987 NODE_ENV=production')).toBe('ENV API_TOKEN=tok3**** NODE_ENV=production');
    expect(redact('      - run: NPM_TOKEN=npmV4lue12345 npm publish')).toBe('      - run: NPM_TOKEN=npmV**** npm publish');
  });

  it('does not mask ordinary code (redact is applied to every diff line)', () => {
    const ordinary = [
      'const token = await getToken(req);',
      'if (user.password === hash(input)) return next();',
      'if (password==hash) return;',
      'conn = psycopg2.connect(host=host, password=password)',
      'export const API_TOKEN = process.env.API_TOKEN;',
      "const tokenUrl = 'https://oauth2.googleapis.com/token';",
      "const passwordField = 'user_password_input';",
      'const secretName = `${env}-db-credentials`;',
      '<input type="password" name="password" autocomplete="current-password">',
      "db.query('SELECT * FROM users WHERE password_hash = $1 AND token = $2', [h, t]);",
      'mysql -u root --password="$DB_PASSWORD" app',
      'export DB_PASSWORD=$(cat /run/secrets/db)',
      'NEXTAUTH_URL=https://app.example.com',
      'AUTH_ENABLED=true',
      'TOKEN_TTL=3600',
      'AUTHOR=octocat',
      '        password: ${{ secrets.DB_PASSWORD }}',
      '      - run: echo "${{ secrets.NPM_TOKEN }}" | docker login --password-stdin',
      'cd "$PWD" && PWD=/tmp make',
    ];
    for (const line of ordinary) expect(redact(line)).toBe(line);
  });
});

describe('locale-independent sorts', () => {
  it('order by code units (uppercase before lowercase), as under LANG=C', async () => {
    expect(sortFindings([finding('security', 'info', 'x', 't', { file: 'src/a.ts' }), finding('security', 'info', 'y', 't', { file: 'src/B.ts' })]).map((f) => f.file)).toEqual(['src/B.ts', 'src/a.ts']);
    const r = await run({ 'README.md': 'x\n' }, { 'src/auth/a.ts': 'export {};\n', 'src/auth/B.ts': 'export {};\n' });
    expect(r.sensitiveFiles.map((s) => s.file)).toEqual(['src/auth/B.ts', 'src/auth/a.ts']);
  });
});

describe('analyzeSecurity — secrets', () => {
  it('known tokens (critical), masked in the detail and the excerpt', async () => {
    const r = await run(
      { 'src/config.ts': 'export {};\n' },
      { 'src/config.ts': lines(`export const stripe = '${STRIPE}';`, `export const aws = "${AWS}";`, `// old token: ${GH}`, `export const again = '${STRIPE}';`) },
    );
    expect(ids(r)).toEqual(['critical security.aws-key:src/config.ts', 'critical security.github-token:src/config.ts', 'critical security.stripe-key:src/config.ts']);
    const stripe = r.findings.find((f) => f.id === 'security.stripe-key:src/config.ts')!;
    expect(stripe.line).toBe(1);
    expect(JSON.stringify(r)).not.toContain(STRIPE);
    expect(JSON.stringify(r)).not.toContain(AWS);
    expect(JSON.stringify(r)).not.toContain(GH);
    expect(signal(r, stripe.id)).toMatchObject({ category: 'secrets', occurrences: 2, snippet: "export const stripe = 'sk_l****';" });
  });

  it('generic assignments: long literal yes, placeholders / env / tests no', async () => {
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
    expect(r.findings[0]).toMatchObject({ line: 1, title: 'Hard-coded secret (dbPassword)' });
    expect(r.findings[0].detail).not.toContain('Zx9!kLm2');
  });

  it('documentation example tokens ignored', async () => {
    const r = await run({ 'README.md': 'x\n' }, { 'README.md': lines('x', 'aws_access_key_id = AKIAIOSFODNN7EXAMPLE', 'STRIPE_KEY=sk_live_xxxxxxxxxxxxxxxxxxxx') });
    expect(r.findings).toEqual([]);
  });

  it('added real .env file (critical), .env.example template ignored', async () => {
    const r = await run({ 'README.md': 'x\n' }, { '.env': 'DATABASE_URL=postgres://u:p@prod/db\n', '.env.example': 'DATABASE_URL=\n' });
    expect(ids(r)).toEqual(['critical security.env-file:.env']);
    expect(r.findings[0].detail).not.toContain('postgres');
    expect(r.sensitiveFiles).toEqual([{ file: '.env', reason: 'Environment file' }]);

    // .env.development already versioned and merely changed: flagged without alarm.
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

  it('only added lines count', async () => {
    const r = await run({ 'src/a.ts': lines('eval(x);', 'export {};') }, { 'src/a.ts': lines('eval(x);', 'export const y = 1;') });
    expect(r.findings).toEqual([]);
  });
});

describe('analyzeSecurity — CI and containers', () => {
  const wf = (...extra: string[]) => lines('name: CI', 'on: [pull_request_target]', 'permissions: write-all', 'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', ...extra);

  it('pull_request_target alone: warning; with checkout of the PR code: critical', async () => {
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
    expect(pwn.sensitiveFiles).toEqual([{ file: '.github/workflows/ci.yml', reason: 'CI/CD pipeline (secrets and permissions)' }]);
  });

  it('secret sent into a consuming pipe or a file: not printed in the logs', async () => {
    const steps = (...run: string[]) => lines('on: push', 'jobs:', '  deploy:', '    runs-on: ubuntu-latest', '    steps:', ...run.map((r) => `      - run: ${r}`));
    const base = { '.github/workflows/deploy.yml': steps('true') };
    const consumed = await run(base, {
      '.github/workflows/deploy.yml': steps(
        'echo "${{ secrets.REGISTRY_TOKEN }}" | docker login ghcr.io -u me --password-stdin',
        'echo "${{ secrets.KUBECONFIG_B64 }}" | base64 -d > kubeconfig',
        'printf \'%s\' "${{ secrets.GH_PAT }}" | gh auth login --with-token || exit 1',
        'echo "TOKEN=${{ secrets.API_TOKEN }}" >> "$GITHUB_ENV"',
      ),
    });
    expect(consumed.findings.filter((f) => f.id.includes('secret-echo'))).toEqual([]);

    // Transformed (base64, tee) or sent to stderr: still visible in the logs.
    const shown = await run(base, {
      '.github/workflows/deploy.yml': steps('echo "${{ secrets.KUBECONFIG_B64 }}" | base64', 'echo "${{ secrets.A }}" | tee out.txt', 'echo "${{ secrets.B }}" >&2'),
    });
    expect(shown.findings.find((f) => f.id.includes('secret-echo'))).toMatchObject({ line: 6, detail: expect.stringContaining('(3 occurrences') });
  });

  it('USER root for an install then non-root user: no finding', async () => {
    const base = { Dockerfile: lines('FROM node:22', 'USER node', 'CMD ["node", "server.js"]') };
    const restored = await run(base, { Dockerfile: lines('FROM node:22', 'USER root', 'RUN apt-get update && apt-get install -y curl', 'USER node', 'CMD ["node", "server.js"]') });
    expect(restored.findings).toEqual([]);

    // Build stage as root, final image without USER: it does run as root.
    const multi = await run(base, { Dockerfile: lines('FROM node:22 AS build', 'USER root', 'RUN npm ci', 'FROM node:22-slim', 'COPY --from=build /app /app', 'CMD ["node", "/app/server.js"]') });
    expect(ids(multi)).toEqual(['warning security.container-root:Dockerfile']);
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

describe('analyzeSecurity — access control and sensitive files', () => {
  it('check removed without equivalent: warning; moved within the file: nothing', async () => {
    const before = lines('export async function GET(req) {', '  await requireAuth(req);', '  if (!isAdmin(user)) throw new Error();', '  return list();', '}');
    const r = await run({ 'src/routes/users.ts': before }, { 'src/routes/users.ts': lines('export async function GET(req) {', '  if (!isAdmin(user)) throw new Error("non");', '  return list();', '}') });
    expect(ids(r)).toEqual(['warning security.access-check-removed:src/routes/users.ts:requireAuth']);
    expect(r.findings[0]).toMatchObject({ title: "Access check possibly removed: requireAuth", line: 2 });
    expect(r.findings[0].detail).toBe('− await requireAuth(req);');

    // Removed route: its check leaves with it, nothing to report.
    const deleted = await run({ 'src/routes/users.ts': before, 'src/a.ts': 'export {};\n' }, { 'src/routes/users.ts': null });
    expect(deleted.findings).toEqual([]);
  });

  it('sensitive files: paths, middleware, CODEOWNERS, config.sensitive and critical areas', async () => {
    const r = await run(
      {
        '.diffboard/map.yml': lines('version: 1', 'modules:', '  - { id: billing, name: Billing, paths: ["src/billing/**"], critical: true }'),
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
      { file: '.github/CODEOWNERS', reason: 'Code owners (CODEOWNERS)' },
      { file: 'middleware.ts', reason: 'Middleware (request access control)' },
      { file: 'src/auth/session.ts', reason: 'Authentication · Session / tokens' },
      { file: 'src/billing/invoice.ts', reason: 'Payments · Critical area (Billing)' },
      { file: 'src/legal/terms.ts', reason: 'Declared sensitive (DiffBoard configuration)' },
      { file: 'src/utils/passwordReset.ts', reason: 'Passwords / credentials' },
    ]);
    expect(r.findings).toEqual([]);
  });

  it('unexpected input (binary, huge file): no crash', async () => {
    const r = await run({ 'a.bin': Buffer.from([0, 1, 2]).toString() }, { 'a.bin': Buffer.from([0, 3, 4, 0]).toString(), 'src/big.ts': `export const x = '${'a'.repeat(50_000)}';\n` });
    expect(r.findings).toEqual([]);
    expect(r.signals).toEqual([]);
  });
});
