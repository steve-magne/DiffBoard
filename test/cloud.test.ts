import { afterAll, describe, expect, it } from 'vitest';
import { attributeDiff, cloudService, isStateful, tfAttributes, tfReferences } from '../src/analyzers/cloud.js';
import { analyzeInfra } from '../src/analyzers/infra.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
const run = (base: Record<string, string | null>, head: Record<string, string | null>) => analyzeInfra(makeContext(base, head));

describe('services et attributs', () => {
  it('service AWS par préfixe le plus long, awscc, autres providers', () => {
    expect(cloudService('aws_bedrockagentcore_agent_runtime')).toEqual({ provider: 'aws', service: 'Bedrock AgentCore' });
    expect(cloudService('aws_bedrockagent_agent').service).toBe('Bedrock Agents');
    expect(cloudService('aws_bedrock_guardrail').service).toBe('Bedrock');
    expect(cloudService('awscc_bedrockagentcore_runtime')).toEqual({ provider: 'awscc', service: 'Bedrock AgentCore' });
    expect(cloudService('aws_iam_role_policy').service).toBe('IAM');
    expect(cloudService('aws_vpc_endpoint').service).toBe('PrivateLink');
    expect(cloudService('aws_s3_bucket_policy').service).toBe('S3');
    expect(cloudService('google_storage_bucket')).toEqual({ provider: 'google', service: 'google storage' });
    expect(cloudService('random_password').provider).toBe('random');
    expect(isStateful('aws_s3_bucket')).toBe(true);
    expect(isStateful('aws_s3_bucket_policy')).toBe(false);
    expect(isStateful('aws_bedrockagentcore_memory')).toBe(true);
  });

  it('attributs de premier niveau : blocs répétés, heredoc, commentaires, valeurs sensibles', () => {
    const raw = lines('  name = "a" # nom', '  ingress {', '    from_port = 80', '  }', '  ingress { from_port = 443 }', '  policy = <<EOF', '{ "a": "{" }', 'EOF', '  tags = {', '    env = "prod"', '  }');
    expect([...tfAttributes(raw).keys()]).toEqual(['name', 'ingress', 'ingress[1]', 'policy', 'tags']);
    expect(attributeDiff(lines('  runtime = "python3.11"', '  password = "a"', '  // x', '  memory_size = 128'), lines('  runtime = "python3.12"', '  password = "b"', '  timeout = 30'))).toEqual([
      { name: 'runtime', change: 'modified', before: '"python3.11"', after: '"python3.12"' },
      { name: 'password', change: 'modified', before: undefined, after: undefined },
      { name: 'timeout', change: 'added', after: '30' },
      { name: 'memory_size', change: 'removed', before: '128' },
    ]);
    expect([...tfReferences('role = aws_iam_role.agent.arn\nx = module.net.id\ny = data.aws_iam_policy_document.p.json\nz = var.my_var\nw = local.a_b.c')]).toEqual([
      'aws_iam_role.agent',
      'module.net',
      'data.aws_iam_policy_document.p',
    ]);
  });
});

