import { PlayerCreationFields } from './player-core-fields.tsx';
import { useState } from 'react';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { useEditorNavigation } from '#components/management/editors/editor-dialog';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { managementCopy as copy } from '#copy/en/management';
import { editorCopy } from '#copy/en/editors';
import type { ManagedPlayer, ManagedTeam, PlayerDirectoryEntry } from '#models/management';

export function TeamPlayerSetup({
  team,
  mode,
  refresh,
}: {
  team: ManagedTeam;
  mode: 'create' | 'select';
  refresh: () => void;
}) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  const [search, setSearch] = useState('');
  const read = useManagementRead<{ entries: PlayerDirectoryEntry[]; hasNext: boolean }>(
    `/api/manage/players?unsigned=1&search=${encodeURIComponent(search)}`,
  );
  async function save(fields: FormData) {
    const playerId = fields.get('playerId');
    let playerRevision: number | undefined;
    if (mode === 'select' && playerId) {
      const selected = await form.write<{ player: ManagedPlayer }>(
        `/api/manage/players/${encodeURIComponent(String(playerId))}`,
        'GET',
        undefined,
      );
      if (!selected.ok) return;
      playerRevision = selected.result.player.revision;
    }
    const result = await form.write(`/api/manage/teams/${team.id}/players`, 'POST', {
      ...Object.fromEntries(fields),
      revision: team.revision,
      playerRevision,
    });
    if (result.ok) {
      refresh();
      editor?.finish();
    }
  }
  return (
    <FormPanel
      title={mode === 'create' ? editorCopy.createPlayer : editorCopy.selectPlayer}
      action={editorCopy.addPlayer}
      submit={(fields) => void save(fields)}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      {mode === 'create' ? (
        <PlayerCreationFields />
      ) : (
        <>
          <label>
            {copy.searchPlayers}
            <input value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          {read.data ? (
            <SelectField label={copy.players} name="playerId" required defaultValue="">
              <option value="" disabled>
                {editorCopy.selectPlayer}
              </option>
              {read.data.entries.map((player) => (
                <option key={player.id} value={player.id}>
                  {player.name} · {player.position}
                </option>
              ))}
            </SelectField>
          ) : (
            <ReadStatus error={read.error} retry={read.refresh} />
          )}
        </>
      )}
    </FormPanel>
  );
}

export function TeamAbilitiesSetup({ team, refresh }: { team: ManagedTeam; refresh: () => void }) {
  const form = useManagementWrite();
  const editor = useEditorNavigation();
  async function reroll() {
    const result = await form.write(
      `/api/manage/teams/${team.id}/players/reroll-abilities`,
      'POST',
      { revision: team.revision },
    );
    if (result.ok) {
      refresh();
      editor?.finish();
    }
  }
  return (
    <FormPanel
      title={copy.rerollTeamAbilities}
      note={copy.rerollTeamAbilitiesNote}
      action={copy.rerollAbilities}
      submit={() => void reroll()}
      pending={form.pending}
      status={<SaveStatus {...form} />}
    >
      {null}
    </FormPanel>
  );
}
