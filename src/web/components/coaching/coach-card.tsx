import type { CoachIdentity } from '#models/league/coach';
import { DeferredPortrait as PlayerPortrait } from '#components/portraits/deferred-portrait';
import { CharacterCard } from '#components/management/character-card';
import { coachCopy as copy } from '#copy/en/coaches';

export function CoachCard({
  coach,
  detail,
  to,
}: {
  coach: CoachIdentity;
  detail: string;
  to: string;
}) {
  return (
    <CharacterCard
      name={coach.name}
      portrait={<PlayerPortrait recipe={coach.portrait} ageLines={coach.ageLines} />}
      detail={[detail, coach.retired && copy.retired].filter(Boolean).join(' · ')}
      to={to}
    />
  );
}
