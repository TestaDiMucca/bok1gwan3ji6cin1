import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam } from '#models/exhibition';
import type { OppositionEvidence, OppositionReport } from '#models/opposition-report';
import { emptyOppositionEvidence } from '#server/baseball/statistics/summaries/opposition';

export function freezeOppositionReport(
  db: DatabaseSync,
  team: ExhibitionTeam,
  season: string,
  cutoff: number,
  opponent?: ExhibitionTeam,
): OppositionReport {
  const players = [...team.lineup, ...(team.available?.bench ?? []), team.startingPitcher];
  const rows = db
    .prepare(
      `WITH ranked AS (
    SELECT *, row_number() OVER (PARTITION BY player_id ORDER BY completed_at DESC,game_id DESC) AS n
    FROM stats_opposition_evidence
    WHERE season_id=? AND completed_at<=? AND player_id IN (SELECT value FROM json_each(?))
  ) SELECT player_id, sum(pitches) pitches,sum(shows) shows,sum(attempts) attempts,
    sum(contacts) contacts,sum(left_contacts) left_count,sum(right_contacts) right_count,
    sum(run_chances) run_chances,sum(run_attempts) run_attempts,
    sum(CASE WHEN n<=20 THEN pitches ELSE 0 END) recent_pitches,
    sum(CASE WHEN n<=20 THEN shows ELSE 0 END) recent_shows,
    sum(CASE WHEN n<=20 THEN attempts ELSE 0 END) recent_attempts,
    sum(CASE WHEN n<=20 THEN contacts ELSE 0 END) recent_contacts,
    sum(CASE WHEN n<=20 THEN left_contacts ELSE 0 END) recent_left,
    sum(CASE WHEN n<=20 THEN right_contacts ELSE 0 END) recent_right,
    sum(CASE WHEN n<=20 THEN run_chances ELSE 0 END) recent_run_chances,
    sum(CASE WHEN n<=20 THEN run_attempts ELSE 0 END) recent_run_attempts
    FROM ranked GROUP BY player_id`,
    )
    .all(season, cutoff, JSON.stringify(players.map(({ id }) => id)));
  const evidence = new Map(rows.map((row) => [String(row.player_id), row]));
  const counts = (row: Record<string, unknown>, recent: boolean): OppositionEvidence => ({
    pitches: Number(row[recent ? 'recent_pitches' : 'pitches']),
    shows: Number(row[recent ? 'recent_shows' : 'shows']),
    attempts: Number(row[recent ? 'recent_attempts' : 'attempts']),
    contacts: Number(row[recent ? 'recent_contacts' : 'contacts']),
    left: Number(row[recent ? 'recent_left' : 'left_count']),
    right: Number(row[recent ? 'recent_right' : 'right_count']),
    runChances: Number(row[recent ? 'recent_run_chances' : 'run_chances']),
    runAttempts: Number(row[recent ? 'recent_run_attempts' : 'run_attempts']),
  });
  return {
    version: 1,
    cutoff,
    ...(opponent && {
      pitchers: Object.fromEntries(
        [opponent.startingPitcher, ...(opponent.available?.relief ?? [])].map((pitcher) => {
          const sample = opponent.managerPitchingResearch?.[pitcher.id];
          return [
            pitcher.id,
            {
              name: pitcher.name,
              throws: pitcher.throws,
              opportunities: sample?.opportunities ?? 0,
              outRate: sample?.production ?? 0.68,
              reference: sample?.expected ?? 0.68,
            },
          ];
        }),
      ),
    }),
    players: Object.fromEntries(
      players.map((player) => {
        const row = evidence.get(player.id);
        const bats = 'bats' in player ? player.bats : undefined;
        return [
          player.id,
          {
            name: player.name,
            bats,
            season: row ? counts(row, false) : emptyOppositionEvidence(),
            recent: row ? counts(row, true) : emptyOppositionEvidence(),
          },
        ];
      }),
    ),
  };
}
