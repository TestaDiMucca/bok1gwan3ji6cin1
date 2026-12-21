import { DeleteAction } from '#components/management/editors/icon-action';
import { useState } from 'react';
import type {
  CreationOptions,
  CreationPlayer,
  CreationTeam,
  LeagueCreation,
} from '#models/league/creation';
import type { ManagedPlayer, ManagedTeam, PlayerDirectoryEntry } from '#models/management';
import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import {
  EditorDrillIn,
  useEditorBusy,
  useEditorNavigation,
} from '#components/management/editors/editor-dialog';
import { PlayerForm } from '#components/management/player/player-editor';
import { FormPanel, ReadStatus, SaveStatus } from '#components/management/forms';
import { SelectField } from '#components/ui/controls';
import { AccordionGroup, AccordionSection } from '#components/ui/accordion';
import { managementCopy as copy } from '#copy/en/management';
import { creationCopy as create } from '#copy/en/creation';

const path = '/api/manage/league-creations';
function nextSlot(team: CreationTeam, role: CreationPlayer['role']) {
  const slots = new Set(
    team.players.filter((player) => player.role === role).map((player) => player.slot),
  );
  for (let slot = 1; slot <= 64; slot++) if (!slots.has(slot)) return slot;
  return 64;
}
export function CreationRosterEditor({
  team,
  config,
  options,
  save,
}: {
  team: CreationTeam;
  config: LeagueCreation;
  options: CreationOptions;
  save: (team: CreationTeam) => void;
}) {
  const form = useManagementWrite();
  useEditorBusy(form.pending);
  async function regenerate() {
    if (team.players.length && !window.confirm(create.confirmRoster)) return;
    const candidate = { ...team, generation: team.generation + 1 };
    const result = await form.write<CreationTeam>(`${path}/team-preview`, 'POST', {
      teamId: team.id,
      configuration: {
        ...config,
        teams: config.teams.map((entry) => (entry.id === team.id ? candidate : entry)),
      },
    });
    if (result.ok) save(result.result);
  }
  async function addGenerated(role: CreationPlayer['role']) {
    const result = await form.write<CreationPlayer>(`${path}/player-preview`, 'POST', {
      configuration: config,
      player: { key: crypto.randomUUID(), role, slot: nextSlot(team, role), position: 'DH' },
    });
    if (result.ok) save({ ...team, players: [...team.players, result.result] });
  }
  function replace(player: CreationPlayer) {
    save({
      ...team,
      players: team.players.map((entry) => (entry.key === player.key ? player : entry)),
    });
  }
  const managed: ManagedTeam = {
    ...team,
    revision: 0,
    leagueId: '',
    portraitCaps: config.portraitCaps,
    classification: config.classification,
  };
  return (
    <section className="management-fields">
      <SelectField
        label={copy.manager}
        value={team.managerId ?? ''}
        onChange={(event) => {
          const manager = options.managers.find(({ id }) => id === event.target.value);
          save({ ...team, managerId: manager?.id, managerRevision: manager?.revision });
        }}
      >
        <option value="">{create.generatedManager}</option>
        {options.managers.map((manager) => (
          <option key={manager.id} value={manager.id}>
            {manager.name}
          </option>
        ))}
      </SelectField>
      <div className="management-wide management-inline">
        <button type="button" disabled={form.pending} onClick={() => void regenerate()}>
          {create.regenerate}
        </button>
        <button
          type="button"
          onClick={() => {
            if (window.confirm(create.confirmRemove)) save({ ...team, players: [] });
          }}
        >
          {create.clear}
        </button>
        <button type="button" disabled={form.pending} onClick={() => void addGenerated('batter')}>
          {create.addGenerated} · {copy.positionPlayer}
        </button>
        <button type="button" disabled={form.pending} onClick={() => void addGenerated('pitcher')}>
          {create.addGenerated} · {copy.pitcher}
        </button>
        <EditorDrillIn id={`unsigned-add-${team.id}`} title={create.select} label={create.select}>
          <UnsignedPicker
            ecosystem={config.ecosystem}
            save={(player) =>
              save({
                ...team,
                players: [...team.players, { ...player, slot: nextSlot(team, player.role) }],
              })
            }
          />
        </EditorDrillIn>
      </div>
      <SaveStatus pending={form.pending} error={form.error} />
      <AccordionGroup defaultOpen={[copy.battingOrder]}>
        {(['batter', 'pitcher'] as const).map((role) => (
          <AccordionSection
            key={role}
            title={role === 'batter' ? copy.battingOrder : copy.rotation}
          >
            <ol className="management-list">
              {team.players
                .filter((player) => player.role === role)
                .sort((a, b) => a.slot - b.slot)
                .map((player) => (
                  <li key={player.key}>
                    <SelectField
                      label={copy.slot(
                        role === 'batter' ? copy.battingOrder : copy.rotation,
                        player.slot,
                      )}
                      value={player.slot}
                      onChange={(event) => {
                        const slot = Number(event.target.value);
                        save({
                          ...team,
                          players: team.players.map((entry) =>
                            entry.key === player.key
                              ? { ...entry, slot }
                              : entry.role === role && entry.slot === slot
                                ? { ...entry, slot: player.slot }
                                : entry,
                          ),
                        });
                      }}
                    >
                      {Array.from(
                        {
                          length: Math.max(
                            role === 'batter' ? 13 : 12,
                            ...team.players
                              .filter((entry) => entry.role === role)
                              .map((entry) => entry.slot),
                          ),
                        },
                        (_, index) => (
                          <option key={index} value={index + 1}>
                            {index + 1}
                          </option>
                        ),
                      )}
                    </SelectField>
                    <span>
                      {player.kind === 'generated'
                        ? String(
                            player.profile.name ??
                              `${player.profile.firstName ?? ''} ${player.profile.lastName ?? ''}`,
                          )
                        : player.name}
                    </span>
                    {player.kind === 'generated' && (
                      <EditorDrillIn
                        id={`setup-player-${team.id}-${player.key}`}
                        title={String(player.profile.name ?? copy.players)}
                      >
                        <PlayerForm
                          path=""
                          player={{
                            id: player.key,
                            role: player.role,
                            slot: player.slot,
                            revision: 0,
                            retired: false,
                            profile: player.profile,
                          }}
                          team={managed}
                          cities={[...options.cities]}
                          refresh={() => {}}
                          onStageSave={(profile) => replace({ ...player, profile })}
                        />
                      </EditorDrillIn>
                    )}
                    <EditorDrillIn
                      id={`unsigned-${team.id}-${player.key}`}
                      title={create.select}
                      label={create.replace}
                    >
                      <UnsignedPicker
                        ecosystem={config.ecosystem}
                        expected={player}
                        save={(selected) =>
                          replace({ ...selected, key: player.key, slot: player.slot })
                        }
                      />
                    </EditorDrillIn>
                    <DeleteAction
                      label={create.remove}
                      onClick={() => {
                        if (window.confirm(create.confirmRemove))
                          save({
                            ...team,
                            players: team.players.filter((entry) => entry.key !== player.key),
                          });
                      }}
                    />
                  </li>
                ))}
            </ol>
          </AccordionSection>
        ))}
      </AccordionGroup>
    </section>
  );
}
function UnsignedPicker({
  ecosystem,
  expected,
  save,
}: {
  ecosystem?: LeagueCreation['ecosystem'];
  expected?: CreationPlayer;
  save: (player: CreationPlayer) => void;
}) {
  const [search, setSearch] = useState(''),
    [error, setError] = useState('');
  const read = useManagementRead<{ entries: PlayerDirectoryEntry[] }>(
    `/api/manage/players?unsigned=1&ecosystem=${ecosystem ?? 'men'}&search=${encodeURIComponent(search)}`,
  );
  const form = useManagementWrite(),
    editor = useEditorNavigation();
  async function choose(fields: FormData) {
    setError('');
    const id = String(fields.get('playerId'));
    const result = await form.write<{ player: ManagedPlayer }>(
      `/api/manage/players/${encodeURIComponent(id)}`,
      'GET',
      undefined,
    );
    if (!result.ok) return;
    const player = result.result.player;
    if (expected && player.role !== expected.role) {
      setError(create.availableRole);
      return;
    }
    save({
      kind: 'existing',
      key: expected?.key ?? crypto.randomUUID(),
      playerId: id,
      revision: player.revision,
      name: String(player.profile.name),
      role: player.role,
      slot: expected?.slot ?? 1,
    });
    editor?.saved();
  }
  return (
    <FormPanel
      title={create.select}
      action={create.selectAction}
      submit={(fields) => void choose(fields)}
      pending={form.pending}
      status={<SaveStatus pending={form.pending} error={error || form.error} />}
    >
      <label>
        {copy.searchPlayers}
        <input value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {read.data ? (
        <SelectField label={copy.players} name="playerId" defaultValue="" required>
          <option value="" disabled>
            {create.select}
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
    </FormPanel>
  );
}
