import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { PlayerCoreFields } from '#components/management/player/player-core-fields';
import { managementCopy as copy } from '#copy/en/management';
import {
  generateSecondaryPositions,
  supportsGeneratedPosition,
} from '#data/generation/secondary-positions';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import type { Position } from '#models/exhibition';
import type { PlayerGender } from '#models/player-directory';
import type { PlayerDraft, PlayerDraftPreview, PlayerDraftResult } from '#models/management';

const path = '/api/manage/players/bulk';

export function BatchDraftEditor({
  count,
  gender,
  saved,
}: {
  count: number;
  gender: PlayerGender | 'random';
  saved: (count: number) => void;
}) {
  const read = useManagementRead<PlayerDraftPreview>(`${path}?count=${count}&gender=${gender}`);
  return (
    <>
      {read.data ? (
        <BatchForm key={read.data.players[0].id} draft={read.data} saved={saved} />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </>
  );
}

function BatchForm({
  draft,
  saved,
}: {
  draft: PlayerDraftPreview;
  saved: (count: number) => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  async function submit(fields: FormData) {
    const players = draft.players.map((player) => reviewedPlayer(fields, player));
    const updated = await form.write<PlayerDraftResult>(path, 'POST', {
      players,
    });
    if (!updated.ok) return;
    saved(updated.result.count);
    editor?.saved();
  }
  return (
    <FormPanel
      note={copy.batchDraftHelp}
      action={copy.savePlayerBatch}
      pending={form.pending}
      status={<SaveStatus {...form} />}
      change={() => editor?.mark(true)}
      submit={(fields) => void submit(fields)}
    >
      {draft.players.map((player, index) => (
        <fieldset key={player.id} className="management-fields">
          <legend>
            {copy.batchDraftRow(
              index + 1,
              player.role === 'pitcher' ? copy.pitcher : copy.positionPlayer,
            )}
          </legend>
          <PlayerCoreFields player={player} prefix={`${player.id}.`} />
        </fieldset>
      ))}
    </FormPanel>
  );
}

function reviewedPlayer(fields: FormData, player: PlayerDraft): PlayerDraft {
  const read = (key: string) => fields.get(`${player.id}.${key}`)?.toString();
  const age = read('age');
  const position = read('position');
  const throws = read('throws');
  const defense =
    player.role === 'batter'
      ? { position, secondaryPositions: draftTraining(player, position, throws) }
      : {};
  return {
    ...player,
    profile: {
      ...player.profile,
      ...defense,
      firstName: read('firstName'),
      lastName: read('lastName'),
      gender: read('gender'),
      age: age ? Number(age) : undefined,
      bats: read('bats'),
      throws,
    },
  };
}

function draftTraining(
  player: PlayerDraft,
  position: string | undefined,
  throws: string | undefined,
): readonly Position[] {
  const original = player.profile.position as Position;
  const secondaries = (player.profile.secondaryPositions ?? []) as Position[];
  if (throws !== 'left' && throws !== 'right') return [];
  if (position === 'DH') {
    const training = original === 'DH' ? secondaries : [original];
    return training.filter((candidate) => supportsGeneratedPosition(candidate, throws));
  }
  return generateSecondaryPositions(player.id, position, throws);
}
