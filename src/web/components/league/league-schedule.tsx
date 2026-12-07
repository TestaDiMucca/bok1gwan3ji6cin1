import { useId, useState } from 'react';
import { leaguePath, teamPath } from '#api/league-path';
import { LeagueStatus, TeamRecord } from './league-labels.tsx';
import { LineScore } from '#components/exhibition/line-score';
import { leagueCopy as copy } from '#copy/en/league';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueScheduledGame, LeagueScheduleWindow, LeagueTeamSummary } from '#models/league';

export function SlateGames({ games }: { games: readonly LeagueScheduledGame[] }) {
  return (
    <ul className="league-list slate-games">
      {games.map((game) => <Matchup key={game.id} game={game} />)}
    </ul>
  );
}

function Matchup({ game }: { game: LeagueScheduledGame }) {
  const leagueId = useLeagueId();
  const { id, status } = game;
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const detailId = useId();
  const expanded = Boolean(status && (hovered || pinned));
  const label = status?.state === 'live' ? copy.inning(status.batting, status.inning) : copy.progress[status?.state ?? 'scheduled'];
  const accessibleStatus = status?.state === 'live' ? `${copy.progress.live} · ${label}` : label;

  function dismiss() {
    setHovered(false);
    setPinned(false);
  }

  return (
    <li className="slate-matchup"
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}>
      <a className="slate-card-header game-status" href={leaguePath(leagueId, `/games/${encodeURIComponent(id)}`)}
        aria-label={copy.openGame(accessibleStatus, game.away.name, game.home.name)}>
        <span>{label}</span>
        {status?.state === 'live' && <span aria-hidden="true"><LeagueStatus state="live" /></span>}
      </a>
      <div className="slate-score-body" id={detailId}>
        {status && expanded
          ? <LineScore teams={game} score={status} position={status.state === 'live' ? status : undefined} captionHidden
            renderTeam={(side) => <TeamLink team={game[side]} interleague={game.interleague} short />} />
          : <CompactScore game={game} />}
      </div>
      <MatchupMetadata game={game} />
      {status && <button className="slate-innings-button" type="button" aria-controls={detailId} aria-expanded={expanded}
        onClick={() => expanded ? dismiss() : setPinned(true)}>{copy.innings}</button>}
    </li>
  );
}

function CompactScore({ game: { away, home, status, interleague } }: { game: LeagueScheduledGame }) {
  return (
    <table className="slate-card-score" aria-label={copy.matchup(away.name, home.name)}>
      <thead>
        <tr>
          <th scope="col"><span className="visually-hidden">{copy.team}</span></th>
          <th scope="col"><abbr title={copy.runs}>{copy.scoreColumns.runs}</abbr></th>
          <th scope="col"><abbr title={copy.hits}>{copy.scoreColumns.hits}</abbr></th>
          <th scope="col"><abbr title={copy.errors}>{copy.scoreColumns.errors}</abbr></th>
        </tr>
      </thead>
      <tbody>
        {([['away', away], ['home', home]] as const).map(([side, team]) => {
          const score = status?.[side];
          return (
            <tr key={side}>
              <th scope="row"><TeamLink team={team} interleague={interleague} /> <TeamRecord record={team.record} /></th>
              <td>{score?.runs ?? '–'}</td><td>{score?.hits ?? '–'}</td><td>{score?.errors ?? '–'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function LeagueSchedule({ page, teamId }: { page: LeagueScheduleWindow; teamId?: string }) {
  const schedulePath = leaguePath(useLeagueId(), '/schedule');
  const { number, totalPages, totalSlates, slates, view } = page;
  const filter = teamId ? `&team=${encodeURIComponent(teamId)}` : '';
  return (
    <div className="league-sections">
      <div className="league-panel-heading">
        <p>{totalPages > 1 ? copy.pageOf(number, totalPages) : undefined}</p>
        <form className="slate-jump" action={schedulePath}>
          {teamId && <input name="team" type="hidden" value={teamId} />}
          <label htmlFor="league-slate-number">{copy.jumpToSlate}</label>
          <input id="league-slate-number" name="slate" type="number" min="1" max={totalSlates} defaultValue={slates[0]?.number} required />
          <button type="submit" className="league-action">{copy.go}</button>
        </form>
      </div>
      {slates.length === 0 && <p>{copy.emptySchedule[view]}</p>}
      {slates.map((slate) => (
        <section key={slate.number} className="league-panel" id={`slate-${slate.number}`} aria-labelledby={`slate-title-${slate.number}`}>
          <div className="league-panel-heading">
            <h3 id={`slate-title-${slate.number}`}>{copy.slateOf(slate.number, totalSlates)}</h3>
            {slate.status && <LeagueStatus state={slate.status} />}
          </div>
          <SlateGames games={slate.games} />
        </section>
      ))}
      {totalPages > 1 && <nav className="slate-navigation" aria-label={copy.pageNavigation}>
        {number > 1 && <a rel="prev" href={`${schedulePath}?view=${view}&page=${number - 1}${filter}`}>{copy.previousPage}</a>}
        {number < totalPages && <a rel="next" href={`${schedulePath}?view=${view}&page=${number + 1}${filter}`}>{copy.nextPage}</a>}
      </nav>}
    </div>
  );
}

export function TeamGames({ teamId, games, final = false }: { teamId: string; games: readonly LeagueScheduledGame[]; final?: boolean }) {
  const leagueId = useLeagueId();
  return (
    <section className="league-panel" aria-labelledby={final ? 'league-recent-game-title' : 'league-next-game-title'}>
      <h3 id={final ? 'league-recent-game-title' : 'league-next-game-title'}>{final ? copy.recentResults : copy.nextGames}</h3>
      <ul className="league-list next-games">
        {games.map((game) => {
          const { id, slate, home, away, status, interleague } = game;
          const atHome = teamId === home.id;
          return (
            <li key={id}>
              <a href={leaguePath(leagueId, `/schedule?slate=${slate}&team=${encodeURIComponent(teamId)}#slate-${slate}`)}>{copy.slate(slate)}</a>
              <TeamLink team={atHome ? away : home} interleague={interleague} />
              {final && status ? <a href={leaguePath(leagueId, `/games/${encodeURIComponent(id)}`)}>{copy.result(
                atHome ? status.home.runs : status.away.runs, atHome ? status.away.runs : status.home.runs,
              )}</a> : <span>{atHome ? copy.home : copy.away}</span>}
              <MatchupMetadata game={game} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TeamLink({ team, short = false, interleague = false }: { team: LeagueTeamSummary; short?: boolean; interleague?: boolean }) {
  const leagueId = useLeagueId();
  return <a href={teamPath(team, leagueId, interleague)} title={short ? team.name : undefined}>{short ? team.abbreviation : team.name}</a>;
}

function MatchupMetadata({ game }: { game: LeagueScheduledGame }) {
  const { scheduledAt, homeTimeZone, interleague } = game;
  if (scheduledAt === undefined && !interleague) return null;

  return (
    <p className="matchup-metadata">
      {scheduledAt !== undefined && <FirstPitch time={scheduledAt} timeZone={homeTimeZone ?? game.home.timeZone} />}
      {interleague && <span>{copy.interleague}</span>}
    </p>
  );
}

function FirstPitch({ time, timeZone = 'UTC' }: { time: number; timeZone?: string }) {
  const date = new Date(time);
  const text = new Intl.DateTimeFormat('en', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(date);

  return <time dateTime={date.toISOString()} aria-label={`${copy.firstPitch} · ${text}`}>{text}</time>;
}
