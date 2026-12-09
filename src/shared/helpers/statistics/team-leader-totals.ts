import type { LeagueDivision } from '#models/league/league';
import type { PlayerSeasonStats, SeasonBatting, SeasonPitching } from '#models/league/league-stats';

function sum<T>(lines: readonly T[], value: (line: T) => number): number {
  return lines.reduce((total, line) => total + value(line), 0);
}

function completeSum<T>(lines: readonly T[], value: (line: T) => number | null): number | null {
  let total = 0;
  for (const line of lines) {
    const count = value(line);
    if (count === null) return null;
    total += count;
  }
  return total;
}

function battingTotals(lines: readonly SeasonBatting[]): SeasonBatting | null {
  if (!lines.length) return null;
  return {
    games: sum(lines, (line) => line.games),
    atBats: sum(lines, (line) => line.atBats),
    hits: sum(lines, (line) => line.hits),
    homeRuns: sum(lines, (line) => line.homeRuns),
    runs: sum(lines, (line) => line.runs),
    walks: sum(lines, (line) => line.walks),
    runsBattedIn: sum(lines, (line) => line.runsBattedIn),
    strikeouts: sum(lines, (line) => line.strikeouts),
    totalBases: completeSum(lines, (line) => line.totalBases),
    plateAppearances: completeSum(lines, (line) => line.plateAppearances),
    hitByPitch: completeSum(lines, (line) => line.hitByPitch),
    sacrificeFlies: completeSum(lines, (line) => line.sacrificeFlies),
    sacrificeBunts: completeSum(lines, (line) => line.sacrificeBunts),
    stolenBases: completeSum(lines, (line) => line.stolenBases),
    caughtStealing: completeSum(lines, (line) => line.caughtStealing),
    groundedIntoDoublePlay: completeSum(lines, (line) => line.groundedIntoDoublePlay),
  };
}

function pitchingTotals(
  lines: readonly SeasonPitching[],
  earnedRuns?: number,
): SeasonPitching | null {
  if (!lines.length) return null;
  return {
    starts: sum(lines, (line) => line.starts),
    outs: sum(lines, (line) => line.outs),
    earnedRuns: earnedRuns ?? completeSum(lines, (line) => line.earnedRuns),
    hits: sum(lines, (line) => line.hits),
    runs: sum(lines, (line) => line.runs),
    walks: sum(lines, (line) => line.walks),
    strikeouts: sum(lines, (line) => line.strikeouts),
    pitches: sum(lines, (line) => line.pitches),
    hitBatters: completeSum(lines, (line) => line.hitBatters),
  };
}

export function teamLeaderTotals(
  players: readonly PlayerSeasonStats[],
  divisions: readonly LeagueDivision[],
  earnedRuns: ReadonlyMap<string, number> = new Map(),
): PlayerSeasonStats[] {
  const batting = new Map<string, SeasonBatting[]>();
  const pitching = new Map<string, SeasonPitching[]>();
  function add<T>(groups: Map<string, T[]>, id: string, line: T) {
    const lines = groups.get(id);
    if (lines) lines.push(line);
    else groups.set(id, [line]);
  }
  for (const player of players) {
    if (player.batting?.games) add(batting, player.team.id, player.batting);
    if (player.pitching && (player.pitching.appearances ?? player.pitching.starts))
      add(pitching, player.team.id, player.pitching);
  }
  return divisions.flatMap(({ teams }) =>
    teams.map((team) => ({
      id: team.id,
      name: team.name,
      team,
      batting: battingTotals(batting.get(team.id) ?? []),
      pitching: pitchingTotals(pitching.get(team.id) ?? [], earnedRuns.get(team.id)),
    })),
  );
}
