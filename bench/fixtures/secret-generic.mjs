// Secret codé en dur : un littéral long oui ; placeholders, variables d'environnement, commentaires et tests non.
const lines = (...l) => l.join('\n') + '\n';

export const base = { 'src/db.ts': 'export {};\n', 'src/db.test.ts': 'export {};\n' };
export const head = {
  'src/db.ts': lines(
    "const dbPassword = 'Zx9!kLm2#qRt7';",
    "const apiKey = process.env.API_KEY ?? '';",
    "const token = 'changeme-please';",
    "const secret = '<your-secret-here>';",
    "const passwordField = 'user_password_input';",
    "const authToken = '${AUTH_TOKEN}';",
    "// const password = 'Zx9!kLm2#qRt7';",
  ),
  'src/db.test.ts': "const password = 'Zx9!kLm2#qRt7';\n",
};

export const expected = {
  tags: { persona: ['security'], tech: ['typescript'] },
  must: ['critical:security.hardcoded-secret:src/db.ts'],
  mustNot: ['security.hardcoded-secret:src/db.test.ts'],
  maxFindings: 3,
};
