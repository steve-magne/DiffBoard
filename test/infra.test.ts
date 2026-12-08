import { afterAll, describe, expect, it } from 'vitest';
import { analyzeInfra, envRefs, isEnvFile, isEnvTemplate, parseDockerfile, parseTerraform } from '../src/analyzers/infra.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
const run = (base: Record<string, string | null>, head: Record<string, string | null>) => analyzeInfra(makeContext(base, head));
const factsOf = (r: Awaited<ReturnType<typeof analyzeInfra>>, file: string) => r.items.find((i) => i.file === file)?.facts ?? [];
const ids = (r: Awaited<ReturnType<typeof analyzeInfra>>) => r.findings.map((f) => `${f.severity} ${f.id}`).sort();

describe('parseurs', () => {
  it('Dockerfile : dernière étape, continuations, formes exec et shell', () => {
    const d = parseDockerfile(
      lines('FROM node:22 AS build', 'RUN npm ci', 'FROM --platform=linux/amd64 node:22-alpine', 'ENV A=1 B="deux mots"', 'ENV LEGACY valeur', 'EXPOSE 3000 9229/tcp', 'USER node', 'HEALTHCHECK CMD curl -f http://localhost/ \\', '  || exit 1', 'CMD ["node", "server.js"]'),
    )!;
    expect(d.from).toEqual(['node:22', 'node:22-alpine']);
    expect(d.stages).toEqual(['build', undefined]);
    expect([...d.env.keys()]).toEqual(['A', 'B', 'LEGACY']);
    expect(d.expose).toEqual(['3000', '9229/tcp']);
    expect(d.user).toBe('node');
    expect(d.cmd).toBe('node server.js');
    expect(d.healthcheck).toBe('CMD curl -f http://localhost/ || exit 1');
  });

  it('Terraform : blocs de premier niveau et blocs moved', () => {
    const tf = parseTerraform(lines('resource "aws_s3_bucket" "logs" {', '  tags = { a = "b" }', '}', 'module "vpc" {', '  source = "x"', '}', 'moved {', '  from = aws_instance.old', '  to   = aws_instance.web', '}'));
    expect(tf.blocks.map((b) => b.key)).toEqual(['resource:aws_s3_bucket.logs', 'module:vpc']);
    expect([...tf.moved]).toEqual([['aws_instance.old', 'aws_instance.web']]);
  });

  it('fichiers .env et références dans le code', () => {
    expect(isEnvFile('.env')).toBe(true);
    expect(isEnvFile('config/.env.production')).toBe(true);
    expect(isEnvFile('deploy/prod.env')).toBe(true);
    expect(isEnvFile('.envrc')).toBe(false);
    expect(isEnvTemplate('.env.example')).toBe(true);
    expect(isEnvTemplate('.env.local')).toBe(false);
    expect(envRefs('const a = process.env.API_URL ?? import.meta.env.VITE_KEY; process.env["X_Y"]; process.env.NODE_ENV')).toEqual(['API_URL', 'X_Y', 'VITE_KEY']);
    expect(envRefs('os.environ["DB"] + os.getenv("CACHE") + os.environ.get("Q")')).toEqual(['DB', 'Q', 'CACHE']);
    expect(envRefs('os.Getenv("PORT"); ENV["SECRET_BASE"]; ENV.fetch("REDIS_URL")')).toEqual(['PORT', 'SECRET_BASE', 'REDIS_URL']);
  });
});

