import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionTeam } from '#models/exhibition';
import { standardV12 } from '#data/simulation/profiles/slice1/standard-v12';
import { standardRangeFielding } from '#data/simulation/range-fielding';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { openingState } from '#simulation/rules/game-flow';
import { pitchContext } from '#simulation/differentiation/pitch-context';
import { resolveRangeFielding } from '#simulation/decisions/defense/range-fielding';
import { resolveForceRace } from '#simulation/decisions/defense/force-race';
import { simulateGame } from '#simulation/game';
import {
  catcherPitchMix,
  catcherPitchTargets,
  prepareCatcherDefense,
  catcherPreparation,
  type CatcherGuidanceTuning,
} from './guidance.ts';

const guidance: CatcherGuidanceTuning = {
  version: 1,
  mixAdjustment: 0.06,
  zoneAdjustment: 0.005,
  preparationMs: 20,
};
const pitching = standardV12.pitching;
const repertoire = [
  { kind: 'fastball', velocity: 94 },
  { kind: 'slider', velocity: 86, usage: 0.3 },
] as const;
const batter = { ...exhibitionFixture.away.lineup[0], battingProfile: { power: 1, contact: -1 } };
function defense(reads?: number): ExhibitionTeam {
  return {
    ...exhibitionFixture.home,
    lineup: exhibitionFixture.home.lineup.map((player) => ({
      ...player,
      traits: { speed: 0, reads: player.position === 'C' ? reads : 0 },
    })),
  };
}

it('keeps omitted guidance and neutral or missing reads on their original calling paths', () => {
  const high = defense(1);
  expect(catcherPitchMix(repertoire, pitching, high, batter)).toBe(repertoire);
  expect(catcherPitchTargets(pitching, high, batter)).toBe(pitching);
  expect(prepareCatcherDefense(high)).toBe(high);
  for (const reads of [0, undefined]) {
    const team = defense(reads);
    expect(catcherPitchMix(repertoire, pitching, team, batter, guidance)).toBe(repertoire);
    expect(catcherPitchTargets(pitching, team, batter, guidance)).toBe(pitching);
    expect(catcherPreparation(prepareCatcherDefense(team, guidance), 'SS')).toBe(0);
  }
  const missing = { ...high, lineup: high.lineup.filter((player) => player.position !== 'C') };
  expect(catcherPitchTargets(pitching, missing, batter, guidance)).toBe(pitching);
  expect(catcherPreparation(prepareCatcherDefense(missing, guidance), 'SS')).toBe(0);
});

it('uses a small centered calling adjustment without inventing pitches or altering execution skills', () => {
  const high = catcherPitchMix(repertoire, pitching, defense(1), batter, guidance);
  const low = catcherPitchMix(repertoire, pitching, defense(-1), batter, guidance);
  expect(high.map((pitch) => pitch.kind)).toEqual(repertoire.map((pitch) => pitch.kind));
  expect(high.map((pitch) => pitch.velocity)).toEqual(repertoire.map((pitch) => pitch.velocity));
  expect(high[0].usage).toBeCloseTo(pitching.mix.fastball * 0.94);
  expect(low[0].usage).toBeCloseTo(pitching.mix.fastball * 1.06);
  expect(high[1].usage).toBeCloseTo(0.3 * 1.06);
  expect(catcherPitchTargets(pitching, defense(1), batter, guidance).zoneRate).toBeCloseTo(
    pitching.zoneRate - 0.005,
  );
  expect(catcherPitchTargets(pitching, defense(-1), batter, guidance).zoneRate).toBeCloseTo(
    pitching.zoneRate + 0.005,
  );
  expect(defense(1).startingPitcher).toEqual(exhibitionFixture.home.startingPitcher);
});

it('uses the active defensive catcher after a substitution without helping their own reaction twice', () => {
  const old = defense(1);
  const replacement = {
    ...old,
    lineup: old.lineup.map((player) =>
      player.position === 'C' ? { ...player, id: 'backup-catcher', traits: { reads: -1 } } : player,
    ),
  };
  const context = (team: typeof old) =>
    pitchContext(
      { ...exhibitionFixture, home: team },
      team,
      openingState,
      undefined,
      undefined,
      undefined,
      guidance,
    );
  expect(catcherPreparation(context(old).defense, 'SS')).toBe(20);
  expect(catcherPreparation(context(replacement).defense, 'SS')).toBe(-20);
  expect(catcherPreparation(context(old).defense, 'C')).toBe(0);
  expect(context(old).pitcher.pitchingProfile).toEqual(
    context(replacement).pitcher.pitchingProfile,
  );
});

it('records bounded preparation in fielding timing while retaining each fielder speed and own reads', () => {
  const contact = {
    ...standardV2.contact,
    profiles: {
      ...standardV2.contact.profiles,
      groundout: { angle: [-9, -9] as const, distance: [0.24, 0.24] as const },
    },
  };
  const run = (reads: number) =>
    resolveRangeFielding(
      'groundout',
      { defense: prepareCatcherDefense(defense(reads), guidance), batter, firstOccupied: false },
      contact,
      standardRangeFielding,
      () => 0.5,
      () => 0.5,
    )!;
  const low = run(-1),
    high = run(1);
  expect(high.contact.fielding!.reactionMs).toBe(low.contact.fielding!.reactionMs - 40);
  expect(high.contact.fielding!.arrivalMs).toBeLessThan(low.contact.fielding!.arrivalMs);
  expect(defense(1).lineup.find((player) => player.position === 'SS')?.traits).toEqual({
    speed: 0,
    reads: 0,
  });
});

it('keeps force-race actual and clean reconstruction preparation consistent', () => {
  const input = {
    outcome: 'groundout' as const,
    contact: { x: 0, y: 0.35, kind: 'groundBall' as const, launchAngle: 0, fielder: 'SS' as const },
    context: { batterId: batter.id, bases: ['runner', null, null] as const, outs: 0 },
    offense: exhibitionFixture.away,
    defense: prepareCatcherDefense(defense(1), guidance),
    batter,
  };
  const tuning = {
    reactionMs: 100,
    fieldingSpeed: 1,
    speedEffect: 0.1,
    pickupMs: 100,
    throwSpeed: 1,
    armEffect: 0.1,
    relayExchangeMs: 100,
    runnerMs: 4000,
    raceSpreadMs: 200,
  };
  const actual = resolveForceRace(
    input,
    tuning,
    () => 0,
    () => 0,
  )!;
  const clean = resolveForceRace(
    { ...input, context: { ...input.context, outs: 1 } },
    tuning,
    () => 0,
    () => 0,
  )!;
  expect(actual.fielding.reactionMs).toBe(80);
  expect(clean.fielding).toEqual(actual.fielding);
  expect(clean.secondMs).toBe(actual.secondMs);
});

it('replays a neutral-catcher game exactly as the omitted legacy guidance path', () => {
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, regulationInnings: 1 },
    away: {
      ...exhibitionFixture.away,
      lineup: exhibitionFixture.away.lineup.map((player) =>
        player.position === 'C' ? { ...player, traits: { ...player.traits, reads: 0 } } : player,
      ),
    },
    home: defense(0),
  };
  const pitchers = {
    away: [{ kind: 'fastball' as const, velocity: 90 }],
    home: [{ kind: 'fastball' as const, velocity: 90 }],
  } as const;
  const legacy = simulateGame(fixture, pitchers, standardV12, 9);
  expect(simulateGame(fixture, pitchers, { ...standardV12, catcher: guidance }, 9)).toEqual(legacy);
});
