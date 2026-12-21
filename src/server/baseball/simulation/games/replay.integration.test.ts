import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { standardV1 } from '#data/simulation/profiles/standard-v1';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { matchesLiveCheckpoint } from '#server/baseball/league/history/game-checkpoints';
import { generateLeague } from '#server/world/seeding/league';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import { createPlayback } from './playback.ts';

describe('legacy live checkpoint replay', () => {
  it.each([
    [
      1,
      standardV1,
      '84691490bb7c8af2045c64f33b95e66e39259a1f6137efd1014d26ea54a7f5db',
      '487f2cb16b5270b830ac7970dd3d2dd6f3609ab70fc54da1aa38fb733f50a564',
    ],
    [
      2,
      standardV2,
      '523e3e0e622f27d6244d7ee616f43b3a68b01d252362e37c0bbbefca6558ed89',
      '77f4fe4a2e227eace0408409db7f413138822d0f08dc9778391ae464ce36abd8',
    ],
  ] as const)(
    'preserves engine %i events and snapshot at pitch 73',
    (engine, tuning, eventsHash, snapshotHash) => {
      const inputs = { fixture: exhibitionFixture, pitchers: exhibitionPitching, tuning, engine };
      const playback = createPlayback(inputs);
      const events = createHash('sha256');
      for (let index = 0; index < 73; index++) events.update(JSON.stringify(playback.advance()));
      const saved = JSON.stringify(playback.snapshot());
      expect(events.digest('hex')).toBe(eventsHash);
      expect(createHash('sha256').update(saved).digest('hex')).toBe(snapshotHash);

      const resumed = createPlayback(inputs);
      for (let index = 0; index < 73; index++) resumed.advance();
      expect(matchesLiveCheckpoint(resumed.snapshot(), saved)).toBe(true);
      expect(resumed.advance()).toEqual(playback.advance());
    },
  );
});

it('replays and resumes a fixed-order automatic out at its event boundary', () => {
  const league = generateLeague({ seed: 2026, preset: 'short' });
  const [away, home] = league.rosters;
  const input = leagueGameInputs({
    away: { roster: away, gameNumber: 1 },
    home: { roster: home, gameNumber: 1 },
    seed: 310,
    rules: { ...league.season.rules, designatedHitter: false, continuousBattingOrder: true },
    phase: 'regular',
    tuningProfile: 'standard-v16',
    engine: 9,
  });
  const fixture = {
    ...input.fixture,
    away: {
      ...input.fixture.away,
      assignments: {
        ...input.fixture.away.assignments!,
        battingOrder: [null, ...input.fixture.away.assignments!.battingOrder.slice(1)],
      },
    },
  };
  const frozen = { ...input, fixture, engine: 9 as const };
  const live = createPlayback(frozen);
  const automaticOut = live.advance();
  const checkpoint = JSON.stringify(live.snapshot());
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)));

  expect(automaticOut).toMatchObject({ type: 'automaticOut', batting: 'away', slot: 0 });
  expect(resumed.advance()).toEqual(automaticOut);
  expect(JSON.stringify(resumed.snapshot())).toBe(checkpoint);
  expect(resumed.advance()).toEqual(live.advance());
});

it('recovers a frozen game across an enabled triple play and later tag-up', async () => {
  const { standardV9 } = await import('#data/simulation/profiles/slice1/standard-v9');
  const tuning = {
    ...standardV9,
    advanced: { ...standardV9.advanced, triplePlay: 1 },
    v3: {
      ...standardV9.v3,
      additionalTagUps: { ...standardV9.v3.additionalTagUps, minimumDepth: 0.35, attempt: 1 },
    },
  };
  const inputs = {
    fixture: { ...exhibitionFixture, seed: 2 },
    pitchers: exhibitionPitching,
    tuning,
    engine: 7 as const,
  };
  const original = createPlayback(inputs);
  let count = 0;
  let sawTriple = false;
  let sawTag = false;
  while (original.snapshot().status !== 'final' && !(sawTriple && sawTag)) {
    const event = original.advance();
    count++;
    sawTriple ||= event?.play?.outcome === 'triplePlay';
    sawTag ||= Boolean(
      (event?.play?.outcome === 'flyout' || event?.play?.outcome === 'lineout') &&
      event.play.runners.some(
        ({ from, to }) => (from === 1 && to === 2) || (from === 2 && to === 3),
      ),
    );
  }
  expect(sawTriple && sawTag).toBe(true);
  const saved = JSON.stringify(original.snapshot());
  const replay = createPlayback(inputs);
  for (let i = 0; i < count; i++) replay.advance();
  expect(matchesLiveCheckpoint(replay.snapshot(), saved)).toBe(true);
  if (original.snapshot().status !== 'final') expect(replay.advance()).toEqual(original.advance());
});

it('recovers engine 8 snapshots at pre-pitch and pitch incident boundaries', async () => {
  const { standardV10 } = await import('#data/simulation/profiles/slice1/standard-v10');
  const inputs = {
    fixture: { ...exhibitionFixture, rules: { ...exhibitionFixture.rules, disengagementLimit: 2 } },
    pitchers: exhibitionPitching,
    engine: 8 as const,
    tuning: {
      ...standardV10,
      v3: {
        ...standardV10.v3,
        incidents: { ...standardV10.v3.incidents, pickoffAttempt: 0.2, wildPitch: 0.1 },
      },
    },
  };
  const original = createPlayback(inputs);
  const seen = new Set<string>();
  for (
    let cursor = 1;
    cursor < 5000 && seen.size < 2 && original.snapshot().status !== 'final';
    cursor++
  ) {
    const event = original.advance();
    const kind = event?.incident ? (event.pitch ? 'pitch' : 'pre') : '';
    if (!kind || seen.has(kind)) continue;
    const replay = createPlayback(inputs);
    for (let i = 0; i < cursor; i++) replay.advance();
    expect(matchesLiveCheckpoint(replay.snapshot(), JSON.stringify(original.snapshot()))).toBe(
      true,
    );
    expect(replay.advance()).toEqual(original.advance());
    seen.add(kind);
    cursor++;
  }
  expect(seen).toEqual(new Set(['pitch', 'pre']));
});

it('replays a stolen base on a loose pitch without duplicate credits', async () => {
  const { standardV10 } = await import('#data/simulation/profiles/slice1/standard-v10');
  const inputs = {
    fixture: { ...exhibitionFixture, seed: 2009 },
    pitchers: exhibitionPitching,
    engine: 8 as const,
    tuning: {
      ...standardV10,
      v3: {
        ...standardV10.v3,
        stealSecond: { ...standardV10.v3.stealSecond, attempt: 1 },
        stealThird: { ...standardV10.v3.stealThird, attempt: 1 },
        incidents: {
          ...standardV10.v3.incidents,
          pickoffAttempt: 0,
          balk: 0,
          wildPitch: 1,
          passedBall: 0,
          maxProbability: 1,
          looseAdvance: 0,
          looseExtraBase: 0,
          looseThrownOut: 0,
          uncaughtThirdSafe: 0,
        },
      },
    },
  };
  const live = createPlayback(inputs);
  for (let cursor = 1; cursor < 3000 && live.snapshot().status !== 'final'; cursor++) {
    const event = live.advance();
    if (!event?.runnerPlay || !event.incident) continue;
    const replay = createPlayback(inputs);
    for (let index = 0; index < cursor; index++) replay.advance();
    expect(replay.snapshot()).toEqual(live.snapshot());
    expect(replay.advance()).toEqual(live.advance());
    return;
  }
  throw new Error('Expected a simultaneous steal and loose pitch.');
});
