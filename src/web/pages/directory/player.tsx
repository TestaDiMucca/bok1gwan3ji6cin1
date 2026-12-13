import { useCallback, useEffect } from 'react';
import { useParams } from 'react-router';
import { readWorldPlayer } from '#api/players';
import { PageHeader, PageLayout } from '#components/layout/page';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { ReadError } from '#components/league/read-error';
import { PlayerCareer } from '#components/league/player/player-career';
import {
  PlayerBio,
  PlayerProfileBio,
  PlayerQuirks,
  ScoutingReport,
} from '#components/league/player/player-profile';
import { PlayerCard } from '#components/players/player-card';
import { InjuryStatus } from '#components/players/player-status';
import { usePollingRead } from '#hooks/use-polling-read';
import { playerCopy as copy } from '#copy/en/players';
import { leagueCopy } from '#copy/en/league';
import type { WorldPlayer } from '#models/player-directory';
import '#styles/league.css';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';

export function WorldPlayerPage() {
  const { id = '' } = useParams();
  const read = useCallback((signal: AbortSignal) => readWorldPlayer(id, signal), [id]);
  const { result, retry } = usePollingRead(read, 30000, true);
  const player = result.status === 'ready' ? result.value : undefined;
  useEffect(() => {
    if (player) document.title = leagueCopy.pageTitle(player.name);
  }, [player]);
  return (
    <PageLayout className="league-page">
      {result.status === 'loading' && <LoadingStatus>{copy.loading}</LoadingStatus>}
      {result.status === 'error' && <ReadError message={copy.failed} retry={retry} />}
      {result.status === 'ready' &&
        (player ? <PlayerContent player={player} /> : <h1>{copy.missing}</h1>)}
    </PageLayout>
  );
}
function PlayerContent({ player }: { player: WorldPlayer }) {
  return (
    <>
      <PageHeader>
        <Breadcrumb
          links={[{ href: '/players', label: leagueCopy.players }]}
          current={player.name}
        />
        <EntityAdminTitle
          editTo={
            player.team
              ? `/manage/teams/${encodeURIComponent(player.team.id)}/players/${encodeURIComponent(player.id)}`
              : `/manage/players/${encodeURIComponent(player.id)}`
          }
          entity={player.name}
        >
          <h1 className="player-name-heading">
            {player.name}
            {(player.onInjuredList || player.career?.onInjuredList) && <InjuryStatus />}
          </h1>
        </EntityAdminTitle>
        <div className="player-profile-summary-row">
          <PlayerCard player={player} />
          {player.career && player.team ? (
            <PlayerBio player={player.career} debut={player.debut} />
          ) : (
            <PlayerProfileBio
              biography={player.biography}
              positions={player.positions}
              debut={player.debut}
            />
          )}
        </div>
      </PageHeader>
      <div className="league-sections">
        {player.career?.seasons.length ? (
          <PlayerCareer key={player.id} player={player.career} />
        ) : (
          <p>{copy.noGames}</p>
        )}
        <ScoutingReport
          hasLeague={Boolean(player.team?.leagueId)}
          traits={player.traits}
          grade={player.career?.scoutingGrade}
          report={player.career?.scouting}
        />
        <PlayerQuirks quirks={player.quirks} />
      </div>
    </>
  );
}
