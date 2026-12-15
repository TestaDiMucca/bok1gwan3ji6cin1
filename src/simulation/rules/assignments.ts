import type { ActiveFielders } from '#models/game-result';
import type { ExhibitionTeam, FieldingPosition, LineupPlayer } from '#models/exhibition';

const positions: readonly FieldingPosition[] = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'P'];

export function battingOrderIds(team: ExhibitionTeam): readonly (string | null)[] {
  return team.assignments?.battingOrder ?? team.lineup.map(({ id }) => id);
}

export function gamePlayers(team: ExhibitionTeam): readonly LineupPlayer[] {
  const players = [
    ...team.lineup,
    ...(team.available?.bench ?? []),
    ...(team.available?.relief ?? []).map((player) => ({ ...player, position: 'DH' as const })),
    { ...team.startingPitcher, position: 'P' as const },
  ];
  const unique = new Map<string, LineupPlayer>();
  for (const player of players) if (!unique.has(player.id)) unique.set(player.id, player);
  return [...unique.values()];
}

export function battingOrder(team: ExhibitionTeam): readonly (LineupPlayer | null)[] {
  const players = new Map(gamePlayers(team).map((player) => [player.id, player]));
  return battingOrderIds(team).map((id) => (id ? (players.get(id) ?? null) : null));
}

export function batterAt(team: ExhibitionTeam, slot: number): LineupPlayer | null {
  return battingOrder(team)[slot] ?? null;
}

export function fieldersFor(team: ExhibitionTeam): ActiveFielders {
  if (team.assignments) return team.assignments.fielders;
  return {
    ...Object.fromEntries(
      team.lineup
        .filter(({ position }) => position !== 'DH')
        .map(({ id, position }) => [position, id]),
    ),
    P: team.startingPitcher.id,
  };
}

export function fielderAt(team: ExhibitionTeam, position: keyof ActiveFielders) {
  const id = fieldersFor(team)[position];
  const player = id ? gamePlayers(team).find((candidate) => candidate.id === id) : undefined;
  return player ? { ...player, position } : undefined;
}

export function fieldingLineup(team: ExhibitionTeam): readonly LineupPlayer[] {
  return positions.flatMap((position) => {
    const player = fielderAt(team, position);
    return player ? [player] : [];
  });
}
