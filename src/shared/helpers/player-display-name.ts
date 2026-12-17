/** Format a non-table player name when its recorded parts are available. */
export function playerDisplayName(player: {
  name: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
}): string {
  const { name, firstName, lastName } = player;
  const nickname = player.nickname?.trim();
  if (!nickname || !firstName || !lastName) return name;
  if (name === `${firstName} ${lastName}`) return `${firstName} "${nickname}" ${lastName}`;
  if (name === `${lastName} ${firstName}`) return `${lastName} "${nickname}" ${firstName}`;
  return name;
}
