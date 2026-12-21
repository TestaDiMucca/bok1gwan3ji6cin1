import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { BattingSide, GameResult } from '#models/game-result';
import { actualExposures } from '#server/baseball/players/readiness/exposure';
import { advanceReadiness } from '#server/baseball/players/readiness/policy';
import { gamePlayers } from '#helpers/game-players';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { progressModifiers } from '#simulation/differentiation/runtime';
import { coachRecoveryPolicy } from '#data/coaching/policy';
import {
  cohesionRecoveryFor,
  teammateLeadership,
  wasPlayed,
  playedInnings,
  clubAppearances,
} from '#server/baseball/league/analysis/recovery-context';

export interface CoachRecovery {
  readonly kind: 'cold' | 'readiness';
  readonly strength: number;
}

/** Both postgame writers use this frozen allocation. A specialist has one budget per game. */
export function coachRecovery(frozen: FrozenGame, result: GameResult) {
  const allocations = new Map<string, CoachRecovery>();
  if (!frozen.readiness || result.forfeit?.countsStats === false) return allocations;
  const exposures = actualExposures(result, frozen.fixture);
  if (!wasPlayed(result)) return allocations;
  const innings = playedInnings(result);
  for (const side of ['away', 'home'] as const)
    allocateClub(frozen, result, side, exposures, innings, allocations);
  return allocations;
}

function allocateClub(
  frozen: FrozenGame,
  result: GameResult,
  side: BattingSide,
  exposures: ReadonlyMap<string, number>,
  innings: number,
  allocations: Map<string, CoachRecovery>,
) {
  const team = frozen.fixture[side];
  const players = [...new Map(gamePlayers(team).map((p) => [p.id, p])).values()];
  const box = result[side];
  const appeared = clubAppearances(team.lineup, box, true);
  const pitched = new Set(
    (box.pitchingAppearances ?? []).filter((p) => p.pitches > 0).map((p) => p.playerId),
  );
  const batted = new Set(
    box.batting
      .filter(
        (b) =>
          b.atBats + b.walks > 0 || (box.details?.batting[b.playerId]?.plateAppearances ?? 0) > 0,
      )
      .map((b) => b.playerId),
  );
  const input = frozen.analysis?.[side];
  const cohesion = input ? cohesionRecoveryFor(frozen, input, side, result, true) : () => 0;
  const won = !result.forfeit && box.runs > result[side === 'away' ? 'home' : 'away'].runs;
  const party = Boolean(
    frozen.fixture.differentiation?.quirks && frozen.tuning.v3?.newQuirks && won,
  );
  const pitchers = new Set([
    team.startingPitcher.id,
    ...(team.available?.relief ?? []).map(({ id }) => id),
  ]);
  for (const role of ['batting', 'pitching'] as const) {
    const coach = team.coaching?.[role];
    if (!coach || coach.strength <= 0) continue;
    const candidates = players
      .flatMap((player) => {
        const id = player.id;
        const pitching =
          pitched.has(id) &&
          (!batted.has(id) || (player.twoWay ? player.twoWay.role === 'batter' : pitchers.has(id)));
        if ((role === 'pitching') !== pitching || allocations.has(id)) return [];
        const exposure = exposures.get(id) ?? 0;
        const context = frozen.readiness!.players[id];
        if ((!exposure && !pitched.has(id)) || !context) return [];
        const cold = canRecoverCold(
          frozen,
          side,
          players,
          appeared,
          id,
          party,
          innings,
          coach.strength,
          cohesion,
        );
        const gap = recoveryGap(frozen, player, context, exposure);
        return cold || gap > 0 ? [{ id, cold, gap }] : [];
      })
      .sort((a, b) => Number(b.cold) - Number(a.cold) || b.gap - a.gap || a.id.localeCompare(b.id));
    const selected = candidates[0];
    if (selected)
      allocations.set(selected.id, {
        kind: selected.cold ? 'cold' : 'readiness',
        strength: Math.min(1, coach.strength),
      });
  }
}

function canRecoverCold(
  frozen: FrozenGame,
  side: BattingSide,
  players: ReturnType<typeof gamePlayers>,
  appeared: ReadonlySet<string>,
  id: string,
  party: boolean,
  innings: number,
  strength: number,
  cohesion: (id: string) => number,
) {
  const team = frozen.fixture[side];
  const modifiers = frozen.analysis?.[side].subjects[id]?.modifiers ?? [];
  const leader = Math.max(
    0,
    Math.min(
      1,
      teammateLeadership(players, appeared, id, party) +
        (team.managerStrategy?.policy.game?.leadershipRecovery ?? 0),
    ),
  );
  const time = (bonus: number) =>
    progressModifiers(modifiers, innings, leader, cohesion(id) + bonus)
      .filter((m) => m.kind === 'cold')
      .reduce((sum, m) => sum + m.remainingInnings, 0);
  return time(coachRecoveryPolicy.coldInnings * Math.min(1, strength)) < time(0);
}

function recoveryGap(
  frozen: FrozenGame,
  player: ReturnType<typeof gamePlayers>[number],
  context: NonNullable<FrozenGame['readiness']>['players'][string],
  exposure: number,
) {
  if (!context.state) return 0;
  const next = advanceReadiness(
    context.state,
    exposure,
    context.competition,
    context.traits,
    undefined,
    quirkStrength(player, 'diligence'),
    frozen.fixture.differentiation?.quirks ? frozen.tuning.v3?.newQuirks : undefined,
  );
  return Math.max(0, next.readiness - context.state.readiness);
}
