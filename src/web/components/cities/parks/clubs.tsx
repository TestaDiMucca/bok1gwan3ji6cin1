import { Link } from 'react-router';
import { TeamIdentity } from '#components/players/team-identity';
import type { PlayerClub } from '#models/player-directory';
import '#styles/cities.css';

export function ParkClubList({ clubs }: { clubs: readonly PlayerClub[] }) {
  return (
    <ul className="city-team-list park-club-list">
      {clubs.map((club) => (
        <li key={club.id}>
          <Link to={'/teams/' + encodeURIComponent(club.id)}>
            <TeamIdentity team={club} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
