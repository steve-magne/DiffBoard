import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Base de données ».
export function DatabaseTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Base de données" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
