import { useState } from 'react';
import { EditorSection } from '#components/management/editors/editor-section';
import { EditorDrillIn, useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { managerCopy as copy } from '#copy/en/manager';
import { managementCopy } from '#copy/en/management';
import type { ManagedTeam } from '#models/management';
import type { ManagedManager } from '#models/league/manager';
import { ManagerForm } from './manager-form.tsx';

type ManagerOption = { id: string; name: string };
type Props = {
  team: ManagedTeam;
  draftRevision: number;
  draftManager?: string;
  currentManager?: ManagerOption;
  draftCity?: string;
  draftDivision?: string;
  disabled: boolean;
  refresh: () => void;
};
export function TeamManagerSection(props: Props) {
  const { team, draftManager, currentManager } = props;
  const next =
    team.managerOptions?.find(({ id }) => id === draftManager) ??
    (!draftManager ? currentManager : undefined);
  return (
    <EditorSection
      title={copy.role}
      disabled={props.disabled}
      summary={
        <dl>
          <div>
            <dt>{copy.currentManager}</dt>
            <dd>{currentManager?.name ?? copy.unassigned}</dd>
          </div>
          <div>
            <dt>{copy.nextManager}</dt>
            <dd>{next?.name ?? copy.unassigned}</dd>
          </div>
        </dl>
      }
    >
      <ManagerAssignment {...props} />
    </EditorSection>
  );
}
function ManagerAssignment({
  team,
  draftRevision,
  draftManager,
  currentManager,
  draftCity,
  draftDivision,
  refresh,
}: Props) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const [selected, setSelected] = useState(draftManager ?? '');
  const selectedId = selected || currentManager?.id;
  async function save() {
    const result = await form.write(`/api/manage/teams/${team.id}`, 'PUT', {
      ...team,
      cityId: draftCity ?? team.cityId,
      divisionId: draftDivision,
      draftRevision,
      managerId: selected,
    });
    if (result.ok) {
      refresh();
      editor?.saved();
    }
  }
  return (
    <FormPanel
      note={copy.assignmentTiming}
      submit={() => void save()}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      <label>
        {copy.nextManager}
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">{managementCopy.incumbentManager}</option>
          {team.managerOptions?.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {selectedId && (
        <EditorDrillIn
          id={`manager-${selectedId}`}
          title={copy.role}
          label={copy.editManager}
          requiresClean
        >
          <ManagerScreen id={selectedId} refresh={refresh} />
        </EditorDrillIn>
      )}
    </FormPanel>
  );
}
function ManagerScreen({ id, refresh }: { id: string; refresh: () => void }) {
  const path = `/api/manage/managers/${encodeURIComponent(id)}`;
  const read = useManagementRead<ManagedManager>(path);
  return read.data ? (
    <ManagerForm
      key={`${id}/${read.data.revision}`}
      manager={read.data}
      path={path}
      refresh={() => {
        read.refresh();
        refresh();
      }}
    />
  ) : (
    <ReadStatus error={read.error} retry={read.refresh} />
  );
}
