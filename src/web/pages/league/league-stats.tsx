import { PollingNotice } from '#components/league/polling-notice';
import { BreadcrumbPageHeader } from '#components/layout/page';
import { playerDisplayName } from '#helpers/player-display-name';
import { PortraitAppearance } from '#components/portraits/appearance';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { leaguePath, seasonSuffix, teamPath } from '#api/league-path';
import { StandingsTables } from '#components/league/player/league-stats';
import { PlayerCareer } from '#components/league/player/player-career';
import { PlayerBio, PlayerQuirks, ScoutingReport } from '#components/league/player/player-profile';
import { FilterBar, SegmentedFilter } from '#components/ui/controls';
import { SeasonSelection } from '#components/league/season-selection';
import { TabBlock } from '#components/layout/tab-block';
import { LeagueLeaders } from '#components/league/leaders/league-leaders';
import { ReadError } from '#components/league/read-error';
import { leagueCopy as copy } from '#copy/en/league';
import { statsCopy } from '#copy/en/statistics';
import {
  useLeaders,
  usePlayerCareer,
  useStandings,
  useTeamForm,
  useTeamTotals,
} from '#hooks/use-league';
import { useLeagueId } from '#hooks/use-league-scope';
import { useUrlTab } from '#hooks/use-url-tab';
import type { LeagueDivision, LeagueOverview } from '#models/league/league';
import { LoadingStatus } from '#components/ui/loading-status';
import { EntityAdminTitle } from '#components/management/entity-admin-menu';
import { fullStatsHref } from '#components/statistics/links';
import { LeagueWinChart } from '#components/league/league-win-chart';
export { fullStatsHref } from '#components/statistics/links';

export function StandingsContent({ switchingSeason }: { switchingSeason: boolean }) {
  const { result, retry, stale, lastUpdated } = useStandings();
  const [view] = useUrlTab<'division' | 'wildCard'>('tab', 'division', [
    { id: 'division' },
    { id: 'wildCard' },
  ]);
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
      <PollingNotice
        stale={stale || form.stale}
        lastUpdated={stale ? lastUpdated : form.lastUpdated}
        retry={() => {
          if (stale) retry();
          if (form.stale) form.retry();
        }}
      />
      {retryRead && <ReadError message={copy.statsError} retry={retryRead} />}
      {!retryRead && (result.status === 'loading' || form.result.status === 'loading') && (
        <LoadingStatus>{copy.loadingStats}</LoadingStatus>
      )}
      {!switchingSeason && result.status === 'ready' && form.result.status === 'ready' && (
        <>
          <StandingsTables divisions={divisions} formByTeam={formByTeam} wildCard={wildCard} />
          {!wildCard && <LeagueWinChart divisions={divisions} />}
        </>
      )}
    </>
  );
  return canShowRace ? (
    <TabBlock
      label={copy.standingsView}
      selected={view}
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
  const [scope, select] = useState<'players' | 'teams'>('players');
  const teamRows = scope === 'teams';
  const { result, retry } = useLeaders(!teamRows);
  const totals = useTeamTotals(teamRows);
  const [discipline] = useUrlTab<'batting' | 'pitching'>('tab', 'batting', [
    { id: 'batting' },
    { id: 'pitching' },
  ]);
  const [query] = useSearchParams();
  const leagueId = useLeagueId();
  const clubGames = new Map(
    divisions.flatMap(({ teams }) =>
      teams.map(({ id, record }) => [id, (record?.wins ?? 0) + (record?.losses ?? 0)]),
    ),
  );
  const players = result.status === 'ready' ? (result.value?.players ?? []) : [];
  const teamTotals = new Map(
    (totals.result.status === 'ready' ? (totals.result.value?.teams ?? []) : []).map((line) => [
      line.teamId,
      line,
    ]),
  );
  const rows = teamRows
    ? divisions.flatMap(({ teams }) =>
        teams.map((team) => ({
          id: team.id,
          name: team.name,
          team,
          batting: teamTotals.get(team.id)?.batting ?? null,
          pitching: teamTotals.get(team.id)?.pitching ?? null,
        })),
      )
    : players;
  function board(selected: 'batting' | 'pitching') {
    const active = teamRows ? totals : { result, retry };
    if (switchingSeason || active.result.status === 'loading')
      return <LoadingStatus>{copy.loadingStats}</LoadingStatus>;
    if (active.result.status === 'error')
      return <ReadError message={copy.statsError} retry={active.retry} />;
    if (!teamRows && result.status === 'ready' && result.value && !result.value.ready)
      return <LoadingStatus>{statsCopy.preparing}</LoadingStatus>;
    if (
      teamRows &&
      totals.result.status === 'ready' &&
      totals.result.value &&
      !totals.result.value.ready
    )
      return <LoadingStatus>{statsCopy.preparing}</LoadingStatus>;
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
            to={fullStatsHref(leagueId, query.get('season'), discipline ?? 'batting', scope)}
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
    if (player)
      document.title = copy.pageTitle(
        playerDisplayName({ ...player, nickname: player.biography.nickname }),
      );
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
        current={playerDisplayName({ ...player, nickname: player.biography.nickname })}
        detail
      >
        <EntityAdminTitle
          editTo={`/manage/teams/${encodeURIComponent(player.team.id)}/players/${encodeURIComponent(player.id)}`}
          entity={player.name}
        >
          <h2 className="player-name-heading">
            {playerDisplayName({ ...player, nickname: player.biography.nickname })}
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
        <PlayerCareer
          key={player.id}
          player={player}
          scoutingReport={
            <ScoutingReport
              traits={player.traits}
              grade={player.scoutingGrade}
              report={player.scouting}
            />
          }
        />
        <PlayerQuirks quirks={player.quirks} />
      </div>
    </>
  );
}
