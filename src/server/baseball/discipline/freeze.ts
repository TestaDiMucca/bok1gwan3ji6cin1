import type { DatabaseSync } from 'node:sqlite';
import type { FrozenDiscipline, Tactic } from '#models/discipline';
import type { LeagueClass } from '#models/league/classification';
import { disciplinePolicy } from '#data/simulation/discipline-policy';
import { disciplineCooldownGames } from '#data/simulation/discipline-penalties';
import { effectiveManager } from './interims.ts';

export interface DisciplineService {
  readonly caseId: string;
  readonly actorId: string;
  readonly actorKind: 'player' | 'manager' | 'coach';
  readonly kind: 'suspension' | 'check';
}

type Actor = { id: string; kind: DisciplineService['actorKind'] };
type Club = { seasonId: string; teamId: string };
type History = Map<string, Record<string, unknown>[]>;
type Managers = Partial<
  Record<'away' | 'home', { id: string; encourages: boolean; checked?: boolean }>
>;

function clubActors(db: DatabaseSync, clubs: readonly Club[], enabled: boolean) {
  const actors: Actor[] = [];
  const managers: Managers = {};
  for (const [index, club] of clubs.entries()) {
    const original = db
      .prepare('SELECT manager_id FROM season_managers WHERE season_id=? AND team_id=?')
      .get(club.seasonId, club.teamId);
    if (original) actors.push({ id: String(original.manager_id), kind: 'manager' });
    for (const row of db
      .prepare('SELECT manager_id FROM discipline_waiting_managers WHERE season_id=? AND team_id=?')
      .all(club.seasonId, club.teamId))
      actors.push({ id: String(row.manager_id), kind: 'manager' });
    const effective = effectiveManager(db, club.seasonId, club.teamId);
    if (effective.kind && effective.manager && effective.manager.id !== original?.manager_id)
      actors.push({ id: effective.manager.id, kind: effective.kind });
    if (enabled && effective.manager) {
      const encourages =
        effective.kind !== 'coach' &&
        Boolean(
          effective.manager.quirks?.some(
            ({ key, strength }) => key === 'signCoordinator' && strength > 0,
          ),
        );
      managers[index === 0 ? 'away' : 'home'] = { id: effective.manager.id, encourages };
    }
  }
  return { actors, managers };
}

function readHistory(db: DatabaseSync, actors: readonly Actor[]): History {
  const history = db
    .prepare(
      `SELECT c.*, (SELECT count(*) FROM discipline_cases p WHERE p.actor_kind=c.actor_kind
        AND p.actor_id=c.actor_id AND p.tactic=c.tactic
        AND (p.confirmed_at<c.confirmed_at OR (p.confirmed_at=c.confirmed_at AND p.id<=c.id))) AS offense
    FROM discipline_cases c
    WHERE actor_id IN (SELECT value FROM json_each(?)) AND (served<games OR checks<15) ORDER BY confirmed_at,id`,
    )
    .all(JSON.stringify(actors.map(({ id }) => id)));
  const histories: History = new Map();
  for (const row of history) {
    const key = JSON.stringify([row.actor_kind, row.actor_id]);
    const list = histories.get(key) ?? [];
    list.push(row);
    histories.set(key, list);
  }
  return histories;
}

function actorHistory(history: History, actor: Actor) {
  return history.get(JSON.stringify([actor.kind, actor.id])) ?? [];
}

function serviceFor(actors: readonly Actor[], history: History) {
  const service: DisciplineService[] = [];
  const unavailable = new Set<string>();
  for (const actor of actors) {
    const cases = actorHistory(history, actor);
    const pending = cases.find((row) => Number(row.served) < Number(row.games));
    if (pending) {
      unavailable.add(actor.id);
      service.push({
        caseId: String(pending.id),
        actorId: actor.id,
        actorKind: actor.kind,
        kind: 'suspension',
      });
    } else {
      for (const row of cases)
        if (row.checks != null && Number(row.checks) < 15)
          service.push({
            caseId: String(row.id),
            actorId: actor.id,
            actorKind: actor.kind,
            kind: 'check',
          });
    }
  }
  return { service, unavailable };
}

