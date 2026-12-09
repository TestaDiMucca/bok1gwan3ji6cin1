import { expect, it } from 'vitest';
import { standardV9 } from '#data/simulation/profiles/slice1/standard-v9';
import { differentiationPolicy } from '#data/differentiation/policy';
import { exhibitionFixture } from '#fixtures/exhibition';
import { openingState } from '#simulation/rules/game-flow';
import { modifierEffect } from '#simulation/differentiation/runtime';
import {
  coachModifier,
  extendedBatter,
  extendedVelocity,
  heroPitcher,
  partyInjury,
} from './extended-quirks.ts';
import { pitchContext } from '#simulation/differentiation/pitch-context';

const tuning = standardV9.v3.extendedQuirks;
const original = exhibitionFixture.away.lineup[0];
const quirk = (
  key:
    | 'videoRoomHermit'
    | 'postseasonHero'
    | 'flamethrower'
    | 'finesse'
    | 'lockerRoomCoach'
    | 'lifeOfParty',
) => ({ ...original, quirks: [{ key, strength: 1 }] });

it('raises flame velocity with a cap and slows finesse without changing inputs', () => {
  const pitches = [{ kind: 'fastball' as const, velocity: 103 }] as const;
  expect(extendedVelocity(pitches, quirk('flamethrower'), tuning)[0].velocity).toBe(104);
  expect(extendedVelocity(pitches, quirk('finesse'), tuning)[0].velocity).toBe(99);
  expect(pitches[0].velocity).toBe(103);
});

it('changes hermit performance by the starter matchup and hero only in postseason', () => {
  const player = quirk('videoRoomHermit');
  expect(extendedBatter(player, true, false, tuning).battingProfile!.contact!).toBeGreaterThan(
    extendedBatter(player, false, false, tuning).battingProfile!.contact!,
  );
  const hero = quirk('postseasonHero');
  const regular = extendedBatter(hero, true, false, tuning).battingProfile!.contact!;
  const playoffs = extendedBatter(hero, true, true, tuning).battingProfile!.contact!;
  const baseline = hero.battingProfile?.contact ?? 0;
  expect(playoffs - baseline).toBeCloseTo((regular - baseline) * 3);
  const pitcher = { ...exhibitionFixture.home.startingPitcher, quirks: hero.quirks };
  expect(heroPitcher(pitcher, true, tuning).pitchingProfile!.whiff!).toBeGreaterThan(
    heroPitcher(pitcher, false, tuning).pitchingProfile?.whiff ?? 0,
  );
});

it('defines coaching as a seeded, brief teammate effect and applies awareness to reads', () => {
  const coach = quirk('lockerRoomCoach');
  const team = {
    ...exhibitionFixture.away,
    lineup: [coach, ...exhibitionFixture.away.lineup.slice(1)],
  };
  const target = team.lineup[1];
  const forced = { ...tuning, coachChance: 1 };
  const effect = coachModifier(target, team, 22, forced)!;
  expect(effect.remainingInnings).toBeGreaterThanOrEqual(3);
  expect(effect.remainingInnings).toBeLessThanOrEqual(6);
  expect(effect).toEqual(coachModifier(target, team, 22, forced));
  expect(coachModifier(coach, team, 22, forced)).toBeUndefined();
  const active = modifierEffect(
    { ...target, modifiers: [{ kind: 'awareness', magnitude: 0.1, remainingInnings: 3 }] },
    team,
    1,
    differentiationPolicy,
  );
  expect(active.awareness).toBe(0.1);
});

it('only risks post-win party injuries and preserves old pitch context when disabled', () => {
  const player = quirk('lifeOfParty');
  const forced = { ...tuning, partyInjuryChance: 1 };
  expect(partyInjury(2, player, true, false, forced, [1, 4])).toBeGreaterThanOrEqual(1);
  expect(partyInjury(2, player, false, false, forced, [1, 4])).toBeUndefined();
  expect(partyInjury(2, player, true, true, forced, [1, 4])).toBeUndefined();
  const fixture = {
    ...exhibitionFixture,
    differentiationPolicy,
    differentiation: { modifiers: true, quirks: false },
    away: {
      ...exhibitionFixture.away,
      lineup: [quirk('videoRoomHermit'), ...exhibitionFixture.away.lineup.slice(1)],
    },
  };
  expect(
    pitchContext(fixture, fixture.home, openingState, tuning, fixture).batter.battingProfile,
  ).toEqual(pitchContext(fixture, fixture.home, openingState).batter.battingProfile);
});
