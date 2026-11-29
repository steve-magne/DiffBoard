import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Dépendances ».
export function DependenciesTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Dépendances" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
