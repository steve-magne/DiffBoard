import { afterAll, describe, expect, it } from 'vitest';
import { analyzeDatabase, dbKind } from '../src/analyzers/database.js';
import { isLossy } from '../src/analyzers/db/model.js';
import { parseSql, splitSql } from '../src/analyzers/db/sql.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const ids = (r: Awaited<ReturnType<typeof analyzeDatabase>>) => r.findings.map((f) => `${f.severity}:${f.id}`);

describe('SQL', () => {
  it('découpe les instructions en respectant chaînes, dollar-quoting et commentaires', () => {
    const sql = "INSERT INTO t VALUES ('a;b'); -- x;\nCREATE FUNCTION f() RETURNS void AS $$ BEGIN; END; $$ LANGUAGE plpgsql;\n/* ; */ DROP TABLE x;";
    expect(splitSql(sql).map((s) => s.code.trim().split(/\s+/)[0])).toEqual(['INSERT', 'CREATE', 'DROP']);
  });

  it('reconnaît les opérations DDL et DML', () => {
    const ops = parseSql(
      [
        'CREATE TABLE "public"."users" (id SERIAL PRIMARY KEY, email TEXT NOT NULL);',
        'ALTER TABLE users ADD COLUMN age INT, DROP COLUMN legacy;',
        'ALTER TABLE users RENAME COLUMN email TO mail;',
        'CREATE UNIQUE INDEX CONCURRENTLY idx_mail ON users (mail);',
        'DELETE FROM sessions;',
      ].join('\n'),
    );
    expect(ops.map((o) => `${o.kind}:${o.table}${o.column ? '.' + o.column : ''}`)).toEqual([
      'create_table:users',
      'add_column:users.age',
      'drop_column:users.legacy',
      'rename_column:users.email',
      'create_index:users',
      'data:sessions',
    ]);
    expect(ops.find((o) => o.kind === 'data')?.def?.unbounded).toBe('delete');
    expect(ops.find((o) => o.kind === 'create_index')?.def?.concurrent).toBe(true);
  });

  it('juge les changements de type avec perte', () => {
    expect(isLossy('integer', 'numeric(10,2)')).toBe(false);
    expect(isLossy('bigint', 'integer')).toBe(true);
    expect(isLossy('varchar(255)', 'varchar(50)')).toBe(true);
    expect(isLossy('text', 'integer')).toBe(true);
  });
});

describe('dbKind', () => {
  it.each([
    ['db/migrations/001_init.sql', 'migration'],
    ['prisma/migrations/20240101_init/migration.sql', 'migration'],
    ['db/migrate/20240101_add_users.rb', 'migration'],
    ['shop/migrations/0002_order.py', 'migration'],
    ['alembic/versions/abc_add.py', 'migration'],
    ['prisma/schema.prisma', 'schema'],
    ['db/schema.rb', 'schema'],
    ['src/queries/report.sql', undefined],
    ['tests/fixtures/migrations/001.sql', undefined],
  ])('%s → %s', (p, role) => expect(dbKind(p, undefined)?.role).toBe(role));
});

