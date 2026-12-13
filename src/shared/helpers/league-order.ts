import type { LeagueClass, LeagueSortInfo } from '#models/league/league';

type LeagueEntry = LeagueSortInfo & { readonly id: string; readonly name: string };

const tierOrder: Record<LeagueClass, number> = { sun: 0, earth: 1, moon: 2 };

export function sortLeagueEntries<T extends LeagueEntry>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => {
    const aStarting = a.seasonCount === 1 && a.currentSlate === 1;
    const bStarting = b.seasonCount === 1 && b.currentSlate === 1;
    if (aStarting !== bStarting) return aStarting ? 1 : -1;
    const tierDifference =
      (a.classification ? tierOrder[a.classification] : Number.MAX_SAFE_INTEGER) -
      (b.classification ? tierOrder[b.classification] : Number.MAX_SAFE_INTEGER);
    return (
      tierDifference ||
      b.currentSlate - a.currentSlate ||
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
      a.id.localeCompare(b.id)
    );
  });
}
