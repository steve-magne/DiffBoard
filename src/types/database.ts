import type { Finding } from './core.js';

export type DbEngine = 'sql' | 'prisma' | 'rails' | 'django' | 'knex' | 'typeorm' | 'drizzle' | 'sequelize' | 'alembic' | 'other';

export type DbOperationKind =
  | 'create_table'
  | 'drop_table'
  | 'rename_table'
  | 'add_column'
  | 'drop_column'
  | 'alter_column'
  | 'rename_column'
  | 'create_index'
  | 'drop_index'
  | 'add_constraint'
  | 'drop_constraint'
  | 'data'
  | 'raw';

export interface DbOperation {
  kind: DbOperationKind;
  table?: string;
  column?: string;
  detail: string;
  destructive: boolean;
  /** Risque de verrou / réécriture de table sur gros volume. */
  locking?: boolean;
  line?: number;
}

export interface DbMigration {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  engine: DbEngine;
  operations: DbOperation[];
}

export interface DbColumn {
  name: string;
  type?: string;
  nullable?: boolean;
  default?: string;
  primaryKey?: boolean;
  status: 'added' | 'removed' | 'modified' | 'unchanged';
  /** Description avant/après pour une colonne modifiée. */
  before?: string;
  after?: string;
}

export interface DbForeignKey {
  columns: string[];
  refTable: string;
  refColumns: string[];
  status: 'added' | 'removed' | 'unchanged';
}

export interface DbIndex {
  name: string;
  columns: string[];
  unique: boolean;
  status: 'added' | 'removed' | 'unchanged';
}

export interface DbTable {
  name: string;
  status: 'added' | 'modified' | 'dropped' | 'unchanged';
  columns: DbColumn[];
  foreignKeys: DbForeignKey[];
  indexes: DbIndex[];
  /** Fichiers source (schéma / migrations) qui définissent la table. */
  sources: string[];
}

export interface DatabaseResult {
  engines: DbEngine[];
  migrations: DbMigration[];
  /** Tables touchées par la PR + leurs voisines par clé étrangère (statut `unchanged`). */
  tables: DbTable[];
  /** Fichiers de code applicatif qui référencent les tables modifiées (requêtes, modèles). */
  usages: { table: string; files: string[] }[];
  findings: Finding[];
}
