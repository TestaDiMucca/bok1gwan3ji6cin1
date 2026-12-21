import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import type { LeagueClass } from '#models/league/classification';

async function seasonScreen(seed: number, tier: LeagueClass, enabled: boolean) {
  const directory = mkdtempSync(join(tmpdir(), 'discipline-screen-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed, preset: 'short', quirkRatings: false });
    const season = readSeason(db)!;
    db.prepare('UPDATE seasons SET classification=? WHERE id=?').run(tier, season.id);
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'complete-season' },
      signal: new AbortController().signal,
      slatePauseMs: 0,
      now: () => Date.UTC(2025, 2, 27),
      tuningOverride: 'standard-v23',
      acceleratedBatchSize: 96,
      transformFrozenGame: (frozen) => ({
        ...frozen,
        disciplineService: enabled ? frozen.disciplineService : undefined,
        fixture: {
          ...frozen.fixture,
          differentiation: { modifiers: false, quirks: false },
          discipline: enabled ? frozen.fixture.discipline : undefined,
        },
      }),
    });
    const cases = db
      .prepare(
        `SELECT count(*) AS cases,count(DISTINCT actor_id) AS actors,
      coalesce(sum(games),0) AS games,coalesce(sum(served),0) AS served FROM discipline_cases`,
      )
      .get();
    const repeats = db
      .prepare(
        `SELECT coalesce(sum(n-1),0) AS n FROM (
      SELECT count(*) AS n FROM discipline_cases GROUP BY actor_kind,actor_id,tactic HAVING count(*)>1
    )`,
      )
      .get();
    const roster = db
      .prepare(
        `SELECT count(*) AS n FROM scheduled_games g
      JOIN player_memberships m ON m.team_id IN (g.home_team_id,g.away_team_id) AND m.ended_at IS NULL
      WHERE g.season_id=? AND g.phase='regular'`,
      )
      .get(season.id);
    const missed = db
      .prepare(
        `SELECT count(*) AS games,count(DISTINCT actor_id) AS players
      FROM discipline_credits WHERE actor_kind='player' AND kind='suspension'`,
      )
      .get();
    return {
      cases: Number(cases?.cases),
      actors: Number(cases?.actors),
      games: Number(cases?.games),
      served: Number(cases?.served),
      repeats: repeats?.n,
      rosterGameSlots: roster?.n,
      playerGamesMissed: missed?.games,
      suspendedPlayers: missed?.players,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

it.skipIf(!process.env.DISCIPLINE_SEASON_SCREEN)(
  'screens short-season discipline across tiers and fresh seeds',
  async () => {
    for (const seed of [2301, 2391]) {
      const off = await seasonScreen(seed, 'earth', false);
      expect(off.cases).toBe(0);
      for (const tier of ['moon', 'earth', 'sun'] as const) {
        const on = await seasonScreen(seed, tier, true);
        expect(Number(on.cases)).toBeGreaterThan(0);
        process.stdout.write(
          JSON.stringify({
            seed,
            tier,
            profile: 'standard-v23',
            engine: 9,
            scorer: 5,
            rules: 'short DH',
            off,
            on,
          }) + '\n',
        );
      }
    }
  },
  600_000,
);
