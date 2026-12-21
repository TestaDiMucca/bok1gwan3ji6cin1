import { CharacterManagementNavigation } from '#components/management/character-navigation';
import { EditorSection } from '#components/management/editors/editor-section';
import { Form, Link, useNavigate, useSearchParams } from 'react-router';
import { useState } from 'react';
import { MultiSelectDropdown } from '#components/ui/menu-controls';
import { ControlRow, SelectField } from '#components/ui/controls';
import { ManagementPage, ReadStatus } from '#components/management/forms';
import { managementCopy as copy } from '#copy/en/management';
import { useManagementRead } from '#hooks/use-management';
import { BatchDraftEditor } from './manage-player-batch.tsx';
import {
  bulkPlayerDraftLimit,
  directoryPositions,
  type PlayerDirectoryEntry,
} from '#models/management';
import { Notify } from '#components/ui/notify';
import { playerDisplayName } from '#helpers/player-display-name';
import { PlayerQuirkBadges } from '#components/management/list-indicators';
import { RosterModifiers, RosterModifierBadge } from '#components/league/teams/roster-modifiers';
import { playerGenders, type PlayerGender } from '#models/player-directory';

const path = '/api/manage/players';

export function ManagePlayersPage() {
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const [created, setCreated] = useState<number>();
  const read = useManagementRead<{
    entries: PlayerDirectoryEntry[];
    teams: { id: string; name: string; league: string }[];
    hasNext: boolean;
  }>(`${path}?${query}`);
  const search = query.get('search') ?? '';
  const page = Math.max(1, Number(query.get('page')) || 1);
  const positions = query.getAll('position');
  const unsigned = query.get('unsigned') === '1';
  const team = unsigned ? 'unsigned' : (query.get('team') ?? '');
  const gender = query.get('gender') ?? '';
  function link(number: number) {
    const next = new URLSearchParams(query);
    next.set('page', String(number));
    return `?${next}`;
  }
  return (
    <ManagementPage title={copy.players}>
      <CharacterManagementNavigation active="players" />
      <BulkDraftLaunch
        onCreated={(count) => {
          setCreated(count);
          read.refresh();
        }}
      />
      <section className="league-panel management-panel">
        <h2>{copy.playerDirectory}</h2>
        <PlayerDirectoryFilters
          key={JSON.stringify([search, positions, team, gender])}
          search={search}
          positions={positions}
          team={team}
          gender={gender}
          teams={read.data?.teams ?? []}
        />
        {!read.data ? (
          <ReadStatus error={read.error} retry={read.refresh} />
        ) : (
          <>
            <RosterModifiers ids={read.data.entries.map(({ id }) => id)}>
              <ul className="management-list">
                {read.data.entries.map((player) => (
                  <li key={player.id} className="management-entity-row">
                    <Link
                      to={
                        player.club
                          ? `/manage/teams/${player.club.id}/players/${player.id}`
                          : `/manage/players/${player.id}`
                      }
                    >
                      {playerDisplayName(player)}
                    </Link>
                    <span className="management-subtext">
                      {player.position} · {player.club?.name ?? copy.unsigned}
                      {player.retired ? ` · ${copy.retired}` : ''}
                    </span>
                    <PlayerQuirkBadges quirks={player.quirks} />
                    <span className="management-row-indicators">
                      <RosterModifierBadge id={player.id} />
                    </span>
                  </li>
                ))}
              </ul>
            </RosterModifiers>
            {read.data.entries.length === 0 && (
              <p className="management-subtext">{copy.noPlayers}</p>
            )}
            <nav className="player-pagination" aria-label={copy.playerPagination}>
              {page > 1 && (
                <Link rel="prev" to={link(page - 1)}>
                  {copy.previous}
                </Link>
              )}
              {read.data.hasNext && (
                <Link rel="next" to={link(page + 1)}>
                  {copy.next}
                </Link>
              )}
            </nav>
          </>
        )}
      </section>
      <Notify
        message={created ? copy.playerBatchSaved(created) : undefined}
        action={{
          label: copy.viewUnsignedReserve,
          onClick: () => navigate('/manage/players?unsigned=1'),
        }}
      />
    </ManagementPage>
  );
}

function PlayerDirectoryFilters({
  search,
  positions,
  team,
  gender,
  teams,
}: {
  search: string;
  positions: string[];
  team: string;
  gender: string;
  teams: { id: string; name: string; league: string }[];
}) {
  const [selected, select] = useState(positions);
  const [selectedTeam, selectTeam] = useState(team);
  return (
    <Form method="get" className="management-fields">
      <ControlRow className="management-wide">
        <label>
          {copy.searchPlayers}
          <input name="search" defaultValue={search} maxLength={120} />
        </label>
        <MultiSelectDropdown
          label={copy.filterPositions}
          summary={selected.length ? copy.positionsSelected(selected.length) : copy.allPositions}
          name="position"
          options={directoryPositions}
          selected={selected}
          change={select}
        />
        <SelectField label={copy.gender} name="gender" defaultValue={gender}>
          <option value="">{copy.allGenders}</option>
          {playerGenders.map((value) => (
            <option key={value} value={value}>
              {value === 'F' ? copy.female : copy.male}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={copy.filterTeam}
          name="team"
          value={selectedTeam}
          onChange={(event) => selectTeam(event.target.value)}
        >
          <option value="">{copy.allTeams}</option>
          <option value="unsigned">{copy.unsigned}</option>
          {teams.map((club) => (
            <option key={club.id} value={`team:${club.id}`}>
              {club.name} · {club.league}
            </option>
          ))}
        </SelectField>
        <button type="submit">{copy.applyFilters}</button>
      </ControlRow>
    </Form>
  );
}

function BulkDraftLaunch({ onCreated }: { onCreated: (count: number) => void }) {
  const [count, setCount] = useState(10);
  const [gender, setGender] = useState<PlayerGender | 'random'>('random');
  return (
    <section className="league-panel management-panel">
      <h2>{copy.draftPlayers}</h2>
      <div className="management-fields">
        <ControlRow className="management-wide">
          <label>
            {copy.playerDraftCount}
            <input
              type="number"
              name="count"
              min="1"
              max={bulkPlayerDraftLimit}
              value={Number.isNaN(count) ? '' : count}
              onChange={(event) => setCount(event.target.valueAsNumber)}
              required
            />
          </label>
          <SelectField
            label={copy.gender}
            value={gender}
            onChange={(event) => setGender(event.target.value as PlayerGender | 'random')}
          >
            <option value="random">{copy.randomGender}</option>
            {playerGenders.map((value) => (
              <option key={value} value={value}>
                {value === 'F' ? copy.female : copy.male}
              </option>
            ))}
          </SelectField>
          <EditorSection
            inline
            title={copy.reviewPlayerBatch}
            action={copy.reviewPlayerBatch}
            disabled={!Number.isInteger(count) || count < 1 || count > bulkPlayerDraftLimit}
          >
            <BatchDraftEditor count={count} gender={gender} saved={onCreated} />
          </EditorSection>
        </ControlRow>
      </div>
    </section>
  );
}
