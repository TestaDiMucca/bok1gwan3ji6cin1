import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionTeam, OpeningLineupChange } from '#models/exhibition';
import type { BattingSide } from '#models/game-result';
import { startingLineupRows } from './lineup-positions.ts';
import { playerDisplayName } from '#helpers/player-display-name';

interface LineupProps {
  team: ExhibitionTeam;
  side: BattingSide;
}

export function Lineup({ team, side }: LineupProps) {
  return (
    <section className="lineup" aria-labelledby={`${team.id}-heading`}>
      <header>
        <p className="side">{copy.sides[side]}</p>
        <h2 id={`${team.id}-heading`}>{team.name}</h2>
      </header>
      <ol aria-label={copy.battingOrder(team.name)}>
        {startingLineupRows(team).map(({ player, position }) => (
          <li key={player.id}>
            <span>{playerDisplayName(player)}</span>
            <span className="position">{position}</span>
          </li>
        ))}
      </ol>
      <p className="starter">
        {copy.startingPitcher} <strong>{playerDisplayName(team.startingPitcher)}</strong>
      </p>
      {team.managerStrategy?.pitchingPlan && (
        <p className="opening-changes">
          {copy.pitchingPlanLabel}:{' '}
          <strong>{copy.pitchingPlanKind[team.managerStrategy.pitchingPlan.kind]}</strong>
          {' · '}
          {copy.pitchingPlanReason[team.managerStrategy.pitchingPlan.reason]}
        </p>
      )}
      {team.openingChanges && team.openingChanges.length > 0 && (
        <ul className="opening-changes" aria-label={copy.openingLineupNotes}>
          {team.openingChanges.map((change, index) => (
            <li key={`${change.player.id}-${change.reason}-${index}`}>{openingNote(change)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function openingNote({ reason, player, replaces, position, battingSlot }: OpeningLineupChange) {
  const { name } = player;
  if (reason === 'dhRest') return copy.openingChange[reason](name);
  if (reason === 'battingOrder') return copy.openingChange[reason](name, battingSlot ?? 1);
  if (reason === 'matchup') return copy.openingChange[reason](name, position);
  return copy.openingChange[reason](name, position, replaces?.name ?? copy.missing);
}
