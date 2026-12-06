import { exhibitionCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionTeam } from '#models/exhibition';
import type { BattingSide } from '#models/game-result';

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
        {team.lineup.map((player) => (
          <li key={player.id}>
            <span>{player.name}</span>
            <span className="position">{player.position}</span>
          </li>
        ))}
      </ol>
      <p className="starter">{copy.startingPitcher} <strong>{team.startingPitcher.name}</strong></p>
    </section>
  );
}
