import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  EditPrompt,
  FormPanel,
  ManagementPage,
  ReadStatus,
  SaveStatus,
} from '#components/management/forms';
import { PlayerCoreFields } from '#components/management/player/player-core-fields';
import { SelectField } from '#components/ui/controls';
import { managementCopy as copy } from '#copy/en/management';
import {
  generateSecondaryPositions,
  supportsGeneratedPosition,
} from '#data/generation/secondary-positions';
import { useManagementRead, useManagementWrite, useUnsavedEdits } from '#hooks/use-management';
import type { Position } from '#models/exhibition';
import type { PlayerDraft, PlayerDraftPreview, PlayerDraftResult } from '#models/management';

const path = '/api/manage/players/bulk';

export function ManagePlayerBatchPage() {
  const [query] = useSearchParams();
  const count = query.get('count') ?? '10';
  const read = useManagementRead<PlayerDraftPreview>(`${path}?count=${encodeURIComponent(count)}`);
  return (
    <ManagementPage
      title={copy.reviewPlayerBatch}
      trail={[{ href: '/manage/players', label: copy.players }]}
    >
      {read.data ? (
        <BatchForm key={read.data.players[0].id} draft={read.data} />
      ) : (
        <ReadStatus error={read.error} retry={read.refresh} />
      )}
    </ManagementPage>
  );
}

function BatchForm({ draft }: { draft: PlayerDraftPreview }) {
  const form = useManagementWrite();
  const changes = useUnsavedEdits();
  const [saved, setSaved] = useState<PlayerDraftResult>();
  async function submit(fields: FormData) {
    const players = draft.players.map((player) => reviewedPlayer(fields, player));
    const updated = await form.write<PlayerDraftResult>(path, 'POST', {
      leagueId: fields.get('leagueId'),
      players,
    });
    if (!updated.ok) return;
    changes.mark('batch', false);
    setSaved(updated.result);
  }
  if (saved)
    return (
      <section className="league-panel management-panel">
        <p role="status">{copy.playerBatchSaved(saved.count, saved.league.name)}</p>
        <Link to={`/manage/players?reserve=${encodeURIComponent(saved.league.id)}`}>
          {copy.viewUnsignedReserve}
        </Link>
      </section>
    );
  return (
    <>
      <EditPrompt blocker={changes.blocker} />
      <FormPanel
        note={copy.batchDraftHelp}
        action={copy.savePlayerBatch}
        pending={form.pending}
        status={<SaveStatus {...form} />}
        change={() => changes.mark('batch', true)}
        submit={(fields) => void submit(fields)}
      >
        <SelectField
          label={copy.playerReserveLeague}
          name="leagueId"
          defaultValue={draft.leagues.length === 1 ? draft.leagues[0].id : ''}
          required
        >
          <option value="" disabled>
            {copy.choosePlayerReserve}
          </option>
          {draft.leagues.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectField>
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
    </>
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
