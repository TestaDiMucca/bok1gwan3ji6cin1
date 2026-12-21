import type { Random } from '#helpers/random';
import type { ExhibitionTeam } from '#models/exhibition';
import type { IncidentDetail } from '#models/game-result';
import type { Pitch } from '#models/game-result';
import type { V3Tuning } from '#simulation/models/v3-tuning';
import type { GameState } from '#simulation/rules/game-flow';
import { fielderAt } from '#simulation/rules/assignments';
import { boundedRating } from '#simulation/decisions/pitch-contact/ratings';
import { samplePlateBlock } from '#simulation/rules/home-plate-block';
import { managerStealAttemptMultiplier } from '#simulation/decisions/managers/personalities/policy';

export function chooseHomeSteal(
  state: GameState,
  offense: ExhibitionTeam,
  tuning: V3Tuning['coordinatedTactics'],
  roll: Random,
) {
  const policy = tuning?.homeSteal;
  const runner = offense.lineup.find(({ id }) => id === state.bases[2]);
  if (!policy || !runner || state.bases[0] || state.bases[1] || offense.managerAbsent) return;
  const speed = boundedRating(runner.traits?.speed);
  const reads = boundedRating(runner.traits?.reads);
  const chance =
    policy.attempt * managerStealAttemptMultiplier(offense) * (1 + 0.3 * speed + 0.2 * reads);
  return roll() < Math.max(0, chance) ? runner.id : undefined;
}

/** Compare the runner and catcher on the same pitch-reception clock. */
export function homeStealIncident(
  state: GameState,
  offense: ExhibitionTeam,
  defense: ExhibitionTeam,
  policy: NonNullable<NonNullable<V3Tuning['coordinatedTactics']>['homeSteal']>,
  race: NonNullable<V3Tuning['catcherRace']>,
  pitch: Pitch,
  random: Random,
  leadMs = 0,
  block?: { readonly policy: V3Tuning['homePlateBlock']; readonly roll: Random },
): IncidentDetail | undefined {
  const runner = offense.lineup.find(({ id }) => id === state.bases[2]);
  const catcher = fielderAt(defense, 'C');
  if (!runner || !catcher) return;
  const speed = boundedRating(runner.traits?.speed);
  const reads = boundedRating(runner.traits?.reads);
  const delivery = boundedRating(defense.startingPitcher.pitchingProfile?.delivery);
  const handling = boundedRating(catcher.fieldingProfile?.exchange);
  const runnerMs = Math.max(
    0,
    1000 *
      (policy.runnerSeconds -
        race.runnerSpeedSeconds * speed -
        race.runnerReadSeconds * reads +
        race.deliverySeconds * delivery +
        (2 * random() - 1) * race.runnerJitterSeconds) -
      leadMs,
  );
  const wide = Math.abs(pitch.x) > 1.45 || Math.abs(pitch.y) > 1.48;
  const tagMs = Math.max(
    0,
    1000 *
      (policy.tagSeconds - race.tagSkillSeconds * handling + (wide ? race.wideExchangeSeconds : 0)),
  );
  const attemptedTag = tagMs <= runnerMs;
  const plateBlock =
    attemptedTag && block
      ? samplePlateBlock('C', runner.id, runnerMs, tagMs, tagMs, block.policy, block.roll)
      : undefined;
  const caught = attemptedTag && !plateBlock;
  return {
    kind: plateBlock ? 'obstruction' : 'stealHome',
    ...(plateBlock && { plateBlock }),
    inning: state.inning,
    batting: state.batting,
    pitcherId: defense.startingPitcher.id,
    catcherId: catcher.id,
    homeStealTiming: { runnerMs, tagMs },
    actions: caught
      ? [{ type: 'out', runnerId: runner.id, from: 3, at: 4 }]
      : [{ type: 'advance', runnerId: runner.id, from: 3, to: 4 }],
    defense: [
      { fielder: 'C', at: { kind: 'base', base: 4 }, ...(caught && { retires: runner.id }) },
    ],
  };
}
