import type { DatabaseSync } from 'node:sqlite';
import type { SeasonDraft } from '#models/management';
import { StartingCardUnavailable } from '#errors/custom-errors';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { readTeamRoster } from '#server/baseball/league/repository';
import { startingCard } from '#server/baseball/league/game/starting-card';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { invalid } from '#server/application/management/errors';
import type { FarmLink } from '#models/farms';
import { sharesFarmOrganization } from '#server/baseball/farms/affiliations/policy';
import { medicalReserveCount } from '#server/baseball/players/medical-reserves';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';

export function verifySeasonReadiness(db: DatabaseSync, draft: SeasonDraft): void {
  const teams = draft.divisions.flatMap(({ teams: clubs }) => clubs);
  const active =
    db.prepare(`SELECT p.id,p.role,c.team_id AS employer,c.start_club_season_ordinal AS start,
      c.seasons FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
      LEFT JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
      WHERE m.team_id=? AND p.retired=0 ORDER BY p.id`);
  const links = db
    .prepare(
      'SELECT parent_team_id AS parentTeamId,farm_team_id AS farmTeamId,kind,active FROM club_farm_links',
    )
    .all()
    .map((row) => ({
      parentTeamId: String(row.parentTeamId),
      farmTeamId: String(row.farmTeamId),
      kind: String(row.kind) as FarmLink['kind'],
      active: Boolean(row.active),
    }));
  const offers = db.prepare(
    "SELECT 1 FROM offseason_offers WHERE team_id=? AND status='live' LIMIT 1",
  );
  for (const team of teams) {
    const players = active.all(team.id) as Array<{
      id: string;
      role: 'batter' | 'pitcher';
      employer: string | null;
      start: number | null;
      seasons: number | null;
    }>;
    if (
      players.some((player) => {
        if (!player.employer || player.start === null || player.seasons === null) return true;
        if (!sharesFarmOrganization(player.employer, team.id, links)) return true;
        const employerOrdinal = signingOrdinal(db, player.employer);
        return employerOrdinal < player.start || employerOrdinal >= player.start + player.seasons;
      })
    )
      invalid('Every roster player needs a current organization contract.');
    const rosterCount = Number(
      db
        .prepare('SELECT count(*) AS total FROM club_roster WHERE team_id=? AND retired=0')
        .get(team.id)?.total,
    );
    if (players.length !== rosterCount)
      invalid('Every roster player needs a contract for the monthly season.');
    if (
      players.filter(({ role }) => role === 'batter').length < 13 ||
      players.filter(({ role }) => role === 'pitcher').length < 12
    )
      invalid('Complete roster repair before the monthly season can start.');
    for (const role of ['batter', 'pitcher'] as const) {
      const count = players.filter((player) => player.role === role).length;
      const allowed =
        initialFinancialPolicy.rosterTargets[role] + medicalReserveCount(db, team.id, role);
      if (count > allowed) invalid('Review oversized roster reserves before the season can start.');
      if (
        db
          .prepare(
            `SELECT 1 FROM player_memberships m JOIN players p ON p.id=m.player_id
             WHERE m.team_id=? AND m.role=? AND m.ended_at IS NULL AND m.slot>? AND NOT EXISTS(
               SELECT 1 FROM medical_roster_reserves r WHERE r.player_id=m.player_id
                 AND r.team_id=m.team_id AND r.role=m.role
             ) LIMIT 1`,
          )
          .get(team.id, role, initialFinancialPolicy.rosterTargets[role])
      )
        invalid('Review oversized roster reserves before the season can start.');
    }
    const roster = readTeamRoster(db, team.id);
    if (!roster) invalid('Choose an available club before the monthly season can start.');
    try {
      const card = startingCard(
        { ...roster, injuredList: readInjuredList(db, team.id) },
        0,
        draft.rules.designatedHitter,
        new Map(),
      );
      const positions = new Set(card.lineup.map(({ position }) => position));
      if (
        card.lineup.length !== 9 ||
        !['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].every((position) =>
          positions.has(position as 'C'),
        )
      )
        invalid('Review defensive coverage before the season can start.');
    } catch (error) {
      if (error instanceof StartingCardUnavailable)
        invalid('Review injured players before the monthly season can start.');
      throw error;
    }
    if (offers.get(team.id))
      invalid('Resolve outstanding offers before the monthly season can start.');
  }
}

export const verifyMonthlyReadiness = verifySeasonReadiness;
