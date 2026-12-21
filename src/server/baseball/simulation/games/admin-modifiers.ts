import { gamePlayers } from '#helpers/game-players';
import type { AdminGameModifiers } from '#models/game-modifiers';
import type { TemporaryModifier } from '#models/differentiation';
import type { ExhibitionFixture } from '#models/exhibition';
import type { GameEvent } from '#models/game-result';

export function adminGameModifiers(
  fixture: ExhibitionFixture,
  events: readonly GameEvent[] = [],
): AdminGameModifiers {
  const players: Record<string, readonly TemporaryModifier[]> = {};
  const teams: AdminGameModifiers['teams'] = {
    ...(fixture.away.modifiers?.length && { away: fixture.away.modifiers }),
    ...(fixture.home.modifiers?.length && { home: fixture.home.modifiers }),
  };
  for (const team of [fixture.away, fixture.home])
    for (const player of gamePlayers(team))
      if (player.modifiers?.length) players[player.id] = player.modifiers;
  const playPitchers = events
    .filter(({ play }) => Boolean(play))
    .map(({ pitcherId }) => pitcherId ?? null);
  return {
    ...(fixture.gameModifier && { game: fixture.gameModifier }),
    players,
    teams,
    ...(playPitchers.length && { playPitchers }),
  };
}
