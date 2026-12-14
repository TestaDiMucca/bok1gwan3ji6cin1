import { expect, it } from 'vitest';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionTeam, LineupPlayer } from '#models/exhibition';
import type { LineupWorkload, RecentLineupWorkload } from '#simulation/models/lineup-policy';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { choosePregameLineup, experimentalPositionChange } from './pregame-lineup.ts';

const context = { opposingHand: 'right', phase: 'regular', policy: standardLineupPolicy } as const;

function team(): ExhibitionTeam {
  const original = exhibitionFixture.away;
  return {
    ...original,
    lineup: original.lineup.map((player) =>
      withTrainedPositions({
        ...player,
        bats: 'switch',
        battingProfile: {},
        traits: {},
        fieldingProfile: {},
      }),
    ),
    available: { bench: [], relief: [] },
  };
}

function workload(id: string, partial: Partial<RecentLineupWorkload>): LineupWorkload {
  return {
    recent: new Map([
      [
        id,
        {
          consecutiveStarts: 0,
          consecutiveFieldStarts: 0,
          consecutiveCatcherStarts: 0,
          ...partial,
        },
      ],
    ]),
    seasonBatting: new Map(),
  };
}

it('gives a catcher a rest start to a qualified backup and keeps the regular available', () => {
  const base = team();
  const catcher = base.lineup.find(({ position }) => position === 'C')!;
  const reserve = {
    ...catcher,
    id: 'backup-catcher',
    position: '1B',
    trainedPositions: ['C', '1B'],
  } as const;
  const active = { ...base, available: { bench: [reserve], relief: [] } };
  const inputs = { ...context, workload: workload(catcher.id, { consecutiveCatcherStarts: 4 }) };
  const choice = choosePregameLineup(active, inputs);
  expect(choice?.change).toMatchObject({
    reason: 'rest',
    player: { id: reserve.id },
    replaces: { id: catcher.id },
    position: 'C',
  });
  expect(choice?.lineup.find(({ position }) => position === 'C')).toMatchObject({
    id: reserve.id,
    trainedPositions: ['C', '1B'],
  });
  expect(choice?.bench.map(({ id }) => id)).toEqual([catcher.id]);
  expect(choosePregameLineup(base, inputs)).toBeUndefined();
  expect(choosePregameLineup(active, { ...inputs, phase: 'postseason' })).toBeUndefined();
  expect(
    choosePregameLineup(active, {
      ...inputs,
      workload: { ...inputs.workload, scheduledBreak: true },
    }),
  ).toBeUndefined();
});

it('lets an Experimental player take an untrained position while the manager reassigns coverage', () => {
  const base = team();
  const experimental = base.lineup.find(({ position }) => position === 'LF')!;
  const replacement = base.lineup.find(({ position }) => position === 'RF')!;
  const lineup = base.lineup.map((player) => {
    if (player.id === experimental.id)
      return {
        ...player,
        quirks: [{ key: 'experimental' as const, strength: 1 }],
        trainedPositions: ['LF'] as const,
        secondaryPositions: [] as const,
      };
    if (player.id === replacement.id)
      return {
        ...player,
        trainedPositions: ['RF', 'LF'] as const,
        secondaryPositions: ['LF'] as const,
      };
    return {
      ...player,
      trainedPositions:
        player.position === 'DH' || player.position === 'P' ? [] : [player.position],
      secondaryPositions: [] as const,
    };
  });
  const change = experimentalPositionChange({ ...base, classification: 'moon', lineup }, 42, 1);
  expect(change?.lineup.find(({ id }) => id === experimental.id)).toMatchObject({
    position: 'RF',
    unfamiliarPosition: true,
  });
  expect(change?.lineup.find(({ id }) => id === replacement.id)).toMatchObject({
    position: 'LF',
  });
  expect(change?.changes).toHaveLength(1);
  expect(
    experimentalPositionChange({ ...base, classification: 'sun', lineup }, 42, 1),
  ).toBeUndefined();
});

