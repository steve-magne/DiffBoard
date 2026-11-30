import type { FunctionComponent } from 'preact';
import type { Spectrum } from '../../../src/types/index.js';
import { ApiTab } from './Api';
import { ArchitectureTab } from './Architecture';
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

export interface TabDef {
  id: string;
  label: string;
  icon: string;
  spectrum?: Spectrum;
  component: FunctionComponent<TabProps>;
}

export const MAIN_TABS: TabDef[] = [
  { id: 'overview', label: "Vue d'ensemble", icon: 'overview', component: OverviewTab },
  { id: 'guide', label: 'Guide de revue', icon: 'guide', component: GuideTab },
];

export const SPECTRUM_TABS: TabDef[] = [
  { id: 'architecture', label: 'Architecture', icon: 'architecture', spectrum: 'architecture', component: ArchitectureTab },
  { id: 'ui', label: 'Interface', icon: 'ui', spectrum: 'ui', component: UiTab },
  { id: 'database', label: 'Base de données', icon: 'database', spectrum: 'database', component: DatabaseTab },
  { id: 'api', label: 'API & contrats', icon: 'api', spectrum: 'api', component: ApiTab },
  { id: 'dependencies', label: 'Dépendances', icon: 'dependencies', spectrum: 'dependencies', component: DependenciesTab },
  { id: 'infra', label: 'Infra & config', icon: 'infra', spectrum: 'infra', component: InfraTab },
  { id: 'security', label: 'Sécurité', icon: 'security', spectrum: 'security', component: SecurityTab },
  { id: 'tests', label: 'Tests', icon: 'tests', spectrum: 'tests', component: TestsTab },
];

export const FILES_TAB: TabDef = { id: 'files', label: 'Fichiers', icon: 'files', component: FilesTab };

export const ALL_TABS: TabDef[] = [...MAIN_TABS, ...SPECTRUM_TABS, FILES_TAB];
