import type { FarmClub, FarmLink } from '#models/farms';
import { conflict } from '#server/application/management/errors';

const rank = { sun: 0, earth: 1, moon: 2 } as const;

export function validateFarmLinks(clubs: readonly FarmClub[], links: readonly FarmLink[]) {
  const byId = new Map(clubs.map((club) => [club.id, club]));
  const active = links.filter((link) => link.active);
  const childByParent = new Map<string, string>();
  const parentByChild = new Map<string, string>();

  for (const link of active) {
    const parent = byId.get(link.parentTeamId);
    const child = byId.get(link.farmTeamId);
    if (!parent || !child) conflict('Farm clubs must belong to the same world.');
    if (parent.worldKey !== child.worldKey) conflict('Farm clubs must belong to the same world.');
    if (link.parentTeamId === link.farmTeamId) conflict('A club cannot affiliate with itself.');
    if (parent.archived || (child.archived && child.competitionKind === 'ordinary'))
      conflict('Archived clubs cannot have an active farm link.');
    if (parent.competitionKind !== 'ordinary')
      conflict('An automatic farm cannot create another farm.');
    if (
      (link.kind === 'automatic' && child.competitionKind !== 'farm') ||
      (link.kind === 'explicit' && child.competitionKind !== 'ordinary')
    )
      conflict('The selected club does not match the farm link type.');
    if (rank[child.classification] !== rank[parent.classification] + 1)
      conflict('A farm must be one class below its parent.');
    if (childByParent.has(parent.id)) conflict('A club can have only one direct farm.');
    if (parentByChild.has(child.id)) conflict('A farm can have only one direct parent.');
    childByParent.set(parent.id, child.id);
    parentByChild.set(child.id, parent.id);
  }

  for (const start of childByParent.keys()) {
    const seen = new Set<string>();
    let current: string | undefined = start;
    while (current) {
      if (seen.has(current)) conflict('Farm links cannot contain a cycle.');
      seen.add(current);
      current = childByParent.get(current);
    }
  }
  return { childByParent, parentByChild };
}

export function sharesFarmOrganization(
  teamA: string,
  teamB: string,
  links: readonly FarmLink[],
): boolean {
  const rootA = farmOrganizationRoot(teamA, links);
  return rootA !== undefined && rootA === farmOrganizationRoot(teamB, links);
}

/** Returns the stable rights root using the same inactive-reserve edges as movement checks. */
export function farmOrganizationRoot(teamId: string, links: readonly FarmLink[]) {
  const parent = new Map<string, string>();
  for (const link of links) {
    if (!link.active && link.kind !== 'automatic') continue;
    parent.set(link.farmTeamId, link.parentTeamId);
  }
  const seen = new Set<string>();
  let current = teamId;
  while (parent.has(current)) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    current = parent.get(current)!;
  }
  return current;
}
