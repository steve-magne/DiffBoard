// Vue « architecture cloud » des PR Terraform : chaque ressource créée, modifiée, renommée ou détruite au prochain
// `apply`, rangée par service (AWS en priorité : Bedrock AgentCore, Lambda, S3, IAM…) et par stack, puis l'impact
// propagé aux ressources qui la référencent et aux stacks qui appellent un module modifié (monorepo).
// Lecture par regex et comptage d'accolades, sans `terraform plan` ni accès réseau : tout reste déterministe.

import { posix } from 'node:path';
import type { AnalysisContext } from '../context.js';
import { tr } from '../i18n.js';
import type { CloudAttribute, CloudResource, CloudResult, CloudStack, Finding } from '../types/index.js';
import { redact } from './security.js';
import { cmp, finding } from './util.js';

export interface TfBlock {
  key: string;
  type: string;
  label: string;
  /** Corps sur une ligne (espaces fusionnés), pour comparer deux versions. */
  body: string;
  /** Corps brut, pour les attributs et les références. */
  raw: string;
  line: number;
}

/** ponytail: blocs de premier niveau repérés par regex + comptage d'accolades (pas de parseur HCL). */
export function parseTerraform(text: string | undefined): { blocks: TfBlock[]; moved: Map<string, string> } {
  const blocks: TfBlock[] = [];
  const moved = new Map<string, string>();
  const src = text ?? '';
  const re = /^(resource|data|module|variable|output|provider|moved)\s*(?:"([^"]+)"\s*)?(?:"([^"]+)"\s*)?\{/gm;
  for (const m of src.matchAll(re)) {
    let depth = 0;
    let end = m.index! + m[0].length - 1;
    for (; end < src.length; end++) {
      if (src[end] === '{') depth++;
      else if (src[end] === '}' && --depth === 0) break;
    }
    const raw = src.slice(m.index! + m[0].length, end);
    const body = raw.replace(/\s+/g, ' ').trim();
    if (m[1] === 'moved') {
      // moved { from = aws_instance.old  to = aws_instance.new } : l'ancienne adresse n'est pas détruite.
      const from = /from\s*=\s*([\w.[\]"-]+)/.exec(body)?.[1];
      const to = /\bto\s*=\s*([\w.[\]"-]+)/.exec(body)?.[1];
      if (from) moved.set(from, to ?? '');
      continue;
    }
    const label = m[3] ? `${m[2]}.${m[3]}` : (m[2] ?? '?');
    blocks.push({ key: `${m[1]}:${label}`, type: m[1], label, body, raw, line: src.slice(0, m.index!).split('\n').length });
  }
  return { blocks, moved };
}

// ───────────────────────────── services ─────────────────────────────

/** Préfixe de type AWS (après `aws_` ou `awscc_`) → service. Le préfixe le plus long l'emporte. */
const AWS_SERVICES: Record<string, string> = {
  bedrockagentcore: 'Bedrock AgentCore', bedrockagent: 'Bedrock Agents', bedrock: 'Bedrock',
  sagemaker: 'SageMaker', kendra: 'Kendra', comprehend: 'Comprehend', lex: 'Lex', lexv2models: 'Lex', rekognition: 'Rekognition', transcribe: 'Transcribe', polly: 'Polly',
  lambda: 'Lambda', sfn: 'Step Functions', stepfunctions: 'Step Functions', apprunner: 'App Runner', batch: 'Batch', amplify: 'Amplify', elastic_beanstalk: 'Elastic Beanstalk',
  ecs: 'ECS', ecr: 'ECR', ecrpublic: 'ECR', eks: 'EKS',
  instance: 'EC2', ec2: 'EC2', ami: 'EC2', launch_template: 'EC2', launch_configuration: 'EC2', key_pair: 'EC2', eip: 'EC2', network_interface: 'EC2', placement_group: 'EC2', spot: 'EC2', ebs: 'EBS',
  autoscaling: 'Auto Scaling', appautoscaling: 'Application Auto Scaling',
  vpc: 'VPC', subnet: 'VPC', route: 'VPC', route_table: 'VPC', internet_gateway: 'VPC', egress_only_internet_gateway: 'VPC', nat_gateway: 'VPC', security_group: 'VPC', network_acl: 'VPC', flow_log: 'VPC', default_vpc: 'VPC', default_subnet: 'VPC', default_security_group: 'VPC', default_route_table: 'VPC', default_network_acl: 'VPC',
  vpc_endpoint: 'PrivateLink', ec2_transit_gateway: 'Transit Gateway', vpn: 'VPN', customer_gateway: 'VPN', networkfirewall: 'Network Firewall',
  lb: 'Elastic Load Balancing', alb: 'Elastic Load Balancing', elb: 'Elastic Load Balancing', elasticloadbalancingv2: 'Elastic Load Balancing',
  route53: 'Route 53', route53domains: 'Route 53', cloudfront: 'CloudFront', acm: 'ACM', acmpca: 'ACM', globalaccelerator: 'Global Accelerator', wafv2: 'WAF', waf: 'WAF', wafregional: 'WAF', shield: 'Shield',
  api_gateway: 'API Gateway', apigateway: 'API Gateway', apigatewayv2: 'API Gateway', appsync: 'AppSync', service_discovery: 'Cloud Map', servicediscovery: 'Cloud Map',
  s3: 'S3', s3control: 'S3', s3tables: 'S3 Tables', s3vectors: 'S3 Vectors', efs: 'EFS', fsx: 'FSx', backup: 'AWS Backup', datasync: 'DataSync', transfer: 'Transfer Family',
  dynamodb: 'DynamoDB', db: 'RDS', rds: 'RDS', docdb: 'DocumentDB', neptune: 'Neptune', elasticache: 'ElastiCache', memorydb: 'MemoryDB', redshift: 'Redshift', dax: 'DynamoDB',
  opensearch: 'OpenSearch', elasticsearch: 'OpenSearch', opensearchserverless: 'OpenSearch Serverless', glue: 'Glue', athena: 'Athena', lakeformation: 'Lake Formation', quicksight: 'QuickSight',
  sqs: 'SQS', sns: 'SNS', cloudwatch_event: 'EventBridge', events: 'EventBridge', scheduler: 'EventBridge Scheduler', pipes: 'EventBridge Pipes', kinesis: 'Kinesis', kinesisfirehose: 'Kinesis', msk: 'MSK', mq: 'Amazon MQ',
  cloudwatch: 'CloudWatch', cloudwatch_log: 'CloudWatch Logs', logs: 'CloudWatch Logs', cloudtrail: 'CloudTrail', xray: 'X-Ray', grafana: 'Managed Grafana', prometheus: 'Managed Prometheus',
  iam: 'IAM', ssoadmin: 'IAM Identity Center', identitystore: 'IAM Identity Center', kms: 'KMS', secretsmanager: 'Secrets Manager', ssm: 'Systems Manager', cognito: 'Cognito', verifiedpermissions: 'Verified Permissions',
  organizations: 'Organizations', guardduty: 'GuardDuty', securityhub: 'Security Hub', config: 'AWS Config', inspector2: 'Inspector', macie2: 'Macie',
  ses: 'SES', sesv2: 'SES', appconfig: 'AppConfig', codebuild: 'CodeBuild', codepipeline: 'CodePipeline', codedeploy: 'CodeDeploy', codecommit: 'CodeCommit', codestarconnections: 'CodeStar Connections', codeartifact: 'CodeArtifact',
  caller_identity: 'STS', region: 'AWS', partition: 'AWS', availability_zones: 'EC2',
};

/** Providers utilitaires : aucune ressource cloud derrière. */
const UTILITY = new Set(['random', 'null', 'terraform', 'local', 'tls', 'archive', 'time', 'external', 'http', 'template', 'cloudinit']);

export function cloudService(type: string): { provider: string; service: string } {
  if (type === 'module') return { provider: 'module', service: 'Module' };
  const i = type.indexOf('_');
  const provider = i < 0 ? type : type.slice(0, i);
  const rest = i < 0 ? '' : type.slice(i + 1);
  if (UTILITY.has(provider)) return { provider, service: tr('Utilitaires Terraform', 'Terraform utilities') };
  if (provider === 'aws' || provider === 'awscc') {
    let best = '';
    for (const k of Object.keys(AWS_SERVICES)) if ((rest === k || rest.startsWith(`${k}_`)) && k.length > best.length) best = k;
    return { provider, service: best ? AWS_SERVICES[best] : rest.split('_')[0] };
  }
  return { provider, service: `${provider} ${rest.split('_')[0]}`.trim() };
}

/** Ressources qui portent des données : leur destruction ou leur remplacement les perd (type sans préfixe provider). */
const STATEFUL =
  /^(s3_bucket|dynamodb_(global_)?table|db_instance|rds_(cluster|db_instance|db_cluster)|docdb_cluster|neptune_cluster|elasticache_(cluster|replication_group)|memorydb_cluster|redshift_cluster|opensearch_domain|elasticsearch_domain|opensearchserverless_collection|efs_file_system|fsx_\w+_file_system|ebs_volume|kms_key|secretsmanager_secret|cognito_user_pool|ecr_repository|kinesis_stream|sqs_queue|msk_cluster|backup_vault|cloudwatch_log_group|logs_log_group|glue_catalog_database|bedrockagentcore_memory|s3tables_table_bucket|s3vectors_vector_bucket)$/;

export function isStateful(type: string): boolean {
  const m = /^(aws|awscc)_(.+)$/.exec(type);
  return !!m && STATEFUL.test(m[2]);
}

/**
 * Attributs dont la modification force le remplacement d'une ressource à données (provider aws).
 * ponytail: liste réduite aux cas sûrs ; `terraform plan` reste la référence (« must be replaced »).
 */
const FORCE_NEW: Record<string, string[]> = {
  aws_s3_bucket: ['bucket', 'bucket_prefix'],
  aws_dynamodb_table: ['name', 'hash_key', 'range_key'],
  aws_db_instance: ['identifier', 'storage_encrypted', 'kms_key_id'],
  aws_rds_cluster: ['cluster_identifier', 'storage_encrypted', 'kms_key_id'],
  aws_efs_file_system: ['creation_token', 'encrypted'],
  aws_ecr_repository: ['name'],
  aws_sqs_queue: ['name', 'fifo_queue'],
  aws_kinesis_stream: ['name'],
  aws_cloudwatch_log_group: ['name'],
  aws_secretsmanager_secret: ['name'],
  aws_opensearch_domain: ['domain_name'],
  aws_elasticache_replication_group: ['replication_group_id'],
  aws_elasticache_cluster: ['cluster_id'],
  aws_cognito_user_pool: ['username_attributes', 'alias_attributes'],
};

// ───────────────────────────── attributs ─────────────────────────────

const SENSITIVE = /pass(word|wd)?|secret|token|credential|private|api[_-]?key|auth|user_data/i;
const MAX_VALUE = 60;

/** Ligne sans commentaire, et sa version aux chaînes vidées (mêmes positions) pour compter les accolades. */
function codeOf(line: string): { text: string; code: string } {
  const blanked = line.replace(/"(?:[^"\\]|\\.)*"/g, (m) => `"${' '.repeat(m.length - 2)}"`);
  const cut = blanked.search(/#|\/\//);
  return cut < 0 ? { text: line, code: blanked } : { text: line.slice(0, cut), code: blanked.slice(0, cut) };
}

/**
 * Attributs et blocs imbriqués de premier niveau d'un corps de bloc → texte normalisé (commentaires retirés).
 * Blocs répétés (`ingress { }` ×2) : `ingress`, `ingress[1]`… ; `dynamic "x" { }` : `dynamic.x`.
 * ponytail: chaînes neutralisées pour compter les accolades ; un heredoc est lu jusqu'à son marqueur.
 */
export function tfAttributes(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  let entry: string[] = [];
  let depth = 0;
  let heredoc: string | undefined;
  const flush = () => {
    const text = entry.join('\n').trim();
    entry = [];
    const m = /^(dynamic\s+"([\w-]+)"|[\w-]+)/.exec(text);
    if (!m) return;
    const base = m[2] ? `dynamic.${m[2]}` : m[1];
    let key = base;
    for (let i = 1; out.has(key); i++) key = `${base}[${i}]`;
    out.set(key, text.replace(/\s+/g, ' '));
  };
  for (const line of raw.split('\n')) {
    if (heredoc) {
      entry.push(line);
      if (line.trim() === heredoc) heredoc = undefined;
      if (!heredoc && depth === 0) flush();
      continue;
    }
    const { text, code } = codeOf(line);
    if (!code.trim() && !entry.length) continue;
    entry.push(text.trimEnd());
    for (const c of code) {
      if (c === '{' || c === '[' || c === '(') depth++;
      else if (c === '}' || c === ']' || c === ')') depth = Math.max(0, depth - 1);
    }
    const h = /<<-?\s*(\w+)\s*$/.exec(code);
    if (h) {
      heredoc = h[1];
      continue;
    }
    if (depth === 0) flush();
  }
  if (entry.length) flush();
  return out;
}

/** Valeur courte d'un attribut `nom = valeur` ; rien pour un bloc, un heredoc ou un attribut sensible. */
function shortValue(name: string, text: string | undefined): string | undefined {
  if (!text || SENSITIVE.test(name)) return undefined;
  const m = /^[\w-]+\s*=\s*(.+)$/.exec(text);
  if (!m || m[1].includes('<<')) return undefined;
  const v = redact(m[1].trim());
  return v.length > MAX_VALUE ? `${v.slice(0, MAX_VALUE - 1)}…` : v;
}

export function attributeDiff(before: string, after: string): CloudAttribute[] {
  const b = tfAttributes(before);
  const a = tfAttributes(after);
  const out: CloudAttribute[] = [];
  for (const [k, v] of a) {
    if (!b.has(k)) out.push({ name: k, change: 'added', after: shortValue(k, v) });
    else if (b.get(k) !== v) out.push({ name: k, change: 'modified', before: shortValue(k, b.get(k)), after: shortValue(k, v) });
  }
  for (const [k, v] of b) if (!a.has(k)) out.push({ name: k, change: 'removed', before: shortValue(k, v) });
  return out;
}

// ───────────────────────────── stacks et références ─────────────────────────────

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const isTf = (p: string) => p.endsWith('.tf');

function addressOf(b: TfBlock): string | undefined {
  if (b.type === 'resource') return b.label;
  if (b.type === 'data') return `data.${b.label}`;
  if (b.type === 'module') return `module.${b.label}`;
  return undefined;
}

/** Adresses citées dans un corps : `aws_iam_role.x`, `data.aws_iam_policy_document.y`, `module.z`. */
export function tfReferences(raw: string): Set<string> {
  const out = new Set<string>();
  for (const m of raw.matchAll(/(?<![\w.])(module\.[\w-]+|data\.[a-z][\w]*\.[\w-]+|[a-z][a-z0-9]*_\w+\.[\w-]+)/g)) out.add(m[1]);
  return out;
}

interface Located {
  block: TfBlock;
  file: string;
}

function stackBlocks(paths: string[], dir: string, read: (p: string) => string | undefined) {
  const blocks = new Map<string, Located>();
  const moved = new Map<string, string>();
  for (const p of paths) {
    if (!isTf(p) || dirOf(p) !== dir) continue;
    const parsed = parseTerraform(read(p));
    for (const b of parsed.blocks) {
      const address = addressOf(b);
      if (address && !blocks.has(address)) blocks.set(address, { block: b, file: p });
    }
    for (const [from, to] of parsed.moved) moved.set(from, to);
  }
  return { blocks, moved };
}

function resource(address: string, loc: Located, dir: string, change: CloudResource['change'], extra: Partial<CloudResource> = {}): CloudResource {
  const type = loc.block.type === 'module' ? 'module' : loc.block.label.split('.')[0];
  const r: CloudResource = { address, type, ...cloudService(type), stack: dir || '.', file: loc.file, line: loc.block.line, change, attributes: [], via: [], ...extra };
  if (loc.block.type === 'resource' && isStateful(type)) r.stateful = true;
  return r;
}

/** Appels de modules locaux du dépôt (head) : dossier du module → appelants. */
function moduleCallers(ctx: AnalysisContext): Map<string, { dir: string; address: string; loc: Located }[]> {
  const callers = new Map<string, { dir: string; address: string; loc: Located }[]>();
  for (const p of ctx.headPaths) {
    if (!isTf(p) || p.includes('/.terraform/')) continue;
    const text = ctx.readHead(p);
    if (!text?.includes('module')) continue;
    for (const b of parseTerraform(text).blocks) {
      if (b.type !== 'module') continue;
      const src = /\bsource\s*=\s*"(\.{1,2}\/[^"]*)"/.exec(b.raw)?.[1];
      if (!src) continue;
      const target = posix.normalize(posix.join(dirOf(p) || '.', src)).replace(/\/$/, '').replace(/^\.$/, '');
      const list = callers.get(target) ?? [];
      list.push({ dir: dirOf(p), address: `module.${b.label}`, loc: { block: b, file: p } });
      callers.set(target, list);
    }
  }
  return callers;
}

// ───────────────────────────── analyse ─────────────────────────────

export function analyzeCloud(ctx: AnalysisContext, findings: Finding[]): CloudResult | undefined {
  const changed = ctx.files.filter((f) => !f.binary && /\.(tf|tfvars)$/.test(f.path) && !f.path.includes('/.terraform/'));
  if (!changed.length) return undefined;

  const direct = new Set<string>();
  for (const f of changed) {
    direct.add(dirOf(f.path));
    if (f.oldPath) direct.add(dirOf(f.oldPath));
  }

  // Propagation par les appels de modules : un module modifié touche chaque stack qui l'appelle, de proche en proche.
  const callers = moduleCallers(ctx);
  const reached = new Map<string, Set<string>>();
  const moduleImpact = new Map<string, Map<string, { loc: Located; via: Set<string> }>>();
  const queue = [...direct];
  for (let i = 0; i < queue.length; i++) {
    const dir = queue[i];
    for (const c of callers.get(dir) ?? []) {
      const set = reached.get(c.dir) ?? new Set<string>();
      set.add(dir);
      reached.set(c.dir, set);
      const byAddress = moduleImpact.get(c.dir) ?? new Map();
      const entry = byAddress.get(c.address) ?? { loc: c.loc, via: new Set<string>() };
      entry.via.add(dir || '.');
      byAddress.set(c.address, entry);
      moduleImpact.set(c.dir, byAddress);
      if (!direct.has(c.dir) && !queue.includes(c.dir)) queue.push(c.dir);
    }
  }

  const resources: CloudResource[] = [];
  for (const dir of [...new Set(queue)].sort(cmp)) {
    const base = stackBlocks(ctx.basePaths, dir, ctx.readBase);
    const head = stackBlocks(ctx.headPaths, dir, ctx.readHead);
    const touched = new Map<string, CloudResource>();
    if (direct.has(dir)) {
      const renamedTo = new Map([...head.moved].filter(([from]) => base.blocks.has(from) && !head.blocks.has(from)).map(([from, to]) => [to, from]));
      for (const [address, loc] of head.blocks) {
        const old = base.blocks.get(address);
        if (!old) {
          const from = renamedTo.get(address);
          touched.set(address, resource(address, loc, dir, from ? 'renamed' : 'added', { via: from ? [from] : [] }));
          continue;
        }
        if (old.block.body === loc.block.body) continue;
        const attributes = attributeDiff(old.block.raw, loc.block.raw);
        if (!attributes.length) continue; // commentaires ou mise en forme seulement
        const r = resource(address, loc, dir, 'modified', { attributes });
        const forced = (FORCE_NEW[r.type] ?? []).filter((a) => attributes.some((x) => x.name === a && x.change !== 'added'));
        if (forced.length) {
          r.replace = forced;
          if (r.stateful) {
            findings.push(
              finding('infra', 'warning', `tf-replace:${loc.file}:${address}`, tr(`Remplacement probable d'une ressource à données : ${address}`, `Likely replacement of a data-bearing resource: ${address}`), {
                detail: tr(
                  `Modifier ${forced.join(', ')} force la destruction puis la recréation de la ressource : ses données actuelles seraient perdues. Vérifier avec terraform plan (« must be replaced ») et prévoir une migration.`,
                  `Changing ${forced.join(', ')} forces the resource to be destroyed then recreated: its current data would be lost. Check with terraform plan (“must be replaced”) and plan a migration.`,
                ),
                file: loc.file,
                line: loc.block.line,
              }),
            );
          }
        }
        touched.set(address, r);
      }
      for (const [address, loc] of base.blocks) {
        if (head.blocks.has(address) || head.moved.has(address)) continue;
        touched.set(address, resource(address, loc, dir, 'removed', { line: undefined }));
      }
    }
    // Appels de modules modifiés en aval : l'appel est impacté même si son bloc n'a pas changé.
    for (const [address, { loc, via }] of moduleImpact.get(dir) ?? []) {
      if (!touched.has(address) && head.blocks.has(address)) touched.set(address, resource(address, loc, dir, 'impacted', { via: [...via].sort(cmp) }));
    }
    // Un niveau de références : ce qui cite une ressource changée dans la même stack.
    // ponytail: pas de fermeture transitive ni de suivi des variables modifiées (var.x), `terraform plan` les donne.
    const sources = new Set(touched.keys());
    for (const [address, loc] of head.blocks) {
      if (touched.has(address)) continue;
      const via = [...tfReferences(loc.block.raw)].filter((a) => sources.has(a) && a !== address).sort(cmp);
      if (via.length) touched.set(address, resource(address, loc, dir, 'impacted', { via }));
    }
    resources.push(...touched.values());
  }

  const stacks: CloudStack[] = queue
    .filter((d, i) => queue.indexOf(d) === i)
    .map((dir) => ({ dir: dir || '.', root: !callers.has(dir), direct: direct.has(dir), via: [...(reached.get(dir) ?? [])].map((d) => d || '.').sort(cmp) }))
    .sort((a, b) => cmp(a.dir, b.dir));

  // Module partagé modifié : les stacks racines qui l'appliquent sont listées pour la revue.
  for (const dir of [...direct].sort(cmp)) {
    if (!callers.has(dir)) continue;
    const roots = stacks.filter((s) => s.root && !s.direct && reachesFrom(dir, s.dir, callers)).map((s) => s.dir);
    if (!roots.length) continue;
    const file = changed.find((f) => dirOf(f.path) === dir)?.path;
    findings.push(
      finding('infra', 'info', `tf-module-impact:${dir || '.'}`, tr(`Module Terraform partagé modifié : ${dir || '.'} (${roots.length} stack${roots.length > 1 ? 's' : ''} impactée${roots.length > 1 ? 's' : ''})`, `Shared Terraform module changed: ${dir || '.'} (${roots.length} stack${roots.length > 1 ? 's' : ''} impacted)`), {
        detail: tr(`Le prochain apply de ${roots.join(', ')} appliquera ce changement : relire le plan de chaque stack.`, `The next apply of ${roots.join(', ')} will apply this change: review each stack’s plan.`),
        file,
      }),
    );
  }

  const ORDER = { removed: 0, renamed: 1, modified: 2, added: 3, impacted: 4 };
  resources.sort((a, b) => cmp(a.stack, b.stack) || ORDER[a.change] - ORDER[b.change] || cmp(a.address, b.address));
  return { resources, stacks };
}

function reachesFrom(moduleDir: string, rootDir: string, callers: Map<string, { dir: string }[]>): boolean {
  const seen = new Set([moduleDir]);
  const queue = [moduleDir];
  for (let i = 0; i < queue.length; i++) {
    for (const c of callers.get(queue[i]) ?? []) {
      if ((c.dir || '.') === rootDir) return true;
      if (!seen.has(c.dir)) seen.add(c.dir) && queue.push(c.dir);
    }
  }
  return false;
}
