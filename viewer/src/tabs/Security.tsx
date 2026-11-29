import { useMemo } from 'preact/hooks';
import type { Finding, SecurityCategory, SecuritySignal, Severity } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Empty, FileLink, PageHead, SeverityBadge, SeverityIcon, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Security.css';

const CATEGORIES: { id: SecurityCategory; label: string; icon: string; hint: string }[] = [
  { id: 'secrets', label: 'Secrets', icon: 'key', hint: 'Clés, jetons et mots de passe ajoutés en clair.' },
  { id: 'code', label: 'Code dangereux', icon: 'search', hint: 'Injection, XSS, désérialisation, TLS désactivé, crypto faible.' },
  { id: 'ci', label: 'CI/CD', icon: 'zap', hint: 'Déclencheurs, permissions et scripts des pipelines.' },
  { id: 'container', label: 'Conteneurs', icon: 'layers', hint: 'Privilèges et isolation des conteneurs.' },
  { id: 'access', label: 'Contrôle d’accès', icon: 'security', hint: 'Vérifications d’authentification ou de permission retirées.' },
];

const SEVERITIES: { id: Severity; label: string }[] = [
  { id: 'critical', label: 'Critiques' },
  { id: 'warning', label: 'À vérifier' },
  { id: 'info', label: 'Informations' },
];

interface Entry {
  finding: Finding;
  signal?: SecuritySignal;
}

function SignalRow({ finding, signal }: Entry) {
  const removed = signal?.category === 'access';
  const n = signal?.occurrences ?? 1;
  return (
    <li class={`sec-item ${finding.severity}`}>
      <SeverityIcon severity={finding.severity} />
      <div class="sec-main">
        <div class="sec-line">
          <span class="sec-title">{finding.title}</span>
          <SeverityBadge severity={finding.severity} />
          {n > 1 && (
            <span class="tag" title="Occurrences du même motif dans ce fichier">
              ×{fmt(n)}
            </span>
          )}
          <span class="spacer" />
          {finding.file && (
            <span class="sec-loc">
              <FileLink path={finding.file} line={finding.line} />
            </span>
          )}
        </div>
        {signal?.snippet ? (
          <div class={`sec-snippet ${removed ? 'del' : 'add'}`} title={removed ? 'Ligne supprimée' : 'Ligne ajoutée'}>
            <span class="sec-sign" aria-hidden="true">
              {removed ? '−' : '+'}
            </span>
            {finding.line !== undefined && !removed && <span class="sec-ln num">{finding.line}</span>}
            <code>{signal.snippet}</code>
          </div>
        ) : (
          finding.detail && <p class="sec-detail">{finding.detail}</p>
        )}
        {signal?.advice && (
          <p class="sec-advice">
            <Icon name="check" size={14} />
            <span>{signal.advice}</span>
          </p>
        )}
      </div>
    </li>
  );
}

