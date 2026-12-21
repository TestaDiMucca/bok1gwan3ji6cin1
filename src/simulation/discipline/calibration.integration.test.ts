import { expect, it } from 'vitest';
import { randomFor } from '#helpers/generation/selection';
import { gamePlayers, teamPitchers } from '#helpers/game-players';
import { disciplinePolicy } from '#data/simulation/discipline-policy';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import { tacticKeys, tacticsForRole, type FrozenDiscipline, type Tactic } from '#models/discipline';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { simulateGame } from '#simulation/game';

function screeningGame() {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 23, preset: 'short', quirkRatings: false });
  const season = readSeason(db)!;
  const game = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games WHERE season_id=? AND phase='regular' ORDER BY slate,slot LIMIT 1`,
    )
    .get(season.id) as unknown as Parameters<typeof freezeGame>[2];
  return freezeGame(
    db,
    new Map([[season.id, season]]),
    game,
    1,
    'standard-v23',
    { modifiers: false, quirks: false },
    100,
  );
}

function screeningFixture(base: FrozenGame, seed: number, tactics: readonly Tactic[]) {
  const fixture = { ...base.fixture, seed };
  const players: FrozenDiscipline['players'] = Object.fromEntries(
    [fixture.away, fixture.home].flatMap((team) => {
      const pitchers = new Set(teamPitchers(team).map(({ id }) => id));
      return gamePlayers(team).map(({ id }) => [
        id,
        {
          tactics: tacticsForRole[pitchers.has(id) ? 'pitcher' : 'batter'].filter((key) =>
            tactics.includes(key),
          ),
          checked: [],
          repeatFactor: 1,
        },
      ]);
    }),
  );
  return { ...fixture, discipline: { policy: disciplinePolicy('sun'), players, managers: {} } };
}

function screen(base: FrozenGame, seeds: readonly number[], tactics: readonly Tactic[]) {
  const counts = {
    games: 0,
    runs: 0,
    hits: 0,
    homers: 0,
    strikeouts: 0,
    pitches: 0,
    exposures: 0,
    uses: 0,
    sun: 0,
    moon: 0,
  };
  for (const seed of seeds) {
    const fixture = screeningFixture(base, seed, tactics);
    const uses = new Set<string>();
    const result = simulateGame(fixture, base.pitchers, standardV23, 9, {
      onTacticUse: (events) => {
        counts.exposures += events.length;
        for (const { actorId, tactic } of events) uses.add(JSON.stringify([actorId, tactic]));
      },
    });
    counts.games++;
    counts.pitches += result.plays.reduce(
      (n, play) => n + play.pitches.filter((pitch) => !pitch.intentional).length,
      0,
    );
    for (const side of ['away', 'home'] as const) {
      const team = result[side];
      counts.runs += team.runs;
      counts.hits += team.hits;
      counts.strikeouts += team.pitching.strikeouts;
      counts.homers += Object.values(team.details?.batting ?? {}).reduce(
        (n, line) => n + line.homeRuns,
        0,
      );
    }
    counts.uses += uses.size;
    for (const key of uses) {
      const draw = randomFor(seed, `discipline/detection/${key}`)();
      if (draw < disciplinePolicy('sun').detection) counts.sun++;
      if (draw < disciplinePolicy('moon').detection) counts.moon++;
    }
  }
  return counts;
}

it('screens single and stacked tactics against matched and fresh seeds', () => {
  const base = screeningGame();
  for (const seeds of [
    [2301, 2302, 2303, 2304, 2305, 2306, 2307, 2308],
    [2391, 2392, 2393, 2394, 2395, 2396, 2397, 2398],
  ]) {
    const results = Object.fromEntries(
      [[], ...tacticKeys.map((key) => [key]), [...tacticKeys]].map((keys) => [
        keys.join('+') || 'off',
        screen(base, seeds, keys),
      ]),
    );
    expect(results.off.uses).toBe(0);
    expect(results[tacticKeys.join('+')].uses).toBeGreaterThan(0);
    for (const result of Object.values(results))
      expect(result.sun).toBeGreaterThanOrEqual(result.moon);
    if (process.env.DISCIPLINE_SCREEN_REPORT)
      process.stdout.write(
        JSON.stringify({
          seeds,
          profile: 'standard-v23',
          engine: 9,
          scorer: 5,
          rules: 'DH',
          results,
        }) + '\n',
      );
  }
}, 120_000);

it('replays the same frozen discipline effects and uses in live and accelerated games', () => {
  const base = screeningGame();
  const fixture = screeningFixture(base, 2301, tacticKeys);
  const liveUses = new Set<string>();
  const recoveredUses = new Set<string>();
  const live = createPlayback(
    { fixture, pitchers: base.pitchers, tuning: standardV23, engine: 9 },
    { onTacticUse: (uses) => uses.forEach((use) => liveUses.add(JSON.stringify(use))) },
  );
  const recovered = createPlayback(
    JSON.parse(
      JSON.stringify({ fixture, pitchers: base.pitchers, tuning: standardV23, engine: 9 }),
    ),
    { onTacticUse: (uses) => uses.forEach((use) => recoveredUses.add(JSON.stringify(use))) },
  );
  while (live.snapshot().status === 'playing') live.advance();
  while (recovered.snapshot().status === 'playing') recovered.advance();
  expect(recovered.snapshot()).toEqual(live.snapshot());
  expect(recoveredUses.size).toBeGreaterThan(0);
  expect(recoveredUses).toEqual(liveUses);
  expect(live.snapshot()).toMatchObject({
    status: 'final',
    result: simulateGame(fixture, base.pitchers, standardV23, 9),
  });
});

it.skipIf(!process.env.DISCIPLINE_SCREEN_REPORT)(
  'compares low- and high-baseline batters with matched seeds',
  () => {
    const base = screeningGame();
    const batters = [...base.fixture.away.lineup, ...base.fixture.home.lineup].sort(
      (a, b) =>
        (a.battingProfile?.contact ?? 0) +
        (a.battingProfile?.power ?? 0) -
        ((b.battingProfile?.contact ?? 0) + (b.battingProfile?.power ?? 0)),
    );
    for (const batter of [batters[0], batters.at(-1)!]) {
      const measures = [false, true].map((enabled) => {
        const totals = { hits: 0, atBats: 0, homers: 0, maxHits: 0 };
        for (let seed = 2401; seed <= 2432; seed++) {
          const fixture = screeningFixture(base, seed, tacticKeys);
          const discipline = enabled
            ? {
                ...fixture.discipline,
                players: { [batter.id]: fixture.discipline.players[batter.id] },
              }
            : undefined;
          const result = simulateGame({ ...fixture, discipline }, base.pitchers, standardV23, 9);
          const team = [result.away, result.home].find((side) =>
            side.batting.some((line) => line.playerId === batter.id),
          );
          const line = team?.batting.find((row) => row.playerId === batter.id);
          if (!line) continue;
          totals.hits += line.hits;
          totals.atBats += line.atBats;
          totals.homers += team?.details?.batting[batter.id]?.homeRuns ?? 0;
          totals.maxHits = Math.max(totals.maxHits, line.hits);
        }
        return totals;
      });
      expect(measures.every(({ atBats }) => atBats > 0)).toBe(true);
      if (process.env.DISCIPLINE_SCREEN_REPORT)
        process.stdout.write(
          JSON.stringify({
            seeds: '2401-2432',
            player: batter.id,
            baseline: [batter.battingProfile?.contact, batter.battingProfile?.power],
            off: measures[0],
            on: measures[1],
          }) + '\n',
        );
    }
  },
  120_000,
);
