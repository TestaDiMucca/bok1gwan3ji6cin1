import { PortraitAppearance } from '#components/portraits/appearance';
import { useEffect, useState } from 'react';
import { leaguePath, seasonSuffix, teamPath } from '#api/league-path';
import { StandingsTables } from '#components/league/player/league-stats';
import { PlayerCareer } from '#components/league/player/player-career';
import { PlayerBio, ScoutingReport } from '#components/league/player/player-profile';
import { FilterBar, SegmentedFilter } from '#components/ui/controls';
import { SeasonSelection } from '#components/league/season-selection';
import { teamLeaderTotals } from '#helpers/statistics/team-leader-totals';
import { TeamSeasonStats } from '#components/league/player/team-season-stats';
import { TabBlock } from '#components/tab-block';
import { LeagueLeaders } from '#components/league/leaders/league-leaders';
import { ReadError } from '#components/league/read-error';
import { Breadcrumb } from '#components/navigation/breadcrumb';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeaders, usePlayerCareer, useStandings, useTeamForm } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueDivision } from '#models/league/league';

export function StandingsContent({ switchingSeason }: { switchingSeason: boolean }) {
  const { result, retry } = useStandings();
  return (
    <>
      <header className="league-heading league-detail-heading">
        <h2>{copy.standings}</h2>
        <p>{copy.regularSeason}</p>
      </header>
      <FilterBar>
        <SeasonSelection />
      </FilterBar>
      {result.status === 'error' && <ReadError message={copy.statsError} retry={retry} />}
      {result.status === 'loading' && <p role="status">{copy.loadingStats}</p>}
      {!switchingSeason && result.status === 'ready' && (
        <StandingsTables divisions={result.value ?? []} />
      )}
    </>
  );
}

export function LeadersContent({
  divisions,
  switchingSeason,
}: {
  divisions: readonly LeagueDivision[];
  switchingSeason: boolean;
}) {
  const { result, retry } = useLeaders();
  const [scope, select] = useState<'players' | 'teams'>('players');
  const [discipline, selectDiscipline] = useState<'batting' | 'pitching'>('batting');
  const clubGames = new Map(
    divisions.flatMap(({ teams }) =>
      teams.map(({ id, record }) => [id, (record?.wins ?? 0) + (record?.losses ?? 0)]),
    ),
  );
  const teamRows = scope === 'teams';
  const form = useTeamForm(teamRows);
  const players = result.status === 'ready' ? (result.value ?? []) : [];
  const formByTeam = new Map(
    (form.result.status === 'ready' ? (form.result.value ?? []) : []).map((line) => [
      line.teamId,
      line,
    ]),
  );
  const teamEarnedRuns = new Map(
    [...formByTeam.values()].flatMap(({ teamId, earnedRuns }) =>
      earnedRuns == null ? [] : [[teamId, earnedRuns] as const],
    ),
  );
  const rows = teamRows ? teamLeaderTotals(players, divisions, teamEarnedRuns) : players;
  function board(selected: 'batting' | 'pitching') {
    if (switchingSeason || result.status === 'loading')
      return <p role="status">{copy.loadingStats}</p>;
    if (result.status === 'error') return <ReadError message={copy.statsError} retry={retry} />;
    if (teamRows && form.result.status === 'error')
      return <ReadError message={copy.statsError} retry={form.retry} />;
    if (teamRows && form.result.status !== 'ready') return <p role="status">{copy.loadingStats}</p>;
    return (
      <div className="league-sections">
        {teamRows && (
          <TeamSeasonStats divisions={divisions} totals={rows} formByTeam={formByTeam} />
        )}
        <LeagueLeaders
          players={rows}
          clubGames={clubGames}
          discipline={selected}
          teamRows={teamRows}
        />
      </div>
    );
  }
  return (
    <>
      <header className="league-heading league-detail-heading">
        <h2>{copy.leaders}</h2>
        <p>{copy.regularSeason}</p>
      </header>
      <TabBlock
        label={copy.leaderDiscipline}
        selected={discipline}
        onSelect={selectDiscipline}
        controls={
          <>
            <SeasonSelection />
            <SegmentedFilter
              label={copy.leaderScope}
              value={scope}
              change={select}
              options={[
                { value: 'players', label: copy.players },
                { value: 'teams', label: copy.teams },
              ]}
            />
          </>
        }
        tabs={[
          { id: 'batting', label: copy.battingStats, content: board('batting') },
          { id: 'pitching', label: copy.pitchingStats, content: board('pitching') },
        ]}
      />
    </>
  );
}

export function PlayerContent({ playerId }: { playerId: string }) {
  const leagueId = useLeagueId();
  const { result, retry } = usePlayerCareer(playerId);
  const player = result.status === 'ready' ? result.value : null;
  useEffect(() => {
    if (player) document.title = copy.pageTitle(player.name);
  }, [player]);

  if (result.status === 'error') return <ReadError message={copy.careerError} retry={retry} />;
  if (result.status === 'loading') return <p role="status">{copy.loadingCareer}</p>;
  if (!player) return <p>{copy.playerNotFound}</p>;

  return (
    <>
      <header className="league-heading league-detail-heading">
        <Breadcrumb
          links={[
            {
              href: leaguePath(leagueId, `/teams${seasonSuffix(player.team.seasonNumber)}`),
              label: copy.teams,
            },
            {
              href: teamPath(
                player.team,
                leagueId,
                player.team.leagueId !== (leagueId ?? 'continental'),
              ),
              label: player.team.name,
            },
          ]}
          current={player.name}
        />
        <h2>{player.name}</h2>
        <div className="portrait-identity player-profile-portrait">
          <PortraitAppearance
            player={{ artwork: player.portrait, ...player.biography }}
            identity={player.team}
          />
          <PlayerBio player={player} />
        </div>
      </header>
      <div className="league-sections">
        <PlayerCareer key={player.id} player={player} />
        <ScoutingReport traits={player.traits} />
      </div>
    </>
  );
}
