import { useState } from 'preact/hooks';
import type { DbEngine, DbOperation, DbOperationKind, DbTable, FileChange } from '../../../src/types/index.js';
import { DiffView } from '../components/diff';
import { Icon } from '../components/icons';
import { Card, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import { Erd } from './database/Erd';
import type { TabProps } from './types';
import './Database.css';

const ENGINE_LABEL: Record<DbEngine, string> = {
  sql: 'SQL', prisma: 'Prisma', rails: 'Rails', django: 'Django', knex: 'Knex', typeorm: 'TypeORM', drizzle: 'Drizzle',
  sequelize: 'Sequelize', alembic: 'Alembic', other: 'Autre',
};

const DIALECT_LABEL = { postgresql: 'PostgreSQL', mysql: 'MySQL', sqlite: 'SQLite', unknown: '' } as const;

const OP_ICON: Record<DbOperationKind, { icon: string; cls: string }> = {
  create_table: { icon: 'table', cls: 'added' },
  drop_table: { icon: 'table', cls: 'deleted' },
  rename_table: { icon: 'table', cls: 'renamed' },
  add_column: { icon: 'plus', cls: 'added' },
  drop_column: { icon: 'minus', cls: 'deleted' },
  alter_column: { icon: 'zap', cls: 'modified' },
  rename_column: { icon: 'chevron', cls: 'renamed' },
  create_index: { icon: 'search', cls: 'added' },
  drop_index: { icon: 'search', cls: 'deleted' },
  add_constraint: { icon: 'link', cls: 'added' },
  drop_constraint: { icon: 'link', cls: 'deleted' },
  data: { icon: 'database', cls: 'warning' },
  raw: { icon: 'info', cls: '' },
};

function Operation({ op, file }: { op: DbOperation; file: string }) {
  const meta = OP_ICON[op.kind];
  return (
    <li class={`db-op ${op.destructive ? 'destructive' : ''}`}>
      <span class={`db-op-icon ${meta.cls}`}>
        <Icon name={meta.icon} size={14} />
      </span>
      <span class="db-op-detail">{op.detail}</span>
      <span class="row db-op-badges">
        {op.destructive && <span class="badge critical">Destructive</span>}
        {op.locking && <span class="badge warning" title="Verrou ou réécriture de table possible sur un gros volume">Verrou</span>}
        {op.line ? <FileLink path={file} line={op.line} short /> : null}
      </span>
    </li>
  );
}

function SourceCard(props: { file: string; status: string; engine: DbEngine; kind: 'migration' | 'schema'; operations: DbOperation[]; unparsed?: boolean; change?: FileChange }) {
  const [open, setOpen] = useState(false);
  const destructive = props.operations.filter((o) => o.destructive).length;
  return (
    <Card
      title={
        <span class="row wrap">
          <FileLink path={props.file} />
          <StatusBadge status={props.status} />
          <span class="tag">{props.kind === 'schema' ? `Schéma ${ENGINE_LABEL[props.engine]}` : ENGINE_LABEL[props.engine]}</span>
          {destructive > 0 && <span class="badge critical">{plural(destructive, 'opération destructive', 'opérations destructives')}</span>}
        </span>
      }
      actions={
        props.change && (
          <button class="btn" aria-pressed={open} onClick={() => setOpen(!open)}>
            <Icon name="eye" size={14} />
            {open ? 'Masquer le diff' : 'Voir le diff'}
          </button>
        )
      }
      flush
    >
      {props.operations.length ? (
        <ul class="db-ops">
          {props.operations.map((op, i) => (
            <Operation key={i} op={op} file={props.file} />
          ))}
        </ul>
      ) : (
        <div class="db-pad muted small">
          {props.status === 'deleted' ? 'Fichier supprimé.' : props.unparsed ? 'Format non analysé : relisez le fichier directement.' : 'Aucune opération de schéma détectée.'}
        </div>
      )}
      {open && props.change && (
        <div class="db-diff">
          <DiffView file={props.change} />
        </div>
      )}
    </Card>
  );
}

function TableDetail({ t }: { t: DbTable }) {
  return (
    <div class="db-detail">
      <div class="row wrap">
        <strong class="mono">{t.name}</strong>
        <StatusBadge status={t.status} />
        {t.model && <span class="tag">modèle {t.model}</span>}
        {t.previousName && <span class="muted small">anciennement {t.previousName}</span>}
      </div>
      <table class="table db-cols">
        <thead>
          <tr>
            <th>Colonne</th>
            <th>Type</th>
            <th>Statut</th>
          </tr>
        </thead>
        <tbody>
          {t.columns.map((c) => (
            <tr key={c.name} class={`db-col-${c.status}`}>
              <td class="mono">
                {c.primaryKey && <span class="db-pk">PK</span>}
                {c.name}
                {c.previousName && <span class="muted"> ← {c.previousName}</span>}
              </td>
              <td class="mono small">{c.status === 'modified' ? <span>{c.before} → {c.after}</span> : `${c.type ?? '?'}${c.nullable === false && !c.primaryKey ? ' NOT NULL' : ''}${c.default ? ` DEFAULT ${c.default}` : ''}`}</td>
              <td>{c.status !== 'unchanged' && <StatusBadge status={c.status} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(t.foreignKeys.length > 0 || t.indexes.length > 0) && (
        <div class="db-keys">
          {t.foreignKeys.map((fk) => (
            <div key={fk.columns.join()} class="row small">
              <Icon name="link" size={13} />
              <code>
                ({fk.columns.join(', ')}) → {fk.refTable}({fk.refColumns.join(', ')})
              </code>
              {fk.status !== 'unchanged' && <StatusBadge status={fk.status} />}
            </div>
          ))}
          {t.indexes.map((i) => (
            <div key={i.name} class="row small">
              <Icon name="search" size={13} />
              <code>
                {i.name} ({i.columns.join(', ')}){i.unique ? ' unique' : ''}
              </code>
              {i.status !== 'unchanged' && <StatusBadge status={i.status} />}
            </div>
          ))}
        </div>
      )}
      <div class="small muted">
        Défini dans : {t.sources.map((s, i) => [i > 0 && ', ', <FileLink key={s} path={s} short />])}
      </div>
    </div>
  );
}

export function DatabaseTab({ report }: TabProps) {
  const db = report.database;
  const [showContext, setShowContext] = useState(true);
  const [selected, setSelected] = useState<string | undefined>();
  const touched = db.tables.filter((t) => t.status !== 'unchanged');
  const shown = showContext ? db.tables : touched;
  // Une même suppression peut figurer dans une migration ET dans le schéma ORM : on compte une fois.
  const norm = (s = '') => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');
  const destructive = new Set(
    [...db.migrations, ...db.schemas].flatMap((m) => m.operations).filter((o) => o.destructive).map((o) => `${o.kind}:${norm(o.table)}:${norm(o.column)}`),
  ).size;
  const fileOf = (p: string) => report.files.find((f) => f.path === p);
  const current = db.tables.find((t) => t.name === selected) ?? touched[0];

  const empty = !db.migrations.length && !db.schemas.length && !db.tables.length;
  const attention = db.findings.length > 0 && (
    <Card title="Points d'attention" icon="warning" flush>
      <Findings findings={db.findings} />
    </Card>
  );
  return (
    <div class="page">
      <PageHead
        title="Base de données"
        description="Migrations et schémas modifiés, rejoués à la base et au head pour montrer précisément les tables, colonnes et relations touchées — et ce qui peut casser en production."
        actions={
          <>
            {db.engines.map((e) => (
              <span key={e} class="tag">
                {ENGINE_LABEL[e]}
              </span>
            ))}
            {DIALECT_LABEL[db.dialect] && <span class="tag">{DIALECT_LABEL[db.dialect]}</span>}
          </>
        }
      />
      {empty ? (
        <>
          {/* Constats sans migration ni schéma : erreur d'analyseur notamment. */}
          {attention}
          <Card>
            <Empty icon="database" title="Aucun changement de base de données">
              Cette PR ne modifie ni migration ni schéma (SQL, Prisma, Rails, Django, Alembic, Knex, TypeORM, Sequelize).
            </Empty>
          </Card>
        </>
      ) : (
        <>
          <div class="card db-strip">
            <div class="db-strip-item">
              <span class="k">Migrations</span>
              <span class="v">{fmt(db.migrations.length)}</span>
              <span class="h">{plural(db.schemas.length, 'schéma déclaratif', 'schémas déclaratifs')}</span>
            </div>
            <div class="db-strip-item">
              <span class="k">Tables touchées</span>
              <span class="v">{fmt(touched.length)}</span>
              <span class="h">
                {['added', 'modified', 'dropped']
                  .map((s) => [s, touched.filter((t) => t.status === s).length] as const)
                  .filter(([, n]) => n)
                  .map(([s, n]) => `${n} ${s === 'added' ? 'créée' : s === 'dropped' ? 'supprimée' : 'modifiée'}${n > 1 ? 's' : ''}`)
                  .join(' · ') || '—'}
              </span>
            </div>
            <div class="db-strip-item">
              <span class="k">Opérations destructives</span>
              <span class={`v ${destructive ? 'db-danger' : ''}`}>{fmt(destructive)}</span>
              <span class="h">perte de données possible</span>
            </div>
            <div class="db-strip-item">
              <span class="k">Constats</span>
              <span class="v">{fmt(db.findings.length)}</span>
              <span class="h">{plural(db.findings.filter((f) => f.severity === 'critical').length, 'critique', 'critiques')}</span>
            </div>
          </div>

          {db.tables.length > 0 && (
            <Card
              title="Diagramme entité-relation"
              icon="table"
              actions={
                <button class="btn" aria-pressed={showContext} onClick={() => setShowContext(!showContext)} title="Tables inchangées reliées par clé étrangère">
                  Tables de contexte
                </button>
              }
              flush
            >
              <div class="legend db-legend">
                <span><i class="dot added" /> Ajoutée</span>
                <span><i class="dot modified" /> Modifiée</span>
                <span><i class="dot deleted" /> Supprimée</span>
                <span><i class="dot" /> Inchangée (contexte)</span>
                <span class="muted">Survolez une table pour voir ses relations, cliquez pour le détail.</span>
              </div>
              <div class="db-erd-layout">
                <Erd tables={shown} onSelect={(t) => setSelected(t.name)} />
                {current && <TableDetail t={current} />}
              </div>
            </Card>
          )}

          {attention}

          {(db.migrations.length > 0 || db.schemas.length > 0) && (
            <div class="db-sources">
              <h2>Migrations et schémas</h2>
              {db.migrations.map((m) => (
                <SourceCard key={m.file} file={m.file} status={m.status} engine={m.engine} kind="migration" operations={m.operations} unparsed={m.unparsed} change={fileOf(m.file)} />
              ))}
              {db.schemas.map((s) => (
                <SourceCard key={s.file} file={s.file} status={s.status} engine={s.engine} kind="schema" operations={s.operations} change={fileOf(s.file)} />
              ))}
            </div>
          )}

          {db.usages.length > 0 && (
            <Card title="Utilisations dans le code" icon="search" flush>
              <table class="table">
                <thead>
                  <tr>
                    <th>Table / colonne</th>
                    <th>Fichiers qui la référencent</th>
                  </tr>
                </thead>
                <tbody>
                  {db.usages.map((u) => (
                    <tr key={`${u.table}.${u.column ?? ''}`}>
                      <td class="nowrap">
                        <code>
                          {u.table}
                          {u.column ? `.${u.column}` : ''}
                        </code>{' '}
                        {u.reason && <span class="badge critical">{u.reason === 'removed' ? 'supprimée' : 'renommée'}</span>}
                      </td>
                      <td>
                        <div class="db-usages">
                          {u.files.map((f) => (
                            <FileLink key={f} path={f} />
                          ))}
                          {u.total && u.total > u.files.length ? <span class="muted small">+ {u.total - u.files.length} autres</span> : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div class="db-pad muted small">Recherche lexicale du nom de table, de modèle ou de colonne : à confirmer à la lecture.</div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
