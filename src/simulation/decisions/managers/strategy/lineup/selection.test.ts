import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { neutralManagerTraits } from '#models/league/manager';
import type { ExhibitionTeam } from '#models/exhibition';
import type { ManagerWorkingPlan } from '#models/league/manager-strategy';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { strategyPolicy } from '../policy.ts';
import { chooseStrategicLineup } from './selection.ts';
import { orderBatters } from './order.ts';
import { withTrainedPositions } from '#simulation/rules/substitutions/position-eligibility';

const policy = standardV8.lineup;
function team(): ExhibitionTeam {
  const base = exhibitionFixture.away;
  const lineup = base.lineup.map((p) =>
    withTrainedPositions({
      ...p,
      bats: 'switch' as const,
      battingProfile: { contact: 0, power: 0 },
      traits: {},
      fieldingProfile: {},
    }),
  );
  const plan: ManagerWorkingPlan = {
    version: 1,
    baseline: 'test',
    managerId: 'manager',
    managerRevision: 0,
    completedGames: 10,
    lineup: lineup.map((p) => ({ id: p.id, position: p.position as 'C' })),
    rotation: [],
    nextDue: [],
    changedAt: {},
  };
  return {
    ...base,
    lineup,
    available: { bench: [], relief: [] },
    managerStrategy: {
      managerId: 'manager',
      managerRevision: 0,
      traits: { ...neutralManagerTraits, evaluation: 1 },
      policy: strategyPolicy(policy, managerStrategyTuning, {
        ...neutralManagerTraits,
        evaluation: 1,
      }),
      plan,
    },
  };
}
const context = { opposingHand: 'right', phase: 'regular', policy } as const;
it('moves strong hitters across distant slots and keeps the non-DH pitcher fixed', () => {
  const base = team(),
    card = base.lineup.map((p, i) => ({
      ...p,
      battingProfile: { contact: i === 8 ? 1 : -1, power: i === 6 ? 1 : -1 },
    }));
  const result = chooseStrategicLineup({ ...base, lineup: card }, context);
  expect(result.lineup.slice(0, 2).some((p) => p.id === card[8].id)).toBe(true);
  expect(result.lineup[3].id).toBe(card[6].id);
  const pitcher = { ...card[8], position: 'P' as const };
  const ordered = orderBatters(
    [...card.slice(0, 8), pitcher],
    (p) => ({ onBase: p.id === pitcher.id ? 1 : 0.3, slugging: 0.4 }),
    base.managerStrategy!.policy,
    1,
  );
  expect(ordered[8]).toBe(pitcher);
  expect(new Set(result.lineup.map((p) => p.id)).size).toBe(9);
});
it('uses trait-fit roles for a cold-start order and saves the opening card without manager move credits', () => {
  const base = team();
  const lead = base.lineup[0],
    cleanup = base.lineup[1],
    weak = base.lineup[8];
  const lineup: (typeof base.lineup)[number][] = base.lineup.map((player) => ({
    ...player,
    traits: {},
  }));
  lineup[0] = { ...lead, traits: { reads: 1, speed: 1, strength: -1 } };
  lineup[1] = { ...cleanup, traits: { strength: 1 } };
  lineup[8] = { ...weak, traits: { reads: -1, speed: -1, strength: -1 } };
  const openingTeam = {
    ...base,
    lineup,
    managerStrategy: {
      ...base.managerStrategy!,
      plan: { ...base.managerStrategy!.plan, completedGames: 0 },
    },
  };
  const result = chooseStrategicLineup(openingTeam, {
    ...context,
    workload: { recent: new Map(), seasonBatting: new Map(), historicalBatting: new Map() },
  });

  expect(result.lineup[0].id).toBe(lead.id);
  expect(result.lineup[3].id).toBe(cleanup.id);
  expect(result.lineup[8].id).toBe(weak.id);
  expect(result.strategy.preferredLineup?.[0].id).toBe(lead.id);
  expect(result.strategy.preferredLineup?.[3].id).toBe(cleanup.id);
  expect(result.strategy.preferredLineup?.[8].id).toBe(weak.id);
  expect(result.strategy.persistentChanges).toEqual([]);
});
it('uses historical batting results to rank an opening lineup when the sample is usable', () => {
  const base = team(),
    lineup = base.lineup.map((player) => ({ ...player, traits: {} })),
    historical = lineup[8];
  const openingTeam = {
    ...base,
    lineup,
    managerStrategy: {
      ...base.managerStrategy!,
      plan: { ...base.managerStrategy!.plan, completedGames: 0 },
    },
  };
  const result = chooseStrategicLineup(openingTeam, {
    ...context,
    workload: {
      recent: new Map(),
      seasonBatting: new Map(),
      historicalBatting: new Map([
        [historical.id, { plateAppearances: 2000, onBase: 0.6, slugging: 1 }],
      ]),
    },
  });

  expect(result.strategy.preferredLineup?.[3].id).toBe(historical.id);
});
it('performs matchup and order review after resting a catcher without reinserting the catcher', () => {
  const base = team(),
    catcher = base.lineup.find((p) => p.position === 'C')!,
    outfielder = base.lineup.find((p) => p.position === 'RF')!;
  const backup = withTrainedPositions({ ...catcher, id: 'backup', name: 'Backup' }),
    platoon = withTrainedPositions({
      ...outfielder,
      id: 'left-hitter',
      name: 'Left hitter',
      bats: 'left' as const,
      battingProfile: { contact: 0.2, power: 0.2 },
    });
  const lineup = base.lineup.map((p) =>
    p.id === outfielder.id ? { ...p, bats: 'right' as const } : p,
  );
  const workload = {
    recent: new Map([
      [
        catcher.id,
        { consecutiveStarts: 20, consecutiveFieldStarts: 20, consecutiveCatcherStarts: 20 },
      ],
    ]),
    seasonBatting: new Map(),
  };
  const result = chooseStrategicLineup(
    { ...base, lineup, available: { bench: [backup, platoon], relief: [] } },
    { ...context, workload },
  );
  expect(result.lineup.find((p) => p.position === 'C')?.id).toBe(backup.id);
  expect(result.lineup.find((p) => p.position === 'RF')?.id).toBe(platoon.id);
  expect(result.lineup.some((p) => p.id === catcher.id)).toBe(false);
  expect(result.strategy.preferredLineup?.find((p) => p.position === 'C')?.id).toBe(catcher.id);
  expect(result.bench.some((p) => p.id === catcher.id)).toBe(true);
});
it('protects a promoted incumbent cooldown and preserves a dormant DH slot', () => {
  const base = team(),
    dh = base.lineup.find((p) => p.position === 'DH')!,
    regular = base.lineup.find((p) => p.position === 'RF')!;
  const reserve = withTrainedPositions({
    ...regular,
    id: 'reserve',
    name: 'Reserve',
    battingProfile: { contact: 1, power: 1 },
  });
  const workload = {
    recent: new Map(),
    seasonBatting: new Map(
      [...base.lineup, reserve].map((p) => [
        p.id,
        {
          plateAppearances: 200,
          onBase: p.id === reserve.id ? 0.6 : 0.2,
          slugging: p.id === reserve.id ? 0.8 : 0.25,
        },
      ]),
    ),
  };
  const protectedTeam = {
    ...base,
    available: { bench: [reserve], relief: [] },
    managerStrategy: {
      ...base.managerStrategy!,
      plan: { ...base.managerStrategy!.plan, changedAt: { [regular.id]: 9 } },
    },
  };
  expect(
    chooseStrategicLineup(protectedTeam, { ...context, workload }).strategy.preferredLineup?.find(
      (p) => p.position === 'RF',
    )?.id,
  ).toBe(regular.id);
  const promoted = chooseStrategicLineup(
    { ...base, available: { bench: [reserve], relief: [] } },
    { ...context, workload },
  );
  expect(promoted.strategy.persistentChanges).toContain(regular.id);
  expect(promoted.strategy.persistentChanges).toContain(reserve.id);
  const pitcher = { ...dh, position: 'P' as const, id: 'pitcher' };
  const nonDh = {
    ...base,
    lineup: [...base.lineup.filter((p) => p.position !== 'DH'), pitcher],
    available: { bench: [reserve], relief: [] },
  };
  const result = chooseStrategicLineup(nonDh, { ...context, workload });
  expect(result.lineup[8].position).toBe('P');
  expect(result.strategy.preferredLineup?.findIndex((p) => p.id === dh.id)).toBe(
    base.managerStrategy!.plan.lineup.findIndex((p) => p.id === dh.id),
  );
  expect(result.strategy.preferredLineup).toHaveLength(9);
});
it('never persists an injury stand-in as a regular and leaves equal cards stable', () => {
  const base = team(),
    original = base.lineup[0];
  const standin = { ...original, id: 'injury-backup', name: 'Stand in' };
  const lineup = [standin, ...base.lineup.slice(1)];
  const result = chooseStrategicLineup({ ...base, lineup }, context);
  expect(result.strategy.preferredLineup?.[0].id).toBe(original.id);
  expect(chooseStrategicLineup(base, context).lineup.map((p) => p.id)).toEqual(
    base.lineup.map((p) => p.id),
  );
  expect(result.changes.every((c) => lineup.some((p) => p.id === c.player.id))).toBe(true);
});
it('does not send a DH-rest player back into the field or reinsert a temporarily slumping player', () => {
  const base = team(),
    field = base.lineup.find((p) => p.position === 'RF')!,
    dh = base.lineup.find((p) => p.position === 'DH')!;
  const flexible = {
    ...dh,
    secondaryPositions: ['RF'] as const,
    trainedPositions: ['RF'] as const,
  };
  const backup = withTrainedPositions({
    ...field,
    id: 'replacement',
    name: 'Replacement',
    bats: 'left' as const,
  });
  const workload = {
    recent: new Map([
      [field.id, { consecutiveStarts: 0, consecutiveFieldStarts: 20, consecutiveCatcherStarts: 0 }],
    ]),
    seasonBatting: new Map(),
    recentBatting: new Map(),
  };
  const result = chooseStrategicLineup(
    {
      ...base,
      lineup: base.lineup.map((p) => (p.id === dh.id ? flexible : p)),
      available: { bench: [backup], relief: [] },
    },
    { ...context, workload },
  );
  expect(result.lineup.find((p) => p.id === field.id)?.position).toBe('DH');
});

