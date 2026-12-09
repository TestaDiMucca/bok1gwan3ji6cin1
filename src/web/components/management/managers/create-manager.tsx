import { EditorSection } from '#components/management/editors/editor-section';
import { ReadStatus } from '#components/management/forms';
import { useManagementRead } from '#hooks/use-management';
import type { ManagedManager } from '#models/league/manager';
import { managerCopy as copy } from '#copy/en/manager';
import { ManagerForm } from './manager-form.tsx';
export function CreateManager({ refresh }: { refresh: () => void }) {
  return (
    <EditorSection title={copy.create} action={copy.create}>
      <CreationFields refresh={refresh} />
    </EditorSection>
  );
}
function CreationFields({ refresh }: { refresh: () => void }) {
  const read = useManagementRead<{ manager: ManagedManager }>('/api/manage/managers/preview');
  return read.data ? (
    <ManagerForm
      manager={read.data.manager}
      creating
      path="/api/manage/managers"
      refresh={refresh}
    />
  ) : (
    <ReadStatus error={read.error} retry={read.refresh} />
  );
}
