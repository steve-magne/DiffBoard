import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Vue d'ensemble ».
export function OverviewTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Vue d'ensemble" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
