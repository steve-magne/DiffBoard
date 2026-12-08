import { useState } from 'preact/hooks';
import type { CloudAttribute, CloudChange, CloudResource, CloudStack, Report } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Infra.css';
import './Cloud.css';
import { tr } from '../../../src/i18n.js';

const RANK: Record<CloudChange, number> = { removed: 0, renamed: 1, modified: 2, added: 3, impacted: 4 };
const CHANGE_LABEL: Record<CloudChange, string> = {
  added: tr('Créée', 'Created'),
  modified: tr('Modifiée', 'Changed'),
  removed: tr('Détruite', 'Destroyed'),
  renamed: tr('Renommée', 'Renamed'),
  impacted: tr('Impactée', 'Impacted'),
};
const ATTR_KIND = { added: 'add', removed: 'del', modified: 'mod' } as const;
const ATTR_SIGN = { added: '+', removed: '−', modified: '~' } as const;

/** Ressources changées dans la PR, hors simples impacts : compte affiché dans le bandeau de navigation. */
export const cloudCount = (r: Report) => r.infra.cloud?.resources.filter((x) => x.change !== 'impacted').length ?? 0;

function Attribute({ a }: { a: CloudAttribute }) {
  return (
    <li class={`inf-fact ${ATTR_KIND[a.change]}`}>
      <span class="inf-sign" aria-hidden="true">
        {ATTR_SIGN[a.change]}
      </span>
      <span class="inf-label">{a.name}</span>
      {a.change === 'modified' && (a.before !== undefined || a.after !== undefined) ? (
        <span class="inf-change">
          <code class="inf-before">{a.before ?? '…'}</code>
          <span class="inf-arrow" aria-label={tr('devient', 'becomes')}>
            →
          </span>
          <code class="inf-after">{a.after ?? '…'}</code>
        </span>
      ) : (a.after ?? a.before) !== undefined ? (
        <code class="inf-value">{a.after ?? a.before}</code>
      ) : null}
    </li>
  );
}

