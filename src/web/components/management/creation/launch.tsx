import { DeleteAction } from '#components/management/editors/icon-action';
import type { CreationListEntry, CreationOptions, CreationRecord } from '#models/league/creation';
import type { ManagedLeague } from '#models/management';
import { EditorSection } from '#components/management/editors/editor-section';
import { ClassBadge } from '#components/league/class-badge';
import { ReadStatus, SaveStatus } from '#components/management/forms';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { creationCopy as copy } from '#copy/en/creation';
import { managementCopy } from '#copy/en/management';
import { CreationComposer } from './composer.tsx';

const path = '/api/manage/league-creations';
export function LeagueCreationLaunch({
  onCreated,
  partnerId,
}: {
  onCreated: (league: ManagedLeague) => void;
  partnerId?: string | null;
}) {
  const read = useManagementRead<CreationListEntry[]>(path, true),
    form = useManagementWrite();
  async function remove(draft: CreationListEntry) {
    if (!window.confirm(copy.confirmDelete)) return;
    const result = await form.write(`${path}/${draft.id}`, 'DELETE', { revision: draft.revision });
    if (result.ok) read.refresh();
  }
  return (
    <>
      <EditorSection
        key={partnerId ?? 'new'}
        title={managementCopy.createLeague}
        action={managementCopy.createLeague}
        initialOpen={Boolean(partnerId)}
      >
        <CreationLoader
          onCreated={onCreated}
          saved={read.refresh}
          partnerId={partnerId ?? undefined}
        />
      </EditorSection>
      {!!read.data?.length && (
        <section className="league-panel management-panel">
          <h2>{copy.drafts}</h2>
          {read.data.map((draft) => (
            <div key={draft.id}>
              <EditorSection
                title={draft.name || copy.unnamed}
                action={copy.resume}
                actions={
                  <DeleteAction
                    label={copy.deleteDraft}
                    disabled={form.pending}
                    onClick={() => void remove(draft)}
                  />
                }
                summary={
                  <p className="portrait-identity">
                    <ClassBadge classification={draft.classification} />
                    <span>{copy.teamCount(draft.teamCount)}</span>
                  </p>
                }
              >
                <SavedCreation id={draft.id} onCreated={onCreated} saved={read.refresh} />
              </EditorSection>
            </div>
          ))}
          <SaveStatus {...form} />
        </section>
      )}
      {read.error && <ReadStatus error={read.error} retry={read.refresh} />}
    </>
  );
}
function SavedCreation({
  id,
  ...props
}: {
  id: string;
  saved: () => void;
  onCreated: (league: ManagedLeague) => void;
}) {
  const read = useManagementRead<CreationRecord>(`${path}/${id}`);
  return read.data ? (
    <CreationLoader initial={read.data} {...props} />
  ) : (
    <ReadStatus error={read.error} retry={read.refresh} />
  );
}
function CreationLoader(props: {
  initial?: CreationRecord;
  partnerId?: string;
  saved: () => void;
  onCreated: (league: ManagedLeague) => void;
}) {
  const read = useManagementRead<CreationOptions>(`${path}/options`);
  return read.data ? (
    <CreationComposer options={read.data} {...props} />
  ) : (
    <ReadStatus error={read.error} retry={read.refresh} />
  );
}
