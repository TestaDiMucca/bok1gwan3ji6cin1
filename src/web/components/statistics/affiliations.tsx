import { Link } from 'react-router';
import { leaguePath, teamPath } from '#api/league-path';
import { IdentityMark } from '#components/portraits/appearance';
import type { StatsAffiliation, StatsQuery } from '#models/statistics';

export function StatsAffiliations({
  affiliations,
  query,
}: {
  affiliations: readonly StatsAffiliation[];
  query: StatsQuery;
}) {
  const teams = [...new Map(affiliations.map((a) => [`${a.leagueId}/${a.teamId}`, a])).values()];
  const leagues = [...new Map(affiliations.map((a) => [a.leagueId, a])).values()];
  const career = query.timeframe === 'career';
  return (
    <span className="stats-affiliation-list">
      {query.view === 'players'
        ? teams.map((a) => (
            <span className="stats-affiliation" key={`${a.leagueId}/${a.teamId}`}>
              {career && !query.league && <LeagueMark affiliation={a} />}
              <Link
                title={a.teamName}
                to={teamPath(
                  { id: a.teamId, seasonNumber: career ? undefined : a.seasonNumber },
                  a.leagueId,
                )}
              >
                {a.abbreviation}
              </Link>
            </span>
          ))
        : career &&
          !query.league &&
          leagues.map((a) => <LeagueMark key={a.leagueId} affiliation={a} />)}
    </span>
  );
}

function LeagueMark({ affiliation }: { affiliation: StatsAffiliation }) {
  return (
    <Link
      className="stats-league-mark"
      title={affiliation.leagueName}
      aria-label={affiliation.leagueName}
      to={leaguePath(affiliation.leagueId)}
    >
      <IdentityMark
        kind="league"
        identity={{
          logoId: affiliation.leagueLogoId,
          color: affiliation.leagueColor ?? undefined,
          accent: affiliation.leagueAccent,
        }}
      />
    </Link>
  );
}
