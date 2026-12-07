import { useEffect } from 'react';
import { teamPath } from '#api/league-path';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueDivision } from '#models/league';
import { TeamRecord } from './league-labels.tsx';

export function LeagueTeams({ divisions }: { divisions: readonly LeagueDivision[] }) {
  const leagueId = useLeagueId();
  const divisionId = divisions.find(({ id }) => window.location.hash === `#${encodeURIComponent(id)}`)?.id;
  useEffect(() => {
    if (divisionId) document.getElementById(divisionId)?.scrollIntoView();
  }, [divisionId]);

  return (
    <div className="league-division-grid">
      {divisions.map((division) => (
        <section className="league-panel league-directory" key={division.id} id={division.id} aria-labelledby={`${division.id}-title`}>
          <h2 id={`${division.id}-title`}>{division.name}</h2>
          <ul className="league-list">
            {division.teams.map((team) => (
              <li key={team.id}>
                <a href={teamPath(team, leagueId)}>
                  <span className="league-team-mark" aria-hidden="true">{team.abbreviation}</span>
                  <span>{team.name} <TeamRecord record={team.record} /></span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
