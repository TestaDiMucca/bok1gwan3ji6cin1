import { Link } from 'react-router';
import type { ClubCoach } from '#models/league/coach';
import { coachCopy as copy } from '#copy/en/coaches';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';

export function ClubStaff({ coaches }: { coaches?: readonly ClubCoach[] }) {
  if (!coaches?.length) return null;
  return (
    <section className="league-panel" aria-label={copy.title}>
      <h2>{copy.title}</h2>
      <ul className="management-list">
        {coaches.map((coach) => (
          <li key={coach.id} className="management-entity-row">
            <Link className="team-manager-identity" to={'/coaches/' + encodeURIComponent(coach.id)}>
              <PlayerPortrait recipe={coach.portrait} ageLines={coach.ageLines} />
              <strong>{coach.name}</strong>
            </Link>
            <span className="management-subtext">{copy[coach.role]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
