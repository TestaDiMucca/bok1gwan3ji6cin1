import type { ClubCoach } from '#models/league/coach';
import { coachCopy as copy } from '#copy/en/coaches';
import { CoachCard } from './coach-card.tsx';

export function ClubStaff({ coaches }: { coaches?: readonly ClubCoach[] }) {
  if (!coaches?.length) return null;
  return (
    <section className="league-panel" aria-label={copy.title}>
      <h2 className="league-section-title">{copy.title}</h2>
      <ul className="player-card-grid">
        {coaches.map((coach) => (
          <li key={coach.id}>
            <CoachCard
              coach={coach}
              detail={copy[coach.role]}
              to={'/coaches/' + encodeURIComponent(coach.id)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
