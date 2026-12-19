import { useManagementWrite } from '#hooks/use-management';
import { managementCopy as copy } from '#copy/en/management';
import { Notify } from '#components/ui/notify';
import type { EntityAdminAction } from '#components/management/entity-admin-menu';
import { useState } from 'react';

export function useTeamQuirksAction(id: string, revision: number, refresh?: () => void) {
  const write = useManagementWrite();
  const [message, setMessage] = useState<string>();
  const action: EntityAdminAction = {
    id: 'team-quirks',
    label: copy.rerollTeamQuirks,
    disabled: write.pending,
    onSelect: () => {
      if (!window.confirm(copy.confirmRerollTeamQuirks)) return;
      void write
        .write(`/api/manage/teams/${encodeURIComponent(id)}/players/reroll-quirks`, 'POST', {
          revision,
        })
        .then((result) => {
          if (result.ok) {
            refresh?.();
            setMessage(copy.teamQuirksUpdated);
          }
        });
    },
  };
  return {
    action,
    notice: (
      <>
        <Notify message={message} />
        <Notify message={write.error} kind="error" />
      </>
    ),
  };
}
