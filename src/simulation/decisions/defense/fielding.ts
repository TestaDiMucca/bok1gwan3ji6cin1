import { baseCoordinates, startingFieldCoordinates } from '#helpers/field-layout';
import type { Random } from '#helpers/random';
import type { FieldingPosition } from '#models/exhibition';
import type {
  BaseNumber,
  BattedBall,
  DefensiveAssignment,
  DefensiveTouch,
  FieldPoint,
  PlayOutcome,
} from '#models/game-result';
import type { SimulationTuning } from '#simulation/models/tuning';
import type { Bases, GroundBallPlan, ResolvedPlay } from '#simulation/rules/play-resolution';

export function chooseGroundBallPlan(
  outcome: PlayOutcome,
  [first, second]: Bases,
  tuning: SimulationTuning['fielding'],
  random: Random,
): GroundBallPlan {
  if (
    outcome === 'groundout' &&
    first !== null &&
    second === null &&
    random() < tuning.forceSecondRate
  )
    return 'forceAtSecond';
  return 'batterAtFirst';
}

export function defensiveTouches(
  contact: BattedBall | undefined,
  play: ResolvedPlay,
  batterId: string,
  firstBaseCarryDistance?: number,
): DefensiveTouch[] {
  if (!contact || play.outcome === 'homeRun') return [];

  if (contact.fielding?.wrongThrowBase) {
    const base = contact.fielding.wrongThrowBase;
    const holder = firstFielder(contact);
    return [
      { fielder: holder, at: { kind: 'contact' } },
      {
        fielder: receiveAt(base, holder, contact, firstBaseCarryDistance),
        at: { kind: 'base', base },
      },
    ];
  }

  let holder = firstFielder(contact);
  const caught = contact.fielder && contact.kind !== 'groundBall';
  const touches: DefensiveTouch[] = [
    { fielder: holder, at: { kind: 'contact' }, ...(caught && { retires: batterId }) },
  ];

  for (const retirement of play.retirements ?? []) {
    holder = receiveAt(retirement.base, holder, contact, firstBaseCarryDistance);
    touches.push({
      fielder: holder,
      at: { kind: 'base', base: retirement.base },
      retires: retirement.playerId,
    });
  }

  if (contact.forceRace?.firstMs !== undefined && play.retirements?.length === 1) {
    touches.push({
      fielder: receiveAt(1, holder, contact, firstBaseCarryDistance),
      at: { kind: 'base', base: 1 },
    });
  }
  const returned = throwWithoutRetirement(contact, play, holder, firstBaseCarryDistance);
  return returned ? [...touches, returned] : touches;
}

function isCaughtOut(outcome: PlayOutcome) {
  return outcome === 'flyout' || outcome === 'lineout';
}

function missedForce(contact: BattedBall, play: ResolvedPlay) {
  return Boolean(contact.forceRace && !play.retirements?.length);
}

function throwWithoutRetirement(
  contact: BattedBall,
  play: ResolvedPlay,
  holder: FieldingPosition,
  firstBaseCarryDistance?: number,
): DefensiveTouch | undefined {
  if (isCaughtOut(play.outcome) && play.returnBase && !play.retirements?.length) {
    return {
      fielder: receiveAt(play.returnBase, holder, contact, firstBaseCarryDistance),
      at: { kind: 'base', base: play.returnBase },
    };
  }
  if (missedForce(contact, play)) {
    return {
      fielder: receiveAt(2, holder, contact, firstBaseCarryDistance),
      at: { kind: 'base', base: 2 },
    };
  }
  if (contact.fielding?.throwArrivalMs !== undefined && !play.retirements?.length) {
    return {
      fielder: receiveAt(1, holder, contact, firstBaseCarryDistance),
      at: { kind: 'base', base: 1 },
    };
  }
  if (play.outcome === 'sacrificeFly') return { fielder: 'C', at: { kind: 'base', base: 4 } };
  if (!contact.fielder && isOutfielder(holder))
    return { fielder: holder === 'RF' ? '2B' : 'SS', at: returnTarget(play.outcome) };
  return undefined;
}