it('rotates two qualified fielders through DH while preserving their batting slots and trained roles', () => {
  const base = team();
  const fieldSlot = base.lineup.findIndex(({ position }) => position === 'LF');
  const dhSlot = base.lineup.findIndex(({ position }) => position === 'DH');
  const regular = base.lineup[fieldSlot];
  const dh = { ...base.lineup[dhSlot], trainedPositions: ['LF'] } as const;
  const active = {
    ...base,
    lineup: base.lineup.map((player, slot) => (slot === dhSlot ? dh : player)),
  };
  const choice = choosePregameLineup(active, {
    ...context,
    workload: workload(regular.id, { consecutiveFieldStarts: 7 }),
  });
  expect(choice?.change).toMatchObject({
    reason: 'dhRest',
    player: { id: regular.id },
    position: 'DH',
  });
  expect(choice?.lineup.map(({ id }) => id)).toEqual(active.lineup.map(({ id }) => id));
  expect(choice?.lineup[fieldSlot]).toMatchObject({ position: 'DH', trainedPositions: ['LF'] });
  expect(choice?.lineup[dhSlot]).toMatchObject({ position: 'LF', trainedPositions: ['LF'] });
  expect(canCover(choice!.lineup[fieldSlot], 'LF')).toBe(true);
});

it('lets a close platoon pair trade starts without displacing a clearly stronger regular', () => {
  const base = team();
  const slot = base.lineup.findIndex(({ position }) => position === 'RF');
  const regular = { ...base.lineup[slot], bats: 'right' } as const;
  const reserve = { ...regular, id: 'left-handed-reserve', bats: 'left' } as const;
  const club = (starter: LineupPlayer): ExhibitionTeam => ({
    ...base,
    lineup: base.lineup.map((player, index) => (index === slot ? starter : player)),
    available: { bench: [reserve], relief: [] },
  });
  expect(choosePregameLineup(club(regular), context)?.change).toMatchObject({
    reason: 'matchup',
    player: { id: reserve.id },
  });
  expect(choosePregameLineup(club(regular), { ...context, opposingHand: 'left' })).toBeUndefined();
  expect(
    choosePregameLineup(club({ ...regular, battingProfile: { contact: 1, power: 1 } }), context)
      ?.change.reason,
  ).not.toBe('matchup');
  expect(choosePregameLineup(club({ ...regular, bats: 'switch' }), context)).toBeUndefined();
});

it('moves a stronger on-base hitter up one slot without changing positions or reacting to a short slump', () => {
  const base = team();
  const lineup = [...base.lineup];
  const struggling = { ...lineup[0], battingProfile: { contact: -1, power: 1 } };
  const better = { ...lineup[1], battingProfile: { contact: 1, power: -1 }, traits: { reads: 1 } };
  lineup[0] = struggling;
  lineup[1] = better;
  const ah = { ...base, lineup };
  const shortSample = {
    ...workload(better.id, {}),
    seasonBatting: new Map([[better.id, { plateAppearances: 20, onBase: 0.1, slugging: 0.1 }]]),
  };
  const choice = choosePregameLineup(ah, { ...context, workload: shortSample });
  expect(choice?.change).toMatchObject({
    reason: 'battingOrder',
    player: { id: better.id },
    battingSlot: 1,
  });
  expect(choice?.lineup.slice(0, 2)).toEqual([better, struggling]);
  expect(choice?.lineup.slice(2)).toEqual(lineup.slice(2));
});

