import type { DatabaseSync } from 'node:sqlite';
import type { SeasonDraft } from '#models/management';
import { StartingCardUnavailable } from '#errors/custom-errors';
import { validateActiveRoster } from '#server/management/players/rosters';
import { signingOrdinal } from '#server/offseason/finance/ordinals';
import { readTeamRoster } from '#server/league/repository';
import { startingCard } from '#server/league/game/starting-card';
import { readInjuredList } from '#server/league/workload/injured-list';
import { invalid } from '#server/management/errors';

export function verifyMonthlyReadiness(db: DatabaseSync, draft: SeasonDraft): void {
  const teams = draft.divisions.flatMap(({ teams: clubs }) => clubs);
  const active =
    db.prepare(`SELECT p.id,p.role FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    JOIN player_contracts c ON c.player_id=p.id AND c.team_id=m.team_id AND c.status='active'
    WHERE m.team_id=? AND p.retired=0 AND ? BETWEEN c.start_club_season_ordinal AND c.start_club_season_ordinal+c.seasons-1`);
  const offers = db.prepare(
    "SELECT 1 FROM offseason_offers WHERE team_id=? AND status='live' LIMIT 1",
  );
  for (const team of teams) {
    validateActiveRoster(db, team.id);
    const players = active.all(team.id, signingOrdinal(db, team.id));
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
    const roster = readTeamRoster(db, team.id);
    if (!roster) invalid('Choose an available club before the monthly season can start.');
    try {
      startingCard(
        { ...roster, injuredList: readInjuredList(db, team.id) },
        0,
        draft.rules.designatedHitter,
        new Map(),
      );
    } catch (error) {
      if (error instanceof StartingCardUnavailable)
        invalid('Review injured players before the monthly season can start.');
      throw error;
    }
    if (offers.get(team.id))
      invalid('Resolve outstanding offers before the monthly season can start.');
  }
}
