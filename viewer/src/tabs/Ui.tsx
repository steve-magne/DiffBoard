import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Interface ».
export function UiTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Interface" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
