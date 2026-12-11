import { Link } from 'react-router';
import { leaguePath, playoffSchedulePath } from '#api/league-path';
import { exhibitionCopy as rulesCopy } from '#copy/en/exhibition';
import { LeagueStatus } from './league-labels.tsx';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueOverview } from '#models/league/league';
import { SlateGames } from './league-schedule.tsx';

export function LeagueHome({ league }: { league: LeagueOverview }) {
  const leagueId = useLeagueId();
  const { divisions, season, upcoming } = league;
  const seasonTitle = copy.namedSeason(season.number, season.displayName);
  const seasonStarted = hasStarted(season.progress, upcoming);

  return (
    <div className="league-sections">
      <section className="league-season league-panel" aria-labelledby="league-season-title">
        <div>
          <p className="league-overline">
            {copy.modes[season.mode ?? 'constant']}
            {season.preset === 'short' ? ` · ${copy.shortSeason}` : ''}
          </p>
          <h2 id="league-season-title" title={season.abbreviation}>
            {seasonTitle}
          </h2>
          {season.openingDate && (
            <p className="league-slate-count">
              <time dateTime={season.openingDate}>
                {seasonStarted
                  ? copy.openedDate(season.openingDate)
                  : copy.openingDate(season.openingDate)}
              </time>
            </p>
          )}
        </div>
        {season.progress ? (
          <LeagueStatus state={season.progress.state} />
        ) : (
          <p className="league-status">{copy.schedulePending}</p>
        )}
      </section>

      {season.phase === 'postseason' && (
        <section className="league-panel" aria-labelledby="league-playoff-title">
          <div className="league-panel-heading">
            <h2 id="league-playoff-title">{playoffCopy.postseason}</h2>
            <Link to={playoffSchedulePath(leagueId)}>{playoffCopy.viewBracket}</Link>
          </div>
        </section>
      )}

      <OverviewSlates league={league} />

      <section aria-labelledby="league-divisions-title">
        <h2 className="league-section-title" id="league-divisions-title">
          {copy.divisions}
        </h2>
        <ul className="league-division-grid league-list">
          {divisions.map((division) => (
            <li key={division.id} className="league-panel league-division-link">
              <Link to={leaguePath(leagueId, `/teams#${encodeURIComponent(division.id)}`)}>
                {division.name}
              </Link>
              <span>{copy.teamCount(division.teams.length)}</span>
            </li>
          ))}
        </ul>
      </section>

      <LeagueRulesPanel rules={season.rules} companions={season.interleagueCompanions ?? []} />
    </div>
  );
}

function OverviewSlates({ league }: { league: LeagueOverview }) {
  const leagueId = useLeagueId();
  const { previous, upcoming, season } = league;
  const currentLive =
    season.progress?.state === 'live' &&
    upcoming?.games.some(
      (game) => game.status?.state === 'live' || game.status?.state === 'warming',
    );
  return (
    <>
      {previous && !currentLive && (
        <section className="league-panel" aria-labelledby="league-previous-title">
          <div className="league-panel-heading">
            <div>
              <h2 id="league-previous-title">{copy.previousSlate(season.mode)}</h2>
              <p className="league-slate-count">
                {copy.slateOf(season.mode, previous.number, previous.totalSlates)}
              </p>
            </div>
            <Link
              to={leaguePath(
                leagueId,
                `/schedule?slate=${previous.number}#slate-${previous.number}`,
              )}
            >
              {copy.viewSchedule}
            </Link>
          </div>
          <SlateGames games={previous.games} paused={season.progress?.state === 'paused'} />
        </section>
      )}

      {upcoming && (currentLive || season.phase !== 'postseason') && (
        <section className="league-panel" aria-labelledby="league-upcoming-title">
          <div className="league-panel-heading">
            <div>
              <h2 id="league-upcoming-title">
                {currentLive
                  ? copy.currentSlateTitle(season.mode)
                  : copy.upcomingSlate(season.mode)}
              </h2>
              <p className="league-slate-count">
                {copy.slateOf(season.mode, upcoming.number, upcoming.totalSlates)}
                {upcoming.status && upcoming.status !== 'live' && (
                  <>
                    {' '}
                    · <LeagueStatus state={upcoming.status} />
                  </>
                )}
              </p>
            </div>
            <Link
              to={leaguePath(
                leagueId,
                `/schedule?slate=${upcoming.number}#slate-${upcoming.number}`,
              )}
            >
              {copy.viewSchedule}
            </Link>
          </div>
          <SlateGames games={upcoming.games} paused={season.progress?.state === 'paused'} />
        </section>
      )}
    </>
  );
}

function hasStarted(
  progress: LeagueOverview['season']['progress'],
  upcoming: LeagueOverview['upcoming'],
) {
  return (
    progress?.state === 'live' ||
    progress?.state === 'break' ||
    progress?.state === 'complete' ||
    (progress?.state === 'paused' && (progress.slate > 1 || upcoming?.status === 'live'))
  );
}

function LeagueRulesPanel({
  rules,
  companions,
}: {
  rules: LeagueOverview['season']['rules'];
  companions: NonNullable<LeagueOverview['season']['interleagueCompanions']>;
}) {
  return (
    <section className="league-panel" aria-labelledby="league-rules-title">
      <h2 id="league-rules-title">{copy.rules}</h2>
      <ul>
        <li>{rulesCopy.regulationInnings(rules.regulationInnings)}</li>
        <li>{rules.designatedHitter ? rulesCopy.designatedHitter : rulesCopy.pitchersBat}</li>
        <li>
          {copy.extraInningsRules(
            rules.regularSeasonAutomaticRunner
              ? rulesCopy.automaticRunner
              : rulesCopy.standardExtras,
            rules.postseasonAutomaticRunner ? rulesCopy.automaticRunner : rulesCopy.standardExtras,
          )}
        </li>
        <li>{copy.emergencyPitchingRule(rules.emergencyPitchingMargin ?? 8)}</li>
        {companions.length > 0 && (
          <li>
            {copy.interleagueCompanions}:{' '}
            {companions.map((companion, index) => (
              <span key={companion.id}>
                {index > 0 ? ', ' : ''}
                <Link to={leaguePath(companion.id)}>{companion.name}</Link>
              </span>
            ))}
          </li>
        )}
      </ul>
    </section>
  );
}
