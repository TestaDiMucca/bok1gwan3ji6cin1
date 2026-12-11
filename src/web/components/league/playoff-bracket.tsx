import { IdentityMark } from '#components/portraits/appearance';
import { Link } from 'react-router';
import { useId, type CSSProperties } from 'react';
import { leaguePath, teamPath } from '#api/league-path';
import { leagueCopy } from '#copy/en/league';
import { playoffCopy as copy } from '#copy/en/playoffs';
import { useLeagueId } from '#hooks/use-league-scope';
import type {
  PlayoffBracket as Bracket,
  PlayoffGame,
  PlayoffRound,
  PlayoffSeed,
  PlayoffSeries,
} from '#models/league/playoffs';
import { LeagueStatus } from './league-labels.tsx';
import '#styles/playoff-bracket.css';

export type BracketScope = 'league' | 'tournament';

const roundOrder = [
  'round-of-32',
  'round-of-16',
  'quarterfinal',
  'semifinal',
  'final',
] as const satisfies readonly PlayoffRound[];

export function PlayoffBracket({
  bracket,
  scope,
  paused = false,
}: {
  bracket: Bracket;
  scope: BracketScope;
  paused?: boolean;
}) {
  const { series, champion } = bracket;
  return (
    <div className="playoff-bracket">
      {champion && (
        <section className="league-panel playoff-champion" aria-label={copy.champion}>
          <p>{copy.champion}</p>
          <strong>{champion.name}</strong>
        </section>
      )}
      <div
        className={roundsClass(series.length)}
        style={
          { '--bracket-rounds': new Set(series.map(({ round }) => round)).size } as CSSProperties
        }
      >
        {roundOrder
          .filter((round) => series.some((entry) => entry.round === round))
          .map((round) => (
            <RoundColumn
              key={round}
              round={round}
              series={series.filter((entry) => entry.round === round)}
              scope={scope}
              paused={paused}
            />
          ))}
      </div>
    </div>
  );
}

function roundsClass(seriesCount: number) {
  if (seriesCount === 1) return 'playoff-rounds playoff-rounds-single';
  return seriesCount === 3 ? 'playoff-rounds playoff-rounds-classic' : 'playoff-rounds';
}

function RoundColumn({
  round,
  series,
  scope,
  paused,
}: {
  round: PlayoffRound;
  paused: boolean;
  series: readonly PlayoffSeries[];
  scope: BracketScope;
}) {
  const heading = useId();
  return (
    <section className="playoff-round" data-round={round} aria-labelledby={heading}>
      <h3 id={heading}>{copy.rounds[round]}</h3>
      {series.map((entry) => (
        <SeriesCard key={entry.id} series={entry} scope={scope} paused={paused} />
      ))}
    </section>
  );
}

function SeriesCard({
  series,
  scope,
  paused,
}: {
  series: PlayoffSeries;
  scope: BracketScope;
  paused: boolean;
}) {
  const heading = useId();
  const { higher, lower, winner, wins, games } = series;
  return (
    <article className="league-panel playoff-series" aria-labelledby={heading}>
      <header className="playoff-series-heading">
        <h4 id={heading}>{copy.seriesName[series.round](Number(series.id.split('-').at(-1)))}</h4>
        <p>{copy.bestOf(series.bestOf)}</p>
      </header>
      <ul className="league-list playoff-seeds">
        <SeedRow entry={higher} wins={wins.higher} winner={winner} scope={scope} />
        <SeedRow entry={lower} wins={wins.lower} winner={winner} scope={scope} />
      </ul>
      {games.length > 0 ? (
        <ol className="league-list playoff-games">
          {games.map((game) => (
            <GameRow key={game.id} game={game} scope={scope} paused={paused} />
          ))}
        </ol>
      ) : (
        <p className="playoff-series-pending">{copy.pendingGame}</p>
      )}
    </article>
  );
}

function SeedRow({
  entry,
  wins,
  winner,
  scope,
}: {
  entry?: PlayoffSeed;
  wins: number;
  winner?: PlayoffSeed;
  scope: BracketScope;
}) {
  const leagueId = useLeagueId();
  if (!entry) return <li className="playoff-seed playoff-seed-pending">{copy.pendingTeam}</li>;

  const won = winner?.team.id === entry.team.id;
  return (
    <li className="playoff-seed" data-winner={won || undefined}>
      <span className="playoff-seed-number">
        <span className="visually-hidden">{copy.seed(entry.seed)}</span>
        <span aria-hidden="true">{entry.seed}</span>
      </span>
      <div>
        {scope === 'league' ? (
          <Link
            to={teamPath(entry.team, leagueId)}
            className={entry.team.logoId ? 'schedule-club-mark' : undefined}
          >
            {entry.team.logoId && <IdentityMark kind="club" identity={entry.team} />}
            {entry.team.name}
          </Link>
        ) : (
          <strong>{entry.team.name}</strong>
        )}
        {entry.berth !== 'exhibition' && <p>{copy.berth[entry.berth]}</p>}
        {entry.tiebreak && <p>{copy.tiebreak(copy.reasons[entry.tiebreak])}</p>}
        {won && <p className="playoff-winner">{copy.seriesWinner}</p>}
      </div>
      <strong className="playoff-score">
        <span className="visually-hidden">{copy.wins(wins)}</span>
        <span aria-hidden="true">{wins}</span>
      </strong>
    </li>
  );
}

function GameRow({
  game,
  scope,
  paused,
}: {
  game: PlayoffGame;
  scope: BracketScope;
  paused: boolean;
}) {
  const leagueId = useLeagueId();
  const { id, gameNumber, away, home, status } = game;
  const state = status?.state === 'live' && paused ? 'paused' : (status?.state ?? 'scheduled');
  const matchup = status
    ? `${away.name} ${status.away.runs} – ${home.name} ${status.home.runs}`
    : leagueCopy.matchup(away.name, home.name);
  const prefix = scope === 'league' ? leaguePath(leagueId) : '/exhibition/tournament';
  return (
    <li>
      <Link
        className="playoff-game"
        to={`${prefix}/games/${encodeURIComponent(id)}`}
        aria-label={copy.gameLink(gameNumber, matchup, leagueCopy.progress[state])}
      >
        <span>{copy.game(gameNumber)}</span>
        <span className="playoff-game-score">
          {away.abbreviation}
          {status
            ? ` ${status.away.runs} – ${home.abbreviation} ${status.home.runs}`
            : ` ${leagueCopy.at} ${home.abbreviation}`}
        </span>
        <LeagueStatus state={state} />
      </Link>
    </li>
  );
}
