import type { DatabaseSync } from 'node:sqlite';
import { readManagedCohesion } from '#server/baseball/cohesion/roster';
import { frontOfficePolicyRecord } from '#server/baseball/offseason/windows/repository';
import { committedSalary } from '#server/baseball/offseason/finance/ledger';
import type { ManagedTeamIndicators } from '#models/management-indicators';

export function managedTeamIndicators(db: DatabaseSync) {
  const rows = db
    .prepare(
      `SELECT t.id,b.annual_budget AS budget,coalesce(o.ordinal + (p.champion_team_id IS NOT NULL),1) AS ordinal
     FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
     LEFT JOIN club_budgets b ON b.team_id=t.id
     LEFT JOIN club_season_ordinals o ON o.team_id=t.id AND o.ordinal=(SELECT max(ordinal) FROM club_season_ordinals WHERE team_id=t.id)
     LEFT JOIN season_playoffs p ON p.season_id=o.season_id
     WHERE l.competition_kind='ordinary' AND l.archived=0`,
    )
    .all();
  return Object.fromEntries(
    rows.map((row): [string, ManagedTeamIndicators] => {
      const id = String(row.id);
      const budget = Number(row.budget);
      return [
        id,
        {
          quirks: frontOfficePolicyRecord(db, id)
            .quirks.filter(({ strength }) => strength > 0)
            .map(({ key }) => key),
          cohesion: readManagedCohesion(db, id)?.band,
          salaryShare:
            budget > 0 ? committedSalary(db, id, Number(row.ordinal)) / budget : undefined,
        },
      ];
    }),
  );
}
