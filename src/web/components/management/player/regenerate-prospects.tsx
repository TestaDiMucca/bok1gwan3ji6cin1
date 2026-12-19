import { useManagementWrite } from '#hooks/use-management';
import { farmCopy as copy } from '#copy/en/farms';
import { SaveStatus } from '#components/management/forms';

export function RegenerateProspects({
  parentId,
  farmId,
  refresh,
}: {
  parentId: string;
  farmId: string;
  refresh: () => void;
}) {
  const write = useManagementWrite();
  async function regenerate() {
    if (!window.confirm(copy.confirmRegenerate)) return;
    const result = await write.write(
      `/api/manage/teams/${encodeURIComponent(parentId)}/farms/regenerate`,
      'POST',
      { farmId },
    );
    if (result.ok) refresh();
  }
  return (
    <>
      <button type="button" disabled={write.pending} onClick={() => void regenerate()}>
        {copy.regenerate}
      </button>
      <SaveStatus {...write} />
    </>
  );
}
