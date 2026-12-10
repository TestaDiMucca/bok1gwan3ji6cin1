import { managerPersonalityTuning as policy } from '#data/simulation/managers/personalities';
import { expect, it } from 'vitest';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { standardLineupPolicy } from '#data/simulation/lineup-policy';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ManagerQuirk, ManagerQuirkKey } from '#models/league/manager';
import { choosePregameLineup } from '#simulation/decisions/managers/pregame-lineup';
import { hookReason, worthBenchMove } from '#simulation/decisions/managers/manager';
import { chooseSteal } from '#simulation/decisions/stealing';
import { openingState } from '#simulation/rules/game-flow';
import {
  managerBattingResearchAdjustment,
  managerPitchingResearchAdjustment,
  managerLineupPolicy,
  managerPepTalk,
  managerStaffTuning,
} from './policy.ts';
import { emergencyPitcher } from '#simulation/decisions/managers/emergency-pitcher';
import { battingValue } from '#simulation/decisions/managers/manager';

const quirks = (key: ManagerQuirkKey): readonly ManagerQuirk[] => [{ key, strength: 1 }];

it('hooks a tired pitcher earlier with Short leash while retaining the three-batter minimum', () => {
  const pitcher = exhibitionFixture.home.startingPitcher;
  const outing = { pitches: 80, batters: 18, endedHalf: false, misses: [] };
  const normal = standardV7.staff;
  const short = managerStaffTuning(normal, quirks('shortLeash'), policy);
  expect(hookReason(pitcher, outing, false, 3, normal)).toBeUndefined();
  expect(hookReason(pitcher, outing, false, 3, short)).toBe('workload');
  expect(hookReason(pitcher, { ...outing, batters: 2 }, false, 3, short)).toBeUndefined();
  expect(hookReason(pitcher, outing, false, 0, short)).toBeUndefined();
});

it('raises discretionary thresholds for Passive and preserves the unmodified staff', () => {
  const normal = standardV7.staff;
  const passive = managerStaffTuning(normal, quirks('passive'), policy);
  expect(worthBenchMove(0.3, normal.manager.pinchHitThreshold, 4, normal.manager)).toBe(true);
  expect(worthBenchMove(0.3, passive.manager.pinchHitThreshold, 4, passive.manager)).toBe(false);
  expect(managerStaffTuning(normal, undefined)).toBe(normal);
  expect(
    managerLineupPolicy(standardLineupPolicy, quirks('passive'), policy).orderThreshold,
  ).toBeGreaterThan(standardLineupPolicy.orderThreshold);
});

it('contrasts Careful and Risky on the same steal opportunity without changing the safe probability', () => {
  const offense = {
    ...exhibitionFixture.away,
    lineup: exhibitionFixture.away.lineup.map((player) => ({ ...player, traits: {} })),
  };
  const defense = {
    ...exhibitionFixture.home,
    lineup: exhibitionFixture.home.lineup.map((player) => ({ ...player, fieldingProfile: {} })),
    startingPitcher: { ...exhibitionFixture.home.startingPitcher, pitchingProfile: {} },
  };
  const state = {
    ...openingState,
    bases: [offense.lineup[0].id, null, null] as [string, null, null],
  };
  const tuning = standardV7.v3!;
  const chance = tuning.stealSecond.attempt;
  expect(
    chooseSteal(
      state,
      { ...offense, managerQuirks: quirks('careful'), managerPersonalityPolicy: policy },
      defense,
      tuning,
      () => chance,
    ),
  ).toBeUndefined();
  const risky = chooseSteal(
    state,
    { ...offense, managerQuirks: quirks('risky'), managerPersonalityPolicy: policy },
    defense,
    tuning,
    () => chance,
  );
  expect(risky).toMatchObject({
    runnerId: offense.lineup[0].id,
    baseline: tuning.stealSecond.safe,
    ratingDelta: 0,
  });
});

it('leaves Well-researched neutral when history is absent or below the opportunity threshold', () => {
  const team = exhibitionFixture.away;
  const context = {
    opposingHand: 'right',
    phase: 'regular',
    policy: standardLineupPolicy,
  } as const;
  const researched = {
    ...team,
    managerQuirks: quirks('wellResearched'),
    managerPersonalityPolicy: policy,
  };
  expect(choosePregameLineup(researched, context)).toEqual(choosePregameLineup(team, context));
  const workload = {
    recent: new Map(),
    seasonBatting: new Map(
      team.lineup.map(({ id }) => [id, { plateAppearances: 5, onBase: 0.9, slugging: 2 }]),
    ),
  };
  expect(choosePregameLineup(researched, { ...context, workload })).toEqual(
    choosePregameLineup(team, { ...context, workload }),
  );
});

