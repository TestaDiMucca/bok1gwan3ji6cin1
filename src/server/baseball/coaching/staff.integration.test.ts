import { expect, it } from 'vitest';
import { openLeagueDatabase, inTransaction, applyMigrations } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { migrations } from '#server/infrastructure/storage/migrations';
import { fillSeasonCoaches, seasonCoaches, readCoach } from './staff.ts';
import { assignCoach, createManagedCoach, saveCoach } from './editor.ts';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { DatabaseSync } from 'node:sqlite';
import { advanceCoachTime, finishCoachRetirements } from './time.ts';

it('upgrades an existing world and retains retirement and assignment receipts', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, -2));
  applyMigrations(db);
  expect(db.prepare('SELECT * FROM world_honor_clock').get()).toBeTruthy();
  expect(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='coach_person_active'").get(),
  ).toBeTruthy();
});

it('fills ordinary slots once, freezes identities, and rejects conflicting assignments', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  const slots = db
    .prepare('SELECT * FROM coach_assignments WHERE season_id=? ORDER BY id')
    .all(season.id);
  expect(slots.length).toBeGreaterThan(0);
  inTransaction(db, () => fillSeasonCoaches(db, season.id, Date.now()));
  expect(
    db.prepare('SELECT * FROM coach_assignments WHERE season_id=? ORDER BY id').all(season.id),
  ).toEqual(slots);
  const frozen = freezeGame(db, new Map([[season.id, season]]), game, 1);
  const bench = seasonCoaches(db, season.id, game.awayId).bench!;
  expect(frozen.fixture.away.coaching?.bench?.id).toBe(bench.id);
  expect(frozen.fixture.away.coaching?.bench?.strategy.traits).toEqual(bench.traits);
  expect(frozen.fixture.away.managerQuirks).not.toBe(bench.traits);
  const replacement = inTransaction(db, () => createManagedCoach(db, { name: 'New Coach' }));
  const change = {
    seasonId: season.id,
    teamId: game.awayId,
    role: 'bench',
    expectedCoachId: bench.id,
    coachId: replacement.id,
  };
  inTransaction(db, () => assignCoach(db, change));
  expect(frozen.fixture.away.coaching?.bench?.id).toBe(bench.id);
  expect(() => inTransaction(db, () => assignCoach(db, change))).toThrow();
  expect(() =>
    inTransaction(db, () =>
      assignCoach(db, {
        ...change,
        teamId: game.homeId,
        expectedCoachId: seasonCoaches(db, season.id, game.homeId).bench!.id,
      }),
    ),
  ).toThrow();
  const edited = inTransaction(db, () =>
    saveCoach(db, replacement.id, { ...replacement, retired: true }),
  );
  expect(edited.retired).toBe(true);
  expect(readCoach(db, replacement.id)?.revision).toBe(1);
});

it('converts a qualifying retired player only after other careers and the coach pool are checked', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 72, preset: 'short' });
  const season = readSeason(db)!;
  const slot = db
    .prepare(
      `SELECT team_id,coach_id FROM coach_assignments
    WHERE season_id=? AND role='batting' AND ended_at IS NULL LIMIT 1`,
    )
    .get(season.id)!;
  const players = db
    .prepare('SELECT id FROM players ORDER BY id LIMIT 2')
    .all()
    .map((p) => String(p.id));
  db.prepare('UPDATE world_settings SET aging_enabled=1 WHERE id=1').run();
  const retire = db.prepare('UPDATE players SET retired=1,public_known=1 WHERE id=?');
  const totals = db.prepare(`INSERT OR REPLACE INTO stats_player_totals
    VALUES(?,'regular',?,?,'{"pa":20}','{}','[]','[]')`);
  for (const player of players) {
    retire.run(player);
    totals.run(season.id, slot.team_id, player);
  }
  db.prepare("INSERT INTO player_career_links VALUES(?,'manager','{}')").run(players[0]);
  const coach = readCoach(db, String(slot.coach_id))!;
  inTransaction(db, () => {
    saveCoach(db, coach.id, { ...coach, retired: true });
    fillSeasonCoaches(db, season.id, Date.now());
  });
  const converted = db.prepare('SELECT * FROM coaches WHERE source_player_id=?').get(players[1])!;
  expect(converted).toBeTruthy();
  expect(JSON.parse(String(converted.qualifications))).toEqual(['batting']);
  expect(
    db.prepare('SELECT 1 FROM coaches WHERE source_player_id=?').get(players[0]),
  ).toBeUndefined();
  expect(
    db.prepare('SELECT career FROM player_career_links WHERE player_id=?').get(players[1])?.career,
  ).toBe('coach');
  inTransaction(db, () => fillSeasonCoaches(db, season.id, Date.now()));
  expect(seasonCoaches(db, season.id, String(slot.team_id)).batting?.id).toBe(converted.id);
});

it('holds assigned coaches until the season ends and ages them once per world year', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 73, preset: 'short' });
  const season = readSeason(db)!;
  const slot = db
    .prepare(
      `SELECT coach_id,team_id FROM coach_assignments
    WHERE season_id=? AND role='bench' AND ended_at IS NULL LIMIT 1`,
    )
    .get(season.id)!;
  const id = String(slot.coach_id);
  const before = db.prepare('SELECT age,last_year FROM coaches WHERE id=?').get(id)!;
  db.prepare('UPDATE coaches SET retirement_pending=1 WHERE id=?').run(id);
  db.exec('UPDATE world_settings SET aging_enabled=0');
  advanceCoachTime(db, Number(before.last_year) + 1);
  expect(db.prepare('SELECT age FROM coaches WHERE id=?').get(id)?.age).toBe(before.age);
  db.exec('UPDATE world_settings SET aging_enabled=1');
  advanceCoachTime(db, Number(before.last_year) + 1);
  advanceCoachTime(db, Number(before.last_year) + 1);
  expect(db.prepare('SELECT age,retired FROM coaches WHERE id=?').get(id)).toMatchObject({
    age: Number(before.age) + 1,
    retired: 0,
  });
  db.prepare('INSERT OR REPLACE INTO season_playoffs VALUES(?,?,?)').run(
    season.id,
    '[]',
    slot.team_id,
  );
  finishCoachRetirements(db);
  expect(db.prepare('SELECT retired FROM coaches WHERE id=?').get(id)?.retired).toBe(1);
  expect(
    db.prepare('SELECT 1 FROM coach_assignments WHERE coach_id=? AND ended_at IS NULL').get(id),
  ).toBeUndefined();
});

it('keeps coach edits and assignments inside their world', () => {
  using first = openLeagueDatabase();
  using second = openLeagueDatabase();
  initializeLeague(first, { seed: 74, preset: 'short' });
  initializeLeague(second, { seed: 74, preset: 'short' });
  const id = String(first.prepare('SELECT id FROM coaches ORDER BY id LIMIT 1').get()!.id);
  const original = readCoach(second, id)!;
  inTransaction(first, () =>
    saveCoach(first, id, { ...readCoach(first, id)!, name: 'Changed Coach' }),
  );
  expect(readCoach(first, id)?.name).toBe('Changed Coach');
  expect(readCoach(second, id)).toEqual(original);
});
