import type { Finding } from './core.js';

export type InfraCategory = 'ci' | 'docker' | 'kubernetes' | 'helm' | 'terraform' | 'serverless' | 'env' | 'config' | 'build' | 'iac';

export interface InfraItem {
  file: string;
  category: InfraCategory;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Deterministic facts, e.g. “Base image: node:18 → node:22”. */
  facts: string[];
}

export interface EnvVarChange {
  name: string;
  status: 'added' | 'removed';
  file: string;
  /** `env`: declared in a .env* file; `code`: newly read by the code (process.env.X…). */
  source: 'env' | 'code';
  line?: number;
  /** For `source: code`: the variable appears in a .env.example template of the repository. */
  documented?: boolean;
}

/** Fate of a Terraform resource at the next `apply`; `impacted`: unchanged but depends on a change. */
export type CloudChange = 'added' | 'modified' | 'removed' | 'renamed' | 'impacted';

export interface CloudAttribute {
  name: string;
  change: 'added' | 'removed' | 'modified';
  /** Short single-line values only; never for a sensitive attribute. */
  before?: string;
  after?: string;
}

export interface CloudResource {
  /** Terraform address within its stack: `aws_s3_bucket.logs`, `data.aws_iam_policy_document.x`, `module.agent`. */
  address: string;
  /** Resource type (`aws_lambda_function`) or `module`. */
  type: string;
  /** Provider prefix: `aws`, `awscc`, `google`, `azurerm`…; `module` for a module call. */
  provider: string;
  /** Readable cloud service: “Lambda”, “Bedrock AgentCore”, “IAM”… */
  service: string;
  /** Terraform folder (root module or reusable module) that declares the resource. */
  stack: string;
  file: string;
  line?: number;
  change: CloudChange;
  /** Modified top-level attributes (`modified` resource). */
  attributes: CloudAttribute[];
  /** `renamed`: old address; `impacted`: addresses or folders of changed modules it depends on. */
  via: string[];
  /** Data-bearing resource (bucket, database, table, memory…): destroying it loses the data. */
  stateful?: boolean;
  /** Modified attributes known to force the destruction then recreation of the resource. */
  replace?: string[];
}

export interface CloudStack {
  dir: string;
  /** No other folder calls it as a module: stack applied directly (`terraform apply`). */
  root: boolean;
  /** Resources of this folder change in the PR. */
  direct: boolean;
  /** Changed module folders that reach it through `module { source = "../…" }` calls. */
  via: string[];
}

export interface CloudResult {
  resources: CloudResource[];
  stacks: CloudStack[];
}

export interface InfraResult {
  items: InfraItem[];
  envVars: EnvVarChange[];
  /** “Cloud architecture” view of the Terraform files; absent when the PR touches none. */
  cloud?: CloudResult;
  findings: Finding[];
}
