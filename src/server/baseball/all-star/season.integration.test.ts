import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { awardGroups } from '#server/baseball/awards/history';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { readAllStarGame, readAllStarWork } from './playback.ts';
import { startAllStarRunner } from './runner.ts';
import { prepareAllStarsForGame } from './freeze.ts';
import { scoutingValuation } from '#data/scouting/valuation';

it.each(['real-time', 'monthly'] as const)(
  'waits for the last midpoint game on a %s calendar',
  async (mode) => {
    const directory = mkdtempSync(join(tmpdir(), 'baseball-all-star-calendar-'));
    const db = openLeagueDatabase(directory);
    try {
      initializeLeague(db, {
        seed: 81,
        preset: 'short',
        mode,
        openingDate: mode === 'monthly' ? '2025-04' : '2025-04-01',
      });
      const season = readSeason(db)!;
      db.prepare("UPDATE seasons SET rules=json_set(rules,'$.allStarGame',true) WHERE id=?").run(
        season.id,
      );
      const midpoint = Number(
        db
          .prepare(
            "SELECT ceil(max(slate)/2.0) AS n FROM season_schedule WHERE calendar_season_id=? AND phase='regular'",
          )
          .get(season.id)?.n,
      );
      const last = db
        .prepare(
          'SELECT id FROM scheduled_games WHERE season_id=? AND slate=? ORDER BY scheduled_at DESC LIMIT 1',
        )
        .get(season.id, midpoint)!;
      db.prepare('UPDATE scheduled_games SET scheduled_at=scheduled_at+3600000 WHERE id=?').run(
        last.id,
      );
      const end = Number(
        db.prepare('SELECT scheduled_at FROM scheduled_games WHERE id=?').get(last.id)
          ?.scheduled_at,
      );
      const advance = (instant: number) =>
        fastForwardLeague(db, join(directory, 'world.sqlite'), {
          leagueId: season.leagueId,
          limit: { kind: 'through-now', instant },
          signal: new AbortController().signal,
          slatePauseMs: 0,
        });
      await advance(end - 1);
      expect(db.prepare('SELECT 1 FROM all_star_games').get()).toBeUndefined();
      await advance(end);
      expect(
        db.prepare('SELECT status FROM all_star_games WHERE season_id=?').get(season.id),
      ).toEqual({ status: 'playing' });
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
  120000,
);

it.each(['no-dh', 'general-dh', 'continuous'] as const)(
  'freezes the published %s playing rules',
  async (rule) => {
    const directory = mkdtempSync(join(tmpdir(), 'baseball-all-star-rules-'));
    const db = openLeagueDatabase(directory);
    try {
      initializeLeague(db, { seed: 81, preset: 'short', mode: 'constant' });
      const season = readSeason(db)!;
      const rules = {
        ...JSON.parse(season.rules),
        allStarGame: true,
        designatedHitter: rule === 'general-dh',
        generalDesignatedHitter: rule === 'general-dh',
        continuousBattingOrder: rule === 'continuous',
      };
      db.prepare('UPDATE seasons SET rules=? WHERE id=?').run(JSON.stringify(rules), season.id);
      await fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: season.leagueId,
        limit: { kind: 'through-slate', slate: 3 },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
      const row = db
        .prepare('SELECT status,frozen FROM all_star_games WHERE season_id=?')
        .get(season.id)!;
      expect(row.status).toBe('playing');
      const frozen = JSON.parse(String(row.frozen)) as FrozenGame;
      expect(frozen.fixture.rules?.designatedHitter).toBe(rules.designatedHitter);
      if (rule === 'no-dh') {
        expect(frozen.fixture.away.lineup.some((p) => p.position === 'P')).toBe(true);
        expect(
          frozen.fixture.away.startingPitcher.pitcherBattingFamiliarity,
        ).toBeGreaterThanOrEqual(0.15);
      } else if (rule === 'general-dh') {
        expect(frozen.fixture.away.assignments?.dh).toBeDefined();
      } else {
        expect(frozen.fixture.away.assignments?.continuousOrder).toBe(true);
      }
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
  120000,
);

async function until(check: () => boolean) {
  const deadline = Date.now() + 15000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('All-Star playback did not reach the checkpoint.');
    await sleep(5);
  }
}

it('leaves disabled seasons without an All-Star game or awards', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-no-all-star-'));
  const db = openLeagueDatabase(directory);
  try {
    initializeLeague(db, { seed: 81, preset: 'short', mode: 'constant' });
    const season = readSeason(db)!;
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'through-slate', slate: 3 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    expect(db.prepare('SELECT 1 FROM all_star_games').get()).toBeUndefined();
    expect(
      db.prepare("SELECT 1 FROM season_awards WHERE category='allStar'").get(),
    ).toBeUndefined();
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 120000);

it('selects at the committed midpoint and resumes without ordinary game credits', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-all-star-'));
  const db = openLeagueDatabase(directory);
  const file = join(directory, 'world.sqlite');
  const writer = createWriteQueue(file);
  let runner: ReturnType<typeof startAllStarRunner> | undefined;
  const errors: unknown[] = [];
  try {
    initializeLeague(db, { seed: 81, preset: 'short' });
    const season = readSeason(db)!;
    db.prepare("UPDATE seasons SET rules=json_set(rules,'$.allStarGame',true) WHERE id=?").run(
      season.id,
    );
    const advance = (slate: number) =>
      fastForwardLeague(db, file, {
        leagueId: season.leagueId,
        limit: { kind: 'through-slate', slate },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    await advance(2);
    expect(db.prepare('SELECT 1 FROM all_star_games').get()).toBeUndefined();
    await advance(3);
    const game = String(
      db
        .prepare(
          "SELECT id FROM season_schedule WHERE calendar_season_id=? AND phase='regular' AND slate=3 LIMIT 1",
        )
        .get(season.id)?.id,
    );
    const profile = String(
      db.prepare('SELECT tuning_profile FROM seasons WHERE id=?').get(season.id)?.tuning_profile,
    );
    db.prepare('DELETE FROM all_star_games WHERE season_id=?').run(season.id);
    db.prepare("UPDATE seasons SET tuning_profile='missing' WHERE id=?").run(season.id);
    expect(() => prepareAllStarsForGame(db, game)).toThrow('Unknown league tuning profile.');
    expect(
      db.prepare('SELECT 1 FROM all_star_games WHERE season_id=?').get(season.id),
    ).toBeUndefined();
    db.prepare('UPDATE seasons SET tuning_profile=? WHERE id=?').run(profile, season.id);
    prepareAllStarsForGame(db, game);
    const row = db.prepare('SELECT * FROM all_star_games WHERE season_id=?').get(season.id)!;
    expect(row, String(row?.reason)).toMatchObject({ status: 'playing', reason: null, cursor: 0 });
    const id = String(row.id);
    const frozen = JSON.parse(String(row.frozen)) as FrozenGame;
    const selections = JSON.parse(String(row.selections)) as {
      original: { batters: string[]; pitchers: string[] }[];
      active: { batters: string[]; pitchers: string[] }[];
      evidence: { valuation: string; standings: unknown[]; candidates: unknown[] };
    };
    expect(selections.evidence.valuation).toBe(scoutingValuation.version);
    expect(selections.evidence.standings.length).toBeGreaterThan(1);
    expect(selections.evidence.candidates.length).toBeGreaterThan(40);
    expect(selections.active.map((c) => c.batters.length)).toEqual([12, 12]);
    expect(selections.active.map((c) => c.pitchers.length)).toEqual([8, 8]);
    const awarded = db
      .prepare("SELECT recipient_id FROM season_awards WHERE season_id=? AND category='allStar'")
      .all(season.id);
    expect(awarded.length).toBeGreaterThanOrEqual(40);
    const player = String(awarded[0].recipient_id);
    expect(awardGroups(db, 'player', [player])[player]).toEqual(
      expect.arrayContaining([expect.objectContaining({ category: 'allStar', count: 1 })]),
    );
    const ordinary = () =>
      [
        'league_game_results',
        'stats_player_totals',
        'stats_team_totals',
        'player_injuries',
        'player_readiness',
        'manager_stats',
        'award_modifiers',
      ].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = ordinary();
    const expected = createPlayback(frozen);
    while (expected.snapshot().status === 'playing') expected.advance();
    runner = startAllStarRunner(
      db,
      writer,
      () => 0,
      (e) => errors.push(e),
    );
    await until(() => (readAllStarGame(db, id)?.cursor ?? 0) > 0);
    await runner.close();
    runner = undefined;
    expect(ordinary()).toEqual(before);
    db.prepare('UPDATE seasons SET playback_paused=1 WHERE id=?').run(season.id);
    expect(readAllStarWork(db)).toEqual([]);
    db.prepare('UPDATE seasons SET playback_paused=0 WHERE id=?').run(season.id);
    runner = startAllStarRunner(
      db,
      writer,
      () => 0,
      (e) => errors.push(e),
    );
    await advance(4);
    const afterRegularSlate = ordinary();
    await until(() => readAllStarGame(db, id)?.snapshot.status === 'final');
    await runner.close();
    runner = undefined;
    expect(readAllStarGame(db, id)?.snapshot).toMatchObject({
      status: 'final',
      result: JSON.parse(
        JSON.stringify(
          (
            expected.snapshot() as Extract<
              ReturnType<typeof expected.snapshot>,
              { status: 'final' }
            >
          ).result,
        ),
      ),
    });
    expect(ordinary()).toEqual(afterRegularSlate);
    expect(errors).toEqual([]);
    expect(db.prepare('SELECT count(*) AS n FROM all_star_games').get()?.n).toBe(1);
    resetCurrentSeasons(db, Date.now());
    expect(db.prepare('SELECT 1 FROM all_star_games').get()).toBeUndefined();
    expect(
      db.prepare("SELECT 1 FROM season_awards WHERE category='allStar'").get(),
    ).toBeUndefined();
  } finally {
    await runner?.close();
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 120000);
