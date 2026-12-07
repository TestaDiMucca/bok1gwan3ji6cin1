import { leaguePath } from '#api/league-path';
import { exhibitionCopy as rulesCopy } from '#copy/en/exhibition';
import { LeagueStatus } from './league-labels.tsx';
import { leagueCopy as copy } from '#copy/en/league';
import { playoffCopy } from '#copy/en/playoffs';
import { useLeagueId } from '#hooks/use-league-scope';
import type { LeagueOverview } from '#models/league';
import { SlateGames } from './league-schedule.tsx';

export function LeagueHome({ league }: { league: LeagueOverview }) {
  const leagueId = useLeagueId();
  const { divisions, season, upcoming } = league;

  return (
    <div className="league-sections">
      <section className="league-season league-panel" aria-labelledby="league-season-title">
        <div>
          <p className="league-overline">{copy.modes[season.mode ?? 'constant']}{season.preset === 'short' ? ` · ${copy.shortSeason}` : ''}</p>
          <h2 id="league-season-title">{copy.season(season.number)}</h2>
          {season.openingDate && <p className="league-slate-count"><time dateTime={season.openingDate}>{copy.openingDate(season.openingDate)}</time></p>}
        </div>
        {season.progress ? <LeagueStatus state={season.progress.state} /> : <p className="league-status">{copy.schedulePending}</p>}
      </section>

      {season.phase === 'postseason' && (
        <section className="league-panel" aria-labelledby="league-playoff-title">
          <div className="league-panel-heading">
            <h2 id="league-playoff-title">{playoffCopy.postseason}</h2>
            <a href={leaguePath(leagueId, '/playoffs')}>{playoffCopy.viewBracket}</a>
          </div>
        </section>
      )}

      {upcoming && season.phase !== 'postseason' && (
        <section className="league-panel" aria-labelledby="league-upcoming-title">
          <div className="league-panel-heading">
            <div>
              <h2 id="league-upcoming-title">{copy.upcomingSlate}</h2>
              <p className="league-slate-count">{copy.slateOf(upcoming.number, upcoming.totalSlates)}{upcoming.status && <> · <LeagueStatus state={upcoming.status} /></>}</p>
            </div>
            <a href={leaguePath(leagueId, `/schedule?slate=${upcoming.number}#slate-${upcoming.number}`)}>{copy.viewSchedule}</a>
          </div>
          <SlateGames games={upcoming.games} />
        </section>
      )}

      <section className="league-panel" aria-labelledby="league-rules-title">
        <h2 id="league-rules-title">{copy.rules}</h2>
        <p>
          {rulesCopy.regulationInnings(season.rules.regulationInnings)} · {season.rules.designatedHitter ? rulesCopy.designatedHitter : rulesCopy.pitchersBat}
        </p>
        <p>{copy.extraInningsRules(
          season.rules.regularSeasonAutomaticRunner ? rulesCopy.automaticRunner : rulesCopy.standardExtras,
          season.rules.postseasonAutomaticRunner ? rulesCopy.automaticRunner : rulesCopy.standardExtras,
        )}</p>
      </section>

      <section aria-labelledby="league-divisions-title">
        <h2 className="league-section-title" id="league-divisions-title">{copy.divisions}</h2>
        <ul className="league-division-grid league-list">
          {divisions.map((division) => (
            <li key={division.id} className="league-panel league-division-link">
              <a href={leaguePath(leagueId, `/teams#${encodeURIComponent(division.id)}`)}>{division.name}</a>
              <span>{copy.teamCount(division.teams.length)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
