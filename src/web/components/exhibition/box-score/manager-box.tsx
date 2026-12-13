import type { ExhibitionTeam } from '#models/exhibition';
import { ManagerPreview } from '#components/players/manager-preview';
import { useBoxManager } from '#hooks/use-box-manager';
import { ReadError } from '#components/league/read-error';
import { scoreCopy as copy } from '#copy/en/exhibition';
import { LoadingStatus } from '#components/ui/loading-status';

export function ManagerBox({
  team,
  context,
}: {
  team: ExhibitionTeam;
  context?: { leagueId?: string };
}) {
  const { result, retry } = useBoxManager(
    team.id,
    context?.leagueId,
    team.seasonNumber,
    Boolean(context) && team.manager === undefined,
  );
  const assignment = result.status === 'ready' ? result.value : null;
  const manager = team.manager === undefined ? assignment?.manager : team.manager;
  return (
    <div className="team-stats">
      <div className="table-scroll">
        <table className="game-box-table manager-box">
          <caption>{copy.manager(team.abbreviation)}</caption>
          <tbody>
            <tr>
              <th scope="row">
                {team.manager === undefined && result.status === 'error' ? (
                  <ReadError message={copy.managerError} retry={retry} />
                ) : team.manager === undefined && result.status === 'loading' && context ? (
                  <LoadingStatus>{copy.loadingManager}</LoadingStatus>
                ) : manager ? (
                  <ManagerPreview
                    manager={manager}
                    team={{ ...team, league: assignment?.league }}
                  />
                ) : (
                  <span>{copy.noManager}</span>
                )}
              </th>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
