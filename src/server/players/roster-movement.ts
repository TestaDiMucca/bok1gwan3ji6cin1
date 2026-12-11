import type { RosterMoveMetadata, RosterSection } from '#models/temporary-event';
import type { ManagedPlayer } from '#models/management';

export function rosterMoveMetadata(
  role: ManagedPlayer['role'],
  previousSlot: number,
  nextSlot: number,
): RosterMoveMetadata | undefined {
  const starterLimit = role === 'batter' ? 9 : 5;
  if (previousSlot === nextSlot) return undefined;
  const starterSection = role === 'batter' ? 'lineup' : 'rotation';
  const reserveSection = role === 'batter' ? 'bench' : 'bullpen';
  const fromSection: RosterSection = previousSlot <= starterLimit ? starterSection : reserveSection;
  const toSection: RosterSection = nextSlot <= starterLimit ? starterSection : reserveSection;
  if (fromSection === reserveSection && toSection === reserveSection) return undefined;
  const direction = nextSlot < previousSlot ? 'up' : 'down';
  const move = rosterMoveType(role, fromSection, toSection, starterSection, direction);
  return { direction, fromSection, toSection, move };
}

function rosterMoveType(
  role: ManagedPlayer['role'],
  fromSection: RosterSection,
  toSection: RosterSection,
  starterSection: RosterSection,
  direction: RosterMoveMetadata['direction'],
): RosterMoveMetadata['move'] {
  const moves = {
    batter: {
      up: { order: 'orderUp', promote: 'lineupPromotion', demote: 'lineupDemotion' },
      down: { order: 'orderDown', promote: 'lineupPromotion', demote: 'lineupDemotion' },
    },
    pitcher: {
      up: { order: 'rotationUp', promote: 'rotationPromotion', demote: 'rotationDemotion' },
      down: { order: 'rotationDown', promote: 'rotationPromotion', demote: 'rotationDemotion' },
    },
  } as const;
  const action =
    fromSection === toSection ? 'order' : toSection === starterSection ? 'promote' : 'demote';
  return moves[role][direction][action];
}
