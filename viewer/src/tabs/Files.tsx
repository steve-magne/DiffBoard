import { Empty, PageHead } from '../components/ui';
import type { TabProps } from './types';

// TODO(workflow): onglet « Fichiers ».
export function FilesTab(_props: TabProps) {
  return (
    <div class="page">
      <PageHead title="Fichiers" />
      <Empty icon="info" title="En construction" />
    </div>
  );
}
