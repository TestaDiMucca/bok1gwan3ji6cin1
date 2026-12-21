import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { civicDay } from './calendar.ts';
import { advanceCivicPopulation, removeCivicFigure } from './lifecycle.ts';

it('limits departed supporters to historical unprepared games', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 91, preset: 'short' });
  const season = readSeason(db)!;
  const now = Date.UTC(2026, 6, 1, 12);
  const fixture = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games ORDER BY slate,slot LIMIT 1`,
    )
    .get() as unknown as Parameters<typeof freezeGame>[2];
  db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(now - 1000, fixture.id);
  const seasons = new Map([[season.id, season]]);
  const neutral = freezeGame(
    db,
    seasons,
    fixture,
    1,
    undefined,
    { modifiers: true, quirks: false },
    now,
  );
  const city = neutral.fixture.parkContext!.cityId;
  const player = neutral.fixture.away.lineup[0]!.id;
  db.prepare(
    `INSERT INTO civic_figures(id,name,gender,hometown_id,interests,portrait,next_day,influence)
    VALUES('departed','Departed','F',?,'[]','{}',?,100)`,
  ).run(city, civicDay(now));
  db.prepare('INSERT INTO civic_visits(figure_id,city_id,arrival) VALUES(?,?,?)').run(
    'departed',
    city,
    civicDay(now - 86400000),
  );
  db.prepare('INSERT INTO civic_favorites(figure_id,player_id,position) VALUES(?,?,1)').run(
    'departed',
    player,
  );
  removeCivicFigure(db, 'departed', now, false);
  const supporter = (scheduledAt: number) =>
    freezeGame(
      db,
      seasons,
      { ...fixture, scheduledAt },
      1,
      undefined,
      { modifiers: true, quirks: false },
      now + 1000,
    )
      .fixture.away.lineup.find((p) => p.id === player)
      ?.modifiers?.some((m) => m.civicSupporter === 'Departed') ?? false;
  expect(supporter(now - 1000)).toBe(true);
  expect(supporter(now + 1000)).toBe(false);
  db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(now + 1000, fixture.id);
  advanceCivicPopulation(db, now);
  expect(
    db.prepare("SELECT 1 FROM civic_visit_evidence WHERE id='departed'").get(),
  ).toBeUndefined();
});
