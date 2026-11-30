// Migration SQL qui supprime une colonne encore lue par le code et ajoute une colonne NOT NULL sans défaut.
const init = 'CREATE TABLE users (id SERIAL PRIMARY KEY, email TEXT NOT NULL, phone TEXT);\nCREATE TABLE orders (id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id));\n';

export const base = {
  'db/migrations/001_init.sql': init,
  'src/users.ts': 'export const q = "select phone from users";\n',
};
export const head = {
  'db/migrations/002_change.sql': 'ALTER TABLE users DROP COLUMN phone;\nALTER TABLE users ADD COLUMN age INTEGER NOT NULL;\nCREATE INDEX idx_email ON users (email);\n',
};

export const expected = {
  tags: { persona: ['dba'], tech: ['sql'] },
  must: ['critical:database.drop-column:user.phone', 'critical:database.not-null-no-default:user.age'],
  mustNot: ['architecture.*', 'api.*'],
  maxFindings: 5,
  level: 'medium', // calibration : 2 critiques (20 pts) franchissent le seuil medium (20)
};
