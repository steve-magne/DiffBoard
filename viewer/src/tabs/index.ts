import type { FunctionComponent } from 'preact';
import type { Report, Spectrum } from '../../../src/types/index.js';
import { ApiTab } from './Api';
import { ArchitectureTab } from './Architecture';
import { CloudTab, cloudCount } from './Cloud';
import { DatabaseTab } from './Database';
import { DependenciesTab } from './Dependencies';
import { FilesTab } from './Files';
import { GuideTab } from './Guide';
import { InfraTab } from './Infra';
import { OverviewTab } from './Overview';
import { SecurityTab } from './Security';
import { TestsTab } from './Tests';
import type { TabProps } from './types';
import { UiTab } from './Ui';
import { tr } from '../../../src/i18n.js';

export interface TabDef {
  id: string;
  label: string;
  icon: string;
  spectrum?: Spectrum;
  component: FunctionComponent<TabProps>;
  /** Planche affichée seulement si le rapport a de quoi la remplir. */
  when?: (report: Report) => boolean;
  /** Pastille du bandeau pour une planche hors spectre. */
  count?: (report: Report) => number;
}

export const MAIN_TABS: TabDef[] = [
  { id: 'overview', label: tr("Vue d'ensemble", 'Overview'), icon: 'overview', component: OverviewTab },
  { id: 'guide', label: tr('Guide de revue', 'Review guide'), icon: 'guide', component: GuideTab },
];

export const SPECTRUM_TABS: TabDef[] = [
  { id: 'architecture', label: 'Architecture', icon: 'architecture', spectrum: 'architecture', component: ArchitectureTab },
  { id: 'ui', label: tr('Interface', 'UI'), icon: 'ui', spectrum: 'ui', component: UiTab },
  { id: 'database', label: tr('Base de données', 'Database'), icon: 'database', spectrum: 'database', component: DatabaseTab },
  { id: 'api', label: tr('API & contrats', 'API & contracts'), icon: 'api', spectrum: 'api', component: ApiTab },
  { id: 'dependencies', label: tr('Dépendances', 'Dependencies'), icon: 'dependencies', spectrum: 'dependencies', component: DependenciesTab },
  { id: 'infra', label: 'Infra & config', icon: 'infra', spectrum: 'infra', component: InfraTab },
  { id: 'cloud', label: tr('Architecture cloud', 'Cloud architecture'), icon: 'cloud', component: CloudTab, when: (r) => !!r.infra.cloud, count: cloudCount },
  { id: 'security', label: tr('Sécurité', 'Security'), icon: 'security', spectrum: 'security', component: SecurityTab },
  { id: 'tests', label: 'Tests', icon: 'tests', spectrum: 'tests', component: TestsTab },
];

export const FILES_TAB: TabDef = { id: 'files', label: tr('Fichiers', 'Files'), icon: 'files', component: FilesTab };

export const ALL_TABS: TabDef[] = [...MAIN_TABS, ...SPECTRUM_TABS, FILES_TAB];
