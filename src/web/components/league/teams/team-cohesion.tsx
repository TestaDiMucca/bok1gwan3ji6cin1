import { Handshake, UsersRound, Users } from 'lucide-react';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { cohesionCopy } from '#copy/en/cohesion';
import type { CohesionBand } from '#models/cohesion';

const icons = { strained: Users, mixed: UsersRound, supportive: Handshake };

export function TeamCohesion({ band }: { band: CohesionBand }) {
  const Icon = icons[band];
  return (
    <TooltipScope>
      <FieldTooltip label={cohesionCopy[band]} text={cohesionCopy[band]}>
        <span
          className={`team-cohesion team-cohesion-${band}`}
          tabIndex={0}
          aria-label={cohesionCopy[band]}
        >
          <Icon size={16} aria-hidden="true" />
        </span>
      </FieldTooltip>
    </TooltipScope>
  );
}