export function advancedFielding(
  contact: BattedBall | undefined,
  play: ResolvedPlay,
  batterId: string,
  firstBaseCarryDistance?: number,
) {
  if (!contact || contact.boundary) return { defense: [] };
  if (contact.plateBlock && !contact.insidePark)
    return recordAssignments(
      [
        { fielder: firstFielder(contact), at: { kind: 'contact' } },
        { fielder: 'C', at: { kind: 'base', base: 4 } },
      ],
      contact,
      undefined,
      firstBaseCarryDistance,
    );
  if (contact.insidePark && (play.outcome === 'homeRun' || contact.plateBlock))
    return recordAssignments(
      [
        { fielder: firstFielder(contact), at: { kind: 'contact' } },
        { fielder: 'C', at: { kind: 'base', base: 4 } },
      ],
      contact,
      undefined,
      firstBaseCarryDistance,
    );
  if (play.outcome === 'homeRun') return { defense: [] };

  const holder = firstFielder(contact);
  if (contact.fielder || !isOutfielder(holder)) {
    const defense = defensiveTouches(contact, play, batterId, firstBaseCarryDistance);
    return recordAssignments(defense, contact, undefined, firstBaseCarryDistance);
  }

  const retirement = play.retirements?.[0];
  const target = retirement?.base ?? play.returnBase ?? 2;
  const cutoff = chooseCutoff(holder, target);
  const defense: DefensiveTouch[] = [
    { fielder: holder, at: { kind: 'contact' } },
    { fielder: cutoff, at: { kind: 'point', point: cutoffPoint(contact, target) } },
  ];
  let receiver = cutoff;
  for (const { base, playerId } of play.retirements ?? []) {
    receiver = receiveAt(base, receiver, contact, firstBaseCarryDistance);
    defense.push({ fielder: receiver, at: { kind: 'base', base }, retires: playerId });
  }

  return recordAssignments(
    defense,
    contact,
    retirement ? undefined : target,
    firstBaseCarryDistance,
  );
}

export function recordAssignments(
  defense: DefensiveTouch[],
  contact: BattedBall,
  heldBase?: BaseNumber,
  firstBaseCarryDistance?: number,
) {
  const coverage =
    firstBaseCarryDistance === undefined
      ? backupCoverage(defense, heldBase)
      : coordinatedCoverage(defense, contact, firstBaseCarryDistance, heldBase);
  return { defense, ...(coverage.length > 0 ? { coverage } : {}) };
}

function cutoffPoint(hit: BattedBall, base: BaseNumber): FieldPoint {
  const target = baseCoordinates[base];
  return { x: hit.x * 0.58 + target.x * 0.42, y: hit.y * 0.58 + target.y * 0.42 };
}

function chooseCutoff(outfielder: FieldingPosition, base: BaseNumber): FieldingPosition {
  if (base === 4) return outfielder === 'RF' ? '1B' : '3B';
  return outfielder === 'RF' ? '2B' : 'SS';
}

function backupCoverage(
  defense: readonly DefensiveTouch[],
  heldBase?: BaseNumber,
): DefensiveAssignment[] {
  const last = defense.at(-1);
  const base = last?.at.kind === 'base' ? last.at.base : heldBase;
  if (!last || base === undefined) return [];
  const touched = new Set(defense.map(({ fielder }) => fielder));
  const coverage: DefensiveAssignment[] = [];
  const candidates = backupFielders[base];
  const backup = candidates.find((fielder) => !touched.has(fielder));
  if (heldBase !== undefined) {
    const bag = coverBase(heldBase, last.fielder, baseCoordinates[heldBase]);
    if (!touched.has(bag) && bag !== backup)
      coverage.push({ fielder: bag, at: { kind: 'base', base: heldBase } });
  }
  if (backup) coverage.push({ fielder: backup, at: { kind: 'point', point: backupPoints[base] } });
  return coverage;
}

