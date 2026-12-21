import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { differentiationPolicy } from '#data/differentiation/policy';
import { standardV9 } from '#data/simulation/profiles/slice1/standard-v9';
import { openingState } from '#simulation/rules/game-flow';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { pitchContext } from './pitch-context.ts';
import { momentumBatter, momentumPitcher } from './momentum.ts';

const tuning = { hitContact: 0.02, shutoutCommand: 0.02 };
const momentum = { gameId: 'previous', battingHit: true, pitchingShutout: true };
const quirks = [{ key: 'momentum' as const, strength: 0.5 }];

it('applies independent, bounded effects without changing the saved player', () => {
  const batter = {
    ...exhibitionFixture.away.lineup[0],
    quirks,
    momentum,
    battingProfile: { contact: 0.995 },
  };
  const pitcher = {
    ...exhibitionFixture.home.startingPitcher,
    quirks,
    momentum,
    pitchingProfile: { command: 0.3 },
  };
  expect(momentumBatter(batter, tuning).battingProfile?.contact).toBe(1);
  expect(momentumPitcher(pitcher, tuning).pitchingProfile?.command).toBeCloseTo(0.31);
  expect(batter.battingProfile.contact).toBe(0.995);
  expect(momentumBatter({ ...batter, momentum: { gameId: 'x' } }, tuning)).toEqual({
    ...batter,
    momentum: { gameId: 'x' },
  });
  expect(
    momentumPitcher({ ...pitcher, momentum: { gameId: 'x', pitchingShutout: false } }, tuning),
  ).toEqual({ ...pitcher, momentum: { gameId: 'x', pitchingShutout: false } });
  expect(momentumBatter(batter)).toBe(batter);
  expect(momentumBatter({ ...batter, quirks: [] }, tuning).battingProfile).toEqual(
    batter.battingProfile,
  );
  expect(momentumBatter(batter, { ...tuning, hitContact: Number.NaN })).toBe(batter);
});

it('applies the frozen option only when quirks are enabled in pitch context', () => {
  const batter = { ...exhibitionFixture.away.lineup[0], quirks, momentum };
  const pitcher = { ...exhibitionFixture.home.startingPitcher, quirks, momentum };
  const fixture = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
    differentiationPolicy,
    away: {
      ...exhibitionFixture.away,
      lineup: [batter, ...exhibitionFixture.away.lineup.slice(1)],
    },
    home: { ...exhibitionFixture.home, startingPitcher: pitcher },
  };
  const extended = { ...standardV9.v3.extendedQuirks, momentum: tuning };
  const base = pitchContext(fixture, fixture.home, openingState, standardV9.v3.extendedQuirks);
  const active = pitchContext(fixture, fixture.home, openingState, extended);
  expect(active.batter.battingProfile?.contact).toBeCloseTo(
    (base.batter.battingProfile?.contact ?? 0) + 0.01,
  );
  expect(active.pitcher.pitchingProfile?.command).toBeCloseTo(
    (base.pitcher.pitchingProfile?.command ?? 0) + 0.01,
  );
  const off = { ...fixture, differentiation: { quirks: false, modifiers: false } };
  expect(pitchContext(off, off.home, openingState, extended).batter.battingProfile).toEqual(
    pitchContext(off, off.home, openingState, standardV9.v3.extendedQuirks).batter.battingProfile,
  );
});

it('replays a frozen game with momentum without consulting later history', () => {
  const batter = { ...exhibitionFixture.away.lineup[0], quirks, momentum };
  const frozen: FrozenGame = {
    fixture: {
      ...exhibitionFixture,
      differentiation: { quirks: true, modifiers: false },
      differentiationPolicy,
      away: {
        ...exhibitionFixture.away,
        lineup: [batter, ...exhibitionFixture.away.lineup.slice(1)],
      },
    },
    pitchers: exhibitionPitching,
    tuning: {
      ...standardV9,
      v3: {
        ...standardV9.v3,
        extendedQuirks: { ...standardV9.v3.extendedQuirks, momentum: tuning },
      },
    },
    engine: 7,
  };
  const saved = JSON.stringify(frozen);
  const first = createPlayback(frozen);
  const restored = createPlayback(JSON.parse(saved) as FrozenGame);
  for (let cursor = 0; cursor < 50; cursor++) expect(restored.advance()).toEqual(first.advance());
  expect(restored.snapshot()).toEqual(first.snapshot());
});
