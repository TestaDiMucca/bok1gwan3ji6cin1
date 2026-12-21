import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { isSecondChanceEligible, readLowerClassExperience } from './experience.ts';

it('uses recorded older-class appearances and current lower assignments without inventing experience', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const link = db
    .prepare(
      'SELECT parent_team_id AS parent,farm_team_id AS farm FROM club_farm_links WHERE active=1 LIMIT 1',
    )
    .get()!;
  const player = String(
    db
      .prepare(
        'SELECT player_id AS id FROM player_memberships WHERE team_id=? AND ended_at IS NULL LIMIT 1',
      )
      .get(link.parent)!.id,
  );
  expect(readLowerClassExperience(db, [player], 'sun')[player]).toBe(false);
  db.prepare(
    "INSERT INTO stats_player_totals(season_id,phase,team_id,player_id,batting,pitching,batting_missing,pitching_missing) VALUES('continental-1','regular',?,?,?, '{}','{}','{}')",
  ).run(link.parent, player, '{"g":1}');
  db.prepare("UPDATE seasons SET classification='earth' WHERE id='continental-1'").run();
  expect(readLowerClassExperience(db, [player], 'sun')[player]).toBe(true);
  expect(readLowerClassExperience(db, [player], 'moon')[player]).toBe(false);
  db.prepare('DELETE FROM stats_player_totals WHERE player_id=?').run(player);
  db.prepare(
    'UPDATE player_memberships SET team_id=?,slot=99 WHERE player_id=? AND ended_at IS NULL',
  ).run(link.farm, player);
  expect(readLowerClassExperience(db, [player], 'sun')[player]).toBe(true);
  expect(isSecondChanceEligible({ quirks: [{ key: 'journeyman', strength: 0 }] }, false)).toBe(
    false,
  );
  expect(isSecondChanceEligible({ quirks: [{ key: 'journeyman', strength: 0.5 }] }, false)).toBe(
    true,
  );
});
