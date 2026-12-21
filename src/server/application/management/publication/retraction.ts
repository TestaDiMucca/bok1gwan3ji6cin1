import type { DatabaseSync } from 'node:sqlite';
import type { SchedulingMode } from '#models/league/league';
import { conflict } from '#server/application/management/errors';
import { readDraft, writeDraft } from '#server/application/management/leagues/drafts';

export interface RetractableSeason {
  seasonId: string;
  leagueId: string;
  season: number;
  mode: SchedulingMode;
  openingDate: string | null;
  partnerSeasonId: string | null;
  partnerLeagueId: string | null;
}

function latest(db: DatabaseSync, leagueId: string) {
  return db
    .prepare(
      `SELECT id AS seasonId,league_id AS leagueId,number AS season,
    scheduling_mode AS mode,opening_date AS openingDate,partner_season_id AS partnerSeasonId,
    schedule_published AS published FROM seasons WHERE league_id=? ORDER BY number DESC LIMIT 1`,
    )
    .get(leagueId) as
    (Omit<RetractableSeason, 'partnerLeagueId'> & { published: number }) | undefined;
}

function eligible(db: DatabaseSync, ids: string[]) {
  const placeholders = ids.map(() => '?').join(',');
  const games = `SELECT id FROM scheduled_games WHERE season_id IN (${placeholders}) OR away_season_id IN (${placeholders})`;
  const seasonEvidence = [
    'SELECT 1 FROM seasons WHERE started_at IS NOT NULL AND id',
    'SELECT 1 FROM season_playoffs WHERE champion_team_id IS NOT NULL AND season_id',
    'SELECT 1 FROM player_sun_debuts WHERE season_id',
    'SELECT 1 FROM contract_season_credits WHERE season_id',
    'SELECT 1 FROM released_salary_obligations WHERE credited_season_id',
  ];
  if (seasonEvidence.some((sql) => db.prepare(`${sql} IN (${placeholders}) LIMIT 1`).get(...ids)))
    return false;
  for (const table of ['league_game_runs', 'league_game_results', 'player_injuries']) {
    const column = table === 'player_injuries' ? 'originating_game_id' : 'game_id';
    if (
      db.prepare(`SELECT 1 FROM ${table} WHERE ${column} IN (${games}) LIMIT 1`).get(...ids, ...ids)
    )
      return false;
  }
  return !db
    .prepare(
      `SELECT 1 FROM club_season_ordinals current
    JOIN club_season_ordinals later ON later.team_id=current.team_id AND later.ordinal>current.ordinal
    WHERE current.season_id IN (${placeholders}) LIMIT 1`,
    )
    .get(...ids);
}

export function readRetractableSeason(
  db: DatabaseSync,
  leagueId: string,
): RetractableSeason | null {
  const current = latest(db, leagueId);
  if (!current?.published) return null;
  let partnerLeagueId: string | null = null;
  const ids = [current.seasonId];
  if (current.partnerSeasonId) {
    const partner = db
      .prepare('SELECT league_id FROM seasons WHERE id=?')
      .get(current.partnerSeasonId);
    if (!partner) return null;
    partnerLeagueId = String(partner.league_id);
    const other = latest(db, partnerLeagueId);
    if (
      !other?.published ||
      other.seasonId !== current.partnerSeasonId ||
      other.partnerSeasonId !== current.seasonId
    )
      return null;
    ids.push(other.seasonId);
  }
  const placeholders = ids.map(() => '?').join(',');
  if (
    db
      .prepare(
        `SELECT 1 FROM seasons WHERE partner_season_id IN (${placeholders}) AND id NOT IN (${placeholders}) LIMIT 1`,
      )
      .get(...ids, ...ids)
  )
    return null;
  if (!eligible(db, ids)) return null;
  return {
    seasonId: current.seasonId,
    leagueId: current.leagueId,
    season: current.season,
    mode: current.mode,
    openingDate: current.openingDate,
    partnerSeasonId: current.partnerSeasonId,
    partnerLeagueId,
  };
}

function removeSeason(db: DatabaseSync, id: string) {
  db.prepare('DELETE FROM headline_announcements WHERE id=?').run('published:' + id);
  for (const table of [
    'league_clock',
    'season_playoffs',
    'club_season_ordinals',
    'coach_assignments',
    'season_clubs',
    'season_divisions',
  ])
    db.prepare(`DELETE FROM ${table} WHERE season_id=?`).run(id);
  db.prepare('DELETE FROM seasons WHERE id=?').run(id);
}

export function retractSeason(db: DatabaseSync, leagueId: string, seasonId: string, now: number) {
  db.exec('SAVEPOINT retract_publication');
  try {
    const current = readRetractableSeason(db, leagueId);
    if (!current || current.seasonId !== seasonId)
      conflict('Only the latest published season can be retracted before any game starts.');
    const leagueIds = [leagueId, ...(current.partnerLeagueId ? [current.partnerLeagueId] : [])];
    const seasonIds = [seasonId, ...(current.partnerSeasonId ? [current.partnerSeasonId] : [])];
    for (const id of leagueIds) {
      const draft = readDraft(db, id);
      writeDraft(db, id, draft.revision, draft.draft);
      db.prepare('INSERT OR IGNORE INTO league_publication_holds(league_id) VALUES(?)').run(id);
    }
    for (const id of seasonIds) {
      db.prepare('DELETE FROM scheduled_games WHERE season_id=? OR away_season_id=?').run(id, id);
      db.prepare('UPDATE seasons SET partner_season_id=NULL WHERE id=?').run(id);
    }
    for (const id of seasonIds) removeSeason(db, id);
    for (const id of leagueIds) {
      const previous = latest(db, id);
      if (previous)
        db.prepare(
          `UPDATE offseason_windows SET phase='ready',revision=revision+1,
        next_due=NULL,blocked_reason=NULL WHERE season_id=? AND phase='published'`,
        ).run(previous.seasonId);
    }
    db.exec('RELEASE retract_publication');
    return { leagueIds, seasonIds, retractedAt: now };
  } catch (error) {
    db.exec('ROLLBACK TO retract_publication; RELEASE retract_publication');
    throw error;
  }
}
