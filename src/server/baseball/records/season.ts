import type { DatabaseSync } from 'node:sqlite';
import type { RecordKind, RecordTier } from '#models/records';
import { saveCandidates, type Candidate } from './store.ts';
import { recordGame, refreshRecordSubject } from './game.ts';
import type { GamePhase } from '#models/league/league';
import { recordScope, splitRecordScope, type RecordScope } from './scope.ts';
import type { LeagueEcosystem } from '#models/league/ecosystem';

/** Publish season records after the championship and all game records are saved. */
export function recordSeasonStats(db: DatabaseSync, season: string) {
  if (!db.isTransaction) throw new Error('Records require a writer transaction.');
  const row = db
    .prepare(
      `SELECT s.classification,s.ecosystem,s.league_id FROM seasons s
    JOIN leagues l ON l.id=s.league_id JOIN season_playoffs p ON p.season_id=s.id
    WHERE s.id=? AND l.competition_kind='ordinary' AND p.champion_team_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
        LEFT JOIN record_game_receipts x ON x.game_id=r.game_id WHERE g.calendar_season_id=s.id AND x.game_id IS NULL)`,
    )
    .get(season);
  if (
    !row ||
    !db
      .prepare('INSERT INTO record_season_stats_receipts VALUES(?) ON CONFLICT DO NOTHING')
      .run(season).changes
  )
    return;
  const tier = recordScope(row.classification as RecordTier, row.ecosystem as LeagueEcosystem);
  const league = String(row.league_id);
  const candidates: Candidate[] = [];
  for (const phase of ['regular', 'postseason'] as const) {
    const teams = db
      .prepare(
        `SELECT c.kind,c.value,t.team_id FROM season_clubs t JOIN record_counts c
      ON c.subject_id=json_array(t.season_id,t.team_id) AND c.tier=? AND c.phase=?
      WHERE t.season_id=? AND c.kind IN ('teamWins','teamLosses','teamRuns','teamRunsAllowed')`,
      )
      .all(tier, phase, season);
    for (const t of teams)
      candidates.push({
        tier,
        phase,
        league,
        season,
        kind: t.kind as RecordKind,
        key: JSON.stringify([season, t.team_id]),
        type: 'team',
        subject: String(t.team_id),
        value: Number(t.value),
      });
    addPlayerSeasonRecords(db, candidates, tier, phase, league, season);
  }
  saveCandidates(db, candidates);
}

function addPlayerSeasonRecords(
  db: DatabaseSync,
  out: Candidate[],
  tier: RecordScope,
  phase: GamePhase,
  league: string,
  season: string,
) {
  const players = db
    .prepare(
      `SELECT p.player_id,
    CASE WHEN sum(coalesce(batting_missing ->> '$.h',0))=0 THEN sum(coalesce(batting ->> '$.h',0)) END hits,
    CASE WHEN sum(coalesce(batting_missing ->> '$.hr',0))=0 THEN sum(coalesce(batting ->> '$.hr',0)) END homeRuns,
    CASE WHEN sum(coalesce(batting_missing ->> '$.rbi',0))=0 THEN sum(coalesce(batting ->> '$.rbi',0)) END rbi,
    CASE WHEN sum(coalesce(batting_missing ->> '$.so',0))=0 THEN sum(coalesce(batting ->> '$.so',0)) END battingStrikeouts,
    CASE WHEN sum(coalesce(pitching_missing ->> '$.so',0))=0 THEN sum(coalesce(pitching ->> '$.so',0)) END pitchingStrikeouts,
    CASE WHEN sum(coalesce(pitching_missing ->> '$.outs',0))=0 THEN sum(coalesce(pitching ->> '$.outs',0)) END outs,
    max(coalesce(c.value,0)) appearances
    FROM stats_player_totals p LEFT JOIN record_counts c ON c.tier=? AND c.phase=p.phase AND c.kind='appearances'
      AND c.subject_id=json_array(p.season_id,p.player_id)
    WHERE p.season_id=? AND p.phase=? GROUP BY p.player_id`,
    )
    .all(tier, season, phase);
  for (const p of players)
    for (const kind of [
      'hits',
      'homeRuns',
      'rbi',
      'battingStrikeouts',
      'pitchingStrikeouts',
      'outs',
      'appearances',
    ] as const)
      if (Number(p[kind]) > 0)
        out.push({
          tier,
          phase,
          league,
          season,
          kind,
          key: JSON.stringify([season, p.player_id]),
          type: 'player',
          subject: String(p.player_id),
          value: Number(p[kind]),
        });
}