it('keeps an everyday starter against a hot small sample and promotes a reserve with sustained performance', () => {
  const base = team();
  const regular = base.lineup.find(({ position }) => position === 'RF')!;
  const reserve = { ...regular, id: 'strong-reserve' };
  const card = { ...base, available: { bench: [reserve], relief: [] } };
  const choose = (plateAppearances: number) =>
    choosePregameLineup(card, {
      ...context,
      policy: standardV8.lineup,
      workload: {
        ...workload(regular.id, { consecutiveStarts: 6 }),
        seasonBatting: new Map([
          [regular.id, { plateAppearances: 200, onBase: 0.31, slugging: 0.4 }],
          [reserve.id, { plateAppearances, onBase: 0.4, slugging: 0.57 }],
        ]),
      },
    });
  expect(choose(26)).toBeUndefined();
  expect(choose(135)?.change).toMatchObject({
    reason: 'performance',
    player: { id: reserve.id },
    replaces: { id: regular.id },
  });
});

it('rests a catcher early and allows a second fatigued fielder out without reusing a rested player', () => {
  const base = team();
  const catcher = base.lineup.find(({ position }) => position === 'C')!;
  const shortstop = base.lineup.find(({ position }) => position === 'SS')!;
  const backup = { ...catcher, id: 'reserve-catcher' };
  const utility = { ...shortstop, id: 'reserve-shortstop' };
  const card = { ...base, available: { bench: [backup, utility], relief: [] } };
  const recent = new Map([
    [catcher.id, { consecutiveStarts: 4, consecutiveFieldStarts: 4, consecutiveCatcherStarts: 4 }],
    [
      shortstop.id,
      { consecutiveStarts: 13, consecutiveFieldStarts: 13, consecutiveCatcherStarts: 0 },
    ],
  ]);
  const result = choosePregameLineup(card, {
    ...context,
    policy: standardV8.lineup,
    workload: { recent, seasonBatting: new Map() },
  });
  expect(
    [result?.change, ...(result?.extraChanges ?? [])].map((change) => change?.player.id),
  ).toEqual([backup.id, utility.id]);
  expect(result?.bench.map(({ id }) => id)).toEqual([catcher.id, shortstop.id]);
});

it('can rest a shortstop with an activated super utility reserve', () => {
  const base = team();
  const shortstop = base.lineup.find(({ position }) => position === 'SS')!;
  const reserve = {
    ...base.lineup.find(({ position }) => position === 'CF')!,
    id: 'super-utility-reserve',
    trainedPositions: ['CF'] as const,
    quirks: [{ key: 'superUtility' as const, strength: 1 }],
    superUtilityActive: true,
  };
  const backup = { ...base.lineup.find(({ position }) => position === 'C')!, id: 'backup-catcher' };
  const active = { ...base, available: { bench: [reserve, backup], relief: [] } };
  const inputs = { ...context, workload: workload(shortstop.id, { consecutiveFieldStarts: 8 }) };
  expect(choosePregameLineup(active, inputs)?.change).toMatchObject({
    reason: 'rest',
    player: { id: reserve.id },
    position: 'SS',
  });
  expect(
    choosePregameLineup(
      {
        ...active,
        available: {
          ...active.available,
          bench: [{ ...reserve, superUtilityActive: undefined }, backup],
        },
      },
      inputs,
    ),
  ).toBeUndefined();
});

it('can use an activated super utility reserve as a backup catcher', () => {
  const base = team();
  const catcher = base.lineup.find(({ position }) => position === 'C')!;
  const reserve = {
    ...base.lineup.find(({ position }) => position === 'CF')!,
    id: 'super-utility-catcher',
    trainedPositions: ['CF'] as const,
    quirks: [{ key: 'superUtility' as const, strength: 1 }],
    superUtilityActive: true,
  };
  const active = { ...base, available: { bench: [reserve], relief: [] } };
  const inputs = { ...context, workload: workload(catcher.id, { consecutiveCatcherStarts: 4 }) };
  expect(choosePregameLineup(active, inputs)?.change).toMatchObject({
    reason: 'rest',
    player: { id: reserve.id },
    position: 'C',
  });
  expect(
    choosePregameLineup(
      {
        ...active,
        available: { ...active.available, bench: [{ ...reserve, superUtilityActive: undefined }] },
      },
      inputs,
    ),
  ).toBeUndefined();
});
