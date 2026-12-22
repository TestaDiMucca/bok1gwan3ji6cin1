import type { DatabaseSync } from 'node:sqlite';
import { conflict, invalid, missing, object } from '#server/application/management/errors';
import { readUmpireAudits } from './scorecard.ts';
import { selectionScores } from './selection.ts';

export function manageUmpires(db: DatabaseSync, now: number, leagueId?: string) {
  const leagues = db
    .prepare('SELECT id,name FROM leagues WHERE (? IS NULL OR id=?) ORDER BY name,id')
    .all(leagueId ?? null, leagueId ?? null);
  return leagues.map((league) => {
    const id = String(league.id);
    const season = db
      .prepare(
        `SELECT id FROM seasons WHERE league_id=? AND schedule_published=1
      ORDER BY number DESC LIMIT 1`,
      )
      .get(id);
    const regular = selectionScores(readUmpireAudits(db, id, now));
    const postseason = selectionScores(
      readUmpireAudits(db, id, now, season ? String(season.id) : ''),
    );
    const crews = db
      .prepare(
        'SELECT id,chief,portrait,revision FROM umpire_crews WHERE league_id=? ORDER BY chief,id',
      )
      .all(id)
      .map((c) => ({
        id: String(c.id),
        chief: String(c.chief),
        portrait: JSON.parse(String(c.portrait)),
        revision: Number(c.revision),
        regular: regular(String(c.id), false),
        postseason: postseason(String(c.id), true),
      }));
    const games = season
      ? db
          .prepare(
            `SELECT g.id,g.slate,g.slot,g.phase,o.crew_id AS crewId,
        a.name AS away,h.name AS home FROM scheduled_games g
      JOIN teams a ON a.id=g.away_team_id JOIN teams h ON h.id=g.home_team_id
      LEFT JOIN league_game_runs r ON r.game_id=g.id LEFT JOIN umpire_overrides o ON o.game_id=g.id
      WHERE g.season_id=? AND r.game_id IS NULL AND g.slate=(
        SELECT min(x.slate) FROM scheduled_games x LEFT JOIN league_game_runs y ON y.game_id=x.id
        WHERE x.season_id=g.season_id AND y.game_id IS NULL
      ) ORDER BY g.slot`,
          )
          .all(String(season.id))
      : [];
    return { id, name: String(league.name), crews, games };
  });
}

export function readManagedUmpire(db: DatabaseSync, id: string, now: number) {
  const row = db.prepare('SELECT league_id FROM umpire_crews WHERE id=?').get(id);
  if (!row) missing('Umpire not found.');
  const league = manageUmpires(db, now, String(row.league_id))[0];
  const crew = league?.crews.find((item) => item.id === id);
  if (!league || !crew) missing('Umpire not found.');
  return { ...crew, leagueId: league.id, leagueName: league.name };
}

export function renameUmpire(db: DatabaseSync, id: string, input: unknown) {
  const body = object(input);
  if (
    typeof body.chief !== 'string' ||
    !body.chief.trim() ||
    body.chief.trim().length > 100 ||
    !Number.isSafeInteger(body.revision)
  )
    invalid('Enter a valid chief name and revision.');
  const result = db
    .prepare('UPDATE umpire_crews SET chief=?,revision=revision+1 WHERE id=? AND revision=?')
    .run(body.chief.trim(), id, Number(body.revision));
  if (!result.changes) conflict('This crew has changed. Reload and try again.');
  return { ok: true };
}

export function saveUmpireAssignment(db: DatabaseSync, gameId: string, input: unknown) {
  const body = object(input);
  if (body.crewId !== null && typeof body.crewId !== 'string')
    invalid('Choose a crew or automatic assignment.');
  const game = db
    .prepare(
      `SELECT g.season_id,g.slate,s.league_id FROM scheduled_games g
    JOIN seasons s ON s.id=g.season_id LEFT JOIN league_game_runs r ON r.game_id=g.id
    WHERE g.id=? AND r.game_id IS NULL`,
    )
    .get(gameId);
  if (!game) conflict('This game has already started or no longer exists.');
  if (body.crewId === null) {
    db.prepare('DELETE FROM umpire_overrides WHERE game_id=?').run(gameId);
    return { ok: true };
  }
  if (
    !db
      .prepare('SELECT 1 FROM umpire_crews WHERE id=? AND league_id=?')
      .get(body.crewId, String(game.league_id))
  )
    invalid('Choose a crew from this league.');
  if (
    db
      .prepare(
        `SELECT 1 FROM umpire_overrides o JOIN scheduled_games g ON g.id=o.game_id
      WHERE o.crew_id=? AND g.season_id=? AND g.slate=? AND g.id<>?
    UNION ALL SELECT 1 FROM umpire_assignments WHERE crew_id=?
      AND (ended_at IS NULL OR (season_id=? AND slate=?)) AND game_id<>? LIMIT 1`,
      )
      .get(
        body.crewId,
        String(game.season_id),
        Number(game.slate),
        gameId,
        body.crewId,
        String(game.season_id),
        Number(game.slate),
        gameId,
      )
  )
    conflict('This crew is already assigned to another game in the slate.');
  const pool = db
    .prepare(
      `SELECT crews FROM umpire_round_pools WHERE season_id=?
    AND round=(SELECT CASE WHEN playoff_series LIKE 'semifinal%' THEN 'semifinal' ELSE 'final' END
      FROM scheduled_games WHERE id=? AND phase='postseason')`,
    )
    .get(String(game.season_id), gameId);
  if (pool && !(JSON.parse(String(pool.crews)) as string[]).includes(body.crewId))
    conflict('Choose a crew from the frozen postseason pool.');
  const round = db
    .prepare(
      `SELECT CASE WHEN playoff_series LIKE 'semifinal%' THEN 'semifinal' ELSE 'final' END AS round
    FROM scheduled_games WHERE id=? AND phase='postseason'`,
    )
    .get(gameId);
  if (round && !pool) {
    const choices = db
      .prepare(
        `SELECT DISTINCT o.crew_id FROM umpire_overrides o
      JOIN scheduled_games g ON g.id=o.game_id WHERE g.season_id=? AND g.id<>? AND g.phase='postseason'
      AND CASE WHEN g.playoff_series LIKE 'semifinal%' THEN 'semifinal' ELSE 'final' END=?`,
      )
      .all(String(game.season_id), gameId, String(round.round))
      .map((r) => String(r.crew_id));
    if (!choices.includes(body.crewId) && choices.length >= 4)
      conflict('The round already has four crew choices.');
  }
  db.prepare(
    `INSERT INTO umpire_overrides(game_id,crew_id) VALUES(?,?)
    ON CONFLICT(game_id) DO UPDATE SET crew_id=excluded.crew_id`,
  ).run(gameId, body.crewId);
  return { ok: true };
}