/** Count only recorded player awards and championship rings. */
export function recordSeasonAwards(db: DatabaseSync, season: string) {
  if (!db.isTransaction) throw new Error('Records require a writer transaction.');
  const row = db
    .prepare(
      `SELECT s.classification,s.ecosystem,s.league_id FROM seasons s JOIN leagues l ON l.id=s.league_id
    WHERE s.id=? AND l.competition_kind='ordinary'`,
    )
    .get(season);
  if (
    !row ||
    !db.prepare('INSERT INTO record_season_receipts VALUES(?) ON CONFLICT DO NOTHING').run(season)
      .changes
  )
    return;
  const tier = recordScope(
    String(row.classification) as RecordTier,
    row.ecosystem as LeagueEcosystem,
  );
  const players = db
    .prepare(
      `SELECT DISTINCT recipient_id FROM season_awards
    WHERE season_id=? AND recipient_type='player'`,
    )
    .all(season);
  const count = db.prepare(`SELECT sum(a.category='championshipRing') championships,
    sum(a.category<>'championshipRing') awards FROM season_awards a JOIN seasons s ON s.id=a.season_id
    JOIN leagues l ON l.id=s.league_id WHERE a.recipient_type='player' AND a.recipient_id=?
      AND s.classification=? AND s.ecosystem=? AND l.competition_kind='ordinary'`);
  const candidates: Candidate[] = [];
  for (const { recipient_id } of players) {
    const player = String(recipient_id);
    const scope = splitRecordScope(tier);
    const totals = count.get(player, scope.tier, scope.ecosystem)!;
    for (const kind of ['awards', 'championships'] as const)
      candidates.push({
        tier,
        phase: 'regular',
        kind,
        key: player,
        type: 'player',
        subject: player,
        league: String(row.league_id),
        value: Number(totals[kind] ?? 0),
      });
  }
  saveCandidates(db, candidates);
}

/** Process a small batch after the ordinary statistics backfill. */
export function backfillRecords(db: DatabaseSync, limit = 5) {
  const games = db
    .prepare(
      `SELECT r.game_id FROM league_game_results r
    JOIN scheduled_games g ON g.id=r.game_id JOIN seasons s ON s.id=g.season_id
    LEFT JOIN record_game_receipts x ON x.game_id=r.game_id
    WHERE x.game_id IS NULL ORDER BY s.number,g.slate,g.slot,g.id LIMIT ?`,
    )
    .all(limit);
  for (const { game_id } of games) recordGame(db, String(game_id));
  if (games.length) return;
  const completed = db
    .prepare(
      `SELECT p.season_id FROM season_playoffs p JOIN seasons s ON s.id=p.season_id
    JOIN leagues l ON l.id=s.league_id LEFT JOIN record_season_stats_receipts x ON x.season_id=p.season_id
    WHERE p.champion_team_id IS NOT NULL AND l.competition_kind='ordinary' AND x.season_id IS NULL LIMIT ?`,
    )
    .all(limit);
  for (const { season_id } of completed) recordSeasonStats(db, String(season_id));
  if (completed.length) return;
  const seasons = db
    .prepare(
      `SELECT a.season_id FROM award_runs a JOIN seasons s ON s.id=a.season_id
    JOIN leagues l ON l.id=s.league_id LEFT JOIN record_season_receipts x ON x.season_id=a.season_id
    WHERE a.status='complete' AND l.competition_kind='ordinary' AND x.season_id IS NULL LIMIT ?`,
    )
    .all(limit);
  for (const { season_id } of seasons) recordSeasonAwards(db, String(season_id));
  if (seasons.length) return;
  const progress = db
    .prepare('SELECT cursor,ready FROM record_streak_rebuild WHERE singleton=1')
    .get()!;
  if (progress.ready) return;
  const subjects = db
    .prepare(
      `SELECT * FROM (
    SELECT DISTINCT tier,phase,league_id,subject_type,subject_id,
      json_array(tier,phase,league_id,subject_type,subject_id) AS cursor
    FROM record_candidates WHERE kind IN ('winStreak','lossStreak','hittingStreak','reachingStreak','scorelessStreak','qualityStreak')
    ) WHERE cursor>? ORDER BY cursor LIMIT ?`,
    )
    .all(String(progress.cursor), limit);
  for (const subject of subjects)
    refreshRecordSubject(
      db,
      subject.tier as RecordScope,
      subject.phase as GamePhase,
      String(subject.league_id),
      subject.subject_type as 'team' | 'player',
      String(subject.subject_id),
    );
  db.prepare('UPDATE record_streak_rebuild SET cursor=?,ready=? WHERE singleton=1').run(
    String(subjects.at(-1)?.cursor ?? progress.cursor),
    Number(subjects.length < limit),
  );
}

export function recordsPending(db: DatabaseSync) {
  return Boolean(
    !db.prepare('SELECT ready FROM record_streak_rebuild WHERE singleton=1').get()?.ready ||
    db
      .prepare(
        `SELECT 1 FROM season_playoffs p
      JOIN seasons s ON s.id=p.season_id JOIN leagues l ON l.id=s.league_id
      LEFT JOIN record_season_stats_receipts x ON x.season_id=p.season_id
      WHERE p.champion_team_id IS NOT NULL AND l.competition_kind='ordinary' AND x.season_id IS NULL LIMIT 1`,
      )
      .get() ||
    db
      .prepare(
        `SELECT 1 FROM league_game_results r LEFT JOIN record_game_receipts x ON x.game_id=r.game_id
    WHERE x.game_id IS NULL LIMIT 1`,
      )
      .get() ||
    db
      .prepare(
        `SELECT 1 FROM award_runs a
    JOIN seasons s ON s.id=a.season_id JOIN leagues l ON l.id=s.league_id
    LEFT JOIN record_season_receipts x ON x.season_id=a.season_id
    WHERE a.status='complete' AND l.competition_kind='ordinary' AND x.season_id IS NULL LIMIT 1`,
      )
      .get(),
  );
}
