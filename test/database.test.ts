import { afterAll, describe, expect, it } from 'vitest';
import { analyzeDatabase, dbKind } from '../src/analyzers/database.js';
import { parseJsMigration } from '../src/analyzers/db/js.js';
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

  it('ne compte pas BEGIN / CASE des corps $$…$$ ni END CASE / END IF pour couper les instructions', () => {
    const kinds = (sql: string) => parseSql(sql).map((o) => o.kind);
    // Commentaire « in case » dans un corps dollar-quoté.
    expect(kinds("CREATE OR REPLACE FUNCTION touch() RETURNS trigger AS $$ BEGIN -- in case the row has no timestamp yet\n NEW.updated_at = now(); RETURN NEW; END; $$ LANGUAGE plpgsql; ALTER TABLE users ADD COLUMN age int NOT NULL;")).toEqual(['raw', 'add_column']);
    expect(kinds("CREATE FUNCTION f(x int) RETURNS int AS $$ BEGIN CASE x WHEN 1 THEN RETURN 1; ELSE RETURN 0; END CASE; END; $$ LANGUAGE plpgsql;\nALTER TABLE users DROP COLUMN email; DROP TABLE sessions;")).toEqual(['raw', 'drop_column', 'drop_table']);
    // Déclencheur MySQL sans dollar-quoting : END IF / END CASE ne ferment pas le BEGIN.
    const trigger = 'CREATE TRIGGER t BEFORE INSERT ON x FOR EACH ROW\nBEGIN\n  IF NEW.a IS NULL THEN SET NEW.a = 1; END IF;\n  CASE NEW.b WHEN 1 THEN SET NEW.c = 2; ELSE SET NEW.c = 3; END CASE;\nEND;\nDROP TABLE y;';
    expect(splitSql(trigger).map((s) => s.code.trim().split(/\s+/)[0])).toEqual(['CREATE', 'DROP']);
  });

  it('ignore la partie descendante des migrations dbmate / goose', () => {
    const kinds = (sql: string) => parseSql(sql).map((o) => `${o.kind}:${o.line}`);
    expect(kinds('-- migrate:up\nALTER TABLE users ADD COLUMN phone text;\n\n-- migrate:down\nALTER TABLE users DROP COLUMN phone;\n')).toEqual(['add_column:2']);
    expect(kinds('-- +goose Up\nCREATE TABLE t (id int);\n-- +goose Down\nDROP TABLE t;\n')).toEqual(['create_table:2']);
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
    // Retours arrière : jamais rejoués vers l'avant.
    ['db/migrations/000002_add_phone.down.sql', undefined],
    ['db/migrations/000002_add_phone.up.sql', 'migration'],
    ['migrations/2024-01-01-000000_create_users/down.sql', undefined],
    ['db/migration/U2__drop_phone.sql', undefined],
    // `sql/` générique : requêtes sqlc, sauf migrations numérotées (goose).
    ['sql/queries/users.sql', undefined],
    ['sql/schema/001_users.sql', 'migration'],
    ['resources/V3__add_index.sql', 'migration'],
  ])('%s → %s', (p, role) => expect(dbKind(p, undefined)?.role).toBe(role));

  it('exige une migration JS/TS (fonction up) dans un dossier de migrations', () => {
    expect(dbKind('src/sql/users.ts', "export const byId = (id: string) => knex('users').where({ id });\n")).toBeUndefined();
    expect(dbKind('db/migrations/helpers.ts', "import knex from 'knex';\nexport const db = knex({});\n")).toBeUndefined();
    expect(dbKind('db/migrations/001_users.ts', "export async function up(knex) { await knex.schema.createTable('users', (t) => t.increments()); }\n")?.engine).toBe('knex');
  });

  it('reconnaît `export const up = …` et ne rejoue pas son `down`', () => {
    const src = "export const up = async (knex) => {\n  await knex.schema.alterTable('users', (t) => { t.string('phone'); });\n};\nexport const down = async (knex) => {\n  await knex.schema.alterTable('users', (t) => { t.dropColumn('phone'); });\n};\n";
    expect(dbKind('db/migrations/20240101_phone.ts', src)?.engine).toBe('knex');
    expect(parseJsMigration(src, 'knex').map((o) => `${o.kind}:${o.column}`)).toEqual(['add_column:phone']);
  });

  it('groupe les migrations par racine (sous-dossiers Flyway, Diesel)', () => {
    expect(dbKind('db/migration/v2/V2__phone.sql', undefined)?.group).toBe('db/migration');
    expect(dbKind('migrations/2024-01-01-000000_create_users/up.sql', undefined)?.group).toBe('migrations');
    expect(dbKind('prisma/migrations/20240101_init/migration.sql', undefined)?.group).toBe('prisma/migrations');
  });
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

  it("ne signale pas comme critique une migration seulement réindentée ou commentée", async () => {
    const path = 'db/migrations/001_users.sql';
    const sql = '-- create users tabel\nCREATE TABLE users (id TEXT PRIMARY KEY, email text);\n';
    const reformatted = await analyzeDatabase(makeContext({ [path]: sql }, { [path]: sql.replace('CREATE TABLE', 'CREATE  TABLE').replace(', email', ',  email') }));
    expect(reformatted.findings.filter((f) => f.id.includes('migration-modified'))).toEqual([]);
    const comment = await analyzeDatabase(makeContext({ [path]: sql }, { [path]: sql.replace('tabel', 'table') }));
    expect(ids(comment)).toEqual(['info:database.migration-modified:db/migrations/001_users.sql']);
    const real = await analyzeDatabase(makeContext({ [path]: sql }, { [path]: sql.replace('email text', 'email text NOT NULL') }));
    expect(ids(real)).toContain('critical:database.migration-modified:db/migrations/001_users.sql');
  });

  it('avertit quand une migration existante change de contenu sans changer de schéma (fonction, données)', async () => {
    const severity = async (p: string, before: string, after: string) =>
      (await analyzeDatabase(makeContext({ [p]: before }, { [p]: after }))).findings.filter((f) => f.id.includes('migration-modified')).map((f) => f.severity);
    const fn = 'CREATE FUNCTION touch() RETURNS trigger AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$ LANGUAGE plpgsql;\n';
    expect(await severity('db/migrations/001_f.sql', fn, fn.replace('now()', "now() - interval '1 day'"))).toEqual(['warning']);
    const seed = "INSERT INTO roles (name) VALUES ('admin');\n";
    expect(await severity('db/migrations/002_seed.sql', seed, seed.replace("'admin'", "'superadmin'"))).toEqual(['warning']);
    // Partie descendante (dbmate) seule retouchée : rien n'est rejoué vers l'avant.
    const dbmate = '-- migrate:up\nALTER TABLE users ADD COLUMN phone text;\n\n-- migrate:down\nALTER TABLE users DROP COLUMN phone;\n';
    expect(await severity('db/migrations/003_phone.sql', dbmate, dbmate.replace('DROP COLUMN phone', 'DROP COLUMN IF EXISTS phone'))).toEqual(['info']);
    // Commentaire d'une migration Rails : info ; vrai changement : critique.
    const rb = 'class AddPhone < ActiveRecord::Migration[7.0]\n  # add phone\n  def change\n    add_column :users, :phone, :string\n  end\nend\n';
    const rbPath = 'db/migrate/20240101000000_add_phone.rb';
    expect(await severity(rbPath, rb, rb.replace('# add phone', '# add the phone'))).toEqual(['info']);
    expect(await severity(rbPath, rb, rb.replace(':string', ':string, null: false'))).toEqual(['critical']);
  });

  it('ne rejoue pas les migrations descendantes (golang-migrate, dbmate)', async () => {
    const golang = await analyzeDatabase(
      makeContext(
        { 'db/migrations/000001_init.up.sql': init, 'db/migrations/000001_init.down.sql': 'DROP TABLE orders;\nDROP TABLE users;\n' },
        { 'db/migrations/000002_add_age.up.sql': 'ALTER TABLE users ADD COLUMN age int;\n', 'db/migrations/000002_add_age.down.sql': 'ALTER TABLE users DROP COLUMN age;\n' },
      ),
    );
    expect(golang.migrations.map((m) => m.file)).toEqual(['db/migrations/000002_add_age.up.sql']);
    expect(ids(golang).filter((i) => i.includes('drop'))).toEqual([]);
    expect(golang.tables.find((t) => t.name === 'users')?.status).toBe('modified');

    const dbmate = await analyzeDatabase(
      makeContext(
        { 'db/migrations/001_init.sql': `-- migrate:up\n${init}\n-- migrate:down\nDROP TABLE orders;\nDROP TABLE users;\n` },
        { 'db/migrations/002_age.sql': '-- migrate:up\nALTER TABLE users ADD COLUMN age int;\n\n-- migrate:down\nALTER TABLE users DROP COLUMN age;\n' },
      ),
    );
    expect(ids(dbmate).filter((i) => i.includes('drop'))).toEqual([]);
    const users = dbmate.tables.find((t) => t.name === 'users')!;
    expect(users.status).toBe('modified');
    expect(users.columns.map((c) => `${c.name}:${c.status}`)).toEqual(['id:unchanged', 'email:unchanged', 'phone:unchanged', 'age:added']);
  });

  it('rejoue les versions Flyway dans l’ordre naturel (V1 < V2 < V10)', async () => {
    const r = await analyzeDatabase(
      makeContext(
        {
          'db/migration/V1__init.sql': 'CREATE TABLE users (id TEXT PRIMARY KEY, name text NOT NULL, phone text);\n',
          'db/migration/V2__orders.sql': 'CREATE TABLE orders (id TEXT PRIMARY KEY);\n',
          'src/users.ts': 'export const q = "select phone from users";\n',
        },
        { 'db/migration/V10__narrow.sql': 'ALTER TABLE users ALTER COLUMN name TYPE varchar(20);\nALTER TABLE users DROP COLUMN phone;\n' },
      ),
    );
    expect(ids(r)).toEqual(expect.arrayContaining(['critical:database.type-change:user.name', 'critical:database.drop-column:user.phone']));
    expect(r.findings.find((f) => f.id === 'database.type-change:user.name')?.title).toContain('text → varchar(20)');
    expect(r.tables.find((t) => t.name === 'users')?.status).toBe('modified');
  });

  it('rejoue les migrations en sous-dossiers et ne déclare pas « ajoutée » une table seulement modifiée', async () => {
    const flyway = await analyzeDatabase(
      makeContext(
        { 'db/migration/v1/V1__init.sql': 'CREATE TABLE users (id TEXT PRIMARY KEY, email text);\n' },
        { 'db/migration/v2/V2__phone.sql': 'ALTER TABLE users ADD COLUMN phone text;\n' },
      ),
    );
    const users = flyway.tables.find((t) => t.name === 'users')!;
    expect(users.status).toBe('modified');
    expect(users.columns.map((c) => `${c.name}:${c.status}`)).toEqual(['id:unchanged', 'email:unchanged', 'phone:added']);

    const diesel = await analyzeDatabase(
      makeContext(
        { 'migrations/2024-01-01-000000_create_users/up.sql': 'CREATE TABLE users (id TEXT PRIMARY KEY);\n', 'migrations/2024-01-01-000000_create_users/down.sql': 'DROP TABLE users;\n' },
        { 'migrations/2024-02-01-000000_add_phone/up.sql': 'ALTER TABLE users ADD COLUMN phone text;\n', 'migrations/2024-02-01-000000_add_phone/down.sql': 'ALTER TABLE users DROP COLUMN phone;\n' },
      ),
    );
    expect(diesel.tables.find((t) => t.name === 'users')?.status).toBe('modified');
    expect(ids(diesel).filter((i) => i.includes('drop'))).toEqual([]);

    // Table créée hors du dépôt, connue seulement par un ALTER.
    const stub = await analyzeDatabase(makeContext({ 'a.txt': 'x' }, { 'db/migrations/002_legacy.sql': 'ALTER TABLE legacy ADD COLUMN note text;\n' }));
    expect(stub.tables.find((t) => t.name === 'legacy')?.status).toBe('modified');
  });

  it('ne prend pas un mot courant du code pour une référence à une table supprimée', async () => {
    const r = await analyzeDatabase(
      makeContext(
        {
          'db/migrations/001_init.sql': 'CREATE TABLE logs (id int PRIMARY KEY);\nCREATE TABLE events (id int PRIMARY KEY);\nCREATE TABLE sessions (id int PRIMARY KEY);\n',
          'src/server.ts': "console.log('listening');\n",
          'src/ui/button.ts': 'export const onClick = (event: Event) => event.preventDefault();\n',
          'src/auth.ts': "export const purge = () => knex('sessions').del();\n",
        },
        { 'db/migrations/002_drop.sql': 'DROP TABLE logs;\nDROP TABLE events;\nDROP TABLE sessions;\n' },
      ),
    );
    expect(ids(r)).toEqual(expect.arrayContaining(['warning:database.drop-table:log', 'warning:database.drop-table:event', 'critical:database.drop-table:session']));
    expect(r.usages).toEqual([{ table: 'sessions', reason: 'removed', files: ['src/auth.ts'], total: 1 }]);
  });

  it('reconnaît les références ORM à une table (Prisma, Django, requêtes SQL)', async () => {
    const r = await analyzeDatabase(
      makeContext(
        {
          'db/migrations/001_init.sql': 'CREATE TABLE order_items (id int PRIMARY KEY, sku text);\nCREATE TABLE users (id int PRIMARY KEY, phone text);\n',
          'src/a.ts': 'export const items = () => prisma.orderItem.findMany({ select: { sku: true } });\n',
          'app/b.py': 'def f():\n    return User.objects.filter(phone=1)\n',
          'src/c.ts': 'export const q = `SELECT sku FROM "public"."order_items"`;\n',
          'src/d.ts': 'export const user = { phone: 1 };\n',
        },
        { 'db/migrations/002_drop.sql': 'ALTER TABLE order_items DROP COLUMN sku;\nALTER TABLE users DROP COLUMN phone;\n' },
      ),
    );
    expect(r.usages.filter((u) => u.reason === 'removed').map((u) => `${u.table}.${u.column}:${u.files.join(',')}`)).toEqual([
      'order_items.sku:src/a.ts,src/c.ts',
      'users.phone:app/b.py',
    ]);
  });

  it('ne prend ni un import ni Array.from pour une référence à une table supprimée', async () => {
    const r = await analyzeDatabase(
      makeContext(
        {
          'db/migrations/001_init.sql': 'CREATE TABLE events (id int PRIMARY KEY);\nCREATE TABLE files (id int PRIMARY KEY);\n',
          'src/bus.ts': "import { EventEmitter } from 'events';\nexport const bus = new EventEmitter();\n",
          'src/multi.ts': 'import {\n  once,\n} from "events";\nexport { once };\n',
          'app/handler.py': 'from events import dispatch\n',
          'src/list.ts': 'export const all = (files: string[]) => Array.from(files);\n',
          'src/supa.ts': "export const f = (supabaseClient: any) => supabaseClient.from('files').select('*');\n",
        },
        { 'db/migrations/002_drop.sql': 'DROP TABLE events;\nDROP TABLE files;\n' },
      ),
    );
    expect(ids(r)).toEqual(expect.arrayContaining(['warning:database.drop-table:event', 'critical:database.drop-table:file']));
    expect(r.usages).toEqual([{ table: 'files', reason: 'removed', files: ['src/supa.ts'], total: 1 }]);
  });

  it('reconnaît les définitions de modèle et les requêtes usuelles, pas les migrations Alembic', async () => {
    const r = await analyzeDatabase(
      makeContext(
        {
          'db/migrations/001_init.sql': 'CREATE TABLE users (id int PRIMARY KEY, phone text);\n',
          'app/models.py': "class User(Base):\n    __tablename__ = 'users'\n    phone = Column(String)\n",
          'app/models/user.rb': 'class User < ApplicationRecord\n  validates :phone, presence: true\nend\n',
          'src/repo.ts': "export const f = (db: any) => db('users').select('phone');\n",
          'src/Account.java': '@Entity\n@Table(name = "users")\npublic class Account { String phone; }\n',
          'alembic/versions/a1_cleanup.py': "revision = 'a1'\ndown_revision = None\n\ndef upgrade():\n    op.execute(\"UPDATE users SET phone = NULL\")\n",
        },
        { 'db/migrations/002_drop.sql': 'ALTER TABLE users DROP COLUMN phone;\n' },
      ),
    );
    expect(r.usages.find((u) => u.column === 'phone')?.files).toEqual(['app/models.py', 'app/models/user.rb', 'src/Account.java', 'src/repo.ts']);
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
