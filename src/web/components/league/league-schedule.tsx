import { ArrowLeftRight } from 'lucide-react';
import { IdentityMark } from '#components/portraits/appearance';
import { Form, Link, useSearchParams } from 'react-router';
import { useId, useState } from 'react';
import { leaguePath, teamPath } from '#api/league-path';
import { LeagueStatus, TeamRecord } from './league-labels.tsx';
import { baseballCopy } from '#copy/en/baseball/baseball';
import { LiveScorebug, ScheduleOuts } from './schedule/live-scorebug.tsx';
import { LineScore } from '#components/exhibition/line-score';
import { scoreCopy } from '#copy/en/exhibition';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import type {
  LeagueScheduledGame,
  LeagueScheduleWindow,
  LeagueTeamSummary,
  SchedulingMode,
} from '#models/league/league';

export function SlateGames({
  games,
  paused = false,
}: {
  games: readonly LeagueScheduledGame[];
  paused?: boolean;
}) {
  return (
    <ul className="league-list slate-games">
      {games.map((game) => (
        <Matchup key={game.id} game={game} paused={paused} />
      ))}
    </ul>
  );
}

function Matchup({ game, paused }: { game: LeagueScheduledGame; paused: boolean }) {
  const leagueId = useLeagueId();
  const { id, status } = game;
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const detailId = useId();
  const expanded = Boolean(status && (hovered || pinned));
  const { label, outs, accessibleStatus } = matchupHeader(status, paused);

  function dismiss() {
    setHovered(false);
    setPinned(false);
  }

  return (
    <li
      className="slate-matchup"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') dismiss();
      }}
    >
      <Link
        className="slate-card-header game-status"
        to={leaguePath(leagueId, `/games/${encodeURIComponent(id)}`)}
        aria-label={copy.openGame(accessibleStatus, game.away.name, game.home.name)}
      >
        <span className="slate-header-situation">
          <span>{label}</span>
          {outs !== undefined && <ScheduleOuts outs={outs} />}
        </span>
        {status?.state === 'live' && (
          <span aria-hidden="true">
            <LeagueStatus state={paused ? 'paused' : 'live'} />
          </span>
        )}
      </Link>
      <div className="slate-score-body" id={detailId}>
        {status && expanded ? (
          <LineScore
            teams={game}
            score={status}
            position={status.state === 'live' ? status : undefined}
            captionHidden
            renderTeam={(side) => (
              <TeamLink team={game[side]} interleague={game.interleague} logoOnly />
            )}
          />
        ) : (
          <CompactScore game={game} />
        )}
      </div>
      <MatchupMetadata game={game} />
      <PitcherDecisions game={game} />
      <MatchupFooter
        status={status}
        detailId={detailId}
        expanded={expanded}
        dismiss={dismiss}
        pin={() => setPinned(true)}
      />
    </li>
  );
}

function matchupHeader(status: LeagueScheduledGame['status'], paused: boolean) {
  const label =
    status?.state === 'live'
      ? copy.inning(status.batting, status.inning)
      : copy.progress[status?.state ?? 'scheduled'];
  const outs = status?.state === 'live' ? status.liveScorebug?.outs : undefined;
  const accessibleStatus =
    status?.state === 'live'
      ? `${copy.progress[paused ? 'paused' : 'live']} · ${label}${outs === undefined ? '' : ` · ${baseballCopy.outs(outs)}`}`
      : label;
  return { label, outs, accessibleStatus };
}

function MatchupFooter({
  status,
  detailId,
  expanded,
  dismiss,
  pin,
}: {
  status: LeagueScheduledGame['status'];
  detailId: string;
  expanded: boolean;
  dismiss: () => void;
  pin: () => void;
}) {
  if (!status) return null;
  return (
    <div className="slate-card-footer">
      {status.state === 'live' && status.liveScorebug && <LiveScorebug {...status.liveScorebug} />}
      <button
        className="slate-innings-button"
        type="button"
        aria-label={copy.innings}
        aria-controls={detailId}
        aria-expanded={expanded}
        onClick={() => (expanded ? dismiss() : pin())}
      >
        <span aria-hidden="true">▾</span>
      </button>
    </div>
  );
}

