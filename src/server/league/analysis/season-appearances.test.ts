import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { differentiationPolicy } from '#data/differentiation/policy';
import { gamePlayers } from '#helpers/game-players';
import { initializeLeague, readSeason } from '#server/league/repository';
import { fastForwardLeague } from '#server/league/running/slate-runner';
import { openLeagueDatabase } from '#server/storage/database';
import { runtimeBatter } from '#simulation/differentiation/runtime';
import type { LineupPlayer } from '#models/exhibition';
import { freezeGame } from './freeze-game.ts';
import { readSeasonAppearanceForms } from './season-appearances.ts';

it('backfills committed pre-feature appearances once and leaves opening quirks expired on adoption', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-appearance-adoption-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 775, preset: 'full' });
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate: 8 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const oldInputs = db
      .prepare('SELECT game_id,inputs FROM league_game_runs ORDER BY game_id')
      .all();
    db.exec('DELETE FROM game_club_reviews');
    const season = readSeason(db)!;
    const first = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,home_team_id AS homeId,
      away_team_id AS awayId,scheduled_at AS scheduledAt,phase FROM scheduled_games WHERE slate=9 ORDER BY id LIMIT 1`,
      )
      .get()!;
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
}, 15_000);
