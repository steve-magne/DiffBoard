import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « API \& contrats ».
export function ApiTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="API \& contrats" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