function coordinatedCoverage(
  defense: readonly DefensiveTouch[],
  contact: BattedBall,
  firstBaseCarryDistance: number,
  heldBase?: BaseNumber,
): DefensiveAssignment[] {
  const last = defense.at(-1);
  if (!last) return [];
  const busy = new Set(defense.map(({ fielder }) => fielder));
  const bases = new Set(defense.flatMap(({ at }) => (at.kind === 'base' ? [at.base] : [])));
  const coverage: DefensiveAssignment[] = [];
  if (heldBase !== undefined) {
    const fielder = receiveAt(heldBase, last.fielder, contact, firstBaseCarryDistance);
    if (!busy.has(fielder)) coverage.push({ fielder, at: { kind: 'base', base: heldBase } });
    busy.add(fielder);
    bases.add(heldBase);
  }
  for (const base of bases) {
    const fielder = backupFielders[base].find((candidate) => !busy.has(candidate));
    if (!fielder) continue;
    coverage.push({ fielder, at: { kind: 'point', point: backupPoints[base] } });
    busy.add(fielder);
  }
  return coverage;
}

const backupFielders: Readonly<Record<BaseNumber, readonly FieldingPosition[]>> = {
  1: ['RF', 'P'],
  2: ['CF', 'RF', 'LF'],
  3: ['P', 'LF'],
  4: ['P'],
};

const backupPoints: Readonly<Record<BaseNumber, FieldPoint>> = {
  1: { x: 0.32, y: 0.17 },
  2: { x: 0, y: 0.58 },
  3: { x: -0.32, y: 0.19 },
  4: { x: -0.065, y: -0.13 },
};

export function retrieveHit({ x, y }: BattedBall): FieldingPosition {
  const direction = x / y;
  if (Math.hypot(x, y) < 0.45) return direction < 0 ? 'SS' : '2B';
  if (direction < -0.28) return 'LF';
  if (direction > 0.28) return 'RF';
  return 'CF';
}

function firstFielder(contact: BattedBall): FieldingPosition {
  return contact.fielding?.fielder ?? contact.fielder ?? retrieveHit(contact);
}

const catcherReturnDistance = 0.09;
const firstBase = baseCoordinates[1];
const firstBaseman = startingFieldCoordinates['1B'];
const firstBaseReturnDistance = Math.hypot(
  firstBaseman.x - firstBase.x,
  firstBaseman.y - firstBase.y,
);

export function receiveAt(
  base: BaseNumber,
  holder: FieldingPosition,
  contact: BattedBall,
  firstBaseCarryDistance?: number,
): FieldingPosition {
  const assigned = assignedReceiver(base, holder, contact.covering);
  if (assigned) return assigned;
  if (firstBaseCarryDistance === undefined) return coverBase(base, holder, contact);
  if (base === 1) {
    // After feeding second, the first baseman also has to reverse direction in time for the return throw.
    const reach =
      holder === '1B'
        ? firstBaseCarryDistance
        : Math.min(firstBaseCarryDistance, firstBaseReturnDistance);
    const firstBasemanAway =
      firstFielder(contact) === '1B' &&
      Math.hypot(contact.x - firstBase.x, contact.y - firstBase.y) > reach;
    return firstBasemanAway ? 'P' : '1B';
  }
  if (base === 2 && holder === '1B') return 'SS';
  if (base === 4 && holder === 'C' && Math.hypot(contact.x, contact.y) > catcherReturnDistance)
    return 'P';
  return coverBase(base, holder, contact);
}

/** Keep the planned receiver unless that player already holds the ball. */
export function assignedReceiver(
  base: BaseNumber,
  holder: FieldingPosition,
  coverage: BattedBall['covering'],
): FieldingPosition | undefined {
  const assigned = coverage?.[base];
  if (assigned && assigned !== holder) return assigned;
  if (assigned === holder && base === 2) return holder === 'SS' ? '2B' : 'SS';
  if (assigned === holder && base === 4) return 'P';
  return undefined;
}

function coverBase(
  base: BaseNumber,
  holder: FieldingPosition,
  contact: FieldPoint,
): FieldingPosition {
  switch (base) {
    case 1:
      return holder === '1B' && Math.hypot(contact.x - 0.235, contact.y - 0.235) > 0.16
        ? 'P'
        : '1B';
    case 2:
      return holder === '2B' ? 'SS' : '2B';
    case 3:
      return '3B';
    case 4:
      return 'C';
  }
}

function isOutfielder(fielder: FieldingPosition): boolean {
  return fielder === 'LF' || fielder === 'CF' || fielder === 'RF';
}

function returnTarget(outcome: PlayOutcome): DefensiveTouch['at'] {
  return outcome === 'single' ? { kind: 'base', base: 2 } : { kind: 'position' };
}