it('keeps a temporary slump removal out through matchup review and gives the regular another chance after one game', () => {
  const base = team(),
    regular = base.lineup.find((p) => p.position === 'RF')!;
  const original = { ...regular, bats: 'left' as const },
    reserve = withTrainedPositions({
      ...regular,
      id: 'slump-reserve',
      name: 'Reserve',
      bats: 'right' as const,
    });
  const club = {
    ...base,
    lineup: base.lineup.map((p) => (p.id === regular.id ? original : p)),
    available: { bench: [reserve], relief: [] },
  };
  const workload = {
    recent: new Map(),
    seasonBatting: new Map(),
    recentBatting: new Map([[regular.id, { plateAppearances: 30, onBase: 0.05, slugging: 0.05 }]]),
  };
  const removed = chooseStrategicLineup(club, { ...context, workload });
  expect(removed.lineup.some((p) => p.id === regular.id)).toBe(false);
  expect(removed.strategy.temporaryChanges).toContain(regular.id);
  const recovering = {
    ...club,
    managerStrategy: {
      ...club.managerStrategy!,
      plan: { ...club.managerStrategy!.plan, temporaryAt: { [regular.id]: 9 } },
    },
  };
  expect(
    chooseStrategicLineup(recovering, { ...context, workload }).lineup.some(
      (p) => p.id === regular.id,
    ),
  ).toBe(true);
});
