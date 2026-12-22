import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { readGameUpdate, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { simulateGame } from '#simulation/game';
import { renameUmpire, saveUmpireAssignment } from './management.ts';
import { readUmpireGame, readUmpireProfile, readUmpireSeason } from './public-read.ts';
import { recordUmpireAudit } from './scorecard.ts';
import { freezeUmpire } from './selection.ts';

it('reserves distinct crews, replays frozen calls and retains a private-aware scorecard', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 27, preset: 'short' });
  const season = readSeason(db)!;
  const games = db
    .prepare(
      `SELECT id,slate,season_id AS seasonId,away_season_id AS awaySeasonId,
    home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games WHERE season_id=? AND slate=1 ORDER BY slot LIMIT 2`,
    )
    .all(season.id);
  expect(games).toHaveLength(2);
  const crews = db
    .prepare('SELECT id FROM umpire_crews WHERE league_id=? ORDER BY id')
    .all(season.leagueId);
  expect(crews.length).toBeGreaterThanOrEqual(2);
  saveUmpireAssignment(db, String(games[1]!.id), { crewId: crews[0]!.id });
  const freeze = (game: (typeof games)[number]) =>
    freezeGame(
      db,
      new Map([[season.id, season]]),
      game as unknown as Parameters<typeof freezeGame>[2],
      1,
      'standard-v26',
      { modifiers: false, quirks: false },
      1000,
    );
  const first = freeze(games[0]!);
  const second = freeze(games[1]!);
  expect(second.fixture.umpire?.crewId).toBe(crews[0]!.id);
  expect(first.fixture.umpire?.crewId).not.toBe(second.fixture.umpire?.crewId);
  for (const [game, frozen] of [
    [games[0]!, first],
    [games[1]!, second],
  ] as const) {
    const start = startGameWrite(String(game.id), frozen, createPlayback(frozen).snapshot());
    db.prepare(start.sql).run(...start.values);
  }
  expect(() => saveUmpireAssignment(db, String(games[1]!.id), { crewId: null })).toThrow();
  const live = createPlayback(first);
  for (let i = 0; i < 35 && live.snapshot().status === 'playing'; i++) live.advance();
  const resumed = createPlayback(JSON.parse(JSON.stringify(first)));
  for (let i = 0; i < 35 && resumed.snapshot().status === 'playing'; i++) resumed.advance();
  expect(resumed.snapshot()).toEqual(live.snapshot());
  while (live.snapshot().status === 'playing') live.advance();
  const final = live.snapshot();
  if (final.status !== 'final') throw new Error('Expected a final game.');
  expect(final.result.umpireCalls?.length).toBeGreaterThan(0);
  expect(final.result).toEqual(
    simulateGame(first.fixture, first.pitchers, first.tuning, first.engine),
  );
  db.prepare("UPDATE league_game_runs SET status='final',snapshot=? WHERE game_id=?").run(
    JSON.stringify(final),
    String(games[0]!.id),
  );
  recordUmpireAudit(db, String(games[0]!.id), 2000);
  recordUmpireAudit(db, String(games[0]!.id), 2000);
  const card = readUmpireGame(db, String(games[0]!.id));
  expect(card?.card.pitches).toBeGreaterThan(0);
  const crew = db
    .prepare('SELECT revision FROM umpire_crews WHERE id=?')
    .get(first.fixture.umpire!.crewId!);
  renameUmpire(db, first.fixture.umpire!.crewId!, { chief: 'New chief', revision: crew!.revision });
  const profile = readUmpireProfile(db, first.fixture.umpire!.crewId!)!;
  expect(profile.chief).toBe('New chief');
  expect(profile.career).toEqual({ games: 1, card: card!.card });
  expect(profile.seasons).toMatchObject([{ number: season.number, phase: 'regular', games: 1 }]);
  expect(readUmpireGame(db, String(games[0]!.id))?.chief).toBe(first.fixture.umpire!.chief);
  expect(readUmpireSeason(db, season.id).crews[0]?.chief).toBe(first.fixture.umpire!.chief);
  expect(readUmpireSeason(db, season.id).crews).toHaveLength(1);
  const visible = readGameUpdate(db, String(games[0]!.id))!.snapshot;
  expect(visible?.status === 'final' && visible.result.umpireArguments).toBeUndefined();
  expect(visible?.umpire).toBeUndefined();
  expect(visible?.umpireChief).toBe(first.fixture.umpire?.chief);
  expect(visible?.umpireChiefId).toBe(first.fixture.umpire?.crewId);
  db.prepare("UPDATE league_game_runs SET snapshot='{}',inputs='{}' WHERE game_id=?").run(
    String(games[0]!.id),
  );
  expect(readUmpireGame(db, String(games[0]!.id))).toEqual(card);
});

