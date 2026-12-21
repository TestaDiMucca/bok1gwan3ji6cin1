import { CharacterManagementNavigation } from '#components/management/character-navigation';
import { useParams } from 'react-router';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { EditorSection } from '#components/management/editors/editor-section';
import { ManagerForm } from '#components/management/managers/manager-form';
import { managerCopy as copy } from '#copy/en/manager';
import { useManagementRead } from '#hooks/use-management';
import type { ManagedManager } from '#models/league/manager';
import { DisciplineHistory } from '#components/league/discipline-history';
export function ManageManagerPage() {
  const { id = '' } = useParams();
  const path = `/api/manage/managers/${encodeURIComponent(id)}`;
  const read = useManagementRead<ManagedManager>(path);
  return (
    <ManagementPage
      title={read.data?.name ?? copy.role}
      trail={[{ href: '/manage/managers', label: copy.directory }]}
    >
      <CharacterManagementNavigation active="managers" />
      {read.data ? (
        <>
          <EditorSection title={copy.role} summary={<p>{read.data.name}</p>}>
            <ManagerForm
              key={`${id}/${read.data.revision}`}
              manager={read.data}
              path={path}
              refresh={read.refresh}
            />
          </EditorSection>
          <DisciplineHistory entries={read.data.disciplineHistory} management />
        </>
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}
