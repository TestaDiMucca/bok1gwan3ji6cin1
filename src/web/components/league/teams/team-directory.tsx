import { Link } from 'react-router';
import type { CSSProperties } from 'react';
import { leaguePath, teamPath } from '#api/league-path';
import { IdentityMark } from '#components/portraits/appearance';
import { TeamMark } from '#components/league/team-mark';
import { leagueCopy as copy } from '#copy/en/league';
import type { DirectoryLeague, DirectoryTeam } from '#models/league/team-directory';
import '#styles/league.css';
import { Hourglass } from 'lucide-react';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { TeamModifierBadges, TeamModifierList } from './team-modifier-badges.tsx';
import { TeamRecord } from '#components/league/league-labels';
import { EcosystemIcon } from '#components/league/ecosystem-icon';
import { ClassBadge } from '#components/league/class-badge';

export function TeamDirectory({ leagues }: { leagues: readonly DirectoryLeague[] }) {
  return (
    <TeamModifierList
      ids={leagues.flatMap((league) =>
        league.divisions.flatMap((division) => division.teams.map((team) => team.id)),
      )}
    >
      <div className="team-directory">
        {leagues.map((league) => (
          <section
            className="team-directory-league"
            key={league.id}
            aria-labelledby={`teams-league-${league.id}`}
          >
            <h2 id={`teams-league-${league.id}`} className="portrait-identity">
              <IdentityMark kind="league" identity={league} />
              <Link to={leaguePath(league.id)}>{league.name}</Link>
              <EcosystemIcon ecosystem={league.ecosystem} />
              {league.classification && <ClassBadge classification={league.classification} />}
            </h2>
            {league.divisions.map((division) => (
              <section
                key={division.id}
                className="team-directory-division"
                aria-labelledby={`teams-division-${division.id}`}
              >
                <h3 id={`teams-division-${division.id}`}>{division.name}</h3>
                <ul className="team-directory-grid">
                  {division.teams.map((team) => (
                    <li key={team.id}>
                      <TeamCard team={team} leagueId={league.id} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </section>
        ))}
      </div>
    </TeamModifierList>
  );
}

function TeamCard({ team, leagueId }: { team: DirectoryTeam; leagueId: string }) {
  const style = {
    '--team-primary': team.primaryColor || 'var(--border-strong)',
    '--team-secondary': team.secondaryColor || 'var(--border-subtle)',
  } as CSSProperties;
  return (
    <Link className="team-directory-card" to={teamPath(team, leagueId)}>
      <div className="team-directory-card-heading">
        <TeamMark team={team} />
        <strong>{team.name}</strong>
        <TeamModifierBadges id={team.id} />
        {team.record && <TeamRecord record={team.record} />}
        {team.pending && (
          <TooltipScope>
            <FieldTooltip label={copy.teamPending} text={copy.teamPending}>
              <span role="img" aria-label={copy.teamPending}>
                <Hourglass size={16} aria-hidden="true" />
              </span>
            </FieldTooltip>
          </TooltipScope>
        )}
        <span
          className="team-color-swatches"
          role="img"
          aria-label={copy.teamColors(team.primaryColor, team.secondaryColor)}
          style={style}
        >
          <span />
          <span />
        </span>
      </div>
      <dl className="team-directory-stats">
        <div>
          <dt>{copy.teamRecord}</dt>
          <dd>
            {team.record
              ? copy.recordLabel(team.record.wins, team.record.losses)
              : copy.unavailable}
          </dd>
        </div>
        <div>
          <dt>{copy.divisionPlace}</dt>
          <dd>
            {team.divisionPlace ? copy.place(team.divisionPlace, team.tied) : copy.unavailable}
          </dd>
        </div>
        <div>
          <dt>{copy.teamCity}</dt>
          <dd>{team.location || copy.unavailable}</dd>
        </div>
      </dl>
    </Link>
  );
}
