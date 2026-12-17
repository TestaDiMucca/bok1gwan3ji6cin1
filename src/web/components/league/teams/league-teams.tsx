import { Link } from 'react-router';
import { useEffect } from 'react';
import { teamPath } from '#api/league-path';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueDivision } from '#models/league/league';
import { TeamRecord } from '#components/league/league-labels';
import { TeamMark } from '#components/league/team-mark';
import { TeamModifierBadges, TeamModifierList } from './team-modifier-badges.tsx';

export function LeagueTeams({ divisions }: { divisions: readonly LeagueDivision[] }) {
  const leagueId = useLeagueId();
  const divisionId = divisions.find(
    ({ id }) => window.location.hash === `#${encodeURIComponent(id)}`,
  )?.id;
  useEffect(() => {
    if (divisionId) document.getElementById(divisionId)?.scrollIntoView();
  }, [divisionId]);

  return (
    <TeamModifierList ids={divisions.flatMap((division) => division.teams.map((team) => team.id))}>
      <div className="league-division-grid">
        {divisions.map((division) => (
          <section
            className="league-panel league-directory"
            key={division.id}
            id={division.id}
            aria-labelledby={`${division.id}-title`}
          >
            <h2 id={`${division.id}-title`}>{division.name}</h2>
            <ul className="league-list">
              {division.teams.map((team) => (
                <li key={team.id}>
                  <Link to={teamPath(team, leagueId)}>
                    <TeamMark team={team} />
                    <span>
                      {team.name}
                      <TeamModifierBadges id={team.id} /> <TeamRecord record={team.record} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </TeamModifierList>
  );
}