function ResourceRow({ r, showStack }: { r: CloudResource; showStack: boolean }) {
  return (
    <li class={`inf-item cld-res ${r.change}`}>
      <div class="cld-res-head">
        <StatusBadge status={r.change === 'removed' ? 'deleted' : r.change} label={CHANGE_LABEL[r.change]} />
        <code class="cld-addr" title={r.type}>
          {r.address}
        </code>
        {r.stateful && (
          <span class="badge warning" title={tr('Ressource qui porte des données : sa destruction ou son remplacement les perd.', 'Data-bearing resource: destroying or replacing it loses the data.')}>
            {tr('Données', 'Data')}
          </span>
        )}
        {r.replace && (
          <span class="badge critical" title={tr(`Remplacement probable : ${r.replace.join(', ')} force la recréation.`, `Likely replacement: ${r.replace.join(', ')} forces recreation.`)}>
            {tr('Remplacement', 'Replacement')}
          </span>
        )}
        <span class="spacer" />
        {showStack && <span class="cld-stack">{r.stack}</span>}
        <FileLink path={r.file} line={r.line} short />
      </div>
      {r.via.length > 0 && (
        <p class="cld-via small muted">
          {r.change === 'renamed' ? tr('Ancienne adresse : ', 'Previous address: ') : tr('Via : ', 'Via: ')}
          {r.via.map((v) => (
            <code key={v}>{v}</code>
          ))}
        </p>
      )}
      {r.attributes.length > 0 && (
        <ul class="inf-facts cld-attrs">
          {r.attributes.map((a) => (
            <Attribute a={a} key={a.name} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Tally({ list }: { list: CloudResource[] }) {
  const n = (c: CloudChange) => list.filter((x) => x.change === c).length;
  const parts: [string, number, string][] = [
    ['cld-plus', n('added'), '+'],
    ['cld-mod', n('modified') + n('renamed'), '~'],
    ['cld-minus', n('removed'), '−'],
    ['cld-imp', n('impacted'), '·'],
  ];
  return (
    <span class="cld-tally num" title={tr('créées · modifiées · détruites · impactées', 'created · changed · destroyed · impacted')}>
      {parts.filter(([, v]) => v).map(([cls, v, sign]) => (
        <span class={cls} key={cls}>
          {sign}
          {fmt(v)}
        </span>
      ))}
    </span>
  );
}

function StackTable({ stacks, resources }: { stacks: CloudStack[]; resources: CloudResource[] }) {
  return (
    <div class="scroll">
      <table class="table cld-stacks">
        <thead>
          <tr>
            <th>Stack</th>
            <th>{tr('Rôle', 'Role')}</th>
            <th>{tr('Origine du changement', 'Origin of the change')}</th>
            <th>{tr('Ressources', 'Resources')}</th>
          </tr>
        </thead>
        <tbody>
          {stacks.map((s) => (
            <tr key={s.dir}>
              <td>
                <code class="cld-addr">{s.dir}</code>
              </td>
              <td>
                {s.root ? (
                  <span class="badge info" title={tr('Appliquée directement par terraform apply', 'Applied directly by terraform apply')}>
                    {tr('Stack racine', 'Root stack')}
                  </span>
                ) : (
                  <span class="badge" title={tr('Appelée par d’autres stacks', 'Called by other stacks')}>
                    Module
                  </span>
                )}
              </td>
              <td class="small">
                {s.direct && <span>{tr('Fichiers modifiés', 'Changed files')}</span>}
                {s.direct && s.via.length > 0 && ' · '}
                {s.via.length > 0 && (
                  <span>
                    {tr('via ', 'via ')}
                    {s.via.map((v) => (
                      <code key={v}>{v}</code>
                    ))}
                  </span>
                )}
              </td>
              <td>
                <Tally list={resources.filter((r) => r.stack === s.dir)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CloudTab({ report }: TabProps) {
  const cloud = report.infra.cloud;
  const [stack, setStack] = useState('');
  const resources = cloud?.resources ?? [];
  const stacks = cloud?.stacks ?? [];
  const shown = stack ? resources.filter((r) => r.stack === stack) : resources;
  const byService = new Map<string, CloudResource[]>();
  for (const r of shown) byService.set(r.service, [...(byService.get(r.service) ?? []), r]);
  const worst = (list: CloudResource[]) => Math.min(...list.map((r) => RANK[r.change]));
  // Services qui détruisent d'abord, puis ceux qui modifient… ; à égalité, ordre alphabétique.
  const services = [...byService].sort(([a, la], [b, lb]) => worst(la) - worst(lb) || (a < b ? -1 : a > b ? 1 : 0));
  const findings = report.infra.findings.filter((f) => /^infra\.tf-/.test(f.id));

  const changed = resources.filter((r) => r.change !== 'impacted');
  const roots = stacks.filter((s) => s.root);
  const atRisk = resources.filter((r) => r.stateful && (r.change === 'removed' || r.replace)).length;
  const multiStack = stacks.length > 1;

  return (
    <div class="page inf cld">
      <PageHead
        title={tr('Architecture cloud', 'Cloud architecture')}
        description={tr(
          'Les ressources Terraform que la PR crée, modifie, renomme ou détruit au prochain apply, rangées par service AWS (et autres providers), puis ce qu’elles entraînent : ressources qui les référencent et stacks qui appellent un module modifié.',
          'The Terraform resources the PR creates, changes, renames or destroys on the next apply, grouped by AWS service (and other providers), then what they drag along: resources referencing them and stacks calling a changed module.',
        )}
        actions={
          multiStack && (
            <select class="lens-select cld-filter" value={stack} onChange={(e) => setStack(e.currentTarget.value)} aria-label={tr('Filtrer par stack', 'Filter by stack')}>
              <option value="">{tr('Toutes les stacks', 'All stacks')}</option>
              {stacks.map((s) => (
                <option key={s.dir} value={s.dir}>
                  {s.dir}
                </option>
              ))}
            </select>
          )
        }
      />

      <div class="inf-strip card" role="list">
        <div class="inf-strip-item" role="listitem">
          <span class="k">{tr('Ressources changées', 'Changed resources')}</span>
          <span class="v num">{fmt(changed.length)}</span>
          <span class="h">
            <Tally list={resources} />
          </span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">Services</span>
          <span class="v num">{fmt(new Set(resources.filter((r) => r.provider !== 'module').map((r) => r.service)).size)}</span>
          <span class="h">{plural(new Set(resources.map((r) => r.provider).filter((p) => p !== 'module')).size, 'provider', 'provider')}</span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">{tr('Stacks à appliquer', 'Stacks to apply')}</span>
          <span class="v num">{fmt(roots.length)}</span>
          <span class="h">{plural(stacks.length - roots.length, 'module touché', 'module touched', 'modules touchés', 'modules touched')}</span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">{tr('Données en jeu', 'Data at stake')}</span>
          <span class={`v num ${atRisk ? 'inf-warn' : ''}`}>{fmt(atRisk)}</span>
          <span class="h">{tr('destruction ou remplacement', 'destruction or replacement')}</span>
        </div>
      </div>

      {findings.length > 0 && (
        <Card title={tr('Points d’attention', 'Points of attention')} icon="warning" flush actions={<Count n={findings.length} />}>
          <Findings findings={findings} />
        </Card>
      )}

      {multiStack && (
        <Card title="Stacks" icon="layers" flush actions={<span class="muted small">{tr('dossiers Terraform touchés directement ou par un module', 'Terraform folders touched directly or through a module')}</span>}>
          <StackTable stacks={stacks} resources={resources} />
        </Card>
      )}

      {services.length ? (
        <div class="inf-groups">
          {services.map(([name, list]) => (
            <Card
              key={name}
              class="inf-group"
              flush
              title={
                <span class="inf-group-title">
                  <Icon name="cloud" />
                  {name}
                  {list[0].provider !== 'aws' && list[0].provider !== 'module' && <span class="badge">{list[0].provider}</span>}
                  <Tally list={list} />
                </span>
              }
            >
              <ul class="inf-items">
                {[...list].sort((a, b) => RANK[a.change] - RANK[b.change]).map((r) => (
                  <ResourceRow key={`${r.stack}:${r.address}`} r={r} showStack={multiStack} />
                ))}
              </ul>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <Empty icon="ok" title={tr('Aucune ressource cloud créée, modifiée ou détruite', 'No cloud resource created, changed or destroyed')}>
            {tr('Les fichiers Terraform modifiés ne touchent que des variables, des sorties ou la mise en forme.', 'The changed Terraform files only touch variables, outputs or formatting.')}
          </Empty>
        </Card>
      )}
    </div>
  );
}
