import { expect, it } from 'vitest';
import { initializeInterleague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { regularSeries } from './game-milestones.ts';

it('matches full-calendar three-game series at breaks and shared-game boundaries', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 86, preset: 'full' });
  const games = db.prepare(`SELECT id,slate,calendar_slot,home_team_id,away_team_id
    FROM season_schedule WHERE calendar_season_id=? AND phase='regular'
    AND (home_team_id=? OR away_team_id=?) ORDER BY slate,calendar_slot`);
  const shared = db
    .prepare('SELECT * FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1')
    .get()!;
  for (const [season, team] of [
    [String(shared.season_id), String(shared.home_team_id)],
    [String(shared.away_season_id), String(shared.away_team_id)],
  ]) {
    const rows = games.all(season, team, team);
    const opponent = (row: (typeof rows)[number]) =>
      row.home_team_id === team ? row.away_team_id : row.home_team_id;
    for (const [index, row] of rows.entries()) {
      let start = index;
      let end = index;
      while (
        start > 0 &&
        Number(rows[start - 1].slate) + 1 === rows[start].slate &&
        opponent(rows[start - 1]) === opponent(row)
      )
        start--;
      while (
        end + 1 < rows.length &&
        Number(rows[end].slate) + 1 === rows[end + 1].slate &&
        opponent(rows[end + 1]) === opponent(row)
      )
        end++;
      const actual = regularSeries(db, season, String(row.id), team);
      expect(actual?.games.length === 3).toBe(end - start + 1 === 3);
      if (end - start + 1 === 3) {
        expect(actual?.games.map((game) => game.id)).toEqual(
          rows.slice(start, end + 1).map((game) => game.id),
        );
        expect(actual?.index).toBe(index - start);
      }
    }
  }
});
