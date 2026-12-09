import type { ExhibitionFixture } from '#models/exhibition';
import type { BattingSide } from '#models/game-result';

export interface SideReserveClaims {
  readonly eligible: (id: string) => boolean;
  readonly commit: (ids: readonly string[]) => void;
}

/** Ownership lasts for the game. A plan must not call commit until its full move is legal. */
export function createSharedReserveClaims(fixture: ExhibitionFixture) {
  if (!fixture.rules.sharedReserves) return undefined;
  const owners = new Map<string, BattingSide>();
  const known = new Set<string>();
  for (const side of ['away', 'home'] as const) {
    const team = fixture[side];
    for (const player of [...team.lineup, team.startingPitcher]) {
      if (owners.has(player.id) && owners.get(player.id) !== side)
        throw new Error('A shared-pool starter cannot belong to both sides.');
      owners.set(player.id, side);
      known.add(player.id);
    }
    for (const player of [...(team.available?.bench ?? []), ...(team.available?.relief ?? [])])
      known.add(player.id);
  }
  const forSide = (side: BattingSide): SideReserveClaims => {
    const eligible = (id: string) => known.has(id) && (!owners.has(id) || owners.get(id) === side);
    return {
      eligible,
      commit(ids) {
        const entrants = [...new Set(ids)];
        if (entrants.some((id) => !eligible(id)))
          throw new Error('A shared reserve is unavailable to this side.');
        for (const id of entrants) owners.set(id, side);
      },
    };
  };
  return { forSide, owner: (id: string) => owners.get(id) };
}
