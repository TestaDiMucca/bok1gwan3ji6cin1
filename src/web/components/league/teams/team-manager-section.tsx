import { Link } from 'react-router';
import { managerCopy as copy } from '#copy/en/manager';
import type { TeamManager } from '#models/league/manager';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';

const fields = ['lineupChanges', 'rotationChanges', 'tacticalMoves', 'mandatoryChanges'] as const;

export function TeamManagerSection({ manager }: { manager: TeamManager }) {
  return (
    <section className="league-panel team-manager" aria-labelledby="team-manager-title">
      <h2 id="team-manager-title">{copy.role}</h2>
      <div className="team-manager-layout">
        <Link
          className="team-manager-identity"
          to={`/${manager.actingCoach ? 'coaches' : 'managers'}/${encodeURIComponent(manager.id)}`}
        >
          <PlayerPortrait recipe={manager.portrait} ageLines={manager.ageLines} />
          <strong>{manager.name}</strong>
        </Link>
        <div className="team-manager-statistics">
          <h3>{copy.tacticalChangeStats}</h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{copy.change}</th>
                  <th scope="col">{copy.regular}</th>
                  <th scope="col">{copy.postseason}</th>
                </tr>
              </thead>
              <tbody>
                {fields.map((field) => (
                  <tr key={field}>
                    <th scope="row">{copy[field]}</th>
                    <td>
                      {manager.seasonStats.regular.available === false
                        ? '–'
                        : manager.seasonStats.regular[field]}
                    </td>
                    <td>
                      {manager.seasonStats.postseason.available === false
                        ? '–'
                        : manager.seasonStats.postseason[field]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
