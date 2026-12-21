import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { differentiationPolicy } from '#data/differentiation/policy';
import { gamePlayers } from '#helpers/game-players';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { runtimeBatter } from '#simulation/differentiation/runtime';
import type { LineupPlayer } from '#models/exhibition';
import { exhibitionFixture } from '#fixtures/exhibition';
import { createScorecard } from '#simulation/scoring/score-game';
import { freezeGame } from './freeze-game.ts';
import { readSeasonAppearanceForms } from './season-appearances.ts';

it('backfills committed pre-feature appearances once and leaves opening quirks expired on adoption', () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-appearance-adoption-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 775, preset: 'full' });
    const season = readSeason(db)!;
    const first = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,home_team_id AS homeId,
      away_team_id AS awayId,scheduled_at AS scheduledAt,phase FROM scheduled_games WHERE slate=9 ORDER BY id LIMIT 1`,
      )
      .get()!;
    const opening = freezeGame(
      db,
      new Map([[season.id, season]]),
      first as unknown as Parameters<typeof freezeGame>[2],
      9,
      'differentiation-v1',
    );
    const priorGames = db
      .prepare(
        `SELECT id FROM scheduled_games WHERE slate<=8
      AND (home_team_id=? OR away_team_id=?) ORDER BY slate LIMIT 8`,
      )
      .all(first.awayId, first.awayId);
    expect(priorGames).toHaveLength(8);
    const run = db.prepare(`INSERT INTO league_game_runs
      (game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
      VALUES(?,?,'{}',0,'final',9,'home',0,0,0,0,0,0)`);
    const result = db.prepare(`INSERT INTO league_game_results
      (game_id,completed_at,box_score,home_runs_by_batter) VALUES(?,0,?,'{}')`);
    const box = createScorecard(exhibitionFixture, 4).boxScore();
    for (const game of priorGames) {
      // Legacy games have frozen lineups and results but no club review.
      run.run(
        game.id,
        JSON.stringify({ fixture: { home: opening.fixture.away, away: opening.fixture.away } }),
      );
      result.run(
        game.id,
        JSON.stringify({
          ...box,
          away: { ...box.away, pitching: { ...box.away.pitching, pitches: 1 } },
        }),
      );
    }
    const oldInputs = db
      .prepare('SELECT game_id,inputs FROM league_game_runs ORDER BY game_id')
      .all();
    const forms = readSeasonAppearanceForms(db, String(first.awayId), season.id);
    const player = db
      .prepare(
        "SELECT id FROM club_roster WHERE team_id=? AND role='batter' AND retired=0 ORDER BY slot",
      )
      .all(first.awayId)
      .find(({ id }) => (forms[String(id)]?.appearances ?? 0) >= 8)!;
    expect(player).toBeDefined();
    db.prepare("UPDATE players SET player=json_set(player,'$.quirks',json(?)) WHERE id=?").run(
      JSON.stringify([{ key: 'hotStarter', strength: 1 }]),
      player.id,
    );
    const frozen = freezeGame(
      db,
      new Map([[season.id, season]]),
      first as unknown as Parameters<typeof freezeGame>[2],
      9,
      'differentiation-v1',
    );
    const batter = gamePlayers(frozen.fixture.away).find(
      ({ id }) => id === player.id,
    ) as LineupPlayer;
    expect(batter.seasonAppearances).toBeGreaterThanOrEqual(8);
    const neutralTeam = { ...frozen.fixture.away, modifiers: [] };
    const subject = { ...batter, modifiers: [], pepTalk: undefined };
    expect(
      runtimeBatter(subject, neutralTeam, 1, false, differentiationPolicy).battingProfile,
    ).toEqual(
      runtimeBatter({ ...subject, quirks: [] }, neutralTeam, 1, false, differentiationPolicy)
        .battingProfile,
    );
    expect(readSeasonAppearanceForms(db, String(first.awayId), 'new-season')).toEqual({});
    expect(
      db.prepare('SELECT game_id,inputs FROM league_game_runs ORDER BY game_id').all(),
    ).toEqual(oldInputs);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
