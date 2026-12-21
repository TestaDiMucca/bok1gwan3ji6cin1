import { type FieldingPosition } from '#models/exhibition';
import type { DefensiveTouch } from '#models/game-result';
import { finalizeLiveBall } from './live-ball-rulings.ts';
import { receiveAt } from '#simulation/decisions/defense/fielding';
import type { resolveForceRace } from '#simulation/decisions/defense/force-race';

/** Intentional hindrance of a throw on a single force play ends the ball immediately. */
export function runnerInterference(
  race: NonNullable<ReturnType<typeof resolveForceRace>>,
  input: Parameters<typeof resolveForceRace>[0],
  windowMs: number,
  chance: number,
  roll: () => number,
  carryDistance?: number,
) {
  const { context, contact, batter } = input;
  const runner = context.bases[0];
  if (
    !runner ||
    !contact?.fielder ||
    race.firstMs !== undefined ||
    race.runnerSecondMs <= race.fielding.releaseMs ||
    Math.abs(race.runnerSecondMs - race.secondMs) > windowMs ||
    roll() >= chance
  )
    return race;
  const holder = contact.fielder as FieldingPosition;
  const receiver = receiveAt(2, holder, contact, carryDistance);
  const touches: DefensiveTouch[] = [
    { fielder: holder, at: { kind: 'contact' } },
    { fielder: receiver, at: { kind: 'base', base: 2 }, retires: runner },
  ];
  const atMs = Math.max(race.fielding.releaseMs, race.secondMs - 1);
  const play = finalizeLiveBall(
    'fieldersChoice',
    context,
    [batter.id, context.bases[1], context.bases[2]],
    [{ atMs, action: { type: 'out', playerId: runner, base: 2, kind: 'force' } }],
    [{ kind: 'runnerInterference', atMs, playerId: runner, base: 2 }],
  );
  return { ...race, play: { ...play, liveBallDefense: touches } };
}
