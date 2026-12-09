import type { ExhibitionTeam } from '#models/exhibition';

export function teamPitchers(team: ExhibitionTeam) {
  return [team.startingPitcher, ...(team.available?.relief ?? [])];
}

export function gamePlayers(team: ExhibitionTeam) {
  return [...team.lineup, ...(team.available?.bench ?? []), ...teamPitchers(team)];
}

export function gamePitcher(team: ExhibitionTeam, id?: string) {
  return (id && teamPitchers(team).find((pitcher) => pitcher.id === id)) || team.startingPitcher;
}
