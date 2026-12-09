import { IdentityMark } from '#components/portraits/appearance';
import { teamLabelColors } from '#components/exhibition/team-label-colors';
import type { PlayerClub } from '#models/player-directory';
import '#styles/players.css';

export function TeamIdentity({ team }: { team: PlayerClub }) {
  return (
    <span className="player-team-identity">
      <span className="player-league-icon" title={team.league?.name}>
        <IdentityMark kind="league" identity={team.league} />
      </span>
      <span className="player-team-name" style={teamLabelColors(team)}>
        {team.name}
      </span>
    </span>
  );
}
