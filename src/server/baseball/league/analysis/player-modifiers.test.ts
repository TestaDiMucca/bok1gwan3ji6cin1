import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { readPlayerModifierList, readPlayerModifiers } from './player-modifiers.ts';
import { readTeamModifiers } from './club-modifiers.ts';

it('uses the current club live form before its completed review', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE player_memberships(player_id TEXT,team_id TEXT,ended_at INTEGER);
    CREATE TABLE season_clubs(team_id TEXT,season_id TEXT);
    CREATE TABLE seasons(id TEXT,number INTEGER,schedule_published INTEGER);
    CREATE TABLE scheduled_games(id TEXT,home_team_id TEXT,away_team_id TEXT,season_id TEXT,away_season_id TEXT);
    CREATE TABLE league_game_runs(game_id TEXT,inputs TEXT,status TEXT);
    CREATE TABLE game_club_reviews(club_id TEXT,season_id TEXT,review TEXT);
    INSERT INTO player_memberships VALUES ('p','club',NULL),('q','club',NULL),('p','old',1);
    INSERT INTO season_clubs VALUES ('club','s'),('old','old-season');
    INSERT INTO seasons VALUES ('s',2,1),('old-season',1,1);
    INSERT INTO scheduled_games VALUES ('game','other','club','other-season','s');
  `);
  const hot = { kind: 'hot', magnitude: 0.2, remainingInnings: 4 };
  const cold = { kind: 'cold', magnitude: -0.1, remainingInnings: 2 };
  const subjects = (modifier: typeof hot) => ({
    p: { modifiers: [modifier] },
    q: { modifiers: [cold] },
    team: { modifiers: [cold] },
  });
  db.prepare('INSERT INTO game_club_reviews VALUES (?,?,?)').run(
    'club',
    's',
    JSON.stringify({ subjects: subjects(cold) }),
  );
  db.prepare('INSERT INTO league_game_runs VALUES (?,?,?)').run(
    'game',
    JSON.stringify({ analysis: { away: { subjects: subjects(hot) } } }),
    'live',
  );
  expect(readPlayerModifiers(db, 'p')).toEqual([hot]);
  expect(readPlayerModifierList(db, ['p', 'q', 'unsigned'])).toEqual({
    p: [hot],
    q: [cold],
    unsigned: [],
  });
  expect(readTeamModifiers(db, 'club')).toEqual([cold]);
  db.exec("UPDATE league_game_runs SET status='final'");
  expect(readPlayerModifiers(db, 'p')).toEqual([cold]);
  expect(readPlayerModifiers(db, 'unsigned')).toEqual([]);
  expect(readTeamModifiers(db, 'missing')).toEqual([]);
});
