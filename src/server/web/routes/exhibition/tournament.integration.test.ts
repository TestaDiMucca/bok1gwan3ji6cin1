import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { buildApp } from '#server/app';
import type { PlayoffBracket } from '#models/league/playoffs';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import Fastify from 'fastify';
import { initializeLeague } from '#server/baseball/league/repository';
import { registerTournament } from './tournament.ts';
import type { TournamentUpdate } from '#models/tournament';
import { freezeWorldTournamentClubs } from '#server/baseball/simulation/exhibition/world-teams';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import * as gameInputs from '#server/baseball/league/game/game-inputs';
import * as playback from '#server/baseball/simulation/games/playback';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';

it('shares one manually started mini tournament in memory and resets it on restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-tournament-'));
  const options = { dataDirectory: directory, exhibitionPitchMs: 0 };
  const path = '/api/exhibition/tournament';
  let app = buildApp(options);
  try {
    const initial = (await app.inject(path)).json();
    expect(initial).toMatchObject({ state: 'waiting' });
    expect((await app.inject(`${path}/games/semifinal-1-1`)).statusCode).toBe(404);
    const start = () => app.inject({ method: 'POST', url: `${path}/start` });
    const starts = await Promise.all([start(), start()]);
    expect(starts.map((response) => response.json().state)).toEqual(['playing', 'playing']);
    await expect
      .poll(async () => (await app.inject(path)).json().state, { timeout: 5_000 })
      .toBe('complete');
    const { bracket } = (await app.inject(path)).json() as { bracket: PlayoffBracket };
    expect(bracket.champion).toBeDefined();
    expect(bracket.series.map(({ bestOf }) => bestOf)).toEqual([1, 1, 3]);
    const final = bracket.series.at(-1)?.games.at(-1);
    expect(final).toBeDefined();
    const result = (await app.inject(`${path}/games/${final!.id}?after=0`)).json();
    expect(result).toMatchObject({
      phase: 'postseason',
      snapshot: { status: 'final', rules: { regulationInnings: 3, automaticRunner: false } },
    });
    expect((await app.inject('/api/exhibition')).json()).toMatchObject({
      snapshot: { status: 'waiting' },
    });
    const database = openLeagueDatabase(directory);
    try {
      expect(database.prepare('SELECT count(*) AS count FROM scheduled_games').get()?.count).toBe(
        0,
      );
      expect(database.prepare('SELECT count(*) AS count FROM season_playoffs').get()?.count).toBe(
        0,
      );
    } finally {
      database.close();
    }
    await app.close();
    app = buildApp(options);
    expect((await app.inject(path)).json()).toEqual(initial);
    expect((await app.inject(`${path}/games/${final!.id}`)).statusCode).toBe(404);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('changes the tournament size before the start and plays an eight-club bracket to a champion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-tournament-'));
  const app = buildApp({ dataDirectory: directory, exhibitionPitchMs: 0 });
  const path = '/api/exhibition/tournament';
  try {
    const put = (teams: number) => app.inject({ method: 'PUT', url: path, payload: { teams } });
    expect((await put(3)).statusCode).toBe(400);
    const resized = (await put(8)).json() as { teams: number; bracket: PlayoffBracket };
    expect(resized.teams).toBe(8);
    expect(resized.bracket.series.map(({ round }) => round)).toEqual([
      ...Array(4).fill('quarterfinal'),
      'semifinal',
      'semifinal',
      'final',
    ]);
    await app.inject({ method: 'POST', url: `${path}/start` });
    expect((await put(4)).statusCode).toBe(409);
    await expect
      .poll(async () => (await app.inject(path)).json().state, { timeout: 20_000 })
      .toBe('complete');
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('selects qualified world teams, freezes them without writes, and resets after completion', async () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const app = Fastify();
  registerTournament(app, db, () => 0);
  const cards = vi.spyOn(gameInputs, 'leagueGameInputs');
  const path = '/api/exhibition/tournament';
  const put = (url: string, payload: object) => app.inject({ method: 'PUT', url, payload });
  try {
    const setup = (await put(path, { teams: 2 })).json<TournamentUpdate>();
    expect(setup.options.length).toBeGreaterThan(2);
    expect(new Set(setup.selected).size).toBe(2);
    expect(setup.selected.every((id) => setup.options.some((option) => option.id === id))).toBe(
      true,
    );
    const selected = setup.options.slice(0, 2).map(({ id }) => id);
    expect(
      (await put(`${path}/selection`, { selected: [selected[0], selected[0]] })).statusCode,
    ).toBe(409);
    expect(
      (await put(`${path}/selection`, { selected: [selected[0], 'missing'] })).statusCode,
    ).toBe(409);
    expect((await app.inject({ method: 'POST', url: `${path}/reset` })).statusCode).toBe(409);
    const changed = (await put(`${path}/selection`, { selected })).json<TournamentUpdate>();
    expect(changed.bracket.seeds.map(({ team }) => team.id)).toEqual(selected);
    const before = db.prepare('SELECT total_changes() AS total').get()!.total;
    expect((await app.inject({ method: 'POST', url: `${path}/start` })).statusCode).toBe(200);
    expect(db.prepare('SELECT total_changes() AS total').get()!.total).toBe(before);
    const retired = db
      .prepare(
        'UPDATE players SET retired=1 WHERE id IN (SELECT id FROM club_roster WHERE team_id=? AND retired=0)',
      )
      .run(selected[0]);
    expect(Number(retired.changes)).toBeGreaterThan(0);
    expect(
      db
        .prepare('SELECT count(*) AS count FROM club_roster WHERE team_id=? AND retired=0')
        .get(selected[0])!.count,
    ).toBe(0);
    const afterExternalChange = db.prepare('SELECT total_changes() AS total').get()!.total;
    expect((await put(`${path}/selection`, { selected })).statusCode).toBe(409);
    await expect
      .poll(async () => (await app.inject(path)).json<TournamentUpdate>().state, {
        timeout: 15_000,
      })
      .toBe('complete');
    const complete = (await app.inject(path)).json<TournamentUpdate>();
    const game = complete.bracket.series[0].games[0];
    const snapshot = (await app.inject(`${path}/games/${game.id}`)).json().snapshot;
    expect([snapshot.away.id, snapshot.home.id].sort()).toEqual([...selected].sort());
    expect(snapshot.away.lineup).toHaveLength(9);
    const secondGame = complete.bracket.series[0].games[1];
    const secondSnapshot = (await app.inject(`${path}/games/${secondGame.id}`)).json().snapshot;
    expect(
      cards.mock.calls.some(
        ([input]) =>
          input.phase === 'postseason' &&
          input.away.gameNumber === 2 &&
          input.home.gameNumber === 2,
      ),
    ).toBe(true);
    for (const id of selected) {
      const starter = (snap: typeof snapshot) =>
        (snap.away.id === id ? snap.away : snap.home).startingPitcher.id;
      expect(starter(snapshot)).not.toBe(starter(secondSnapshot));
    }
    expect(db.prepare('SELECT total_changes() AS total').get()!.total).toBe(afterExternalChange);
    const reset = (
      await app.inject({ method: 'POST', url: `${path}/reset` })
    ).json<TournamentUpdate>();
    expect(reset.state).toBe('waiting');
    expect(reset.selected).toHaveLength(2);
    expect(reset.bracket.champion).toBeUndefined();
    expect((await app.inject(`${path}/games/${game.id}`)).statusCode).toBe(404);
    const fallback = (await put(path, { teams: 32 })).json<TournamentUpdate>();
    expect(fallback.options.length).toBeGreaterThan(0);
    expect(fallback.options.length).toBeLessThan(32);
    expect(fallback.selected).toEqual([]);
    expect(fallback.bracket.seeds).toHaveLength(32);
  } finally {
    cards.mockRestore();
    await app.close();
  }
});

