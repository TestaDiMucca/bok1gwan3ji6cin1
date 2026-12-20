import type { RefObject } from 'react';
import { Link } from 'react-router';
import { Modal } from '#components/ui/dialog';
import { ReadStatus } from '#components/management/forms';
import { useManagementRead } from '#hooks/use-management';
import type { PlayerTimeView } from '#models/time-progression';
import { editorCopy as copy } from '#copy/en/editors';
import { TimeDetails } from './time-details.tsx';

export function HiddenProperties({
  id,
  editTo,
  close,
  trigger,
}: {
  id: string;
  editTo: string;
  close: () => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const read = useManagementRead<PlayerTimeView>(`/api/players/${encodeURIComponent(id)}/time`);
  return (
    <Modal title={copy.hiddenProperties} onClose={close} restoreFocus={trigger}>
      {read.data ? (
        <TimeDetails data={read.data} />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
      <Link to={editTo} onClick={close}>
        {copy.editSection(copy.timeProgression)}
      </Link>
    </Modal>
  );
}
