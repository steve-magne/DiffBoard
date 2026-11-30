// Méthode Go retirée au nom générique (Update) : attention, pas critique (impossible de savoir qui l'appelle).
const lines = (...l) => l.join('\n') + '\n';
const caller = lines('package articles', 'import "example.com/app/users"', 'func Save() { users.FindOne(1); db.Model(x).Update(y) }');

export const base = {
  'go.mod': 'module example.com/app\n',
  'users/models.go': lines('package users', 'func (m *UserModel) Update(data interface{}) error {', '}', 'func FindOne(id int) {}'),
  'articles/models.go': caller,
};
export const head = {
  'users/models.go': lines('package users', 'func FindOne(id int) {}'),
};

export const expected = {
  tags: { persona: ['tech-lead'], tech: ['go'] },
  must: ['warning:api.method-removed:users/models.go'],
  mustNot: ['critical:api.*'],
  maxFindings: 3,
};