describe('analyzeDatabase', () => {
  const init = 'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, phone TEXT);\nCREATE TABLE orders (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id));\n';

  it('rejoue les migrations : colonnes, clés étrangères, voisines et constats', async () => {
    const ctx = makeContext(
      { 'db/migrations/001_init.sql': init, 'src/users.ts': 'export const q = "select phone from users";\n' },
      {
        'db/migrations/002_change.sql': 'ALTER TABLE users DROP COLUMN phone;\nALTER TABLE users ADD COLUMN age INTEGER NOT NULL;\nCREATE INDEX idx_email ON users (email);\n',
      },
    );
    const r = await analyzeDatabase(ctx);
    expect(r.migrations.map((m) => [m.file, m.status, m.engine])).toEqual([['db/migrations/002_change.sql', 'added', 'sql']]);
    const users = r.tables.find((t) => t.name === 'users')!;
    expect(users.status).toBe('modified');
    expect(users.columns.map((c) => `${c.name}:${c.status}`)).toEqual(['id:unchanged', 'email:unchanged', 'age:added', 'phone:removed']);
    // Table voisine par clé étrangère, conservée pour le contexte du diagramme.
    expect(r.tables.find((t) => t.name === 'orders')?.status).toBe('unchanged');
    expect(r.usages).toContainEqual({ table: 'users', column: 'phone', reason: 'removed', files: ['src/users.ts'], total: 1 });
    expect(ids(r)).toEqual(
      expect.arrayContaining(['critical:database.drop-column:user.phone', 'critical:database.not-null-no-default:user.age']),
    );
    expect(r.findings.find((f) => f.id === 'database.drop-column:user.phone')?.line).toBe(1);
  });

  it('signale une migration existante modifiée et une migration supprimée', async () => {
    const r = await analyzeDatabase(
      makeContext(
        { 'db/migrations/001_init.sql': init, 'db/migrations/002_x.sql': 'ALTER TABLE users ADD COLUMN x TEXT;\n' },
        { 'db/migrations/001_init.sql': init.replace('phone TEXT', 'phone VARCHAR(20)'), 'db/migrations/002_x.sql': null },
      ),
    );
    expect(ids(r)).toEqual(expect.arrayContaining(['critical:database.migration-modified:db/migrations/001_init.sql', 'warning:database.migration-deleted:db/migrations/002_x.sql']));
  });

  it('fusionne schéma Prisma et migrations SQL de la même table, sans doublon de constat', async () => {
    const prisma = (phone: boolean) =>
      `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n\nmodel User {\n  id    String @id\n  email String\n${phone ? '  phone String?\n' : ''}}\n`;
    const r = await analyzeDatabase(
      makeContext(
        { 'prisma/schema.prisma': prisma(true), 'db/migrations/001_init.sql': init },
        { 'prisma/schema.prisma': prisma(false), 'db/migrations/002_drop.sql': 'ALTER TABLE users DROP COLUMN phone;\n' },
      ),
    );
    expect(r.engines).toEqual(['prisma', 'sql']);
    expect(r.dialect).toBe('postgresql');
    const users = r.tables.filter((t) => t.name === 'users');
    expect(users).toHaveLength(1);
    expect(users[0].model).toBe('User');
    expect(users[0].sources).toEqual(['db/migrations/001_init.sql', 'db/migrations/002_drop.sql', 'prisma/schema.prisma']);
    expect(r.findings.filter((f) => f.id.includes('drop-column'))).toHaveLength(1);
    expect(r.schemas[0].operations.map((o) => o.kind)).toEqual(['drop_column']);
  });

  it('avertit quand le schéma ORM change sans nouvelle migration', async () => {
    const prisma = (extra: string) => `model Post {\n  id Int @id\n${extra}}\n`;
    const r = await analyzeDatabase(
      makeContext(
        { 'prisma/schema.prisma': prisma(''), 'prisma/migrations/20240101_init/migration.sql': 'CREATE TABLE "Post" (id INTEGER PRIMARY KEY);\n' },
        { 'prisma/schema.prisma': prisma('  title String\n') },
      ),
    );
    expect(ids(r)).toContain('warning:database.schema-without-migration:prisma/schema.prisma');
  });

  it('comprend les migrations Rails et Django', async () => {
    const rails = await analyzeDatabase(
      makeContext(
        { 'db/migrate/20240101_create_users.rb': 'class CreateUsers < ActiveRecord::Migration[7.1]\n  def change\n    create_table :users do |t|\n      t.string :email, null: false\n      t.string :nickname\n    end\n  end\nend\n' },
        { 'db/migrate/20240201_rename.rb': 'class Rename < ActiveRecord::Migration[7.1]\n  def change\n    rename_column :users, :nickname, :handle\n  end\nend\n' },
      ),
    );
    expect(rails.migrations[0].operations.map((o) => o.kind)).toEqual(['rename_column']);
    expect(rails.tables[0].columns.find((c) => c.name === 'handle')?.previousName).toBe('nickname');
    expect(ids(rails)).toContain('warning:database.rename:user.nickname');

    const django = await analyzeDatabase(
      makeContext(
        { 'shop/migrations/0001_initial.py': "from django.db import migrations, models\n\nclass Migration(migrations.Migration):\n    operations = [\n        migrations.CreateModel(name='Order', fields=[('id', models.AutoField(primary_key=True)), ('note', models.TextField())]),\n    ]\n" },
        { 'shop/migrations/0002_remove_note.py': "from django.db import migrations\n\nclass Migration(migrations.Migration):\n    operations = [\n        migrations.RemoveField(model_name='order', name='note'),\n    ]\n" },
      ),
    );
    expect(django.migrations[0].engine).toBe('django');
    expect(django.migrations[0].operations[0]).toMatchObject({ kind: 'drop_column', table: 'shop_order', column: 'note', destructive: true });
  });

  it('ignore une PR sans base de données et ne plante pas sur un SQL invalide', async () => {
    expect((await analyzeDatabase(makeContext({ 'a.ts': '1' }, { 'a.ts': '2' }))).tables).toEqual([]);
    const r = await analyzeDatabase(makeContext({}, { 'db/migrations/001.sql': 'CREATE TABLE (((;\nnot sql at all $$ unterminated' }));
    expect(r.migrations).toHaveLength(1);
  });

  it('est déterministe', async () => {
    const base = { 'db/migrations/001_init.sql': init };
    const head = { 'db/migrations/002.sql': 'ALTER TABLE orders ADD COLUMN total INT DEFAULT 0;\nDROP TABLE users;\n' };
    const a = await analyzeDatabase(makeContext(base, head));
    const b = await analyzeDatabase(makeContext(base, head));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
