import type { Finding } from './core.js';

export type InfraCategory = 'ci' | 'docker' | 'kubernetes' | 'helm' | 'terraform' | 'serverless' | 'env' | 'config' | 'build' | 'iac';

export interface InfraItem {
  file: string;
  category: InfraCategory;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Faits déterministes, ex. « Image de base : node:18 → node:22 ». */
  facts: string[];
}

export interface EnvVarChange {
  name: string;
  status: 'added' | 'removed';
  file: string;
  /** `env` : déclarée dans un fichier .env* ; `code` : nouvellement lue par le code (process.env.X…). */
  source: 'env' | 'code';
  line?: number;
  /** Pour `source: code` : la variable figure dans un modèle .env.example du dépôt. */
  documented?: boolean;
}

/** Sort d'une ressource Terraform au prochain `apply` ; `impacted` : inchangée mais dépend d'un changement. */
export type CloudChange = 'added' | 'modified' | 'removed' | 'renamed' | 'impacted';

export interface CloudAttribute {
  name: string;
  change: 'added' | 'removed' | 'modified';
  /** Valeurs courtes sur une ligne uniquement ; jamais pour un attribut sensible. */
  before?: string;
  after?: string;
}

export interface CloudResource {
  /** Adresse Terraform dans sa stack : `aws_s3_bucket.logs`, `data.aws_iam_policy_document.x`, `module.agent`. */
  address: string;
  /** Type de ressource (`aws_lambda_function`) ou `module`. */
  type: string;
  /** Préfixe du provider : `aws`, `awscc`, `google`, `azurerm`… ; `module` pour un appel de module. */
  provider: string;
  /** Service cloud lisible : « Lambda », « Bedrock AgentCore », « IAM »… */
  service: string;
  /** Dossier Terraform (root module ou module réutilisable) qui déclare la ressource. */
  stack: string;
  file: string;
  line?: number;
  change: CloudChange;
  /** Attributs de premier niveau modifiés (ressource `modified`). */
  attributes: CloudAttribute[];
  /** `renamed` : ancienne adresse ; `impacted` : adresses ou dossiers de modules changés dont elle dépend. */
  via: string[];
  /** Ressource qui porte des données (bucket, base, table, mémoire…) : sa destruction les perd. */
  stateful?: boolean;
  /** Attributs modifiés connus pour forcer la destruction puis la recréation de la ressource. */
  replace?: string[];
}

export interface CloudStack {
  dir: string;
  /** Aucun autre dossier ne l'appelle comme module : stack appliquée directement (`terraform apply`). */
  root: boolean;
  /** Des ressources de ce dossier changent dans la PR. */
  direct: boolean;
  /** Dossiers de modules modifiés qui l'atteignent par des appels `module { source = "../…" }`. */
  via: string[];
}

export interface CloudResult {
  resources: CloudResource[];
  stacks: CloudStack[];
}

export interface InfraResult {
  items: InfraItem[];
  envVars: EnvVarChange[];
  /** Vue « architecture cloud » des fichiers Terraform ; absente quand la PR n'en touche aucun. */
  cloud?: CloudResult;
  findings: Finding[];
}
