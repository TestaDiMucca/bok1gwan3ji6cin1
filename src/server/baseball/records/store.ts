import type { DatabaseSync } from 'node:sqlite';
import type { RecordKind, RecordLeader } from '#models/records';
import type { GamePhase } from '#models/league/league';
import { displayPlayerName } from '#server/baseball/players/display-name';
import type { Player } from '#models/exhibition';
import type { RecordScope } from './scope.ts';

export interface Candidate {
  tier: RecordScope;
  phase: GamePhase;
  kind: RecordKind;
  key: string;
  type: RecordLeader['subject']['type'];
  subject: string;
  league: string;
  season?: string;
  value: number;
}

/** Rebuild records from the remaining finals after a world reset. */
export function resetRecords(db: DatabaseSync) {
  if (!db.isTransaction) throw new Error('Records require a writer transaction.');
  db.exec(`DELETE FROM record_leaders; DELETE FROM record_candidates; DELETE FROM record_counts;
    DELETE FROM record_game_receipts; DELETE FROM record_season_receipts;
    DELETE FROM record_season_stats_receipts;
    UPDATE record_streak_rebuild SET cursor='',ready=0 WHERE singleton=1`);
}

/** Refresh only the affected leaders after all candidates in a write have changed. */
export function saveCandidates(db: DatabaseSync, candidates: readonly Candidate[]) {
  const put = db.prepare(`INSERT INTO record_candidates VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(tier,phase,kind,candidate_id) DO UPDATE SET value=excluded.value,
      league_id=excluded.league_id,season_id=excluded.season_id`);
  const remove = db.prepare(
    'DELETE FROM record_candidates WHERE tier=? AND phase=? AND kind=? AND candidate_id=?',
  );
  const changed = new Map<string, Candidate>();
  for (const c of candidates) {
    if (c.value > 0)
      put.run(
        c.tier,
        c.phase,
        c.kind,
        c.key,
        c.type,
        c.subject,
        c.league,
        c.season ?? null,
        c.value,
      );
    else remove.run(c.tier, c.phase, c.kind, c.key);
    changed.set(`${c.tier}/${c.phase}/${c.kind}`, c);
  }
  const leader = db.prepare(`INSERT INTO record_leaders(tier,phase,kind,candidate_id)
    SELECT tier,phase,kind,candidate_id FROM record_candidates
    WHERE tier=? AND phase=? AND kind=? AND (subject_type<>'player' OR EXISTS (
      SELECT 1 FROM players p WHERE p.id=subject_id AND p.public_known=1))
    ORDER BY value DESC,candidate_id LIMIT 1
    ON CONFLICT(tier,phase,kind) DO UPDATE SET candidate_id=excluded.candidate_id`);
  const clear = db.prepare('DELETE FROM record_leaders WHERE tier=? AND phase=? AND kind=?');
  for (const { tier, phase, kind } of changed.values()) {
    clear.run(tier, phase, kind);
    leader.run(tier, phase, kind);
  }
}

export function readRecordLeaders(
  db: DatabaseSync,
  tier: RecordScope,
  phase: GamePhase,
): RecordLeader[] {
  return db
    .prepare(
      `SELECT c.*,p.player,t.name AS team_name,s.display_name,s.number,
      t.logo_id AS team_logo,t.primary_color AS team_primary,t.secondary_color AS team_secondary,
      league.logo_id AS league_logo,league.color AS league_color,
      away.name AS away_name,home.name AS home_name,
      CASE WHEN c.kind='inningRuns' AND c.subject_type='game' AND json_valid(c.candidate_id)
        THEN CASE json_extract(c.candidate_id,'$[1]') WHEN 'away' THEN g.away_team_id WHEN 'home' THEN g.home_team_id END END AS game_team_id
    FROM record_leaders l JOIN record_candidates c USING(tier,phase,kind,candidate_id)
    LEFT JOIN players p ON c.subject_type='player' AND p.id=c.subject_id AND p.public_known=1
    LEFT JOIN teams t ON c.subject_type='team' AND t.id=c.subject_id
    LEFT JOIN seasons s ON s.id=c.season_id
    LEFT JOIN leagues league ON league.id=c.league_id
    LEFT JOIN scheduled_games g ON c.subject_type='game' AND g.id=c.subject_id
    LEFT JOIN teams away ON away.id=g.away_team_id LEFT JOIN teams home ON home.id=g.home_team_id
    WHERE l.tier=? AND l.phase=? AND (c.subject_type<>'player' OR p.id IS NOT NULL)`,
    )
    .all(tier, phase)
    .map((r) => {
      const type = String(r.subject_type) as RecordLeader['subject']['type'];
      const name =
        type === 'player'
          ? displayPlayerName(JSON.parse(String(r.player)) as Player).name
          : type === 'team'
            ? String(r.team_name)
            : `${String(r.away_name)} @ ${String(r.home_name)}`;
      return {
        kind: String(r.kind) as RecordKind,
        value: Number(r.value),
        subject: { type, id: String(r.subject_id), name },
        leagueId: String(r.league_id),
        ...(r.game_team_id && { teamId: String(r.game_team_id) }),
        ...(type === 'team' && {
          identity: {
            logoId: r.team_logo as string | null,
            primaryColor: String(r.team_primary),
            secondaryColor: String(r.team_secondary),
          },
        }),
        ...(type === 'game' && {
          identity: {
            logoId: r.league_logo as string | null,
            color: String(r.league_color),
          },
        }),
        ...(r.season_id && {
          seasonName: String(r.display_name ?? `Season ${r.number}`),
          seasonNumber: Number(r.number),
        }),
      };
    });
}
