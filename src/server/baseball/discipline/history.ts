import type { DatabaseSync } from 'node:sqlite';
import type { DisciplineHistory } from '#models/discipline-history';

export function disciplineHistory(
  db: DatabaseSync,
  kind: 'player' | 'manager' | 'coach',
  id: string,
  privateDetails = false,
): DisciplineHistory[] {
  return db
    .prepare(
      `SELECT c.game_id,s.league_id,c.tactic,c.confirmed_at,c.games,c.served,c.returned_at,c.evidence
    FROM discipline_cases c JOIN seasons s ON s.id=c.season_id
    WHERE c.actor_kind=? AND c.actor_id=? ORDER BY c.confirmed_at DESC,c.id`,
    )
    .all(kind, id)
    .map((r) => ({
      gameId: String(r.game_id),
      leagueId: String(r.league_id),
      tactic: String(r.tactic) as DisciplineHistory['tactic'],
      confirmedAt: Number(r.confirmed_at),
      games: Number(r.games),
      served: Number(r.served),
      returnedAt: r.returned_at == null ? null : Number(r.returned_at),
      ...(privateDetails && { evidence: JSON.parse(String(r.evidence)) }),
    }));
}