it('records durable scorecards through a complete accelerated season', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-umpires-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 29, preset: 'short' });
    const season = readSeason(db)!;
    const completed = await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'complete-season' },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    expect(completed).toBeGreaterThan(0);
    const cards = readUmpireSeason(db, season.id).crews;
    expect(cards.reduce((n, card) => n + card.games, 0)).toBe(completed);
    expect(cards.every(({ card }) => card.pitches > 0)).toBe(true);
    expect(
      db
        .prepare(
          "SELECT count(*) AS n FROM umpire_game_audits WHERE season_id=? AND phase='postseason'",
        )
        .get(season.id)?.n,
    ).toBeGreaterThan(0);
    expect(
      db.prepare('SELECT count(*) AS n FROM umpire_round_pools WHERE season_id=?').get(season.id)
        ?.n,
    ).toBeGreaterThan(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('freezes postseason draws around available crews and preserves manual choices', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 28, preset: 'short' });
  const season = readSeason(db)!;
  const games = db
    .prepare(
      `SELECT id,slate,season_id AS seasonId,away_season_id AS awaySeasonId,
    home_team_id AS homeId,away_team_id AS awayId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games WHERE season_id=? ORDER BY slate,slot`,
    )
    .all(season.id);
  const first = games[0]!;
  const second = games[1]!;
  const later = games.find((g) => Number(g.slate) > Number(first.slate))!;
  const freeze = (game: (typeof games)[number]) =>
    freezeGame(
      db,
      new Map([[season.id, season]]),
      game as unknown as Parameters<typeof freezeGame>[2],
      Number(game.slate),
      'standard-v26',
      { modifiers: false, quirks: false },
      1000,
    );
  const active = freeze(later);
  const start = startGameWrite(String(later.id), active, createPlayback(active).snapshot());
  db.prepare(start.sql).run(...start.values);
  const activeId = active.fixture.umpire!.crewId;
  const manual = db
    .prepare('SELECT id FROM umpire_crews WHERE league_id=? AND id<>? ORDER BY id LIMIT 1')
    .get(season.leagueId, activeId)!;
  db.prepare(
    "UPDATE scheduled_games SET phase='postseason',playoff_series='semifinal-1',playoff_game=1 WHERE id=?",
  ).run(first.id!);
  db.prepare(
    "UPDATE scheduled_games SET phase='postseason',playoff_series='semifinal-2',playoff_game=1 WHERE id=?",
  ).run(second.id!);
  saveUmpireAssignment(db, String(second.id), { crewId: manual.id });
  const selection = freezeUmpire(db, String(second.id), season.id, 1000, active.fixture);
  expect(selection.crewId).toBe(manual.id);
  expect(selection.postseason?.crews).toContain(manual.id);
  expect(selection.postseason?.crews).not.toContain(activeId);
  const frozen = { ...freeze(second), fixture: { ...active.fixture, umpire: selection } };
  const secondStart = startGameWrite(String(second.id), frozen, createPlayback(frozen).snapshot());
  db.prepare(secondStart.sql).run(...secondStart.values);
  const repeated = freezeUmpire(db, String(first.id), season.id, 2000, active.fixture);
  expect(repeated.postseason?.crews).toEqual(selection.postseason?.crews);
});
