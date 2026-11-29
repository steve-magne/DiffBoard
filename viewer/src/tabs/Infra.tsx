import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Infra \& config ».
export function InfraTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Infra \& config" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
