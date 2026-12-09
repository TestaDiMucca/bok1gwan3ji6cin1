import type { AvailablePitcher, LineupPlayer, ThrowingHand } from '#models/exhibition';
import type { StaffTuning, SubstitutionPolicy } from '#simulation/models/manager-policy';
import type { GameState } from '#simulation/rules/game-flow';
import { battingValue, defenseValue } from './manager.ts';
import { battingHand } from '#simulation/decisions/pitch-contact/plate-pitch-v3';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { workloadBudget } from '#simulation/decisions/workload';

export function battingMatchupValue(
  player: LineupPlayer,
  opponent: ThrowingHand,
  policy: SubstitutionPolicy,
) {
  // A switch hitter takes the other side against either pitcher. Missing
  // handedness carries no information for the manager's matchup estimate.
  const matchup =
    player.bats && player.position !== 'P' && battingHand(player, opponent) !== opponent;
  return battingValue(player) + (matchup ? policy.battingPlatoon : 0);
}

export function benchMoveValue(
  value: (player: LineupPlayer) => number,
  outgoing: LineupPlayer,
  defenseCost: number,
) {
  if (outgoing.position === 'P' || outgoing.position === 'DH') return value;
  const fielding = defenseValue(outgoing);
  return (player: LineupPlayer) =>
    value(player) - Math.max(0, fielding - defenseValue(player)) * defenseCost;
}

export function hasPitchingLeverage(state: GameState, innings: number, lead: number) {
  const runners = state.bases.filter(Boolean).length;
  return state.inning >= innings - 2 && (Math.abs(lead) <= 1 || (lead > 0 && lead <= runners + 1));
}

export function upcomingBatters(
  lineup: readonly LineupPlayer[],
  slot: number,
): readonly LineupPlayer[] {
  return Array.from(
    { length: Math.min(3, lineup.length) },
    (_, offset) => lineup[(slot + offset) % lineup.length],
  );
}

export function chooseMatchupRelief(
  candidates: readonly AvailablePitcher[],
  game: {
    readonly state: GameState;
    readonly innings: number;
    readonly lead: number;
    readonly hitters: readonly LineupPlayer[];
  },
  tuning: StaffTuning,
  policy: SubstitutionPolicy,
  research: (arm: AvailablePitcher) => number = () => 0,
) {
  const { state, innings, lead, hitters } = game;
  const bulk = state.inning <= innings - 4 || Math.abs(lead) >= 5;
  const expected = bulk ? policy.longOutingPitches : policy.shortOutingPitches;
  const score = (arm: AvailablePitcher) => {
    const budget = workloadBudget(arm, tuning);
    // Favor fully equipped long arms for bulk work. In shorter spots,
    // spending a starter or bulk arm comes with an opportunity cost.
    const fit = 1 - Math.min(1, Math.abs(budget - expected) / expected);
    const platoon = hitters.reduce((total, hitter, index) => {
      const sameHand = hitter.bats && battingHand(hitter, arm.throws) === arm.throws;
      return total + (sameHand ? (3 - index) / 6 : 0);
    }, 0);
    return (
      fit * policy.lengthFit +
      platoon * policy.reliefPlatoon +
      research(arm) +
      0.22 * boundedRating(arm.pitchingProfile?.command) +
      0.13 * boundedRating(arm.pitchingProfile?.whiff) -
      (tuning.manager.preservation * (arm.recentPitches ?? 0)) / 15 -
      Number(arm.workloadRole === 'starter') -
      Number(arm.rotationProtected === true)
    );
  };
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

export function shouldConsiderPinchHitter(
  state: GameState,
  deficit: number,
  regulationInnings: number,
): boolean {
  const baserunners = state.bases.filter(Boolean).length;
  const walkOffBat = deficit === 0 && state.batting === 'home' && state.inning >= regulationInnings;
  return (
    deficit >= 0 &&
    deficit <= baserunners + 1 &&
    (baserunners > 0 || state.outs < 2 || deficit === 1 || walkOffBat)
  );
}
