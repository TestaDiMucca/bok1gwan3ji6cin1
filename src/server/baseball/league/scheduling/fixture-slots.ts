import type { InterleagueGame } from '#simulation/league/interleague-schedule';

/** Assign each league's calendar slot to shared games as well as its home games. */
export function interleagueSlots(games: readonly InterleagueGame[]) {
  const next = new Map<string, number>();
  function allocate(leagueId: string, slate: number) {
    const key = JSON.stringify([leagueId, slate]);
    const slot = (next.get(key) ?? 0) + 1;
    next.set(key, slot);
    return slot;
  }
  return games.map((game) => ({
    game,
    homeSlot: allocate(game.homeLeagueId, game.slate),
    awaySlot:
      game.awayLeagueId === game.homeLeagueId ? null : allocate(game.awayLeagueId, game.slate),
  }));
}
