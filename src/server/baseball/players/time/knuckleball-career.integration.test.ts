import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { readSpecialistCareerProtection } from './knuckleball-career.ts';

it('uses only regular games from the preceding world year for career protection', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE injury_game_exposure(game_id,player_id,club_id,world_year,pitching_outs);
    CREATE TABLE league_game_results(game_id,box_score,counts_stats);
    CREATE TABLE scheduled_games(id,home_team_id,phase);
  `);
  const addGame = (id: string, year: number, phase: string, outs: number, er: number | null) => {
    db.prepare('INSERT INTO injury_game_exposure VALUES(?,?,?,?,?)').run(
      id,
      'p',
      'away',
      year,
      outs,
    );
    db.prepare('INSERT INTO scheduled_games VALUES(?,?,?)').run(id, 'home', phase);
    const box = {
      away: { pitchingAppearances: [{ playerId: 'p', outs, details: { earnedRuns: er } }] },
    };
    db.prepare('INSERT INTO league_game_results VALUES(?,?,1)').run(id, JSON.stringify(box));
  };
  addGame('prior', 2024, 'regular', 60, 10);
  addGame('next', 2025, 'regular', 60, 20);
  addGame('playoff', 2024, 'postseason', 30, 20);
  const player = {
    id: 'p',
    name: 'Pitcher',
    quirks: [{ key: 'kbSpecialist', strength: 1 }],
  } as const;
  expect(readSpecialistCareerProtection(db, player, 2025)).toBeCloseTo(0.15);
  expect(readSpecialistCareerProtection(db, player, 2026)).toBe(0);
  addGame('unknown', 2024, 'regular', 3, null);
  expect(readSpecialistCareerProtection(db, player, 2025)).toBe(0);
});
