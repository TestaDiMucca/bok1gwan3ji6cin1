import type { Random } from '#helpers/random';
import type { FieldingPosition } from '#models/exhibition';
import type { BaseNumber, BattedBall, DefensiveTouch, PlayOutcome } from '#models/game-result';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { Bases, GroundBallPlan, ResolvedPlay } from '#simulation/rules/play-resolution';

export function chooseGroundBallPlan(outcome: PlayOutcome, [first, second]: Bases, tuning: SimulationTuning['fielding'], random: Random): GroundBallPlan {
  if (outcome === 'groundout' && first !== null && second === null && random() < tuning.forceSecondRate) return 'forceAtSecond';
  return 'batterAtFirst';
}

export function defensiveTouches(contact: BattedBall | undefined, play: ResolvedPlay, batterId: string): DefensiveTouch[] {
  if (!contact || play.outcome === 'homeRun') return [];

  let holder = contact.fielder ?? retrieveHit(contact);
  const caught = contact.fielder && contact.kind !== 'groundBall';
  const touches: DefensiveTouch[] = [{ fielder: holder, at: { kind: 'contact' }, ...(caught && { retires: batterId }) }];

  for (const retirement of play.retirements ?? []) {
    holder = coverBase(retirement.base, holder, contact);
    touches.push({ fielder: holder, at: { kind: 'base', base: retirement.base }, retires: retirement.playerId });
  }

  if (!contact.fielder && isOutfielder(holder)) {
    touches.push({ fielder: holder === 'RF' ? '2B' : 'SS', at: returnTarget(play.outcome) });
  }
  return touches;
}

function retrieveHit({ x, y }: BattedBall): FieldingPosition {
  const direction = x / y;
  if (Math.hypot(x, y) < 0.45) return direction < 0 ? 'SS' : '2B';
  if (direction < -0.28) return 'LF';
  if (direction > 0.28) return 'RF';
  return 'CF';
}

function coverBase(base: BaseNumber, holder: FieldingPosition, contact: BattedBall): FieldingPosition {
  switch (base) {
    case 1:
      return holder === '1B' && Math.hypot(contact.x - 0.235, contact.y - 0.235) > 0.16 ? 'P' : '1B';
    case 2: return holder === '2B' ? 'SS' : '2B';
    case 3: return '3B';
    case 4: return 'C';
  }
}

function isOutfielder(fielder: FieldingPosition): boolean {
  return fielder === 'LF' || fielder === 'CF' || fielder === 'RF';
}

function returnTarget(outcome: PlayOutcome): DefensiveTouch['at'] {
  return outcome === 'single' ? { kind: 'base', base: 2 } : { kind: 'position' };
}
