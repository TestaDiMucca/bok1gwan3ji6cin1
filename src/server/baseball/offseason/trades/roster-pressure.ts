import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { readTeamRoster } from '#server/baseball/league/repository';
import { startingCard } from '#server/baseball/league/game/starting-card';
import { StartingCardUnavailable } from '#errors/custom-errors';
import { assignmentGameContext } from '#server/baseball/farms/assignments/game-context';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { canStartWithHistory } from '#server/baseball/league/workload/rotation-workload';
import {
  playerWorkloadHistory,
  type PlayerWorkloadGame,
} from '#server/baseball/league/workload/history/player-history';
import { displayPlayerName } from '#server/baseball/players/display-name';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer } from '#server/baseball/offseason/evaluation/valuation';
import { readFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import type { LeagueClass } from '#models/league/classification';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';

type Role = 'batter' | 'pitcher';
export interface RosterPerson {
  id: string;
  role: Role;
  teamId: string;
  slot: number;
  profile: LeagueBatter | LeaguePitcher;
}
export interface Destination {
  playerId: string;
  teamId: string | null;
  slot?: number;
  release?: true;
  assessment?: { coverage: number; value: number; injured: boolean };
}

/** A roster change must wait for its club and automatic farm games to finish. */
export function rosterBusy(db: DatabaseSync, teams: readonly string[]) {
  const farms = db.prepare(
    "SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND kind='automatic' AND active=1",
  );
  return hasFrozenRoster(
    db,
    teams.flatMap((team) => [team, ...farms.all(team).map((r) => String(r.farm_team_id))]),
  );
}

function rosterPeople(db: DatabaseSync, teamId: string): RosterPerson[] {
  return db
    .prepare(
      `SELECT p.id,p.role,p.player,m.slot FROM player_memberships m JOIN players p ON p.id=m.player_id
    WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 ORDER BY m.slot,p.id`,
    )
    .all(teamId)
    .map((row) => ({
      id: String(row.id),
      role: row.role as Role,
      teamId,
      slot: Number(row.slot),
      profile: JSON.parse(String(row.player)),
    }));
}

export function roleCoverage(
  roster: readonly { role: Role; slot: number; profile: LeagueBatter | LeaguePitcher }[],
  role: Role,
  position?: LeagueBatter['position'],
  rotation?: boolean,
) {
  return roster.filter(
    (p) =>
      p.role === role &&
      (role === 'pitcher'
        ? rotation === undefined || p.slot <= 5 === rotation
        : !position || canCover(withTrainedPositions(p.profile as LeagueBatter), position)),
  ).length;
}

function surplusCandidates(
  db: DatabaseSync,
  roster: RosterPerson[],
  teamId: string,
  role: Role,
  excluded: Set<string>,
) {
  const team = roster.filter((p) => p.teamId === teamId);
  const injured = new Set(readInjuredList(db, teamId).map(({ id }) => id));
  const club = readTeamRoster(db, teamId)!;
  const classification = db
    .prepare(
      `SELECT l.classification FROM teams t
    JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.id=?`,
    )
    .get(teamId)!.classification as LeagueClass;
  const policy = readFrontOfficePolicy(db, teamId).effective.market;
  const coverage = (p: RosterPerson) =>
    roleCoverage(
      team.filter((person) => !injured.has(person.id)),
      role,
      role === 'batter' ? (p.profile as LeagueBatter).position : undefined,
      role === 'pitcher' ? p.slot <= 5 : undefined,
    );
  const candidates = team
    .filter((p) => p.role === role && !excluded.has(p.id))
    .map((p) => {
      const snapshot = capturePlayerSnapshot(db, 'roster-pressure', p.id, teamId);
      const value = evaluatePlayer(snapshot, {
        role: role === 'batter' ? 'bench' : p.slot <= 5 ? 'rotation' : 'bullpen',
        position: role === 'batter' ? (p.profile as LeagueBatter).position : undefined,
        classification,
        clubPolicy: policy,
        style: club.style,
      }).value;
      return { player: p, coverage: coverage(p), value, injured: injured.has(p.id) };
    });
  return candidates.sort(
    (a, b) =>
      Number(b.injured) - Number(a.injured) ||
      b.coverage - a.coverage ||
      a.value - b.value ||
      b.player.slot - a.player.slot ||
      a.player.id.localeCompare(b.player.id),
  );
}

/** Plan the whole organization before changing any assignment. */
export function planRoster(
  db: DatabaseSync,
  employer: string,
  outgoing: readonly string[],
  incoming: readonly RosterPerson[],
  now: number,
  openOnly = false,
) {
  const farms = db
    .prepare(
      "SELECT farm_team_id AS id FROM club_farm_links WHERE parent_team_id=? AND kind='automatic' AND active=1 ORDER BY farm_team_id",
    )
    .all(employer)
    .map(({ id }) => String(id));
  const clubs = [employer, ...farms];
  const roster = clubs.flatMap((teamId) => rosterPeople(db, teamId));
  // Explicit affiliates own their slots. Check departures without using their vacancies.
  const externalSources = new Set(
    outgoing.flatMap((id) => {
      const row = db
        .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
        .get(id);
      return row && !clubs.includes(String(row.team_id)) ? [String(row.team_id)] : [];
    }),
  );
  const externalRoster = [...externalSources].flatMap((id) => rosterPeople(db, id));
  const remaining = roster.filter(({ id }) => !outgoing.includes(id));
  const sources = new Map([...roster, ...externalRoster, ...incoming].map((p) => [p.id, p.teamId]));
  const contexts = new Map<string, ReturnType<typeof assignmentGameContext>>();
  const injuries = new Map<string, ReturnType<typeof readInjuredList>>();
  const contextFor = (id: string) => {
    if (!contexts.has(id)) contexts.set(id, assignmentGameContext(db, id, now));
    return contexts.get(id)!;
  };
  const injuryFor = (id: string) => {
    if (!injuries.has(id)) injuries.set(id, readInjuredList(db, id));
    return injuries.get(id)!;
  };
  const pending = Boolean(
    db
      .prepare('SELECT 1 FROM player_designations WHERE team_id=? AND resolved_at IS NULL')
      .get(employer),
  );
  const moves = planDestinations(db, employer, farms, remaining, incoming, pending, openOnly);
  if (!moves) return null;
  for (const club of clubs) {
    if (
      !legalCard(
        db,
        club,
        remaining.filter((p) => p.teamId === club),
        sources,
        contextFor,
        injuryFor,
      )
    )
      return null;
  }
  for (const club of externalSources) {
    if (
      !legalCard(
        db,
        club,
        externalRoster.filter((p) => p.teamId === club && !outgoing.includes(p.id)),
        sources,
        contextFor,
        injuryFor,
      )
    )
      return null;
  }
  return moves;
}

function planDestinations(
  db: DatabaseSync,
  employer: string,
  farms: string[],
  remaining: RosterPerson[],
  incoming: readonly RosterPerson[],
  designated: boolean,
  openOnly: boolean,
) {
  const moves: Destination[] = [];
  const incomingIds = new Set(incoming.map((p) => p.id));
  const occupied = (team: string, role: Role, slot: number) =>
    remaining.some((p) => p.teamId === team && p.role === role && p.slot === slot);
  const open = (team: string, role: Role) =>
    Array.from({ length: initialFinancialPolicy.rosterTargets[role] }, (_, i) => i + 1).find(
      (slot) => !occupied(team, role, slot),
    );
  for (const person of incoming) {
    let teamId: string | undefined;
    let slot: number | undefined;
    const parentSlot = open(employer, person.role);
    if (parentSlot !== undefined) {
      teamId = employer;
      slot = parentSlot;
    }
    const candidates =
      !teamId && !openOnly
        ? surplusCandidates(db, remaining, employer, person.role, incomingIds)
        : [];
    if (!teamId && !openOnly) {
      // Move a surplus parent player to an open farm slot before using a designation.
      for (const { player: candidate, coverage, value, injured } of candidates) {
        const farm = farms.find((id) => open(id, candidate.role) !== undefined);
        if (!farm) break;
        const farmSlot = open(farm, candidate.role)!;
        moves.push({
          playerId: candidate.id,
          teamId: farm,
          slot: farmSlot,
          assessment: { coverage, value, injured },
        });
        candidate.teamId = farm;
        candidate.slot = farmSlot;
        teamId = employer;
        slot = open(employer, person.role);
        break;
      }
    }
    if (!teamId) {
      for (const farm of farms) {
        const available = open(farm, person.role);
        if (available !== undefined) {
          teamId = farm;
          slot = available;
          break;
        }
      }
    }
    if (!teamId && !openOnly && candidates[0]) {
      const selection = candidates[0];
      const { player: candidate, coverage, value, injured } = selection;
      slot = candidate.slot;
      teamId = employer;
      moves.push({
        playerId: candidate.id,
        teamId: null,
        ...(designated && { release: true as const }),
        assessment: { coverage, value, injured },
      });
      designated = true;
      remaining.splice(remaining.indexOf(candidate), 1);
    }
    if (!teamId || slot === undefined) return null;
    remaining.push({ ...person, teamId, slot });
    moves.push({ playerId: person.id, teamId, slot });
  }
  return moves;
}

function legalCard(
  db: DatabaseSync,
  teamId: string,
  players: RosterPerson[],
  sources: ReadonlyMap<string, string>,
  contextFor: (id: string) => ReturnType<typeof assignmentGameContext>,
  injuryFor: (id: string) => ReturnType<typeof readInjuredList>,
) {
  const roster = readTeamRoster(db, teamId);
  if (!roster) return false;
  const context = contextFor(teamId);
  const injuredList = players.flatMap((p) => {
    const source = sources.get(p.id) ?? teamId;
    const injury = injuryFor(source).find(({ id }) => id === p.id);
    if (injury) return [injury];
    const detached = db
      .prepare(
        'SELECT max(after_completed+games_out) AS remaining FROM player_injuries WHERE player_id=? AND club_id IS NULL',
      )
      .get(p.id);
    const gamesRemaining = Number(detached?.remaining ?? 0);
    if (gamesRemaining <= 0) return [];
    const name = displayPlayerName(p.profile);
    return [
      {
        ...name,
        position: 'position' in p.profile ? p.profile.position : ('P' as const),
        gamesRemaining,
      },
    ];
  });
  const injured = new Set(injuredList.map(({ id }) => id));
  const pitchers = players.filter((p) => p.role === 'pitcher' && !injured.has(p.id));
  const rested = (p: RosterPerson) => {
    const source = sources.get(p.id) ?? teamId;
    const assigned = db
      .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(p.id);
    if (assigned && source === teamId) return context.rested(p.id);
    if (assigned && context.workload) {
      const history = playerWorkloadHistory(db, p.id, source).map((game) => ({
        ...game,
        at: null,
      }));
      return canStartWithHistory(history, context.workload);
    }
    const carry = db
      .prepare('SELECT history FROM player_workload_carry WHERE player_id=?')
      .get(p.id);
    return (
      !carry ||
      !context.workload ||
      canStartWithHistory(
        JSON.parse(String(carry.history)) as PlayerWorkloadGame[],
        context.workload,
      )
    );
  };
  if (!pitchers.some(rested)) return false;
  const batters = players.filter((p) => p.role === 'batter');
  try {
    const card = startingCard(
      {
        ...roster,
        injuredList,
        lineup: batters.filter((p) => p.slot <= 9).map((p) => p.profile as LeagueBatter),
        bench: batters.filter((p) => p.slot > 9).map((p) => p.profile as LeagueBatter),
        rotation: pitchers.filter((p) => p.slot <= 5).map((p) => p.profile as LeaguePitcher),
        bullpen: pitchers.filter((p) => p.slot > 5).map((p) => p.profile as LeaguePitcher),
      },
      0,
      context.dh,
      context.recent,
      context.workload,
    );
    return card.lineup.length === 9;
  } catch (error) {
    if (!(error instanceof StartingCardUnavailable)) throw error;
    return false;
  }
}
