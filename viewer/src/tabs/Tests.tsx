import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Tests ».
export function TestsTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Tests" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
