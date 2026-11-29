import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Architecture ».
export function ArchitectureTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Architecture" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
