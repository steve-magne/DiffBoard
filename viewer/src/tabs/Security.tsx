import { useMemo } from 'preact/hooks';
import type { Finding, SecurityCategory, SecuritySignal, Severity } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Empty, FileLink, PageHead, SeverityBadge, SeverityIcon, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Security.css';
import { tr } from '../../../src/i18n.js';

const CATEGORIES: { id: SecurityCategory; label: string; icon: string; hint: string }[] = [
  { id: 'secrets', label: 'Secrets', icon: 'key', hint: tr('Clés, jetons et mots de passe ajoutés en clair.', 'Keys, tokens and passwords added in clear text.') },
  { id: 'code', label: tr('Code dangereux', 'Dangerous code'), icon: 'search', hint: tr('Injection, XSS, désérialisation, TLS désactivé, crypto faible.', 'Injection, XSS, deserialization, disabled TLS, weak crypto.') },
  { id: 'ci', label: 'CI/CD', icon: 'zap', hint: tr('Déclencheurs, permissions et scripts des pipelines.', 'Pipeline triggers, permissions and scripts.') },
  { id: 'container', label: tr('Conteneurs', 'Containers'), icon: 'layers', hint: tr('Privilèges et isolation des conteneurs.', 'Container privileges and isolation.') },
  { id: 'access', label: tr('Contrôle d’accès', 'Access control'), icon: 'security', hint: tr('Vérifications d’authentification ou de permission retirées.', 'Removed authentication or permission checks.') },
];

const SEVERITIES: { id: Severity; label: string }[] = [
  { id: 'critical', label: tr('Critiques', 'Critical') },
  { id: 'warning', label: tr('À vérifier', 'To check') },
  { id: 'info', label: tr('Informations', 'Information') },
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
            <span class="tag" title={tr('Occurrences du même motif dans ce fichier', 'Occurrences of the same pattern in this file')}>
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
          <div class={`sec-snippet ${removed ? 'del' : 'add'}`} title={removed ? tr('Ligne supprimée', 'Removed line') : tr('Ligne ajoutée', 'Added line')}>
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
        title={tr('Sécurité', 'Security')}
        description={tr(
          'Signaux repérés dans les lignes ajoutées (secrets, code dangereux, CI/CD, conteneurs) et contrôles d’accès retirés. Chaque signal pointe la ligne exacte et dit quoi vérifier ; les secrets ne sont jamais recopiés, seulement masqués.',
          'Signals found in added lines (secrets, dangerous code, CI/CD, containers) and removed access checks. Each signal points to the exact line and says what to check; secrets are never copied, only masked.',
        )}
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
          title={tr('Aller à la liste des fichiers sensibles', 'Go to the list of sensitive files')}
        >
          <Icon name="security" size={18} />
          <div>
            <div class="sec-tile-v num">{fmt(sensitiveFiles.length)}</div>
            <div class="sec-tile-k">{sensitiveFiles.length > 1 ? tr('Fichiers sensibles', 'Sensitive files') : tr('Fichier sensible', 'Sensitive file')}</div>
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
          <Empty icon="ok" title={tr('Aucun signal de sécurité détecté', 'No security signal detected')}>
            {tr(
              'Aucun secret, motif dangereux, réglage CI/CD ou conteneur à risque ni contrôle d’accès retiré dans les lignes modifiées.',
              'No secret, dangerous pattern, risky CI/CD or container setting, nor removed access check in the changed lines.',
            )}
          </Empty>
        </Card>
      )}

      <Card
        id="sec-sensitive"
        title={tr('Fichiers sensibles touchés', 'Sensitive files touched')}
        icon="security"
        flush
        actions={<span class="muted small">{tr('à relire avec attention, même sans signal', 'to review carefully, even without a signal')}</span>}
      >
        {sensitiveFiles.length ? (
          <div class="scroll">
            <table class="table sec-sensitive">
              <thead>
                <tr>
                  <th>{tr('Fichier', 'File')}</th>
                  <th>{tr('Pourquoi', 'Why')}</th>
                  <th class="sec-num">{tr('Signaux', 'Signals')}</th>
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
          <Empty icon="ok" title={tr('Aucun fichier sensible touché', 'No sensitive file touched')}>
            {tr('Ni authentification, ni paiement, ni secrets, ni pipeline CI/CD, ni zone critique de la cartographie.', 'No authentication, payments, secrets, CI/CD pipeline or critical area of the map.')}
          </Empty>
        )}
      </Card>

      <p class="sec-note muted small">
        <Icon name="info" size={14} />
        <span>
          {tr(
            `Détection déterministe par motifs sur le diff : ${plural(findings.length, 'signal relevé', 'signal found', 'signaux relevés')}. Ce n’est pas un audit de sécurité : l’absence de signal ne garantit pas l’absence de faille, et un outil SAST (CodeQL, Semgrep) reste recommandé.`,
            `Deterministic pattern detection on the diff: ${plural(findings.length, 'signal relevé', 'signal found', 'signaux relevés', 'signals found')}. This is not a security audit: no signal does not mean no vulnerability, and a SAST tool (CodeQL, Semgrep) is still recommended.`,
          )}
        </span>
      </p>
    </div>
  );
}
