import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Sécurité ».
export function SecurityTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Sécurité" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
