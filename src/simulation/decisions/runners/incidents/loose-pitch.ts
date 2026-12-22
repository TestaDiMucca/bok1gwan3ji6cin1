import type { ExhibitionTeam } from '#models/exhibition';
import type { Pitch, PitchOutcome } from '#models/game-result';
import type { IncidentTuning } from '#simulation/models/v3-tuning';
import { incidentProbabilities } from './incident-probability.ts';
import { fielderAt } from '#simulation/rules/assignments';

/** Decide the physical failure separately from the official scoring charge. */
export function loosePitchFailure(
  defense: ExhibitionTeam,
  outcome: PitchOutcome,
  hasRunner: boolean,
  thirdStrike: boolean,
  tuning: IncidentTuning,
  quirks: boolean,
  draw: number,
  pitch?: Pitch,
): 'wildPitch' | 'passedBall' | undefined {
  if (
    (!hasRunner && !thirdStrike) ||
    (outcome !== 'ball' && outcome !== 'calledStrike' && outcome !== 'swingingStrike')
  )
    return undefined;
  const catcher = fielderAt(defense, 'C');
  if (!catcher) throw new Error('A loose pitch requires an active catcher.');
  const probabilities = incidentProbabilities(
    defense.startingPitcher,
    catcher,
    tuning,
    quirks,
    pitch,
  );
  if (draw < probabilities.wildPitch) return 'wildPitch';
  if (draw < probabilities.wildPitch + probabilities.passedBall) return 'passedBall';
  return undefined;
}

/** Each runner decides whether to advance; an occupied destination blocks a following runner. */
export function chooseLooseAdvances(
  bases: readonly [string | null, string | null, string | null],
  chance: number,
  draw: (base: 1 | 2 | 3) => number,
): (1 | 2 | 3)[] {
  const occupied = [...bases];
  const advances: (1 | 2 | 3)[] = [];
  for (let index = 2; index >= 0; index--) {
    const runner = occupied[index];
    if (!runner || (index < 2 && occupied[index + 1])) continue;
    const base = (index + 1) as 1 | 2 | 3;
    if (draw(base) >= Math.max(0, Math.min(1, chance))) continue;
    occupied[index] = null;
    if (index < 2) occupied[index + 1] = runner;
    advances.push(base);
  }
  return advances;
}
