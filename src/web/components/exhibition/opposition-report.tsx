import type { AdminOppositionSummary } from '#models/opposition-report';
import { oppositionCopy as copy } from '#copy/en/opposition';
import '#styles/game/opposition-report.css';

export function OppositionReport({ reports }: { reports: readonly AdminOppositionSummary[] }) {
  if (!reports.length) return null;
  return (
    <section className="league-panel opposition-report">
      <h2>{copy.title}</h2>
      {reports.map((report) => (
        <details key={report.against}>
          <summary>{copy.against[report.against]}</summary>
          {report.batting && (
            <p>
              {copy.batting} · {report.batting.pitcher} · {report.batting.opportunities}{' '}
              {copy.opportunities} · {percent(report.batting.matchup)}
              {report.batting.current !== undefined && <> → {percent(report.batting.current)}</>}
            </p>
          )}
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{copy.player}</th>
                  <th>{copy.pitches}</th>
                  <th>{copy.contacts}</th>
                  <th>{copy.left}</th>
                  <th>{copy.bunt}</th>
                  <th>{copy.show}</th>
                  <th>{copy.run}</th>
                  <th>{copy.pitching}</th>
                </tr>
              </thead>
              <tbody>
                {report.players.map((player) => (
                  <tr key={player.id}>
                    <th scope="row">{player.name}</th>
                    <td>
                      {player.season.pitches}
                      {player.observed && ` + ${player.observed.pitches}`}
                    </td>
                    <td>
                      {player.season.contacts}
                      {player.observed && ` + ${player.observed.contacts}`}
                    </td>
                    {(['left', 'bunt', 'show', 'run'] as const).map((key) => (
                      <td key={key}>
                        {percent(player.pregame[key] ?? 0)}
                        {player.current && <> → {percent(player.current[key] ?? 0)}</>}
                      </td>
                    ))}
                    <td>{percent(player.pitchingAdjustment ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}

function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}
