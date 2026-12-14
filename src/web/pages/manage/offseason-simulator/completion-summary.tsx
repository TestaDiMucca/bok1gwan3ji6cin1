import { ArrowDown, ArrowUp } from 'lucide-react';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import type {
  OffseasonSimulatorClub,
  OffseasonSimulatorRun,
  OffseasonSimulatorTimelineEvent,
} from '#models/offseason-simulator';
import { offseasonSimulatorCopy as copy } from '#copy/en/offseason-simulator/copy';
import { frontOfficeCopy } from '#copy/en/front-office';

export function CompletionSummary({ run }: { run: OffseasonSimulatorRun }) {
  const moves = run.timeline.filter(({ kind }) =>
    Object.prototype.hasOwnProperty.call(copy.moveKinds, kind),
  );
  const moveGroups = groupMoves(moves);
  return (
    <TooltipScope>
      <section
        className="league-panel simulator-completion"
        aria-labelledby="simulator-completion-title"
        data-testid="simulator-completion-summary"
      >
        <header className="simulator-completion-heading">
          <h2 id="simulator-completion-title">{copy.summary}</h2>
          <div className="simulator-completion-counts" aria-label={copy.summary}>
            <span>{copy.teamCount(run.clubs.length)}</span>
            <span>{copy.moveCount(moves.length)}</span>
          </div>
        </header>
        <section aria-labelledby="simulator-completion-teams">
          <h3 id="simulator-completion-teams">{copy.teamsSummary}</h3>
          <div className="simulator-completion-teams">
            {run.clubs.map((club) => (
              <TeamSummary key={club.id} club={club} timeline={run.timeline} />
            ))}
          </div>
        </section>
        <section aria-labelledby="simulator-completion-moves">
          <h3 id="simulator-completion-moves">{copy.movesSummary}</h3>
          {moves.length ? (
            <div className="simulator-completion-move-groups">
              {moveGroups.map(({ team, kind, events }) => (
                <details className="simulator-completion-move-group" key={`${team.id}/${kind}`}>
                  <summary>
                    {copy.moveGroupTitle(team.name, moveLabel(kind), events.length)}
                  </summary>
                  <ol className="simulator-completion-moves">
                    {events.map((move) => (
                      <li key={move.id}>{move.player?.name ?? copy.teamMove}</li>
                    ))}
                  </ol>
                </details>
              ))}
            </div>
          ) : (
            <p className="management-subtext">{copy.noMoves}</p>
          )}
        </section>
      </section>
    </TooltipScope>
  );
}

function groupMoves(moves: readonly OffseasonSimulatorTimelineEvent[]) {
  const groups = new Map<
    string,
    {
      team: OffseasonSimulatorTimelineEvent['team'];
      kind: string;
      events: OffseasonSimulatorTimelineEvent[];
    }
  >();
  for (const move of moves) {
    const key = JSON.stringify([move.team.id, move.kind]);
    const group = groups.get(key);
    if (group) group.events.push(move);
    else groups.set(key, { team: move.team, kind: move.kind, events: [move] });
  }
  return [...groups.values()];
}

function TeamSummary({
  club,
  timeline,
}: {
  club: OffseasonSimulatorClub;
  timeline: readonly OffseasonSimulatorTimelineEvent[];
}) {
  const teamMoves = timeline.filter(({ team }) => team.id === club.id);
  const tierEvent = timeline.find(
    ({ team, kind }) => team.id === club.id && (kind === 'promotion' || kind === 'relegation'),
  );
  const direction =
    tierEvent?.kind === 'promotion' ? 'up' : tierEvent?.kind === 'relegation' ? 'down' : undefined;
  const tierLabel =
    direction === 'up' ? copy.tierUp : direction === 'down' ? copy.tierDown : undefined;
  const Icon = direction === 'up' ? ArrowUp : direction === 'down' ? ArrowDown : undefined;
  const counts = {
    signings: teamMoves.filter(({ kind }) => kind === 'signing').length,
    trades: teamMoves.filter(({ kind }) => kind === 'trade').length,
    promotions: teamMoves.filter(({ kind }) => kind === 'callup' || kind === 'repair-callup')
      .length,
    renewals: teamMoves.filter(({ kind }) => kind === 'renewal').length,
  };
  const details = copy.teamDetails(
    club.fixedRosterCount,
    club.initialRosterSize,
    club.annualBudget,
    club.commitments,
    club.batterNeed,
    club.pitcherNeed,
    club.quirks.map((quirk) => frontOfficeCopy[quirk as keyof typeof frontOfficeCopy] ?? quirk),
    tierLabel,
  );

  return (
    <FieldTooltip label={copy.teamDetailsLabel(club.name)} text={details}>
      <article
        className="simulator-team-summary"
        role="group"
        aria-label={copy.teamDetailsLabel(club.name)}
        tabIndex={0}
      >
        <div className="simulator-team-summary-heading">
          <h4>{club.name}</h4>
          <span className="simulator-team-tier">
            {copy.tiers[club.classification]}
            {tierLabel && Icon && (
              <span
                className={`league-roster-move league-roster-move-${direction}`}
                role="img"
                aria-label={tierLabel}
              >
                <Icon aria-hidden="true" size={14} strokeWidth={2.5} />
              </span>
            )}
          </span>
        </div>
        <div className="simulator-team-summary-metrics">
          <span>{copy.rosterSummary(club.batters, club.pitchers)}</span>
          <span>{copy.needSummary(club.batterNeed, club.pitcherNeed)}</span>
          <span>
            {copy.teamMoveCounts(
              counts.signings,
              counts.trades,
              counts.promotions,
              counts.renewals,
            )}
          </span>
        </div>
      </article>
    </FieldTooltip>
  );
}

function moveLabel(kind: string) {
  return copy.moveKinds[kind as keyof typeof copy.moveKinds] ?? kind;
}