export function SecurityTab({ report }: TabProps) {
  const { findings, sensitiveFiles } = report.security;
  const signals = report.security.signals ?? []; // rapport antérieur à l'ajout des signaux : on se rabat sur les constats seuls
  const fileStatus = useMemo(() => new Map(report.files.map((f) => [f.path, f.status])), [report.files]);
  const groups = useMemo(() => {
    const byId = new Map(signals.map((s) => [s.findingId, s]));
    const entries: Entry[] = findings.map((f) => ({ finding: f, signal: byId.get(f.id) }));
    return CATEGORIES.map((c) => ({ ...c, entries: entries.filter((e) => (e.signal?.category ?? 'code') === c.id) })).filter((g) => g.entries.length);
  }, [findings, signals]);
  // Nombre de signaux par fichier, avec la sévérité la plus haute (les constats sont triés par sévérité).
  const perFile = useMemo(() => {
    const map = new Map<string, { n: number; worst: Severity }>();
    for (const f of findings) if (f.file) map.set(f.file, { n: (map.get(f.file)?.n ?? 0) + 1, worst: map.get(f.file)?.worst ?? f.severity });
    return map;
  }, [findings]);
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s.id, findings.filter((f) => f.severity === s.id).length])) as Record<Severity, number>;

  return (
    <div class="page sec">
      <PageHead
        title="Sécurité"
        description="Signaux repérés dans les lignes ajoutées (secrets, code dangereux, CI/CD, conteneurs) et contrôles d’accès retirés. Chaque signal pointe la ligne exacte et dit quoi vérifier ; les secrets ne sont jamais recopiés, seulement masqués."
      />

      <div class="sec-summary">
        {SEVERITIES.map((s) => (
          <div key={s.id} class={`card sec-tile ${s.id} ${counts[s.id] ? 'on' : ''}`}>
            <SeverityIcon severity={s.id} size={18} />
            <div>
              <div class="sec-tile-v num">{fmt(counts[s.id])}</div>
              <div class="sec-tile-k">{s.label}</div>
            </div>
          </div>
        ))}
        {/* Bouton et non lien : le hash de l'URL porte la route de l'onglet. */}
        <button
          type="button"
          class={`card sec-tile sensitive ${sensitiveFiles.length ? 'on' : ''}`}
          onClick={() => document.getElementById('sec-sensitive')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          title="Aller à la liste des fichiers sensibles"
        >
          <Icon name="security" size={18} />
          <div>
            <div class="sec-tile-v num">{fmt(sensitiveFiles.length)}</div>
            <div class="sec-tile-k">{sensitiveFiles.length > 1 ? 'Fichiers sensibles' : 'Fichier sensible'}</div>
          </div>
        </button>
      </div>

      {groups.length ? (
        groups.map((g) => (
          <Card
            key={g.id}
            flush
            class="sec-group"
            title={
              <span class="sec-group-title">
                <Icon name={g.icon} />
                {g.label}
                <Count n={g.entries.length} severity={g.entries[0].finding.severity} />
              </span>
            }
            actions={<span class="muted small sec-hint">{g.hint}</span>}
          >
            <ul class="sec-list">
              {g.entries.map((e) => (
                <SignalRow key={e.finding.id} {...e} />
              ))}
            </ul>
          </Card>
        ))
      ) : (
        <Card>
          <Empty icon="ok" title="Aucun signal de sécurité détecté">
            Aucun secret, motif dangereux, réglage CI/CD ou conteneur à risque ni contrôle d’accès retiré dans les lignes modifiées.
          </Empty>
        </Card>
      )}

      <Card
        id="sec-sensitive"
        title="Fichiers sensibles touchés"
        icon="security"
        flush
        actions={<span class="muted small">à relire avec attention, même sans signal</span>}
      >
        {sensitiveFiles.length ? (
          <div class="scroll">
            <table class="table sec-sensitive">
              <thead>
                <tr>
                  <th>Fichier</th>
                  <th>Pourquoi</th>
                  <th class="sec-num">Signaux</th>
                </tr>
              </thead>
              <tbody>
                {sensitiveFiles.map((s) => {
                  const status = fileStatus.get(s.file);
                  const hits = perFile.get(s.file);
                  return (
                    <tr key={s.file}>
                      <td>
                        <span class="row wrap sec-file">
                          <FileLink path={s.file} />
                          {status && <StatusBadge status={status} />}
                        </span>
                      </td>
                      <td>
                        <span class="row wrap sec-reasons">
                          {s.reason.split(' · ').map((r) => (
                            <span class="sec-reason" key={r}>
                              {r}
                            </span>
                          ))}
                        </span>
                      </td>
                      <td class="sec-num">{hits ? <Count n={hits.n} severity={hits.worst} /> : <span class="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon="ok" title="Aucun fichier sensible touché">
            Ni authentification, ni paiement, ni secrets, ni pipeline CI/CD, ni zone critique de la cartographie.
          </Empty>
        )}
      </Card>

      <p class="sec-note muted small">
        <Icon name="info" size={14} />
        <span>
          Détection déterministe par motifs sur le diff : {plural(findings.length, 'signal', 'signaux')} relevé{findings.length > 1 ? 's' : ''}. Ce n’est pas un audit de
          sécurité : l’absence de signal ne garantit pas l’absence de faille, et un outil SAST (CodeQL, Semgrep) reste recommandé.
        </span>
      </p>
    </div>
  );
}
