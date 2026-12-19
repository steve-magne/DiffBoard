// False positives to avoid: “logs”, “events” are common words in code, only “sessions” is really read.
export const base = {
  'db/migrations/001_init.sql': 'CREATE TABLE logs (id int PRIMARY KEY);\nCREATE TABLE events (id int PRIMARY KEY);\nCREATE TABLE sessions (id int PRIMARY KEY);\n',
  'src/server.ts': "console.log('listening');\n",
  'src/ui/button.ts': 'export const onClick = (event: Event) => event.preventDefault();\n',
  'src/auth.ts': "export const purge = () => knex('sessions').del();\n",
};
export const head = {
  'db/migrations/002_drop.sql': 'DROP TABLE logs;\nDROP TABLE events;\nDROP TABLE sessions;\n',
};

export const expected = {
  tags: { persona: ['dba'], tech: ['sql', 'knex'] },
  must: ['critical:database.drop-table:session', 'warning:database.drop-table:log', 'warning:database.drop-table:event'],
  mustNot: ['critical:database.drop-table:log', 'critical:database.drop-table:event'],
  maxFindings: 5,
  level: 'low', // calibration: 1 critical + 2 warnings (17 pts), just below the medium threshold
};
