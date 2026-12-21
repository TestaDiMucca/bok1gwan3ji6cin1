import { gamePlayers } from '#helpers/game-players';
import { battingAverage, earnedRunAverage } from '#helpers/statistics/stat-rates';
import { playerSurname } from '#helpers/generation/names';
import type { ExhibitionSnapshot, Player } from '#models/exhibition';
import type { LeagueLiveScorebug } from '#models/league/league';
import { displayPlayerName } from '#server/baseball/players/display-name';

/** Read the same committed snapshot as the line score, including active substitutions. */
export function liveScorebug(
  snapshot: string | null,
  season?: (
    game: Extract<ExhibitionSnapshot, { status: 'playing' }>,
    batter?: Player,
    pitcher?: Player,
  ) =>
    | Readonly<
        Record<
          string,
          {
            batting?: { hits: number; atBats: number } | null;
            pitching?: { earnedRuns?: number | null; outs: number } | null;
          }
        >
      >
    | undefined,
): LeagueLiveScorebug | undefined {
  const game = parseLiveSnapshot(snapshot);
  if (!game) return undefined;
  const { bases, outs, batterId, batting, fielders } = game.position;
  const offense = game[batting];
  const defense = game[batting === 'away' ? 'home' : 'away'];
  const players = gamePlayers(offense);
  const defenders = gamePlayers(defense);
  const batter = players.find(({ id }) => id === batterId);
  const pitcher = fielders?.P
    ? defenders.find(({ id }) => id === fielders.P)
    : defense.startingPitcher;
  const totals = season?.(game, batter, pitcher);
  const pitching = pitcher && totals?.[pitcher.id]?.pitching;
  const battingStats = batter && totals?.[batter.id]?.batting;
  const surname = (player: Player | undefined) =>
    player ? playerSurname(displayPlayerName(player)) : undefined;
  return {
    bases: [Boolean(bases[0]), Boolean(bases[1]), Boolean(bases[2])],
    outs,
    batter: surname(batter),
    pitcher: surname(pitcher),
    pitcherEra: pitching ? earnedRunAverage(pitching) : null,
    batterAverage: battingStats ? battingAverage(battingStats) : null,
  };
}

function parseLiveSnapshot(
  snapshot: string | null,
): Extract<ExhibitionSnapshot, { status: 'playing' }> | undefined {
  if (!snapshot) return undefined;
  try {
    const game = JSON.parse(snapshot) as ExhibitionSnapshot;
    if (
      game?.status !== 'playing' ||
      !game.position ||
      !Array.isArray(game.position.bases) ||
      !game.away ||
      !game.home
    )
      return undefined;
    return game;
  } catch {
    return undefined;
  }
}
