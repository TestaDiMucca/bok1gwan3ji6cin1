import { CharacterManagementNavigation } from '#components/management/character-navigation';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { PresidentPool, type President } from '#components/management/president-pool';
import { governanceCopy as copy } from '#copy/en/governance';
import { useManagementRead } from '#hooks/use-management';

export function ManagePresidentsPage() {
  const read = useManagementRead<President[]>('/api/manage/governance/presidents');
  return (
    <ManagementPage title={copy.presidents}>
      <CharacterManagementNavigation active="presidents" />
      {read.data ? (
        <PresidentPool presidents={read.data} onSaved={read.refresh} />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}
