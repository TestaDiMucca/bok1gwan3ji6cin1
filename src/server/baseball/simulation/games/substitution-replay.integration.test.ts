import { expect, it } from 'vitest';
import { generateLeague } from '#server/world/seeding/league';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import type { GameEvent } from '#models/game-result';
import { createPlayback, type FrozenGame } from './playback.ts';

it.each([
  [5, true, 'standard-v5'],
  [5, false, 'standard-v5'],
  [7, true, 'standard-v5'],
  [7, false, 'standard-v5'],
  [7, true, 'standard-v7'],
  [7, false, 'standard-v7'],
] as const)(
  'rebuilds pitching-change checkpoints with engine %s (DH %s and %s)',
  (engine, designatedHitter, tuningProfile) => {
    const league = generateLeague({ seed: 2025, preset: 'short' });
    const [away, home] = league.rosters;
    const input = leagueGameInputs({
      away: { roster: away, gameNumber: 1 },
      home: { roster: home, gameNumber: 1 },
      seed: 214,
      rules: { ...league.season.rules, designatedHitter },
      phase: 'regular',
      tuningProfile,
      engine,
    });
    const club = input.fixture.home;
    const frozen: FrozenGame = {
      ...input,
      engine,
      fixture: {
        ...input.fixture,
        home: {
          ...club,
          available: {
            bench: club.available!.bench,
            relief: club.available!.relief.map((pitcher) => ({
              ...pitcher,
              repertoire: [{ kind: 'curveball', velocity: 75 }],
            })),
          },
        },
      },
    };
    const uninterrupted = createPlayback(frozen);
    const frames: { event: GameEvent; checkpoint: string }[] = [];
    while (uninterrupted.snapshot().status === 'playing') {
      const event = uninterrupted.advance();
      if (!event) throw new Error('The fixture should finish with an ordinary pitch.');
      frames.push({ event, checkpoint: JSON.stringify(uninterrupted.snapshot()) });
    }
    const change = frames.findIndex(({ event }) =>
      event.substitutions?.some(({ position, team }) => position === 'P' && team === 'home'),
    );
    expect(change).toBeGreaterThan(0);
    const incoming = frames[change].event.substitutions!.find(
      ({ position, team }) => position === 'P' && team === 'home',
    )!;
    expect(incoming.slot).toBe(designatedHitter ? undefined : 8);
    expect(frames[change].event).toMatchObject({
      pitcherId: incoming.incomingId,
      pitch: { kind: 'curveball' },
    });

    for (const cursor of [change, change + 1]) {
      const restored = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
      for (let index = 0; index < cursor; index++) restored.advance();
      expect(JSON.stringify(restored.snapshot())).toBe(frames[cursor - 1].checkpoint);
      for (let index = cursor; index < frames.length; index++)
        expect(restored.advance()).toEqual(frames[index].event);
      expect(JSON.stringify(restored.snapshot())).toBe(frames.at(-1)?.checkpoint);
    }
    const final = uninterrupted.snapshot();
    if (final.status !== 'final') throw new Error('Expected a final game.');
    const lines = final.result.home.pitchingAppearances!;
    expect(lines[0]).toMatchObject({ playerId: club.startingPitcher.id, started: true });
    expect(lines[1]).toMatchObject({
      playerId: incoming.incomingId,
      started: false,
      pitches: expect.any(Number),
    });
    expect(lines.reduce((outs, line) => outs + line.outs, 0)).toBe(final.result.home.pitching.outs);
    expect(lines.reduce((runs, line) => runs + line.runs, 0)).toBe(final.result.home.pitching.runs);
  },
);

it('replays both legs of a double switch as one event from a frozen non-DH game', () => {
  const league = generateLeague({ seed: 2025, preset: 'short' });
  const [away, home] = league.rosters;
  const input = leagueGameInputs({
    away: { roster: away, gameNumber: 1 },
    home: { roster: home, gameNumber: 1 },
    seed: 275,
    rules: { ...league.season.rules, designatedHitter: false },
    phase: 'regular',
    tuningProfile: 'standard-v8',
    engine: 7,
  });
  const frozen: FrozenGame = { ...input, engine: 7 };
  const playback = createPlayback(frozen);
  let cursor = 0;
  while (playback.snapshot().status === 'playing') {
    const before = playback.snapshot();
    const event = playback.advance();
    const legs = event?.substitutions?.filter(({ reason }) => reason === 'doubleSwitch') ?? [];
    if (legs.length) {
      expect(legs).toHaveLength(2);
      expect(legs.map(({ position }) => position)).toEqual(['P', '3B']);
      const restored = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
      for (let pitch = 0; pitch < cursor; pitch++) restored.advance();
      expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(before));
      expect(restored.advance()).toEqual(event);
      expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(playback.snapshot()));
      return;
    }
    cursor++;
  }
  throw new Error('Expected a double switch in the saved fixture.');
});
