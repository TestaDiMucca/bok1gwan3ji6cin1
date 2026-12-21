import { readTeamFilterOptions } from '#api/league';
import { FilterBar, SelectField } from '#components/ui/controls';
import { ReadError } from '#components/league/read-error';
import { usePollingRead } from '#hooks/use-polling-read';
import { playerCopy as copy } from '#copy/en/players';
import { classificationCopy } from '#copy/en/classification';
import { leagueCopy } from '#copy/en/league';
import { leagueClasses } from '#models/league/classification';
import {
  playerDirectoryPositions,
  playerGenders,
  type PlayerDirectoryFilters as Filters,
} from '#models/player-directory';
import '#styles/players.css';

export function PlayerDirectoryFilters({
  filters,
  unsignedOnly,
  update,
}: {
  filters: Filters;
  unsignedOnly: boolean;
  update: (fields: Record<string, string | undefined>) => void;
}) {
  const { result, retry } = usePollingRead(readTeamFilterOptions, 30000);
  const leagues = (result.status === 'ready' ? (result.value ?? []) : [])
    .filter((league) => !filters.tier || league.classification === filters.tier)
    .sort((a, b) => a.name.localeCompare(b.name));
  const teams = leagues
    .filter((league) => !filters.league || league.id === filters.league)
    .flatMap((league) =>
      league.teams.map((team) => ({
        id: team.id,
        name: filters.league ? team.name : `${team.name} · ${league.name}`,
      })),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="player-directory-filters">
      <FilterBar>
        <SelectField
          hideLabel
          label={copy.gender}
          value={filters.gender ?? ''}
          onChange={(event) => update({ gender: event.target.value })}
        >
          <option value="">{copy.allGenders}</option>
          {playerGenders.map((gender) => (
            <option key={gender} value={gender}>
              {copy.genders[gender]}
            </option>
          ))}
        </SelectField>
        <SelectField
          hideLabel
          label={copy.position}
          value={filters.position ?? ''}
          onChange={(event) => update({ position: event.target.value })}
        >
          <option value="">{copy.allPositions}</option>
          {playerDirectoryPositions.map((position) => (
            <option key={position} value={position}>
              {position}
            </option>
          ))}
        </SelectField>
        <SelectField
          hideLabel
          label={copy.tier}
          value={filters.tier ?? ''}
          onChange={(event) => update({ tier: event.target.value, league: '', team: '' })}
        >
          <option value="">{copy.allTiers}</option>
          {leagueClasses.map((tier) => (
            <option key={tier} value={tier}>
              {classificationCopy.classes[tier]}
            </option>
          ))}
        </SelectField>
        <SelectField
          hideLabel
          name="league"
          label={copy.league}
          value={filters.league ?? ''}
          disabled={result.status !== 'ready'}
          onChange={(event) => update({ league: event.target.value, team: '' })}
        >
          <option value="">{copy.allLeagues}</option>
          {leagues.map((league) => (
            <option key={league.id} value={league.id}>
              {league.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          hideLabel
          name="team"
          label={copy.team}
          value={filters.team ?? ''}
          disabled={result.status !== 'ready'}
          onChange={(event) => update({ team: event.target.value })}
        >
          <option value="">{copy.allTeams}</option>
          {teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          hideLabel
          label={copy.contractStatus}
          value={unsignedOnly ? 'unsigned' : ''}
          onChange={(event) => update({ unsigned: event.target.value ? '1' : '' })}
        >
          <option value="">{copy.allPlayers}</option>
          <option value="unsigned">{copy.unsigned}</option>
        </SelectField>
      </FilterBar>
      {result.status === 'error' && <ReadError message={leagueCopy.teamsError} retry={retry} />}
    </div>
  );
}
