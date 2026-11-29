import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Guide de revue ».
export function GuideTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Guide de revue" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
