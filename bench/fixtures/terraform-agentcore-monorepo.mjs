// Terraform AWS monorepo: shared Bedrock AgentCore module called by two stacks (prod, staging).
// The PR changes the runtime image, adds a gateway, deletes the agent memory (data lost), renames an SQS queue
// through a moved block and renames the S3 bucket (forced replacement). Expected: critical destruction, replacement
// flagged, impacted stacks listed; no finding for the rename through moved nor for an added comment.
const lines = (...l) => l.join('\n') + '\n';

const stack = (env) =>
  lines(
    'module "agent" {',
    '  source = "../../modules/agent"',
    `  env    = "${env}"`,
    '}',
    'resource "aws_lambda_function" "proxy" {',
    `  function_name = "agent-proxy-${env}"`,
    '  environment {',
    '    variables = { RUNTIME_ARN = module.agent.runtime_arn }',
    '  }',
    '}',
  );

export const base = {
  'modules/agent/main.tf': lines(
    'variable "env" {}',
    'resource "aws_iam_role" "agent" {',
    '  name = "agent-${var.env}"',
    '}',
    'resource "aws_bedrockagentcore_agent_runtime" "this" {',
    '  agent_runtime_name = "support_${var.env}"',
    '  role_arn           = aws_iam_role.agent.arn',
    '  container_uri      = "123456789012.dkr.ecr.eu-west-1.amazonaws.com/agent:1.4.0"',
    '}',
    'resource "aws_bedrockagentcore_memory" "this" {',
    '  name                  = "support_memory_${var.env}"',
    '  event_expiry_duration = 30',
    '}',
    'resource "aws_sqs_queue" "q" {',
    '  name = "agent-jobs-${var.env}"',
    '}',
    'resource "aws_s3_bucket" "artifacts" {',
    '  bucket = "agent-artifacts-${var.env}"',
    '}',
    'output "runtime_arn" {',
    '  value = aws_bedrockagentcore_agent_runtime.this.agent_runtime_arn',
    '}',
  ),
  'envs/prod/main.tf': stack('prod'),
  'envs/staging/main.tf': stack('staging'),
  'envs/dev/main.tf': lines('resource "aws_s3_bucket" "sandbox" {', '  bucket = "agent-sandbox"', '}'),
};

export const head = {
  'modules/agent/main.tf': lines(
    'variable "env" {}',
    '# Execution role shared by the runtime and the gateway',
    'resource "aws_iam_role" "agent" {',
    '  name = "agent-${var.env}"',
    '}',
    'resource "aws_bedrockagentcore_agent_runtime" "this" {',
    '  agent_runtime_name = "support_${var.env}"',
    '  role_arn           = aws_iam_role.agent.arn',
    '  container_uri      = "123456789012.dkr.ecr.eu-west-1.amazonaws.com/agent:1.5.0"',
    '}',
    'resource "aws_bedrockagentcore_gateway" "tools" {',
    '  name     = "support-tools-${var.env}"',
    '  role_arn = aws_iam_role.agent.arn',
    '}',
    'resource "aws_sqs_queue" "jobs" {',
    '  name = "agent-jobs-${var.env}"',
    '}',
    'moved {',
    '  from = aws_sqs_queue.q',
    '  to   = aws_sqs_queue.jobs',
    '}',
    'resource "aws_s3_bucket" "artifacts" {',
    '  bucket = "agent-artifacts-v2-${var.env}"',
    '}',
    'output "runtime_arn" {',
    '  value = aws_bedrockagentcore_agent_runtime.this.agent_runtime_arn',
    '}',
  ),
};

export const expected = {
  tags: { persona: ['devops'], tech: ['terraform', 'aws'] },
  must: [
    'critical:infra.tf-destroy:modules/agent/main.tf:resource:aws_bedrockagentcore_memory.this',
    'warning:infra.tf-replace:modules/agent/main.tf:aws_s3_bucket.artifacts',
    'info:infra.tf-module-impact:modules/agent',
  ],
  mustNot: ['infra.tf-destroy:*aws_sqs_queue*', 'infra.tf-destroy:*aws_iam_role*', 'infra.tf-replace:*aws_iam_role*'],
  maxFindings: 4,
  level: 'medium',
};
