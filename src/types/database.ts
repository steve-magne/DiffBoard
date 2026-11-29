import type { Finding } from './core.js';

export type DbEngine = 'sql' | 'prisma' | 'rails' | 'django' | 'knex' | 'typeorm' | 'drizzle' | 'sequelize' | 'alembic' | 'other';

/** Dialecte SQL déduit du dépôt (provider Prisma, syntaxe des migrations, configuration). */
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
  /** Risque de verrou / réécriture de table sur gros volume. */
  locking?: boolean;
  line?: number;
  /** Nom de l'index (create_index / drop_index). */
  index?: string;
  /** Instruction d'origine (SQL ou appel de migration), compactée et tronquée. */
  statement?: string;
}

export interface DbMigration {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  engine: DbEngine;
  operations: DbOperation[];
  /** Ancien chemin d'une migration renommée / déplacée. */
  oldPath?: string;
  /** Le format n'est pas analysé (Liquibase, script maison…) : seules les métadonnées sont connues. */
  unparsed?: boolean;
}

/** Fichier de schéma déclaratif (Prisma, db/schema.rb, structure.sql, Drizzle) modifié par la PR. */
export interface DbSchemaFile {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  engine: DbEngine;
  /** Opérations déduites du diff du schéma entre la base et le head. */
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
  /** Ancien nom d'une colonne renommée. */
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
  /** Fichiers source (schéma / migrations) qui définissent la table. */
  sources: string[];
  /** Nom du modèle ORM quand il diffère du nom de table (ex. `User` pour `users`). */
  model?: string;
  /** Ancien nom d'une table renommée. */
  previousName?: string;
}

/** Fichiers de code applicatif (hors tests et migrations) qui référencent une table, ou une colonne qui disparaît. */
export interface DbUsage {
  table: string;
  /** Renseigné pour une colonne supprimée ou renommée encore référencée. */
  column?: string;
  /** `removed` / `renamed` : référence vers un élément qui disparaît (probable casse). */
  reason?: 'removed' | 'renamed';
  /** 10 fichiers au plus, triés. */
  files: string[];
  /** Nombre total de fichiers concernés (peut dépasser `files.length`). */
  total?: number;
}

export interface DatabaseResult {
  engines: DbEngine[];
  dialect: DbDialect;
  migrations: DbMigration[];
  /** Schémas déclaratifs modifiés (hors migrations). */
  schemas: DbSchemaFile[];
  /** Tables touchées par la PR + leurs voisines par clé étrangère (statut `unchanged`). */
  tables: DbTable[];
  /** Fichiers de code applicatif qui référencent les tables modifiées (requêtes, modèles). */
  usages: DbUsage[];
  findings: Finding[];
}