export function PitcherDecisions({ game }: { game: LeagueScheduledGame }) {
  if (!game.pitcherDecisions) return null;
  const { winner, loser, save } = game.pitcherDecisions;
  const items = [
    [scoreCopy.decisions.wins, winner],
    [scoreCopy.decisions.losses, loser],
    [scoreCopy.decisions.saves, save],
  ];
  return (
    <dl className="schedule-pitcher-decisions">
      {items.map(
        ([label, name]) =>
          name && (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{name}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

function CompactScore({
  game: { away, home, status, interleague },
}: {
  game: LeagueScheduledGame;
}) {
  return (
    <table className="slate-card-score" aria-label={copy.matchup(away.name, home.name)}>
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">{copy.team}</span>
          </th>
          <th scope="col">
            <abbr title={copy.runs}>{copy.scoreColumns.runs}</abbr>
          </th>
          <th scope="col">
            <abbr title={copy.hits}>{copy.scoreColumns.hits}</abbr>
          </th>
          <th scope="col">
            <abbr title={copy.errors}>{copy.scoreColumns.errors}</abbr>
          </th>
        </tr>
      </thead>
      <tbody>
        {(
          [
            ['away', away],
            ['home', home],
          ] as const
        ).map(([side, team]) => {
          const score = status?.[side];
          return (
            <tr key={side}>
              <th scope="row">
                <TeamLink team={team} interleague={interleague} />{' '}
                <TeamRecord record={team.record} />
              </th>
              <td>{score?.runs ?? '–'}</td>
              <td>{score?.hits ?? '–'}</td>
              <td>{score?.errors ?? '–'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function LeagueSchedule({
  page,
  teamId,
  mode,
  paused = false,
}: {
  page: LeagueScheduleWindow;
  paused?: boolean;
  teamId?: string;
  mode: SchedulingMode;
}) {
  const schedulePath = leaguePath(useLeagueId(), '/schedule');
  const { number, totalPages, totalSlates, slates, view } = page;
  const [query] = useSearchParams();
  const season = query.get('season');
  const filter =
    (teamId ? `&team=${encodeURIComponent(teamId)}` : '') +
    (season ? `&season=${encodeURIComponent(season)}` : '');
  return (
    <div className="league-sections">
      {totalPages > 1 && (
        <div className="league-panel-heading">
          <p>{copy.pageOf(number, totalPages)}</p>
        </div>
      )}
      {slates.length === 0 && <p>{copy.emptySchedule[view]}</p>}
      {slates.map((slate) => (
        <section
          key={slate.number}
          className="league-panel"
          id={`slate-${slate.number}`}
          aria-labelledby={`slate-title-${slate.number}`}
        >
          <div className="league-panel-heading">
            <h3 id={`slate-title-${slate.number}`}>
              {copy.slateOf(mode, slate.number, totalSlates)}
            </h3>
            {slate.status && slate.status !== 'live' && <LeagueStatus state={slate.status} />}
          </div>
          <SlateGames games={slate.games} paused={paused} />
        </section>
      ))}
      {totalPages > 1 && (
        <nav className="slate-navigation" aria-label={copy.pageNavigation}>
          {number > 1 && (
            <Link rel="prev" to={`${schedulePath}?view=${view}&page=${number - 1}${filter}`}>
              {copy.previousPage}
            </Link>
          )}
          {number < totalPages && (
            <Link rel="next" to={`${schedulePath}?view=${view}&page=${number + 1}${filter}`}>
              {copy.nextPage}
            </Link>
          )}
        </nav>
      )}
      <Form className="slate-jump" method="get" action={schedulePath}>
        {season && <input name="season" type="hidden" value={season} />}
        {teamId && <input name="team" type="hidden" value={teamId} />}
        <label htmlFor="league-slate-number">{copy.jumpToSlate(mode)}</label>
        <input
          id="league-slate-number"
          name="slate"
          type="number"
          min="1"
          max={totalSlates}
          defaultValue={slates[0]?.number}
          required
        />
        <button type="submit" className="league-action">
          {copy.go}
        </button>
      </Form>
    </div>
  );
}

export function TeamGames({
  teamId,
  games,
  mode,
  final = false,
  seasonNumber,
  showSchedule = false,
}: {
  teamId: string;
  games: readonly LeagueScheduledGame[];
  mode: SchedulingMode;
  final?: boolean;
  seasonNumber?: number;
  showSchedule?: boolean;
}) {
  const leagueId = useLeagueId();
  return (
    <section
      className="league-panel"
      aria-labelledby={final ? 'league-recent-game-title' : 'league-next-game-title'}
    >
      <div className="league-panel-heading">
        <h3 id={final ? 'league-recent-game-title' : 'league-next-game-title'}>
          {final ? copy.recentResults : copy.nextGames}
        </h3>
        {showSchedule && (
          <Link
            className="league-action team-schedule-link"
            to={leaguePath(
              leagueId,
              `/schedule?team=${encodeURIComponent(teamId)}${seasonNumber ? `&season=${seasonNumber}` : ''}`,
            )}
          >
            {copy.fullTeamSchedule}
          </Link>
        )}
      </div>
      <ul className="league-list next-games">
        {games.map((game) => {
          const { id, slate, home, away, status, interleague } = game;
          const atHome = teamId === home.id;
          return (
            <li key={id}>
              <Link
                to={
                  final
                    ? leaguePath(leagueId, `/games/${encodeURIComponent(id)}`)
                    : leaguePath(
                        leagueId,
                        `/schedule?slate=${slate}&team=${encodeURIComponent(teamId)}#slate-${slate}`,
                      )
                }
              >
                {copy.slate(mode, slate)}
              </Link>
              <TeamLink team={atHome ? away : home} interleague={interleague} />
              {final && status ? (
                <Link to={leaguePath(leagueId, `/games/${encodeURIComponent(id)}`)}>
                  {status.forfeitingSide
                    ? copy.forfeitRecord(status.forfeitingSide !== (atHome ? 'home' : 'away'))
                    : copy.result(
                        atHome ? status.home.runs : status.away.runs,
                        atHome ? status.away.runs : status.home.runs,
                      )}
                </Link>
              ) : (
                <span>{atHome ? copy.home : copy.away}</span>
              )}
              <MatchupMetadata game={game} />
              <PitcherDecisions game={game} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function TeamLink({
  team,
  short = false,
  interleague = false,
  logoOnly = false,
}: {
  team: LeagueTeamSummary;
  short?: boolean;
  interleague?: boolean;
  logoOnly?: boolean;
}) {
  const leagueId = useLeagueId();
  return (
    <Link
      to={teamPath(team, leagueId, interleague)}
      title={short || logoOnly ? team.name : undefined}
      aria-label={logoOnly ? team.name : undefined}
      className={team.logoId ? 'schedule-club-mark' : undefined}
    >
      {team.logoId && <IdentityMark kind="club" identity={team} />}
      {logoOnly ? !team.logoId && team.abbreviation : short ? team.abbreviation : team.name}
      {interleague && !logoOnly && (
        <span className="interleague-mark" aria-hidden="true" title={copy.interleague}>
          <ArrowLeftRight aria-hidden="true" size={14} />
        </span>
      )}
    </Link>
  );
}

function MatchupMetadata({ game }: { game: LeagueScheduledGame }) {
  const { scheduledAt, homeTimeZone, interleague } = game;
  if (scheduledAt === undefined && !interleague) return null;

  return (
    <p className="matchup-metadata">
      {scheduledAt !== undefined && (
        <FirstPitch time={scheduledAt} timeZone={homeTimeZone ?? game.home.timeZone} />
      )}
      {interleague && <span>{copy.interleague}</span>}
    </p>
  );
}

function FirstPitch({ time, timeZone = 'UTC' }: { time: number; timeZone?: string }) {
  const date = new Date(time);
  const text = new Intl.DateTimeFormat('en', {
    timeZone,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);

  return (
    <time dateTime={date.toISOString()} aria-label={`${copy.firstPitch} · ${text}`}>
      {text}
    </time>
  );
}
