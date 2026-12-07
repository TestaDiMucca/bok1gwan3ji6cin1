import { useEffect } from 'react';
import { leaguePath, teamPath } from '#api/league-path';
import { PlayerStats, PlayerTraitsSummary, StandingsTables } from '#components/league/league-stats';
import { LeagueLeaders } from '#components/league/league-leaders';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeaders, usePlayer, useStandings } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueDivision } from '#models/league';

export function StandingsContent() {
  const { result, retry } = useStandings();
  return <>
    <header className="league-heading league-detail-heading"><h2>{copy.standings}</h2><p>{copy.regularSeason}</p></header>
    {result.status === 'error' && <ReadError message={copy.statsError} retry={retry} />}
    {result.status === 'loading' && <p role="status">{copy.loadingStats}</p>}
    {result.status === 'ready' && <StandingsTables divisions={result.value ?? []} />}
  </>;
}

export function LeadersContent({ divisions }: { divisions: readonly LeagueDivision[] }) {
  const { result, retry } = useLeaders();
  const clubGames = new Map(divisions.flatMap(({ teams }) => teams.map(({ id, record }) => [id, (record?.wins ?? 0) + (record?.losses ?? 0)])));
  return <>
    <header className="league-heading league-detail-heading"><h2>{copy.leaders}</h2><p>{copy.regularSeason}</p></header>
    {result.status === 'error' && <ReadError message={copy.statsError} retry={retry} />}
    {result.status === 'loading' && <p role="status">{copy.loadingStats}</p>}
    {result.status === 'ready' && <LeagueLeaders players={result.value ?? []} clubGames={clubGames} />}
  </>;
}

export function PlayerContent({ playerId }: { playerId: string }) {
  const leagueId = useLeagueId();
  const { result, retry } = usePlayer(playerId);
  const player = result.status === 'ready' ? result.value : null;
  useEffect(() => {
    if (player) document.title = copy.pageTitle(player.name);
  }, [player]);

  if (result.status === 'error') return <ReadError message={copy.statsError} retry={retry} />;
  if (result.status === 'loading') return <p role="status">{copy.loadingStats}</p>;
  if (!player) return <p>{copy.playerNotFound}</p>;

  return <>
    <header className="league-heading league-detail-heading">
      <Breadcrumb links={[{ href: leaguePath(leagueId, '/teams'), label: copy.teams },
        { href: teamPath(player.team, leagueId), label: player.team.name }]} current={player.name} />
      <h2>{player.name}</h2>
    </header>
    <div className="league-sections">
      <PlayerTraitsSummary traits={player.traits} />
      <PlayerStats player={player} />
    </div>
  </>;
}
