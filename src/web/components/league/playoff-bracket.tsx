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
import { SelectField } from '#components/ui/controls';
import type { ExhibitionTeamOption } from '#models/exhibition-setup';
import '#styles/playoff-bracket.css';

export type BracketScope = 'league' | 'tournament';
interface SeedSelection {
  options: readonly ExhibitionTeamOption[];
  disabled: boolean;
  change: (seed: number, id: string) => void;
}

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
  selection,
}: {
  bracket: Bracket;
  scope: BracketScope;
  paused?: boolean;
  selection?: SeedSelection;
}) {
  const { series, champion } = bracket;
  const rounds = roundOrder.filter((round) => series.some((entry) => entry.round === round));
  const slots = Math.max(
    1,
    ...rounds.map((round) => series.filter((entry) => entry.round === round).length),
  );
  return (
    <div className="playoff-bracket">
      {champion && (
        <section className="league-panel playoff-champion" aria-label={copy.champion}>
          <p>{copy.champion}</p>
          <strong>{champion.name}</strong>
        </section>
      )}
      <div
        className="playoff-rounds"
        style={{ '--bracket-rounds': rounds.length, '--bracket-slots': slots } as CSSProperties}
      >
        {rounds.map((round) => (
          <RoundColumn
            key={round}
            round={round}
            series={series.filter((entry) => entry.round === round)}
            slots={slots}
            scope={scope}
            paused={paused}
            selection={round === series[0]?.round ? selection : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function RoundColumn({
  round,
  series,
  slots,
  scope,
  paused,
  selection,
}: {
  round: PlayoffRound;
  paused: boolean;
  series: readonly PlayoffSeries[];
  slots: number;
  scope: BracketScope;
  selection?: SeedSelection;
}) {
  const heading = useId();
  const span = slots / series.length;
  return (
    <section className="playoff-round" data-round={round} aria-labelledby={heading}>
      <h3 id={heading}>{copy.rounds[round]}</h3>
      {series.map((entry, index) => (
        <SeriesCard
          key={entry.id}
          series={entry}
          row={2 + index * span}
          span={span}
          scope={scope}
          paused={paused}
          selection={selection}
        />
      ))}
    </section>
  );
}

function SeriesCard({
  series,
  row,
  span,
  scope,
  paused,
  selection,
}: {
  series: PlayoffSeries;
  row: number;
  span: number;
  scope: BracketScope;
  paused: boolean;
  selection?: SeedSelection;
}) {
  const heading = useId();
  const { higher, lower, winner, wins, games } = series;
  return (
    <article
      className="league-panel playoff-series"
      aria-labelledby={heading}
      style={{ '--series-row': row, '--series-span': span } as CSSProperties}
    >
      <header className="playoff-series-heading">
        <h4 id={heading}>{copy.seriesName[series.round](Number(series.id.split('-').at(-1)))}</h4>
        <p>{copy.bestOf(series.bestOf)}</p>
      </header>
      <ul className="league-list playoff-seeds">
        <SeedRow
          entry={higher}
          wins={wins.higher}
          winner={winner}
          scope={scope}
          selection={selection}
        />
        <SeedRow
          entry={lower}
          wins={wins.lower}
          winner={winner}
          scope={scope}
          selection={selection}
        />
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
  selection,
}: {
  entry?: PlayoffSeed;
  wins: number;
  winner?: PlayoffSeed;
  scope: BracketScope;
  selection?: SeedSelection;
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
        {selection ? (
          <SelectField
            label={copy.selectSeed(entry.seed)}
            hideLabel
            value={entry.team.id}
            disabled={selection.disabled}
            onChange={(event) => selection.change(entry.seed, event.target.value)}
          >
            {selection.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </SelectField>
        ) : scope === 'league' ? (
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
