import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { BattingSide, GameResult, TeamBoxScore } from '#models/game-result';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { ClubAnalysis } from './pregame.ts';
import { cohesionRecoveryLimit } from '#data/cohesion/policy';
import { quirkStrength } from '#simulation/differentiation/quirks';

export function cohesionRecoveryFor(
  frozen: FrozenGame,
  input: ClubAnalysis,
  side: BattingSide,
  result: GameResult,
  played: boolean,
) {
  if (
    !input.cohesion ||
    !played ||
    result.forfeit?.countsStats === false ||
    !frozen.fixture.differentiation?.modifiers ||
    !frozen.fixture.differentiation?.quirks
  )
    return () => 0;
  const appeared = recordedCohesionAppearances(side, frozen.fixture[side], result[side], result);
  return (id: string) => cohesionRecovery(input, id, appeared.has(id));
}

function cohesionRecovery(input: ClubAnalysis, id: string, enabled: boolean) {
  const frozen = input.cohesion;
  const fit = frozen?.individuals[id];
  if (!enabled || !frozen || !fit || !Number.isFinite(frozen.recoveryInnings)) return 0;
  return (
    Math.max(0, Math.min(cohesionRecoveryLimit, frozen.recoveryInnings)) *
    (fit.fit - fit.leadership)
  );
}

export function wasPlayed(result: GameResult) {
  return (
    result.forfeit?.stage !== 'pregame' &&
    (result.plays.length > 0 ||
      result.away.pitching.pitches + result.home.pitching.pitches > 0 ||
      Boolean(result.runnerPlays?.length))
  );
}

/** Line-score arrays are preallocated; null entries are unplayed halves. */
export function playedInnings(result: GameResult): number {
  return (playedHalves(result.away, result.home) + playedHalves(result.home, result.away)) / 2;
}

function playedHalves(offense: TeamBoxScore, defense: TeamBoxScore) {
  return Math.max(
    offense.innings.filter((runs) => runs !== null).length,
    Math.ceil(defense.pitching.outs / 3),
    Number(defense.pitching.pitches > 0),
  );
}

export function clubAppearances(
  lineup: readonly Pick<Player, 'id'>[],
  box: TeamBoxScore,
  played: boolean,
): ReadonlySet<string> {
  if (!played) return new Set();
  return new Set([
    ...lineup.map(({ id }) => id),
    ...box.batting.filter((line) => line.atBats + line.walks > 0).map(({ playerId }) => playerId),
    ...(box.battingOrder?.map(({ playerId }) => playerId) ?? []),
    ...(box.pitchingAppearances
      ?.filter(({ pitches }) => pitches > 0)
      .map(({ playerId }) => playerId) ?? []),
    ...(box.fielding?.filter(({ outs }) => outs > 0).map(({ playerId }) => playerId) ?? []),
  ]);
}

function recordedCohesionAppearances(
  side: BattingSide,
  team: ExhibitionTeam,
  box: TeamBoxScore,
  result: GameResult,
) {
  return new Set([
    ...team.lineup.map(({ id }) => id),
    ...box.batting
      .filter(({ atBats, walks }) => atBats + walks > 0)
      .map(({ playerId }) => playerId),
    ...(box.pitchingAppearances
      ?.filter(({ pitches }) => pitches > 0)
      .map(({ playerId }) => playerId) ?? []),
    ...(box.fielding?.filter(({ outs }) => outs > 0).map(({ playerId }) => playerId) ?? []),
    ...(result.runnerPlays
      ?.filter(({ batting }) => batting === side)
      .map(({ runnerId }) => runnerId) ?? []),
    ...(result.substitutions?.flatMap(({ changes }) =>
      changes.filter(({ team }) => team === side).map(({ incomingId }) => incomingId),
    ) ?? []),
  ]);
}

export function teammateLeadership(
  players: readonly Player[],
  appeared: ReadonlySet<string>,
  id: string,
  partyWin = false,
) {
  if (id === 'team') return 0;
  return Math.max(
    0,
    ...players
      .filter((player) => player.id !== id && appeared.has(player.id))
      .map((player) =>
        Math.max(
          quirkStrength(player, 'leader'),
          partyWin ? quirkStrength(player, 'lifeOfParty') : 0,
        ),
      ),
  );
}
