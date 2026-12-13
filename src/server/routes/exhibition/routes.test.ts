import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exhibitionCoverageTuning } from '#data/simulation/exhibition-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { exhibitionPitching, exhibitionV3Fixture } from '#fixtures/exhibition';
import type { ExhibitionUpdate } from '#models/exhibition';
import { buildApp } from '#server/app';
import { simulateGame } from '#simulation/game';

describe('the test exhibition', () => {
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    app = buildApp({ exhibitionPitchMs: 20 });
  });

  afterEach(async () => {
    await app.close();
    vi.useRealTimers();
  });

  it('serves a health check without starting the exhibition', async () => {
    const health = await app.inject('/api/health');
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const startViaGet = await app.inject('/api/exhibition/start');
    expect(startViaGet.statusCode).toBe(404);
    const first = await app.inject('/api/exhibition');
    const second = await app.inject('/api/exhibition');
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    const initial = first.json<ExhibitionUpdate>();
    const fixture = initial.snapshot;
    expect(fixture.status).toBe('waiting');
    expect(fixture.away.lineup).toHaveLength(9);
    expect(fixture.home.lineup).toHaveLength(9);
    expect(second.json()).toEqual(initial);
    expect(initial.cursor).toBe(0);
  });

  it('starts one runner and sends only events after the requested cursor', async () => {
    const start = () => app.inject({ method: 'POST', url: '/api/exhibition/start' });
    const [first, second] = await Promise.all([start(), start()]);
    const initial = first.json<ExhibitionUpdate>();
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(initial).toMatchObject({ cursor: 0, events: [], snapshot: { status: 'playing' } });
    expect(initial.snapshot).toMatchObject({
      lineScore: { away: { runs: 0, hits: 0, errors: 0 }, home: { runs: 0, hits: 0, errors: 0 } },
      lastBallInPlay: null,
    });
    expect(second.json()).toEqual(initial);
    expect((await start()).json()).toEqual(initial);

    await vi.advanceTimersByTimeAsync(20);
    const firstPitch = (await app.inject('/api/exhibition?after=0')).json<ExhibitionUpdate>();
    expect(firstPitch.cursor).toBe(1);
    expect(firstPitch.events.map(({ sequence }) => sequence)).toEqual([1]);
    expect(firstPitch.snapshot).toMatchObject({
      status: 'playing',
      atBat: { pitches: [firstPitch.events[0].pitch] },
    });
    expect((await app.inject('/api/exhibition?after=1')).json<ExhibitionUpdate>().events).toEqual(
      [],
    );

    await vi.advanceTimersByTimeAsync(100);
    const rejoined = (await app.inject('/api/exhibition')).json<ExhibitionUpdate>();
    const catchUp = (await app.inject('/api/exhibition?after=1')).json<ExhibitionUpdate>();
    expect(rejoined.cursor).toBeGreaterThan(1);
    expect(rejoined.events).toEqual([]);
    expect(rejoined.snapshot).toEqual(catchUp.snapshot);
    expect(catchUp.events.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: rejoined.cursor - 1 }, (_, index) => index + 2),
    );
    expect((await app.inject('/api/exhibition?after=-1')).statusCode).toBe(400);
  });

  it('finishes without any viewers and matches the unpaced result', async () => {
    await app.inject({ method: 'POST', url: '/api/exhibition/start' });
    expect((await app.inject({ method: 'POST', url: '/api/exhibition/reset' })).statusCode).toBe(
      409,
    );
    for (let attempt = 0; attempt < 10_000; attempt++) {
      const current = (await app.inject('/api/exhibition')).json<ExhibitionUpdate>();
      if (current.snapshot.status === 'final') break;
      await vi.advanceTimersToNextTimerAsync();
    }
    const final = (await app.inject('/api/exhibition?after=0')).json<ExhibitionUpdate>();
    const expected = simulateGame(
      exhibitionV3Fixture,
      exhibitionPitching,
      exhibitionCoverageTuning,
      currentSeasonEngine.engine,
    );
    expect(final.snapshot).toMatchObject({ status: 'final', result: expected });
    expect(final.snapshot).toMatchObject({
      lastBallInPlay: final.events.findLast(({ contact }) => contact !== undefined),
    });
    expect(expected.away.details?.scoringVersion).toBe(currentSeasonEngine.scorerVersion);
    expect(final.events.flatMap(({ play }) => (play ? [play] : []))).toEqual(expected.plays);
    expect(final.events.flatMap(({ runnerPlay }) => (runnerPlay ? [runnerPlay] : []))).toEqual(
      expected.runnerPlays,
    );
    expect(
      final.events.every(
        ({ contact, pitch }) => Boolean(contact) === (pitch?.outcome === 'inPlay'),
      ),
    ).toBe(true);
    expect(final.events.some(({ contact }) => contact !== undefined)).toBe(true);
    expect(final.events.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: final.cursor }, (_, index) => index + 1),
    );
    const reset = await app.inject({ method: 'POST', url: '/api/exhibition/reset' });
    expect(reset.statusCode).toBe(200);
    expect(reset.json<ExhibitionUpdate>()).toMatchObject({
      cursor: 0,
      events: [],
      snapshot: { status: 'waiting' },
    });
    expect((await app.inject({ method: 'POST', url: '/api/exhibition/reset' })).statusCode).toBe(
      200,
    );
    expect(
      (await app.inject({ method: 'POST', url: '/api/exhibition/start' })).json<ExhibitionUpdate>()
        .snapshot.status,
    ).toBe('playing');
  });

  it('uses progressively longer pauses between pitches, batters, and half innings', async () => {
    await app.inject({ method: 'POST', url: '/api/exhibition/start' });
    const observed = new Set<number>();
    let delay = 20;

    for (let cursor = 0; cursor < 60 && observed.size < 3; cursor++) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      const before = (await app.inject(`/api/exhibition?after=${cursor}`)).json<ExhibitionUpdate>();
      expect(before.cursor).toBe(cursor);
      expect(before.events).toEqual([]);

      await vi.advanceTimersByTimeAsync(1);
      const after = (await app.inject(`/api/exhibition?after=${cursor}`)).json<ExhibitionUpdate>();
      expect(after.cursor).toBe(cursor + 1);
      expect(after.events).toHaveLength(1);
      if (after.snapshot.status !== 'playing')
        throw new Error('Expected the exhibition to still be playing.');

      // The opening delay precedes the first pitch, so it does not count as a between-play pause.
      if (cursor > 0) observed.add(delay);
      const [event] = after.events;
      delay = after.snapshot.position.batting !== event.batting ? 80 : event.play ? 40 : 20;
    }

    expect(observed).toEqual(new Set([20, 40, 80]));
  });

  it('resets to waiting when a new server instance is created', async () => {
    await app.inject({ method: 'POST', url: '/api/exhibition/start' });
    const freshApp = buildApp();
    try {
      const result = await freshApp.inject('/api/exhibition');
      expect(result.json<ExhibitionUpdate>()).toMatchObject({
        cursor: 0,
        snapshot: { status: 'waiting' },
      });
      expect((await app.inject('/api/exhibition')).json<ExhibitionUpdate>().snapshot.status).toBe(
        'playing',
      );
    } finally {
      await freshApp.close();
    }
  });

  it.each([
    ['double-play', 53, 'doublePlay', ['SS', '2B', '1B']],
    ['advancing-groundout', 4, 'groundout', ['2B', '1B']],
    ['cutoff-hold', 74, 'single', ['RF', '2B']],
    ['outfield-assist', 10, 'double', ['LF', '3B', 'C']],
  ] as const)(
    'captures the %s from a real game checkpoint',
    async (id, cursor, outcome, fielders) => {
      const path = `/api/exhibition/scenarios/${id}`;
      const list = (await app.inject('/api/exhibition/scenarios')).json<
        { id: string; label: string }[]
      >();
      expect(list).toHaveLength(5);
      expect(list.some((scenario) => scenario.id === id)).toBe(true);
      expect((await app.inject(path)).json<ExhibitionUpdate>()).toMatchObject({
        cursor: 0,
        snapshot: { status: 'waiting' },
      });
      const start = () => app.inject({ method: 'POST', url: `${path}/start` });
      const initial = (await start()).json<ExhibitionUpdate>();
      expect(initial).toMatchObject({ cursor, events: [], snapshot: { status: 'playing' } });
      expect((await start()).json()).toEqual(initial);

      await vi.advanceTimersByTimeAsync(20);
      const update = (await app.inject(`${path}?after=${cursor}`)).json<ExhibitionUpdate>();
      expect(update.cursor).toBe(cursor + 1);
      expect(update.events[0].play?.outcome).toBe(outcome);
      expect(update.events[0].play?.defense.map(({ fielder }) => fielder)).toEqual(fielders);

      await vi.advanceTimersByTimeAsync(1_000);
      expect((await app.inject(path)).json<ExhibitionUpdate>().cursor).toBe(cursor + 1);
      expect((await app.inject('/api/exhibition')).json<ExhibitionUpdate>().snapshot.status).toBe(
        'waiting',
      );
    },
  );

  it('shows a position player pitching and a former pitcher covering second in extras', async () => {
    const path = '/api/exhibition/scenarios/emergency-lineup';
    expect((await app.inject({ method: 'POST', url: `${path}/start` })).json()).toMatchObject({
      cursor: 52,
    });
    await vi.advanceTimersByTimeAsync(20);
    const update = (await app.inject(`${path}?after=52`)).json<ExhibitionUpdate>();
    expect(update.events[0]).toMatchObject({
      inning: 3,
      substitutions: [
        { incomingId: 'niko-sato', position: 'P', reason: 'emergencyPitcher' },
        { incomingId: 'theo-reed', position: '2B', reason: 'reassignment' },
      ],
    });
  });

  it('clears the pending pitch when the app closes', async () => {
    const disposable = buildApp({ exhibitionPitchMs: 20 });
    const timers = vi.getTimerCount();
    await disposable.inject({ method: 'POST', url: '/api/exhibition/start' });
    expect(vi.getTimerCount()).toBe(timers + 2);
    await disposable.close();
    expect(vi.getTimerCount()).toBe(timers);
  });
});
