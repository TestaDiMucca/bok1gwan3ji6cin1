import { parkProfiles, parkHistory } from '#server/baseball/statistics/public/park-factors';
import type { DatabaseSync } from 'node:sqlite';
import type { ParkDetail } from '#models/park-detail';
import { readPark } from './repository.ts';
import { readCity } from '../repository.ts';
import { readPublicCityClubs } from '../clubs.ts';

export function parkDetail(db: DatabaseSync, id: string): ParkDetail | undefined {
  const park = readPark(db, id);
  const city = park && readCity(db, park.cityId);
  if (!park || !city) return;
  const totals = db
    .prepare(
      `SELECT count(*) AS games,coalesce(sum(a.admissions),0) AS admissions,
    coalesce(sum(t.milliunits),0) AS receipts FROM game_attendance a
    LEFT JOIN club_ticket_receipts t ON t.game_id=a.game_id WHERE a.park_id=?`,
    )
    .get(id)!;
  const factors = parkProfiles(db, id);
  return {
    factors,
    factorHistory: parkHistory(factors),
    park: { ...park, teams: undefined, maintenance: undefined },
    city: { id: city.id, name: city.name },
    teams: readPublicCityClubs(db, city.id, park.id),
    attendance: {
      games: Number(totals.games),
      admissions: Number(totals.admissions),
      ticketUnits: Number(totals.receipts) / 1000,
    },
  };
}