function playerInputs(
  db: DatabaseSync,
  rows: Record<string, unknown>[],
  history: History,
  clubs: readonly Club[],
  repeatUseMultiplier: number,
) {
  const players: Record<string, FrozenDiscipline['players'][string]> = {};
  const suspensions = new Map(
    db
      .prepare(
        `SELECT actor_id,season_id,count(DISTINCT game_id) AS n FROM discipline_cases
    WHERE actor_kind='player' AND actor_id IN (SELECT value FROM json_each(?))
      AND season_id IN (SELECT value FROM json_each(?)) GROUP BY actor_id,season_id`,
      )
      .all(
        JSON.stringify(rows.map(({ player_id }) => player_id)),
        JSON.stringify(clubs.map(({ seasonId }) => seasonId)),
      )
      .map((row) => [JSON.stringify([row.actor_id, row.season_id]), Number(row.n)]),
  );
  for (const row of rows) {
    const id = String(row.player_id);
    const season = clubs.find(({ teamId }) => teamId === row.team_id)?.seasonId;
    const prior = suspensions.get(JSON.stringify([id, season])) ?? 0;
    const cases = actorHistory(history, { id, kind: 'player' });
    const quirks = row.quirks ? (JSON.parse(String(row.quirks)) as { key: string }[]) : [];
    const positive = quirks.some(({ key }) => ['leader', 'loyal', 'lockerRoomCoach'].includes(key));
    const cooldown: Partial<Record<Tactic, number>> = {};
    for (const row of cases) {
      if (row.checks == null) continue;
      const baseDuration =
        disciplineCooldownGames[
          Math.min(disciplineCooldownGames.length - 1, Math.max(0, Number(row.offense) - 1))
        ];
      // Positive clubhouse traits extend the return period within the 15-game check window.
      const duration = positive ? Math.min(15, baseDuration * 2) : baseDuration;
      const tactic = String(row.tactic) as Tactic;
      // A player gradually returns to their usual rate as eligible games pass.
      const factor = Math.min(1, Number(row.checks) / duration);
      cooldown[tactic] = Math.min(cooldown[tactic] ?? 1, factor);
    }
    players[id] = {
      tactics: row.tactics ? (JSON.parse(String(row.tactics)) as Tactic[]) : [],
      checked: cases
        .filter((r) => r.checks != null && Number(r.checks) < 15)
        .map((r) => String(r.tactic) as Tactic),
      repeatFactor: repeatUseMultiplier ** prior,
      cooldown,
    };
  }
  return players;
}

export function freezeDiscipline(
  db: DatabaseSync,
  clubs: readonly Club[],
  tier: LeagueClass,
  enabled: boolean,
) {
  const rows = db
    .prepare(
      `SELECT d.player_id,d.tactics,m.team_id,json_extract(p.player,'$.quirks') AS quirks
    FROM discipline_tendencies d JOIN players p ON p.id=d.player_id
    JOIN player_memberships m ON m.player_id=p.id
    WHERE m.team_id IN (SELECT value FROM json_each(?)) AND m.ended_at IS NULL`,
    )
    .all(JSON.stringify(clubs.map(({ teamId }) => teamId)));
  const { actors, managers } = clubActors(db, clubs, enabled);
  actors.push(...rows.map((row) => ({ id: String(row.player_id), kind: 'player' as const })));
  const history = readHistory(db, actors);
  for (const side of ['away', 'home'] as const) {
    const manager = managers[side];
    if (!manager) continue;
    managers[side] = {
      ...manager,
      checked: actorHistory(history, { id: manager.id, kind: 'manager' }).some(
        (c) => c.tactic === 'signStealing' && c.checks != null && Number(c.checks) < 15,
      ),
    };
  }
  const policy = disciplinePolicy(tier);
  return {
    context: enabled
      ? {
          policy,
          players: playerInputs(db, rows, history, clubs, policy.repeatUseMultiplier ?? 1),
          managers,
        }
      : undefined,
    ...serviceFor(actors, history),
  };
}
