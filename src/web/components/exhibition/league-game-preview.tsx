import { IdentityMark } from '#components/portraits/appearance';
import { leagueCopy } from '#copy/en/league';
import { gamePreviewCopy as copy } from '#copy/en/game-preview';
import type { LeagueGamePreview, GamePreviewTeam } from '#models/league/game-preview';
import { ExhibitionMatchup } from './exhibition-matchup.tsx';
import '#styles/game/preview.css';

export function LeagueGamePreview({ preview }: { preview: LeagueGamePreview }) {
  return (
    <div className="league-game-preview">
      <section
        className="league-game-preview-overview"
        aria-labelledby="game-preview-overview-title"
      >
        <h2 id="game-preview-overview-title">{copy.title}</h2>
        <div className="league-roster-grid">
          <TeamOverview overview={preview.teams.away} />
          <TeamOverview overview={preview.teams.home} />
        </div>
      </section>
      <ExhibitionMatchup preview={preview.projected} />
    </div>
  );
}

function TeamOverview({ overview }: { overview: GamePreviewTeam }) {
  const { team, record, lastTen, divisionName, place, tied } = overview;
  return (
    <section className="league-panel game-preview-team">
      <h3>
        <IdentityMark kind="club" identity={team} /> {team.name}
      </h3>
      <dl>
        <div>
          <dt>{copy.record}</dt>
          <dd>{leagueCopy.recordLabel(record.wins, record.losses)}</dd>
        </div>
        <div>
          <dt>{copy.lastTen}</dt>
          <dd>{leagueCopy.recordLabel(lastTen.wins, lastTen.losses)}</dd>
        </div>
        <div>
          <dt>{copy.division}</dt>
          <dd>
            {leagueCopy.place(place, tied)} · {divisionName}
          </dd>
        </div>
      </dl>
    </section>
  );
}
