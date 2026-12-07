import type { PlayerSeasonStats } from '#models/league-stats';

const displayLimit = 10;

export function rankLeaders<T extends { player: PlayerSeasonStats; value: number }>(entries: readonly T[], ascending: boolean) {
  const ranked = [...entries].sort((a, b) => (ascending ? a.value - b.value : b.value - a.value)
    || a.player.name.localeCompare(b.player.name) || a.player.id.localeCompare(b.player.id));
  const cutoff = ranked[displayLimit - 1]?.value;
  if (cutoff === undefined || ranked[displayLimit]?.value !== cutoff) return { rows: ranked.slice(0, displayLimit), tie: null };
  const hidden = ranked.slice(displayLimit - 1).filter(({ value }) => value === cutoff).length;
  return { rows: ranked.slice(0, displayLimit - 1), tie: { hidden, cutoff } };
}