it('permits one deterministic pep talk only with poor form and a clear cooldown, with varied bounded responses', () => {
  const players = Array.from({ length: 40 }, (_, index) => ({
    id: `player-${index}`,
    traits: { composure: index % 2 ? 1 : -1 },
  }));
  const base = {
    policy,
    quirks: quirks('noFilter'),
    poorForm: true,
    cooldownEligible: true,
    players,
  };
  const seed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => managerPepTalk({ ...base, seed }).length > 0,
  )!;
  const effects = managerPepTalk({ ...base, seed });
  expect(effects).toEqual(managerPepTalk({ ...base, seed }));
  expect(effects).toHaveLength(players.length);
  expect(effects.some(({ magnitude }) => magnitude < 0)).toBe(true);
  expect(effects.some(({ magnitude }) => magnitude > 0)).toBe(true);
  expect(effects.every(({ magnitude }) => Math.abs(magnitude) <= 0.035)).toBe(true);
  expect(effects.reduce((total, effect) => total + Math.abs(effect.magnitude), 0)).toBeCloseTo(
    policy.pepTalkBudget,
  );
  expect(managerPepTalk({ ...base, seed, poorForm: false })).toEqual([]);
  expect(managerPepTalk({ ...base, seed, cooldownEligible: false })).toEqual([]);
});

it('uses qualified research for live pinch-hit valuation and bounds extreme production', () => {
  const player = exhibitionFixture.away.lineup[0];
  const team = {
    ...exhibitionFixture.away,
    managerQuirks: quirks('wellResearched'),
    managerPersonalityPolicy: policy,
  };
  const research = (plateAppearances: number) => ({
    ...team,
    managerResearch: { [player.id]: { plateAppearances, onBase: 0.9, slugging: 2 } },
  });
  expect(managerBattingResearchAdjustment(player, team)).toBe(0);
  expect(managerBattingResearchAdjustment(player, research(policy.minimumResearchPA - 1))).toBe(0);
  expect(managerBattingResearchAdjustment(player, research(500))).toBe(0.1);
});

it('values a two-way pitcher batting and preserves a trained fielder pitching repertoire', () => {
  const base = exhibitionFixture.away.lineup[0];
  const batter = {
    ...base,
    position: 'P',
    battingProfile: { contact: 0.6, power: 0.4 },
    twoWay: {
      role: 'batter',
      position: 'DH',
      bats: 'right',
      battingProfile: { contact: 0.6, power: 0.4 },
      penaltyScale: 0,
    },
  } as const;
  expect(battingValue(batter)).toBeGreaterThan(0);
  expect(battingValue({ ...batter, twoWay: { ...batter.twoWay, penaltyScale: 1 } })).toBeCloseTo(
    -0.9,
  );
  const pitching = {
    ...base,
    twoWay: {
      role: 'pitcher',
      repertoire: [{ kind: 'fastball', velocity: 95 }],
      pitchingProfile: { command: 0.7 },
    },
  } as const;
  expect(emergencyPitcher(pitching)).toMatchObject({
    repertoire: pitching.twoWay.repertoire,
    pitchingProfile: { command: 0.7 },
    trainedPitcher: false,
  });
  expect(pitching.twoWay.pitchingProfile).toEqual({ command: 0.7 });
});

it('uses qualified pitcher history in bullpen choice and falls back for thin or missing evidence', () => {
  const arm = {
    ...exhibitionFixture.home.startingPitcher,
    repertoire: [{ kind: 'fastball', velocity: 92 }] as const,
    workloadRole: 'short' as const,
  };
  const team = {
    ...exhibitionFixture.home,
    managerQuirks: quirks('wellResearched'),
    managerPersonalityPolicy: policy,
  };
  const research = (opportunities: number) => ({
    ...team,
    managerPitchingResearch: { [arm.id]: { opportunities, production: 0.95, expected: 0.68 } },
  });
  expect(managerPitchingResearchAdjustment(arm, team)).toBe(0);
  expect(managerPitchingResearchAdjustment(arm, research(39))).toBe(0);
  expect(managerPitchingResearchAdjustment(arm, research(200))).toBeGreaterThan(0);
  expect(managerPitchingResearchAdjustment(arm, research(200))).toBeLessThanOrEqual(0.1);
  expect(managerPitchingResearchAdjustment(arm, { ...research(200), managerQuirks: [] })).toBe(0);
});

it.each([NaN, Infinity, -Infinity])(
  'rejects nonfinite research opportunities (%s) before manager scoring',
  (count) => {
    const batter = exhibitionFixture.away.lineup[0];
    const pitcher = {
      ...exhibitionFixture.home.startingPitcher,
      repertoire: [{ kind: 'fastball', velocity: 92 }] as const,
      workloadRole: 'short' as const,
    };
    const team = {
      ...exhibitionFixture.home,
      managerQuirks: quirks('wellResearched'),
      managerPersonalityPolicy: policy,
      managerResearch: { [batter.id]: { plateAppearances: count, onBase: 0.4, slugging: 0.5 } },
      managerPitchingResearch: {
        [pitcher.id]: { opportunities: count, production: 0.8, expected: 0.68 },
      },
    };
    expect(managerBattingResearchAdjustment(batter, team)).toBe(0);
    expect(managerPitchingResearchAdjustment(pitcher, team)).toBe(0);
  },
);
