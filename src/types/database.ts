import type { Finding } from './core.js';

export type DbEngine = 'sql' | 'prisma' | 'rails' | 'django' | 'knex' | 'typeorm' | 'drizzle' | 'sequelize' | 'alembic' | 'other';

/** SQL dialect inferred from the repository (Prisma provider, migration syntax, configuration). */
export type DbDialect = 'postgresql' | 'mysql' | 'sqlite' | 'unknown';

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
  /** Risk of lock / table rewrite on large volumes. */
  locking?: boolean;
  line?: number;
  /** Nom de l'index (create_index / drop_index). */
  index?: string;
  /** Original statement (SQL or migration call), compacted and truncated. */
  statement?: string;
}

export interface DbMigration {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  engine: DbEngine;
  operations: DbOperation[];
  /** Former path of a renamed / moved migration. */
  oldPath?: string;
  /** The format is not analyzed (Liquibase, custom script…): only metadata is known. */
  unparsed?: boolean;
}

/** Declarative schema file (Prisma, db/schema.rb, structure.sql, Drizzle) changed by the PR. */
export interface DbSchemaFile {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  engine: DbEngine;
  /** Operations inferred from the schema diff between base and head. */
  operations: DbOperation[];
}

export interface DbColumn {
  name: string;
  type?: string;
  nullable?: boolean;
  default?: string;
  primaryKey?: boolean;
  status: 'added' | 'removed' | 'modified' | 'unchanged';
  /** Before/after description of a changed column. */
  before?: string;
  after?: string;
  /** Former name of a renamed column. */
  previousName?: string;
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
  /** Source files (schema / migrations) defining the table. */
  sources: string[];
  /** ORM model name when it differs from the table name (e.g. `User` for `users`). */
  model?: string;
  /** Former name of a renamed table. */
  previousName?: string;
}

/** Application code files (excluding tests and migrations) referencing a table, or a disappearing column. */
export interface DbUsage {
  table: string;
  /** Set for a dropped or renamed column still referenced. */
  column?: string;
  /** `removed` / `renamed`: reference to a disappearing element (likely breakage). */
  reason?: 'removed' | 'renamed';
  /** 10 files at most, sorted. */
  files: string[];
  /** Total number of files concerned (may exceed `files.length`). */
  total?: number;
}

export interface DatabaseResult {
  engines: DbEngine[];
  dialect: DbDialect;
  migrations: DbMigration[];
  /** Changed declarative schemas (excluding migrations). */
  schemas: DbSchemaFile[];
  /** Tables touched by the PR + their foreign key neighbors (status `unchanged`). */
  tables: DbTable[];
  /** Application code files referencing the changed tables (queries, models). */
  usages: DbUsage[];
  findings: Finding[];
}