describe('vue cloud', () => {
  const agentBase = lines(
    'resource "aws_iam_role" "agent" {',
    '  name = "agent"',
    '}',
    'resource "aws_bedrockagentcore_agent_runtime" "this" {',
    '  agent_runtime_name = "support"',
    '  role_arn           = aws_iam_role.agent.arn',
    '  container_uri      = "123.dkr.ecr.eu-west-1.amazonaws.com/agent:1"',
    '}',
    'resource "aws_bedrockagentcore_memory" "this" {',
    '  name = "support-memory"',
    '}',
    'resource "aws_cloudwatch_log_group" "runtime" {',
    '  name = "/agents/${aws_bedrockagentcore_agent_runtime.this.agent_runtime_name}"',
    '}',
  );
  const agentHead = lines(
    'resource "aws_iam_role" "agent" {',
    '  name = "agent"',
    '}',
    '# image mise à jour',
    'resource "aws_bedrockagentcore_agent_runtime" "this" {',
    '  agent_runtime_name = "support"',
    '  role_arn           = aws_iam_role.agent.arn',
    '  container_uri      = "123.dkr.ecr.eu-west-1.amazonaws.com/agent:2"',
    '}',
    'resource "aws_bedrockagentcore_gateway" "tools" {',
    '  name     = "tools"',
    '  role_arn = aws_iam_role.agent.arn',
    '}',
    'resource "aws_cloudwatch_log_group" "runtime" {',
    '  name = "/agents/${aws_bedrockagentcore_agent_runtime.this.agent_runtime_name}"',
    '}',
  );
  const stack = (extra = '') => lines('module "agent" {', '  source = "../../modules/agent"', '}', extra);
  const base = {
    'modules/agent/main.tf': agentBase,
    'envs/prod/main.tf': stack(lines('resource "aws_lambda_function" "proxy" {', '  function_name = "proxy"', '  environment { variables = { RUNTIME = module.agent.runtime_arn } }', '}')),
    'envs/staging/main.tf': stack(),
    'envs/dev/main.tf': lines('resource "aws_s3_bucket" "x" {', '  bucket = "x"', '}'),
  };

  it('monorepo : module AgentCore modifié, impact propagé aux stacks qui l’appellent', async () => {
    const r = await run(base, { 'modules/agent/main.tf': agentHead });
    const rows = r.cloud!.resources.map((x) => `${x.stack} ${x.change} ${x.address}${x.via.length ? ` ← ${x.via.join(',')}` : ''}`);
    expect(rows).toEqual([
      'envs/prod impacted aws_lambda_function.proxy ← module.agent',
      'envs/prod impacted module.agent ← modules/agent',
      'envs/staging impacted module.agent ← modules/agent',
      'modules/agent removed aws_bedrockagentcore_memory.this',
      'modules/agent modified aws_bedrockagentcore_agent_runtime.this',
      'modules/agent added aws_bedrockagentcore_gateway.tools',
      'modules/agent impacted aws_cloudwatch_log_group.runtime ← aws_bedrockagentcore_agent_runtime.this',
    ]);
    const runtime = r.cloud!.resources.find((x) => x.address === 'aws_bedrockagentcore_agent_runtime.this')!;
    expect(runtime).toMatchObject({ service: 'Bedrock AgentCore', file: 'modules/agent/main.tf', line: 5 });
    expect(runtime.attributes).toEqual([{ name: 'container_uri', change: 'modified', before: '"123.dkr.ecr.eu-west-1.amazonaws.com/agent:1"', after: '"123.dkr.ecr.eu-west-1.amazonaws.com/agent:2"' }]);
    expect(r.cloud!.resources.find((x) => x.change === 'removed')?.stateful).toBe(true);
    expect(r.cloud!.stacks).toEqual([
      { dir: 'envs/prod', root: true, direct: false, via: ['modules/agent'] },
      { dir: 'envs/staging', root: true, direct: false, via: ['modules/agent'] },
      { dir: 'modules/agent', root: false, direct: true, via: [] },
    ]);
    expect(r.findings.map((f) => `${f.severity} ${f.id}`).sort()).toEqual([
      'critical infra.tf-destroy:modules/agent/main.tf:resource:aws_bedrockagentcore_memory.this',
      'info infra.tf-module-impact:modules/agent',
    ]);
  });

  it('remplacement forcé d’une ressource à données, renommage par moved, mise en forme ignorée', async () => {
    const r = await run(
      { 'main.tf': lines('resource "aws_s3_bucket" "logs" {', '  bucket = "logs-v1"', '}', 'resource "aws_sqs_queue" "q" {', '  name = "q"', '}', 'resource "aws_iam_role" "r" {', '  name = "r"', '}') },
      { 'main.tf': lines('resource "aws_s3_bucket" "logs" {', '  bucket = "logs-v2"', '}', 'resource "aws_sqs_queue" "jobs" {', '  name = "q"', '}', 'moved {', '  from = aws_sqs_queue.q', '  to   = aws_sqs_queue.jobs', '}', 'resource "aws_iam_role" "r" {', '  # rôle', '  name   =   "r"', '}') },
    );
    expect(r.cloud!.resources.map((x) => `${x.change} ${x.address} ${x.replace ?? ''} ${x.via.join(',')}`.trim())).toEqual(['renamed aws_sqs_queue.jobs  aws_sqs_queue.q', 'modified aws_s3_bucket.logs bucket']);
    expect(r.cloud!.stacks).toEqual([{ dir: '.', root: true, direct: true, via: [] }]);
    expect(r.findings.map((f) => `${f.severity} ${f.id}`)).toEqual(['warning infra.tf-replace:main.tf:aws_s3_bucket.logs']);
  });

  it('aucune vue cloud sans fichier Terraform modifié', async () => {
    const r = await run({ 'a.yml': 'a: 1\n' }, { 'a.yml': 'a: 2\n' });
    expect(r.cloud).toBeUndefined();
  });
});
