import type { ExhibitionTeam, FieldingPosition } from '#models/exhibition';

export function teamPitchers(team: ExhibitionTeam) {
  return [team.startingPitcher, ...(team.available?.relief ?? [])];
}

export function gamePlayers(team: ExhibitionTeam) {
  return [...team.lineup, ...(team.available?.bench ?? []), ...teamPitchers(team)];
}

export function gamePitcher(team: ExhibitionTeam, id?: string) {
  return (id && teamPitchers(team).find((pitcher) => pitcher.id === id)) || team.startingPitcher;
}

/** Resolve continuous-order slots from the actual defensive assignments. */
export function continuousBattingOrder(team: ExhibitionTeam) {
  const assignments = team.assignments;
  if (!assignments?.continuousOrder) return undefined;
  const players = new Map(gamePlayers(team).map((player) => [player.id, player]));
  const positions = new Map(
    (Object.entries(assignments.fielders) as [FieldingPosition, string][]).map(([position, id]) => [
      id,
      position,
    ]),
  );
  return assignments.battingOrder.flatMap((id, slot) => {
    const player = id ? players.get(id) : undefined;
    return player ? [{ player, slot, position: positions.get(player.id) ?? ('DH' as const) }] : [];
  });
}
