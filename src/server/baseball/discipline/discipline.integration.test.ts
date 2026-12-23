import { expect, it } from 'vitest';
import { gamePlayers } from '#helpers/game-players';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import {
  clubManagerOptions,
  readSeasonManager,
} from '#server/baseball/league/managers/assignments';
import { fillSeasonCoaches, seasonCoaches } from '#server/baseball/coaching/staff';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { resultWrite, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { createScorecard } from '#simulation/scoring/score-game';
import { effectiveManager, prepareInterims } from './interims.ts';
import { recordDiscipline } from './cases.ts';
import { saveTactics } from './tendencies.ts';
import { spectatorFixture } from '#server/baseball/simulation/games/spectator-fixture';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { resetDiscipline } from './reset.ts';
import { recordCoachCredits } from '#server/baseball/coaching/credits';
import { rollupManagerGame } from '#server/baseball/league/managers/summary';

it('confirms recorded use once, serves only games frozen after confirmation, and restores the manager', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 92, preset: 'short' });
  const season = readSeason(db)!;
  const games = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games WHERE season_id=? AND phase='regular' ORDER BY slate,slot`,
    )
    .all(season.id) as unknown as Parameters<typeof freezeGame>[2][];
  const first = games[0];
  const team = first.awayId;
  const later = games.filter(
    (game) => game.id !== first.id && (game.awayId === team || game.homeId === team),
  );
  const seasons = new Map([[season.id, season]]);
  const freeze = (game: typeof first) =>
    freezeGame(db, seasons, game, 1, undefined, { modifiers: true, quirks: true }, 100);
  const manager = readSeasonManager(db, season.id, team)!;
  db.prepare('UPDATE managers SET quirks=? WHERE id=?').run(
    JSON.stringify([{ key: 'signCoordinator', strength: 1 }]),
    manager.id,
  );
  inTransaction(db, () => fillSeasonCoaches(db, season.id, 100));
  const bench = seasonCoaches(db, season.id, team).bench!;
  const player = freeze(first).fixture.away.lineup[0].id;
  saveTactics(db, player, ['signStealing']);
  const base = freeze(first);
  const policy = base.fixture.discipline!.policy;
  const frozen = {
    ...base,
    fixture: {
      ...base.fixture,
      discipline: {
        ...base.fixture.discipline!,
        policy: {
          ...policy,
          detection: 1,
          use: { signStealing: 1, spitball: 0, peds: 0, pineTar: 0, batDoctoring: 0 },
        },
      },
    },
  };
  const alreadyFrozen = freeze(later[0]);
  expect(spectatorFixture(frozen.fixture).discipline).toBeUndefined();
  expect(
    spectatorFixture(frozen.fixture).away.manager?.quirks?.some(
      ({ key }) => key === 'signCoordinator',
    ),
  ).toBe(false);
  const playback = createLeaguePlayback(frozen);
  const start = startGameWrite(first.id, frozen, playback.snapshot());
  db.prepare(start.sql).run(...start.values);
  for (let i = 0; i < 3000 && playback.snapshot().status !== 'final'; i++) playback.advance();
  const final = playback.snapshot();
  if (final.status !== 'final') throw new Error('Game did not finish.');
  const result = resultWrite(first.id, final.result, 200);
  db.prepare(result.sql).run(...result.values);
  const operation = playback.reviewWrites(first.id).find((write) => 'disciplineGame' in write);
  if (!operation || !('disciplineGame' in operation)) throw new Error('Missing discipline review.');
  expect(operation.disciplineGame.uses).toContainEqual(
    expect.objectContaining({ actorId: player, managerId: manager.id }),
  );
  inTransaction(db, () => {
    recordDiscipline(db, first.id, operation.disciplineGame.uses);
    recordDiscipline(db, first.id, operation.disciplineGame.uses);
  });
  expect(
    db.prepare('SELECT count(*) AS n FROM discipline_cases WHERE game_id=?').get(first.id)?.n,
  ).toBe(2);
  expect(freeze(later[0]).fixture.discipline?.players[player].repeatFactor).toBe(
    policy.repeatUseMultiplier,
  );
  expect(alreadyFrozen.fixture.discipline?.players[player].repeatFactor).toBe(1);
  expect(alreadyFrozen.disciplineService?.some(({ actorId }) => actorId === player)).toBe(false);

  const finish = (game: typeof first, input: typeof base, forfeit = false) => {
    const snapshot = createLeaguePlayback(input).snapshot();
    const opening = startGameWrite(game.id, input, snapshot);
    db.prepare(opening.sql).run(...opening.values);
    const box = createScorecard(input.fixture, 5).boxScore();
    const write = resultWrite(
      game.id,
      {
        ...box,
        plays: [],
        ...(forfeit && {
          forfeit: {
            losingSide: 'away' as const,
            inning: 1,
            stage: 'pregame' as const,
            countsStats: false,
          },
        }),
      },
      300 + Number(game.id.length),
      undefined,
      snapshot,
    );
    db.prepare(write.sql).run(...write.values);
    inTransaction(db, () => recordDiscipline(db, game.id, []));
  };
  finish(later[0], alreadyFrozen);
  finish(later[1], freeze(later[1]), true);
  expect(db.prepare('SELECT count(*) AS n FROM discipline_credits').get()?.n).toBe(0);

  for (const game of later.slice(2, 12)) {
    inTransaction(db, () => prepareInterims(db, season.id, team));
    const input = freeze(game);
    const pending = db
      .prepare('SELECT 1 FROM discipline_cases WHERE actor_id=? AND served<games')
      .get(manager.id);
    if (pending) {
      const side = game.awayId === team ? 'away' : 'home';
      expect(input.fixture[side].actingCoachId).toBe(bench.id);
    }
    if (
      input.disciplineService?.some(
        ({ actorId, kind }) => actorId === player && kind === 'suspension',
      )
    )
      expect(
        gamePlayers(input.fixture[game.awayId === team ? 'away' : 'home']).some(
          ({ id }) => id === player,
        ),
      ).toBe(false);
    finish(game, input);
    if (pending) {
      inTransaction(db, () => {
        recordCoachCredits(db, game.id);
        rollupManagerGame(db, game.id);
      });
      expect(
        db.prepare('SELECT coach_id FROM coach_game_credits WHERE game_id=?').get(game.id)
          ?.coach_id,
      ).toBe(bench.id);
      expect(
        db
          .prepare('SELECT 1 FROM manager_stats WHERE team_id=? AND manager_id=? AND season_id=?')
          .get(team, manager.id, season.id),
      ).toBeUndefined();
    }
    const done = db.prepare('SELECT count(*) AS n FROM discipline_cases WHERE served<games').get();
    if (done?.n === 0) break;
  }
  expect(
    db.prepare('SELECT count(*) AS n FROM discipline_cases WHERE returned_at IS NOT NULL').get()?.n,
  ).toBe(2);
  inTransaction(db, () => prepareInterims(db, season.id, team));
  const next = later.at(-1)!;
  const restored = freeze(next);
  const side = next.awayId === team ? 'away' : 'home';
  expect(restored.fixture[side].manager?.id).toBe(manager.id);
  expect(restored.fixture.discipline?.players[player].checked).toContain('signStealing');
});

it('prepares and records discipline through the transactional world writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-discipline-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    initializeLeague(db, { seed: 93, preset: 'short' });
    const season = readSeason(db)!;
    const team = String(
      db.prepare('SELECT team_id FROM season_clubs WHERE season_id=? LIMIT 1').get(season.id)!
        .team_id,
    );
    await writer.write([
      { disciplinePrepare: [{ seasonId: season.id, teamId: team }] },
      { disciplineGame: { gameId: 'missing-game', uses: [] } },
    ]);
    const remaining = db
      .prepare(
        `SELECT count(*) AS n FROM discipline_tendencies d
      JOIN player_memberships m ON m.player_id=d.player_id
      WHERE m.team_id=? AND m.ended_at IS NULL AND d.tactics IS NULL`,
      )
      .get(team);
    expect(remaining?.n).toBe(0);
    const game = db
      .prepare(
        `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
      away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
      FROM scheduled_games WHERE season_id=? ORDER BY slate,slot LIMIT 1`,
      )
      .get(season.id) as unknown as Parameters<typeof freezeGame>[2];
    const frozen = freezeGame(db, new Map([[season.id, season]]), game, 1);
    const opening = createLeaguePlayback(frozen).snapshot();
    const start = startGameWrite(game.id, frozen, opening);
    const result = resultWrite(
      game.id,
      { ...createScorecard(frozen.fixture, 5).boxScore(), plays: [] },
      200,
    );
    await writer.write([start, result, { disciplineGame: { gameId: game.id, uses: [] } }]);
    expect(
      db.prepare('SELECT 1 FROM league_game_results WHERE game_id=?').get(game.id),
    ).toBeTruthy();
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('retries a neutral caretaker, reserves the interim manager, and restores the original', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 96, preset: 'short' });
  const season = readSeason(db)!;
  const game = db
    .prepare('SELECT id,away_team_id FROM scheduled_games WHERE season_id=? LIMIT 1')
    .get(season.id)!;
  const team = String(game.away_team_id);
  const original = readSeasonManager(db, season.id, team)!;
  const bench = seasonCoaches(db, season.id, team).bench;
  if (bench)
    db.prepare('UPDATE coach_assignments SET ended_at=1 WHERE coach_id=? AND ended_at IS NULL').run(
      bench.id,
    );
  db.prepare(
    `INSERT INTO discipline_cases(id,game_id,actor_id,actor_kind,tactic,season_id,team_id,confirmed_at,games,evidence)
    VALUES(?,?,?,'manager','signStealing',?,?,1,2,'{}')`,
  ).run('case', game.id, original.id, season.id, team);
  inTransaction(db, () => prepareInterims(db, season.id, team));
  const interim = effectiveManager(db, season.id, team).manager!;
  expect(interim.id).not.toBe(original.id);
  const other = String(
    db
      .prepare('SELECT team_id FROM season_clubs WHERE season_id=? AND team_id<>? LIMIT 1')
      .get(season.id, team)!.team_id,
  );
  expect(clubManagerOptions(db, other).some(({ id }) => id === interim.id)).toBe(false);
  db.prepare('UPDATE manager_time SET retirement_pending=1 WHERE manager_id<>?').run(original.id);
  inTransaction(db, () => prepareInterims(db, season.id, team));
  expect(effectiveManager(db, season.id, team).manager).toBeUndefined();
  db.prepare('UPDATE manager_time SET retirement_pending=0 WHERE manager_id=?').run(interim.id);
  inTransaction(db, () => prepareInterims(db, season.id, team));
  expect(effectiveManager(db, season.id, team).manager?.id).toBe(interim.id);
  db.prepare('UPDATE discipline_cases SET served=games,checks=0 WHERE id=?').run('case');
  inTransaction(db, () => prepareInterims(db, season.id, team));
  expect(effectiveManager(db, season.id, team).manager?.id).toBe(original.id);
  expect(db.prepare('SELECT 1 FROM discipline_interims WHERE team_id=?').get(team)).toBeUndefined();
});

it('serves overlapping cases in order, checks for 15 games, and resets their receipts', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 94, preset: 'full' });
  const season = readSeason(db)!;
  const games = db
    .prepare(
      `SELECT id,season_id AS seasonId,away_season_id AS awaySeasonId,
    away_team_id AS awayId,home_team_id AS homeId,scheduled_at AS scheduledAt,phase
    FROM scheduled_games WHERE season_id=? AND phase='regular' ORDER BY slate,slot`,
    )
    .all(season.id) as unknown as Parameters<typeof freezeGame>[2][];
  const first = games[0];
  const team = first.awayId;
  const clubGames = games.filter((g) => g.awayId === team || g.homeId === team).slice(0, 19);
  const freeze = (game: typeof first) =>
    freezeGame(
      db,
      new Map([[season.id, season]]),
      game,
      1,
      'standard-v23',
      { modifiers: true, quirks: true },
      100,
    );
  const finish = (game: typeof first, input: ReturnType<typeof freeze>) => {
    const opening = createLeaguePlayback(input).snapshot();
    const start = startGameWrite(game.id, input, opening);
    db.prepare(start.sql).run(...start.values);
    const result = resultWrite(
      game.id,
      { ...createScorecard(input.fixture, 5).boxScore(), plays: [] },
      200,
    );
    db.prepare(result.sql).run(...result.values);
  };
  const opening = freeze(first);
  const actor = opening.fixture.away.lineup[0].id;
  const source = {
    ...opening,
    fixture: {
      ...opening.fixture,
      discipline: {
        ...opening.fixture.discipline!,
        policy: { ...opening.fixture.discipline!.policy, detection: 1 },
      },
    },
  };
  finish(first, source);
  inTransaction(db, () =>
    recordDiscipline(db, first.id, [
      { actorId: actor, tactic: 'pineTar', side: 'away', checked: false },
      { actorId: actor, tactic: 'batDoctoring', side: 'away', checked: false },
    ]),
  );
  db.prepare('UPDATE discipline_cases SET games=1 WHERE actor_id=?').run(actor);
  const membership = db
    .prepare('SELECT team_id,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
    .get(actor)!;
  const farm = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='farm' LIMIT 1`,
    )
    .get()!;
  const move = db.prepare(
    'UPDATE player_memberships SET team_id=?,slot=? WHERE player_id=? AND ended_at IS NULL',
  );
  move.run(farm.id, 1000, actor);
  expect(freeze(clubGames[1]).disciplineService?.some(({ actorId }) => actorId === actor)).toBe(
    false,
  );
  const target = first.homeId;
  move.run(target, 1000, actor);
  const transferGame = games.find(
    (game) =>
      game.id !== first.id &&
      (game.awayId === target || game.homeId === target) &&
      game.awayId !== team &&
      game.homeId !== team,
  )!;
  db.prepare("UPDATE scheduled_games SET phase='postseason' WHERE id=?").run(transferGame.id);
  const postseason = freeze({ ...transferGame, phase: 'postseason' });
  expect(
    postseason.disciplineService?.some(
      ({ actorId, kind }) => actorId === actor && kind === 'suspension',
    ),
  ).toBe(true);
  finish(transferGame, postseason);
  inTransaction(db, () => recordDiscipline(db, transferGame.id, []));
  move.run(membership.team_id, membership.slot, actor);
  for (const [index, game] of clubGames.slice(1).entries()) {
    const input = freeze(game);
    const service = input.disciplineService?.filter(({ actorId }) => actorId === actor) ?? [];
    const cooldown = input.fixture.discipline?.players[actor]?.cooldown;
    if (index === 1) expect(cooldown).toMatchObject({ pineTar: 0, batDoctoring: 0 });
    if (index === 2) {
      expect(cooldown?.pineTar).toBeGreaterThan(0);
      expect(cooldown?.pineTar).toBeLessThan(1);
    }
    if (index === 16) expect(cooldown).toEqual({});
    if (index < 1) expect(service.map(({ kind }) => kind)).toEqual(['suspension']);
    else if (index < 16) expect(service.map(({ kind }) => kind)).toEqual(['check', 'check']);
    else expect(service).toEqual([]);
    finish(game, input);
    inTransaction(db, () => {
      recordDiscipline(db, game.id, []);
      recordDiscipline(db, game.id, []);
    });
  }
  expect(
    db.prepare("SELECT count(*) AS n FROM discipline_credits WHERE kind='suspension'").get()?.n,
  ).toBe(2);
  expect(
    db.prepare("SELECT count(*) AS n FROM discipline_credits WHERE kind='check'").get()?.n,
  ).toBe(30);
  inTransaction(db, () => resetDiscipline(db, [season.id]));
  expect(db.prepare('SELECT count(*) AS n FROM discipline_cases').get()?.n).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM discipline_credits').get()?.n).toBe(0);
});
