// Réécriture de l'historique : une migration déjà appliquée est modifiée, une autre supprimée.
const init = 'CREATE TABLE users (id SERIAL PRIMARY KEY, email TEXT NOT NULL, phone TEXT);\n';

export const base = {
  'db/migrations/001_init.sql': init,
  'db/migrations/002_x.sql': 'ALTER TABLE users ADD COLUMN x TEXT;\n',
};
export const head = {
  'db/migrations/001_init.sql': init.replace('phone TEXT', 'phone VARCHAR(20)'),
  'db/migrations/002_x.sql': null,
};

export const expected = {
  tags: { persona: ['dba'], tech: ['sql'] },
  must: ['critical:database.migration-modified:db/migrations/001_init.sql', 'warning:database.migration-deleted:db/migrations/002_x.sql'],
  mustNot: [],
  maxFindings: 5,
};
