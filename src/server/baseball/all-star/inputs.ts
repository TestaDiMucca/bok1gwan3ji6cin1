import type { DatabaseSync } from 'node:sqlite';
import type { AvailablePitcher, LineupPlayer } from '#models/exhibition';
import { readDivisions, readTeamRoster } from '#server/baseball/league/repository';
import { readRecords } from '#server/baseball/league/stats/stats-repository';
import { seasonScoutingInputs } from '#server/baseball/league/scouting/season-inputs';
import { evaluateScouting } from '#server/baseball/league/scouting/valuation';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { twoWayReserves } from '#server/baseball/league/game/two-way';
import { displayPlayerName } from '#server/baseball/players/display-name';
import type { AllStarCandidate } from './selection.ts';
import { readRotationWorkload, canStart } from '#server/baseball/league/workload/rotation-workload';
import { recentPitching } from '#server/baseball/league/workload/recent-pitching';
import type { RotationPolicy } from '#simulation/models/lineup-policy';
import { scoutingValuation } from '#data/scouting/valuation';
import { pendingExpiryPlayers } from '#server/baseball/offseason/market/expiry';
import { pitcherBattingExperience } from '#server/baseball/league/game/pitcher-batting-experience';
import { pitcherWithExperience } from '#server/baseball/league/game/game-inputs';
import type { LeaguePitcher } from '#models/league/league';

export function allStarInputs(
  db: DatabaseSync,
  season: string,
  league: string,
  now: number,
  rotation: RotationPolicy,
  designatedHitter: boolean,
) {
  const divisions = readDivisions(db, league, season);
  const records = readRecords(db, season);
  const teams = divisions
    .flatMap((division, index) =>
      division.teams.map((team) => ({
        id: team.id,
        division: index,
        wins: records.get(team.id)?.wins ?? 0,
        differential:
          (records.get(team.id)?.runsFor ?? 0) - (records.get(team.id)?.runsAgainst ?? 0),
      })),
    )
    .sort((a, b) => b.wins - a.wins || b.differential - a.differential || a.id.localeCompare(b.id));
  const managers = teams.flatMap((team) => {
    const manager = readSeasonManager(db, season, team.id);
    return manager ? [{ team: team.id, manager }] : [];
  });
  // Manager identity breaks ties after club results.
  managers.sort((a, b) => {
    const left = teams.find((t) => t.id === a.team)!;
    const right = teams.find((t) => t.id === b.team)!;
    return (
      right.wins - left.wins ||
      right.differential - left.differential ||
      a.manager.id.localeCompare(b.manager.id) ||
      a.team.localeCompare(b.team)
    );
  });
  const inputs = seasonScoutingInputs(db, season);
  const evaluations = new Map(evaluateScouting(inputs).map((e) => [e.playerId, e.private]));
  const totals = new Map(inputs.map((p) => [p.playerId, p.totals]));
  const candidates: AllStarCandidate[] = [];
  const sources = new Map<string, { park: string; name: string }>();
  const publicIds = new Set(
    db
      .prepare('SELECT id FROM players WHERE public_known=1')
      .all()
      .map((p) => String(p.id)),
  );
  function addTeam(team: (typeof teams)[number], index: number) {
    const roster = readTeamRoster(db, team.id);
    if (!roster) return;
    sources.set(team.id, { park: roster.park, name: roster.team.name });
    const unavailable = new Set([
      ...readInjuredList(db, team.id).map((p) => p.id),
      ...pendingExpiryPlayers(db, team.id),
    ]);
    const workload = readRotationWorkload(db, team.id, season, rotation, now);
    const recent = recentPitching(db, team.id);
    const experience = pitcherBattingExperience(db, team.id);
    function arm(p: LeaguePitcher, starter: boolean): AvailablePitcher {
      const prior =
        roster!.team.classification === 'moon'
          ? 0
          : designatedHitter
            ? starter
              ? 0.06
              : 0
            : starter
              ? 0.35
              : 0.15;
      return {
        ...pitcherWithExperience(p, prior, experience),
        workloadRole: starter ? 'starter' : 'long',
        recentPitches: recent.get(p.id) ?? 0,
      };
    }
    const arms = [
      ...roster.rotation.map((p) => arm(p, true)),
      ...roster.bullpen.map((p) => arm(p, false)),
    ];
    const reserves = twoWayReserves([...roster.lineup, ...roster.bench], arms, recent);
    const bats = new Map<string, LineupPlayer>(
      reserves.bench.map((p) => [p.id, displayPlayerName(p)]),
    );
    const pitchers = new Map(reserves.relief.map((p) => [p.id, displayPlayerName(p)]));
    function addCandidate(id: string) {
      if (!publicIds.has(id)) return;
      const score = evaluations.get(id);
      const stats = totals.get(id);
      candidates.push({
        id,
        team: team.id,
        side: divisions.length === 2 ? (team.division as 0 | 1) : ((index % 2) as 0 | 1),
        bat: bats.get(id),
        arm: pitchers.get(id),
        batting: (stats?.batting?.plateAppearances ?? 0) > 0 ? (score?.battingWAR ?? null) : null,
        fielding: score?.fieldingWAR ?? null,
        pitching: (stats?.pitching?.outs ?? 0) > 0 ? (score?.pitchingWAR ?? null) : null,
        outs: stats?.pitching?.outs ?? 0,
        available: !unavailable.has(id),
        startReady: canStart(id, workload),
      });
    }
    new Set([...bats.keys(), ...pitchers.keys()]).forEach(addCandidate);
  }
  teams.forEach(addTeam);
  const sideNames =
    divisions.length === 2
      ? divisions.map((division) => `${division.name} All-Stars`)
      : ['All-Stars A', 'All-Stars B'];
  return {
    candidates,
    managers,
    sources,
    sideNames,
    standings: teams,
    valuation: scoutingValuation.version,
  };
}
