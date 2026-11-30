// Migration Rails qui renomme une colonne.
export const base = {
  'db/migrate/20240101_create_users.rb': 'class CreateUsers < ActiveRecord::Migration[7.1]\n  def change\n    create_table :users do |t|\n      t.string :email, null: false\n      t.string :nickname\n    end\n  end\nend\n',
};
export const head = {
  'db/migrate/20240201_rename.rb': 'class Rename < ActiveRecord::Migration[7.1]\n  def change\n    rename_column :users, :nickname, :handle\n  end\nend\n',
};

export const expected = {
  tags: { persona: ['dba'], tech: ['rails'] },
  must: ['warning:database.rename:user.nickname'],
  mustNot: ['critical:*'],
  maxFindings: 3,
};
