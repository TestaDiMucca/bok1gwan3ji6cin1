import type { SQLInputValue } from 'node:sqlite';
import type { PlayerDirectoryFilters } from '#models/player-directory';

/** Farm assignments use the same parent club and league shown on public player cards. */
export function playerDirectoryConditions(filters: PlayerDirectoryFilters) {
  const clauses: string[] = [];
  const values: SQLInputValue[] = [];
  if (filters.gender) {
    clauses.push("coalesce(p.player ->> '$.gender','M')=?");
    values.push(filters.gender);
  }
  if (filters.position) {
    const positions = filters.position === 'OF' ? ['LF', 'CF', 'RF', 'OF'] : [filters.position];
    clauses.push(`EXISTS (SELECT 1 FROM json_each(?) wanted WHERE
      wanted.value=p.primary_position OR
      wanted.value IN (SELECT value FROM json_each(p.player,'$.secondaryPositions')) OR
      (wanted.value='P' AND p.player ->> '$.twoWay.role'='pitcher') OR
      (p.player ->> '$.twoWay.role'='batter' AND wanted.value=p.player ->> '$.twoWay.position'))`);
    values.push(JSON.stringify(positions));
  }
  if (filters.tier) {
    clauses.push(
      "(CASE WHEN l.competition_kind='farm' THEN pl.classification ELSE l.classification END)=?",
    );
    values.push(filters.tier);
  }
  if (filters.league) {
    clauses.push("(CASE WHEN l.competition_kind='farm' THEN pl.id ELSE l.id END)=?");
    values.push(filters.league);
  }
  if (filters.team) {
    clauses.push("(CASE WHEN l.competition_kind='farm' THEN pt.id ELSE t.id END)=?");
    values.push(filters.team);
  }
  return { clauses, values };
}