it('retains generated teams when not enough world teams qualify', async () => {
  using db = openLeagueDatabase();
  const app = Fastify();
  registerTournament(app, db, () => 0);
  try {
    const setup = (await app.inject('/api/exhibition/tournament')).json<TournamentUpdate>();
    expect(setup.options).toEqual([]);
    expect(setup.selected).toEqual([]);
    expect(setup.bracket.seeds).toHaveLength(4);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/exhibition/tournament/selection',
          payload: { selected: ['x', 'y', 'z', 'w'] },
        })
      ).statusCode,
    ).toBe(409);
  } finally {
    await app.close();
  }
});

it('builds actual world matchups with postseason cards and frozen club inputs', async () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const app = Fastify();
  registerTournament(app, db, () => 1);
  const originalInputs = gameInputs.leagueGameInputs;
  const modifier = { version: 1 as const, kind: 'pitchingDuel' as const, effects: {} };
  const cards = vi.spyOn(gameInputs, 'leagueGameInputs').mockImplementation((input) => {
    const result = originalInputs(input);
    return input.phase === 'postseason'
      ? { ...result, fixture: { ...result.fixture, gameModifier: modifier } }
      : result;
  });
  const playbacks = vi.spyOn(playback, 'createPlayback');
  const path = '/api/exhibition/tournament';
  try {
    const setup = (await app.inject(path)).json<TournamentUpdate>();
    expect(setup.selected).toHaveLength(4);
    const before = db.prepare('SELECT total_changes() AS total').get()!.total;
    const started = (
      await app.inject({ method: 'POST', url: `${path}/start` })
    ).json<TournamentUpdate>();
    const first = started.bracket.series[0].games[0];
    expect(first.away.id).not.toBe(setup.selected[1]);
    const calls = cards.mock.calls.filter(([input]) => input.phase === 'postseason');
    const call = calls.find(
      ([input]) =>
        input.away.roster.team.id === first.away.id && input.home.roster.team.id === first.home.id,
    );
    expect(call).toBeDefined();
    expect(call![0]).toMatchObject({
      away: { gameNumber: 1 },
      home: { gameNumber: 1 },
      rules: { designatedHitter: true },
      phase: 'postseason',
      tuningProfile: currentSeasonEngine.tuningProfile,
      lineupPolicy: leagueTuningProfiles[currentSeasonEngine.tuningProfile].lineup,
    });
    const snapshot = (await app.inject(`${path}/games/${first.id}`)).json().snapshot;
    expect(
      playbacks.mock.calls.find(
        ([input]) =>
          input.fixture.home.id === first.home.id && input.fixture.away.id === first.away.id,
      )?.[0].fixture.gameModifier,
    ).toEqual(modifier);
    const card = gameInputs.leagueGameInputs(call![0]);
    expect(snapshot.away.lineup.map(({ id }: { id: string }) => id)).toEqual(
      card.fixture.away.lineup.map(({ id }) => id),
    );
    expect(snapshot.home.lineup.map(({ id }: { id: string }) => id)).toEqual(
      card.fixture.home.lineup.map(({ id }) => id),
    );
    expect(db.prepare('SELECT total_changes() AS total').get()!.total).toBe(before);
  } finally {
    cards.mockRestore();
    playbacks.mockRestore();
    await app.close();
  }
});