describe('analyzeInfra', () => {
  it('Dockerfile : image, ports, utilisateur, ENV, CMD et changement majeur', async () => {
    const r = await run(
      { Dockerfile: lines('FROM node:18-alpine', 'ENV OLD=1', 'CMD ["npm", "start"]') },
      { Dockerfile: lines('FROM node:22-alpine', 'ENV NEW=1', 'EXPOSE 3000', 'USER app', 'HEALTHCHECK CMD wget -q localhost:3000', 'CMD ["node", "server.js"]') },
    );
    expect(r.items[0]).toMatchObject({ file: 'Dockerfile', category: 'docker', status: 'modified' });
    expect(factsOf(r, 'Dockerfile')).toEqual([
      'Image de base : node:18-alpine → node:22-alpine',
      'Port exposé ajouté : 3000',
      "Utilisateur d'exécution défini : app",
      'ENV ajoutée : NEW',
      'ENV retirée : OLD',
      'Commande de démarrage (CMD) : npm start → node server.js',
      'HEALTHCHECK ajouté : CMD wget -q localhost:3000',
    ]);
    expect(r.findings).toMatchObject([{ id: 'infra.base-image-major:Dockerfile:0', severity: 'info', line: 1 }]);
  });

  it('docker compose : services, image, ports, volumes', async () => {
    const r = await run(
      { 'docker-compose.yml': lines('services:', '  web:', '    image: app:1', '    ports: ["3000:3000"]', '  old:', '    image: legacy') },
      { 'docker-compose.yml': lines('services:', '  web:', '    image: app:2', '    ports: ["8080:3000"]', '    volumes: ["./data:/data"]', '  redis:', '    image: redis:7') },
    );
    expect(factsOf(r, 'docker-compose.yml')).toEqual([
      'Image (web) : app:1 → app:2',
      'Port ajouté (web) : 8080:3000',
      'Port retiré (web) : 3000:3000',
      'Volume ajouté (web) : ./data:/data',
      'Service ajouté : redis (redis:7)',
      'Service retiré : old',
    ]);
  });

  it('GitHub Actions : déclencheurs, permissions, jobs, actions, secrets, étape de déploiement', async () => {
    const before = lines('on: [push]', 'jobs:', '  test:', '    runs-on: ubuntu-22.04', '    steps:', '      - uses: actions/checkout@v3', '      - run: npm test', '  lint:', '    runs-on: ubuntu-latest', '    steps: [{ run: npm run lint }]');
    const after = lines(
      'on:',
      '  push:',
      '  pull_request:',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-24.04',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - run: npm test',
      '  deploy:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Déployer en production',
      '        run: ./deploy.sh',
      '        env: { TOKEN: "${{ secrets.DEPLOY_TOKEN }}" }',
    );
    const r = await run({ '.github/workflows/ci.yml': before }, { '.github/workflows/ci.yml': after });
    expect(factsOf(r, '.github/workflows/ci.yml')).toEqual([
      'Déclencheurs : push → push, pull_request',
      'Permissions : contents: read (ajouté)',
      'runs-on (test) : ubuntu-22.04 → ubuntu-24.04',
      'Job ajouté : deploy (ubuntu-latest)',
      'Job retiré : lint',
      'Action actions/checkout : v3 → v4',
      'Secret utilisé : DEPLOY_TOKEN',
    ]);
    expect(r.findings).toMatchObject([{ id: 'infra.ci-deploy:.github/workflows/ci.yml', severity: 'info', line: 15 }]);
    expect(r.findings[0].detail).toContain('« Déployer en production » (job deploy)');
  });

  it('GitLab CI : stages et jobs', async () => {
    const r = await run(
      { '.gitlab-ci.yml': lines('stages: [test]', 'unit:', '  stage: test', '  script: [npm test]') },
      { '.gitlab-ci.yml': lines('stages: [test, deploy]', 'unit:', '  stage: test', '  script: [npm test]', 'release:', '  stage: deploy', '  script: [helm upgrade app ./chart]') },
    );
    expect(factsOf(r, '.gitlab-ci.yml')).toEqual(['Stages : test → test, deploy', 'Job ajouté : release (stage deploy)']);
    expect(ids(r)).toEqual(['info infra.ci-deploy:.gitlab-ci.yml']);
  });

  it('Kubernetes : replicas à 0, image, limites retirées, variables', async () => {
    const deploy = (replicas: number, image: string, extra: string[]) =>
      lines(
        'apiVersion: apps/v1',
        'kind: Deployment',
        'metadata: { name: api }',
        'spec:',
        `  replicas: ${replicas}`,
        '  template:',
        '    spec:',
        '      containers:',
        '        - name: api',
        `          image: ${image}`,
        ...extra,
      );
    const r = await run(
      { 'k8s/api.yaml': deploy(3, 'api:1', ['          resources:', '            limits: { cpu: 500m, memory: 256Mi }', '          env: [{ name: A, value: "1" }]']) },
      { 'k8s/api.yaml': deploy(0, 'api:2', ['          env: [{ name: A, value: "1" }, { name: B, value: "2" }]']) },
    );
    expect(r.items[0]).toMatchObject({ category: 'kubernetes' });
    expect(factsOf(r, 'k8s/api.yaml')).toEqual([
      'Deployment/api — replicas : 3 → 0',
      'Deployment/api — image (api) : api:1 → api:2',
      'Deployment/api — limits.cpu (api) : 500m (retiré)',
      'Deployment/api — limits.memory (api) : 256Mi (retiré)',
      'Deployment/api — variable ajoutée (api) : B',
    ]);
    expect(ids(r)).toEqual(['warning infra.replicas-zero:k8s/api.yaml:Deployment/api', 'warning infra.resources-removed:k8s/api.yaml:Deployment/api:api']);
  });

  it('Terraform : ressource détruite (warning), déplacée ou renommée par moved (pas de constat)', async () => {
    const r = await run(
      {
        'infra/main.tf': lines('resource "aws_s3_bucket" "logs" {', '  bucket = "logs"', '}', 'resource "aws_instance" "old" {', '  ami = "a"', '}', 'resource "aws_db_instance" "main" {', '  engine = "pg"', '}'),
        'infra/vars.tf': lines('variable "region" {', '  default = "eu-west-3"', '}'),
      },
      {
        'infra/main.tf': lines('resource "aws_instance" "web" {', '  ami = "a"', '}', 'moved {', '  from = aws_instance.old', '  to   = aws_instance.web', '}', 'resource "aws_db_instance" "main" {', '  engine = "pg"', '}'),
        'infra/vars.tf': lines('variable "region" {', '  default = "eu-west-3"', '}', 'resource "aws_s3_bucket" "logs" {', '  bucket = "logs"', '}'),
      },
    );
    expect(factsOf(r, 'infra/main.tf')).toEqual([
      'Ressource ajoutée : aws_instance.web',
      'Ressource déplacée vers infra/vars.tf : aws_s3_bucket.logs',
      'Ressource renommée (bloc moved) : aws_instance.old',
    ]);
    expect(r.findings).toEqual([]);

    const destroyed = await run({ 'main.tf': lines('resource "aws_db_instance" "main" {', '  engine = "pg"', '}') }, { 'main.tf': lines('# vide') });
    expect(ids(destroyed)).toEqual(['critical infra.tf-destroy:main.tf:resource:aws_db_instance.main']);
  });

  it('package.json (scripts, engines) et tsconfig (options)', async () => {
    const pkg = (scripts: object, extra: object = {}) => JSON.stringify({ name: 'x', scripts, dependencies: { a: '1' }, ...extra }, null, 2);
    const r = await run(
      { 'package.json': pkg({ test: 'jest', build: 'tsc' }), 'tsconfig.json': '{ "compilerOptions": { "strict": false, "target": "ES2020" } }' },
      { 'package.json': pkg({ test: 'vitest run', lint: 'eslint .' }, { engines: { node: '>=20' } }), 'tsconfig.json': '{ "compilerOptions": { "strict": true, "target": "ES2022" } // jsonc\n}' },
    );
    expect(factsOf(r, 'package.json')).toEqual(['Script modifié : test (jest → vitest run)', 'Script ajouté : lint (eslint .)', 'Script retiré : build', 'engines.node : >=20 (ajouté)']);
    expect(factsOf(r, 'tsconfig.json')).toEqual(['compilerOptions.strict : false → true', 'compilerOptions.target : ES2020 → ES2022']);

    const depsOnly = await run({ 'package.json': pkg({ test: 'jest' }) }, { 'package.json': pkg({ test: 'jest' }, { dependencies: { a: '2' } }) });
    expect(depsOnly.items).toEqual([]);
  });

  it('YAML générique : chemins de clés, valeurs sensibles masquées, YAML invalide toléré', async () => {
    const r = await run(
      { 'config/app.yml': lines('server:', '  port: 3000', '  password: old-secret', 'features: [a]'), 'config/broken.yml': 'a: 1\n' },
      { 'config/app.yml': lines('server:', '  port: 8080', '  password: new-secret', 'features: [a, b]'), 'config/broken.yml': 'a: [1\n  b: : :\n' },
    );
    expect(factsOf(r, 'config/app.yml')).toEqual(['features : a → a, b', 'server.password : •••• → ••••', 'server.port : 3000 → 8080']);
    expect(r.items.find((i) => i.file === 'config/broken.yml')).toMatchObject({ category: 'config' });
  });

  it('aucune valeur sensible dans les faits : Secret K8s, .npmrc, .tfvars, chaîne de connexion', async () => {
    const secret = (data: string[]) => lines('apiVersion: v1', 'kind: Secret', 'metadata: { name: app }', 'type: Opaque', ...data);
    const values = ['K8sSigningMaterialXYZ987', 'c2VjcmV0LWNlcnQtbWF0ZXJpYWw=', '0f4e1c2a-aaaa-bbbb-cccc-1234567890ab', 'SqlServerPw4455', 'TfSigningKey7788'];
    const r = await run(
      {
        'k8s/secret.yaml': secret(['stringData:', '  SIGNING_MATERIAL: oldvalue']),
        '.npmrc': 'registry=https://registry.npmjs.org/\n',
        'appsettings.json': '{ "Logging": { "Level": "Info" } }\n',
        'infra/prod.tfvars': 'region = "eu-west-3"\n',
        'config/cache.yml': 'cache: { key: v1 }\n',
      },
      {
        'k8s/secret.yaml': secret(['stringData:', `  SIGNING_MATERIAL: ${values[0]}`, 'data:', `  tls.crt: ${values[1]}`]),
        '.npmrc': lines('registry=https://registry.npmjs.org/', `//registry.npmjs.org/:_authToken=${values[2]}`),
        'appsettings.json': JSON.stringify({ Logging: { Level: 'Info' }, ConnectionStrings: { Default: `Server=db;Database=app;Password=${values[3]};` } }) + '\n',
        'infra/prod.tfvars': lines('region = "eu-west-3"', `signing_key = "${values[4]}"`),
        'config/cache.yml': 'cache: { key: v2 }\n',
      },
    );
    expect(factsOf(r, 'k8s/secret.yaml')).toEqual(['Secret/app — data.tls.crt : •••• (ajouté)', 'Secret/app — stringData.SIGNING_MATERIAL : •••• → ••••']);
    expect(factsOf(r, '.npmrc')).toEqual(['//registry.npmjs.org/:_authToken : •••• (ajouté)']);
    expect(factsOf(r, 'appsettings.json')).toEqual(['ConnectionStrings.Default : •••• (ajouté)']);
    expect(factsOf(r, 'infra/prod.tfvars')).toEqual(['Variable signing_key : •••• (ajouté)']);
    // `key` seul (clé de cache) reste lisible.
    expect(factsOf(r, 'config/cache.yml')).toEqual(['cache.key : v1 → v2']);
    for (const v of values) expect(JSON.stringify(r)).not.toContain(v);
  });

  it('pyproject.toml : options d’outillage oui, dépendances non (onglet Dépendances) ; jeton masqué', async () => {
    const token = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');
    const r = await run(
      { 'pyproject.toml': lines('[project]', 'requires-python = ">=3.10"', 'dependencies = ["requests"]', '[tool.ruff]', 'line-length = 88'), Dockerfile: lines('FROM python:3.12', 'CMD ["serve"]') },
      {
        'pyproject.toml': lines('[project]', 'requires-python = ">=3.12"', 'dependencies = ["requests", "httpx"]', '[tool.ruff]', 'line-length = 100'),
        Dockerfile: lines('FROM python:3.12', `CMD ["serve", "--token", "${token}"]`),
      },
    );
    expect(factsOf(r, 'pyproject.toml')).toEqual(['project.requires-python : >=3.10 → >=3.12', 'tool.ruff.line-length : 88 → 100']);
    expect(factsOf(r, 'Dockerfile')).toEqual(['Commande de démarrage (CMD) : serve → serve --token ghp_****']);
    expect(JSON.stringify(r)).not.toContain(token);
  });

  it('variables d’environnement : .env.example, code, documentation manquante', async () => {
    const r = await run(
      { '.env.example': lines('DATABASE_URL=postgres://localhost/db', 'OLD_FLAG=1'), 'src/app.ts': 'export const a = 1;\n', 'src/legacy.ts': 'export const f = process.env.OLD_FLAG;\n' },
      {
        '.env.example': lines('DATABASE_URL=postgres://localhost/db', 'STRIPE_KEY=', '# OPTIONAL_DEBUG=1'),
        'src/app.ts': lines('export const a = 1;', 'export const url = process.env.DATABASE_URL;', 'export const key = process.env.STRIPE_KEY;', 'export const s = process.env.SENTRY_DSN;', 'export const d = process.env.OPTIONAL_DEBUG;', 'export const n = process.env.NODE_ENV;'),
      },
    );
    expect(r.envVars.map((v) => `${v.name} ${v.status} ${v.source} ${v.file}${v.documented === undefined ? '' : ` doc=${v.documented}`}`)).toEqual([
      'DATABASE_URL added code src/app.ts doc=true',
      'OLD_FLAG removed env .env.example',
      'OPTIONAL_DEBUG added code src/app.ts doc=true',
      'SENTRY_DSN added code src/app.ts doc=false',
      'STRIPE_KEY added code src/app.ts doc=true',
      'STRIPE_KEY added env .env.example',
    ]);
    expect(ids(r)).toEqual(['info infra.env-new:.env.example', 'warning infra.env-removed-used:OLD_FLAG', 'warning infra.env-undocumented:SENTRY_DSN']);
    expect(r.findings.find((f) => f.id === 'infra.env-undocumented:SENTRY_DSN')).toMatchObject({ file: 'src/app.ts', line: 4 });
  });

  it('variable retirée du modèle : seule une vraie lecture d’environnement compte, pas une constante homonyme', async () => {
    const base = { '.env.example': lines('PORT=3000', 'API_URL='), 'src/cfg.ts': 'export const api = process.env.API_URL;\n' };
    const constant = await run(base, { '.env.example': 'PORT=3000\n', 'src/cfg.ts': 'export const API_URL = "https://api.example.com";\n' });
    expect(constant.findings).toEqual([]);

    // Un autre fichier, inchangé, lit toujours la variable : le constat pointe sa ligne de lecture.
    const client = lines('// API_URL : voir la configuration', 'export const u = process.env.API_URL;');
    const stillRead = await run({ ...base, 'src/client.ts': client }, { '.env.example': 'PORT=3000\n', 'src/cfg.ts': 'export const API_URL = "https://api.example.com";\n' });
    expect(stillRead.findings).toMatchObject([{ id: 'infra.env-removed-used:API_URL', file: 'src/client.ts', line: 2 }]);
  });

  it('tri des fichiers indépendant de la locale (unités de code)', async () => {
    const r = await run({ 'config/a.yml': 'x: 1\n', 'config/B.yml': 'x: 1\n' }, { 'config/a.yml': 'x: 2\n', 'config/B.yml': 'x: 2\n' });
    expect(r.items.map((i) => i.file)).toEqual(['config/B.yml', 'config/a.yml']);
  });

  it('sans modèle .env.example : pas de constat « non documentée »', async () => {
    const r = await run({ 'src/a.ts': 'export {};\n' }, { 'src/a.ts': 'export const k = process.env.API_KEY;\n' });
    expect(r.envVars).toMatchObject([{ name: 'API_KEY', source: 'code', documented: false }]);
    expect(r.findings).toEqual([]);
  });

  it('ignore le code applicatif et reste déterministe', async () => {
    const base = { 'src/a.ts': 'export const a = 1;\n', Dockerfile: 'FROM node:20\n' };
    const head = { 'src/a.ts': 'export const a = 2;\n', Dockerfile: 'FROM node:20\nUSER node\n' };
    const [a, b] = await Promise.all([run(base, head), run(base, head)]);
    expect(a.items.map((i) => i.file)).toEqual(['Dockerfile']);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
