import { useManagementRead, useManagementWrite } from '#hooks/use-management';
import { useEditorSession } from './session.tsx';
import { ReadStatus, SaveStatus } from './forms.tsx';
import type { PortraitRecipe } from '#data/portraits/catalog';
import { SelectField } from '#components/ui/controls';
import { umpireCopy as copy } from '#copy/en/umpires';

export interface ManagedUmpireLeague {
  id: string;
  name: string;
  crews: {
    id: string;
    chief: string;
    portrait: PortraitRecipe;
    revision: number;
    regular: { score: number | null; comparablePitches: number; weight: number };
    postseason: { score: number | null; comparablePitches: number; weight: number };
  }[];
  games: {
    id: string;
    slate: number;
    slot: number;
    phase: string;
    crewId: string | null;
    away: string;
    home: string;
  }[];
}

export function UmpireAssignments({
  league,
  refresh,
}: {
  league: ManagedUmpireLeague;
  refresh: () => void;
}) {
  const write = useManagementWrite();
  return (
    <section className="league-panel management-panel">
      <h2>{copy.nextSlate}</h2>
      {league.games.length ? (
        <div className="table-scroll">
          <table className="league-roster">
            <thead>
              <tr>
                <th>{copy.game}</th>
                <th>{copy.crewOverride}</th>
              </tr>
            </thead>
            <tbody>
              {league.games.map((game) => (
                <tr key={game.id}>
                  <th scope="row">
                    {game.away} @ {game.home}
                  </th>
                  <td>
                    <SelectField
                      label={copy.crewFor(game.away, game.home)}
                      hideLabel
                      value={game.crewId ?? ''}
                      disabled={write.pending}
                      onChange={async (e) => {
                        const result = await write.write(
                          '/api/manage/umpires/games/' + encodeURIComponent(game.id),
                          'PUT',
                          { crewId: e.target.value || null },
                        );
                        if (result.ok) refresh();
                      }}
                    >
                      <option value="">{copy.automatic}</option>
                      {league.crews.map((crew) => (
                        <option key={crew.id} value={crew.id}>
                          {crew.chief}
                        </option>
                      ))}
                    </SelectField>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{copy.noUpcoming}</p>
      )}
      <SaveStatus pending={write.pending} error={write.error} saved={write.saved} />
    </section>
  );
}

export function LeagueUmpireAssignments({
  leagueId,
  archived,
}: {
  leagueId: string;
  archived: boolean;
}) {
  const { session } = useEditorSession();
  return !archived && session?.account.role === 'admin' ? (
    <LeagueAssignmentsRead leagueId={leagueId} />
  ) : null;
}

function LeagueAssignmentsRead({ leagueId }: { leagueId: string }) {
  const read = useManagementRead<ManagedUmpireLeague[]>(
    '/api/manage/umpires?league=' + encodeURIComponent(leagueId),
  );
  return read.data?.[0] ? (
    <UmpireAssignments league={read.data[0]} refresh={read.refresh} />
  ) : read.error ? (
    <ReadStatus error={read.error} retry={read.refresh} />
  ) : null;
}