const strategyOf = (roster: { team: object }) =>
  (roster.team as { managerStrategy?: FrozenManagerStrategy }).managerStrategy!;

it('carries the manager rotation plan and workload through world tournament games', async () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const app = Fastify();
  registerTournament(app, db, () => 0);
  const cards = vi.spyOn(gameInputs, 'leagueGameInputs');
  const path = '/api/exhibition/tournament';
  try {
    const { selected } = (
      await app.inject({ method: 'PUT', url: path, payload: { teams: 2 } })
    ).json<TournamentUpdate>();
    const [club] = selected;
    const due = strategyOf(freezeWorldTournamentClubs(db, [club], true).get(club)!.roster).plan
      .nextDue[0];
    placeOnInjuredList(db, due, 50);
    await app.inject({ method: 'POST', url: `${path}/start` });
    await expect
      .poll(async () => (await app.inject(path)).json().state, { timeout: 8_000 })
      .toBe('complete');
    const games = cards.mock.calls.flatMap(([input], index) => {
      const side = (['away', 'home'] as const).find(
        (candidate) => input[candidate].roster.team.id === club,
      );
      return side
        ? [{ side, input: input[side], card: cards.mock.results[index].value.fixture[side] }]
        : [];
    });
    expect(games.length).toBeGreaterThanOrEqual(2);
    const [first, second] = games;
    const firstStrategy = strategyOf(first.input.roster);
    const starter = first.card.startingPitcher.id;
    expect(firstStrategy.plan.nextDue[0]).toBe(due);
    expect(starter).not.toBe(due);
    const carried = strategyOf(second.input.roster).plan;
    expect(carried.completedGames).toBe(firstStrategy.plan.completedGames + 1);
    expect(carried.nextDue[0]).toBe(due);
    expect(carried.nextDue.at(-1)).toBe(starter);
    expect(carried.deferredStarts?.[due]).toBe(1);
    expect(second.card.startingPitcher.id).not.toBe(starter);
    const lineupIds = first.card.lineup.map(({ id }: { id: string }) => id);
    const before = first.input.lineupWorkload!.recent;
    const after = second.input.lineupWorkload!.recent;
    for (const id of lineupIds as string[])
      expect(after.get(id)?.consecutiveStarts).toBe((before.get(id)?.consecutiveStarts ?? 0) + 1);
    expect(second.input.rotationWorkload!.outings.get(starter)).toMatchObject({
      gamesAgo: 1,
      started: true,
    });
  } finally {
    cards.mockRestore();
    await app.close();
  }
});
