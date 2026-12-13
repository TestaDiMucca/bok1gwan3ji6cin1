import { BreadcrumbPageHeader } from '#components/layout/page';
import { PortraitAppearance } from '#components/portraits/appearance';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { leaguePath, seasonSuffix, teamPath } from '#api/league-path';
import { StandingsTables } from '#components/league/player/league-stats';
import { PlayerCareer } from '#components/league/player/player-career';
import { PlayerBio, PlayerQuirks, ScoutingReport } from '#components/league/player/player-profile';
import { FilterBar, SegmentedFilter } from '#components/ui/controls';
import { SeasonSelection } from '#components/league/season-selection';
import { teamLeaderTotals } from '#helpers/statistics/team-leader-totals';
import { TabBlock } from '#components/layout/tab-block';
import { LeagueLeaders } from '#components/league/leaders/league-leaders';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeaders, usePlayerCareer, useStandings, useTeamForm } from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueDivision, LeagueOverview } from '#models/league/league';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';

export function StandingsContent({ switchingSeason }: { switchingSeason: boolean }) {
  const { result, retry } = useStandings();
  const [view, selectView] = useState<'division' | 'wildCard'>('division');
  const form = useTeamForm(true);
  const formByTeam = new Map(
    (form.result.status === 'ready' ? (form.result.value ?? []) : []).map((line) => [
      line.teamId,
      line,
    ]),
  );
  const retryRead =
    result.status === 'error' ? retry : form.result.status === 'error' ? form.retry : undefined;
  const divisions = result.status === 'ready' ? (result.value ?? []) : [];
  const canShowRace =
    divisions.length === 3 &&
    divisions.every(({ clubs }) => clubs.every(({ playoffRace }) => playoffRace));
  const content = (wildCard: boolean) => (
    <>
      {retryRead && <ReadError message={copy.statsError} retry={retryRead} />}
      {!retryRead && (result.status === 'loading' || form.result.status === 'loading') && (
        <LoadingStatus>{copy.loadingStats}</LoadingStatus>
      )}
      {!switchingSeason && result.status === 'ready' && form.result.status === 'ready' && (
        <StandingsTables divisions={divisions} formByTeam={formByTeam} wildCard={wildCard} />
      )}
    </>
  );
  return canShowRace ? (
    <TabBlock
      label={copy.standingsView}
      selected={view}
      onSelect={selectView}
      controls={<SeasonSelection />}
      tabs={[
        { id: 'division', label: copy.divisionStandings, content: content(false) },
        { id: 'wildCard', label: copy.wildCardStandings, content: content(true) },
      ]}
    />
  ) : (
    <>
      <FilterBar>
        <SeasonSelection />
      </FilterBar>
      {content(false)}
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
  const [query] = useSearchParams();
  const leagueId = useLeagueId();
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
      return <LoadingStatus>{copy.loadingStats}</LoadingStatus>;
    if (result.status === 'error') return <ReadError message={copy.statsError} retry={retry} />;
    if (teamRows && form.result.status === 'error')
      return <ReadError message={copy.statsError} retry={form.retry} />;
    if (teamRows && form.result.status !== 'ready')
      return <LoadingStatus>{copy.loadingStats}</LoadingStatus>;
    return (
      <div className="league-sections">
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
        trailingControls={
          <Link
            className="league-leaders-full-stats"
            to={fullStatsHref(leagueId, query.get('season'), discipline, scope)}
          >
            {copy.fullStats}
          </Link>
        }
        tabs={[
          { id: 'batting', label: copy.hittingStats, content: board('batting') },
          { id: 'pitching', label: copy.pitchingStats, content: board('pitching') },
        ]}
      />
    </>
  );
}

export function fullStatsHref(
  leagueId: string | undefined,
  season: string | null,
  discipline: 'batting' | 'pitching',
  scope: 'players' | 'teams' = 'players',
) {
  const query = new URLSearchParams({
    league: leagueId ?? 'continental',
    timeframe: 'season',
    discipline: discipline === 'pitching' ? 'pitching' : 'hitting',
  });
  if (scope === 'teams') query.set('view', 'teams');
  if (season) query.set('season', season);
  return `/stats?${query}`;
}

export function PlayerContent({
  playerId,
  league,
}: {
  playerId: string;
  league: Pick<LeagueOverview, 'id' | 'name'>;
}) {
  const leagueId = useLeagueId();
  const { result, retry } = usePlayerCareer(playerId);
  const player = result.status === 'ready' ? result.value : null;
  useEffect(() => {
    if (player) document.title = copy.pageTitle(player.name);
  }, [player]);

  if (result.status === 'error') return <ReadError message={copy.careerError} retry={retry} />;
  if (result.status === 'loading') return <LoadingStatus>{copy.loadingCareer}</LoadingStatus>;
  if (!player) return <p>{copy.playerNotFound}</p>;

  return (
    <>
      <BreadcrumbPageHeader
        links={[
          { href: '/leagues', label: copy.directory },
          { href: leaguePath(league.id), label: league.name },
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
        detail
      >
        <EntityAdminTitle
          editTo={`/manage/teams/${encodeURIComponent(player.team.id)}/players/${encodeURIComponent(player.id)}`}
          entity={player.name}
        >
          <h2 className="player-name-heading">
            {player.name}
            {player.onInjuredList && <span className="player-injury-chip">{copy.injuredList}</span>}
          </h2>
        </EntityAdminTitle>
        <div className="portrait-identity player-profile-portrait">
          <PortraitAppearance
            player={{ artwork: player.portrait, ...player.biography }}
            identity={player.team}
          />
          <PlayerBio player={player} />
        </div>
      </BreadcrumbPageHeader>
      <div className="league-sections">
        <PlayerCareer key={player.id} player={player} />
        <ScoutingReport
          traits={player.traits}
          grade={player.scoutingGrade}
          report={player.scouting}
        />
        <PlayerQuirks quirks={player.quirks} />
      </div>
    </>
  );
}
