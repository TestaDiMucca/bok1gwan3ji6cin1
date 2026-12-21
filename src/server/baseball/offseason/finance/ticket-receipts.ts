import type { DatabaseSync } from 'node:sqlite';

// Each admission earns one thousandth of a funding unit.
const admissionsPerUnit = 1000;

export function recordTicketReceipt(
  db: DatabaseSync,
  game: string,
  club: string,
  admissions: number,
) {
  db.prepare('INSERT INTO club_ticket_receipts(game_id,team_id,milliunits) VALUES(?,?,?)').run(
    game,
    club,
    admissions,
  );
}

export function readCityTicketReceipts(db: DatabaseSync, city: string) {
  return db
    .prepare(
      `SELECT t.team_id AS teamId,coalesce(teams.name,max(a.club)) AS club,sum(t.milliunits) AS income
    FROM club_ticket_receipts t JOIN game_attendance a ON a.game_id=t.game_id
    LEFT JOIN teams ON teams.id=t.team_id WHERE a.city_id=? GROUP BY t.team_id ORDER BY club,t.team_id`,
    )
    .all(city)
    .map(({ teamId, club, income }) => ({
      teamId: String(teamId),
      club: String(club),
      units: Number(income) / admissionsPerUnit,
    }));
}
