import type { DatabaseSync } from 'node:sqlite';
import type { Tactic, TacticUse } from '#models/discipline';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { randomFor } from '#helpers/generation/selection';
import {
  gameLink,
  playerLink,
  publicHeadlinePlayerName,
  publishHeadline,
} from '#server/world/news/headlines';

type ActorKind = 'player' | 'manager' | 'coach';

const penalties = {
  equipment: [
    [2, 6],
    [6, 15],
    [15, 30],
  ],
  signs: [
    [4, 12],
    [12, 30],
    [30, 60],
  ],
  peds: [
    [20, 60],
    [60, 120],
    [120, 162],
  ],
} as const;

export function penaltyRange(
  tactic: Tactic,
  prior: number,
  scheduled: number,
): readonly [number, number] {
  const ranges =
    penalties[tactic === 'signStealing' ? 'signs' : tactic === 'peds' ? 'peds' : 'equipment'];
  const range = ranges[Math.min(2, Math.max(0, prior))];
  const scale = (n: number) => Math.max(1, Math.ceil((n * Math.max(1, scheduled)) / 162));
  return [scale(range[0]), scale(range[1])];
}

export function priorCases(
  db: DatabaseSync,
  kind: ActorKind,
  id: string,
  tactic: Tactic,
  season: string,
  game: string,
) {
  const record =
    kind === 'player'
      ? 'SELECT season_id FROM stats_player_totals WHERE player_id=?'
      : kind === 'manager'
        ? 'SELECT season_id FROM season_managers WHERE manager_id=? UNION SELECT season_id FROM manager_stats WHERE manager_id=?'
        : 'SELECT season_id FROM coach_assignments WHERE coach_id=?';
  const recordArgs = kind === 'manager' ? [id, id] : [id];
  const row = db
    .prepare(
      `WITH source AS (SELECT coalesce(started_at,0) AS started,id FROM seasons WHERE id=?),
    actor_seasons AS (${record} UNION SELECT season_id FROM discipline_cases WHERE actor_kind=? AND actor_id=?),
    previous AS (
      SELECT s.id AS season_id,coalesce(s.started_at,0) AS started FROM actor_seasons a
      JOIN seasons s ON s.id=a.season_id JOIN leagues l ON l.id=s.league_id,source
      WHERE l.competition_kind='ordinary'
        AND (coalesce(s.started_at,0)<source.started OR
          (coalesce(s.started_at,0)=source.started AND s.id<source.id))
      ORDER BY started DESC,s.id DESC LIMIT 2
    )
    SELECT count(*) AS n FROM discipline_cases c WHERE c.actor_kind=? AND c.actor_id=?
      AND c.tactic=? AND c.game_id<>? AND (c.season_id=? OR c.season_id IN (SELECT season_id FROM previous))`,
    )
    .get(season, ...recordArgs, kind, id, kind, id, tactic, game, season);
  return Number(row?.n ?? 0);
}

function confirm(
  db: DatabaseSync,
  game: string,
  frozen: FrozenGame,
  at: number,
  kind: ActorKind,
  actor: string,
  tactic: Tactic,
  season: string,
  team: string,
  evidence: unknown,
) {
  const prior = priorCases(db, kind, actor, tactic, season, game);
  const scheduled = Number(
    db
      .prepare(
        `SELECT count(*) AS n FROM scheduled_games
    WHERE phase='regular' AND ((season_id=? AND home_team_id=?) OR
      (coalesce(away_season_id,season_id)=? AND away_team_id=?))`,
      )
      .get(season, team, season, team)?.n ?? 1,
  );
  const [min, max] = penaltyRange(tactic, prior, scheduled);
  const id = JSON.stringify([game, kind, actor, tactic]);
  const games =
    min +
    Math.floor(randomFor(frozen.fixture.seed, `discipline/penalty/${id}`)() * (max - min + 1));
  const inserted = db
    .prepare(
      `INSERT INTO discipline_cases(id,game_id,actor_id,actor_kind,tactic,season_id,team_id,confirmed_at,games,evidence)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
    )
    .run(id, game, actor, kind, tactic, season, team, at, games, JSON.stringify(evidence));
  if (!inserted.changes) return;
  const name =
    kind === 'player'
      ? publicHeadlinePlayerName(db, actor)
      : String(
          db
            .prepare(`SELECT name FROM ${kind === 'coach' ? 'coaches' : 'managers'} WHERE id=?`)
            .get(actor)?.name ?? '',
        );
  const league = db.prepare('SELECT league_id FROM seasons WHERE id=?').get(season)?.league_id;
  if (name && league)
    publishHeadline(db, {
      id: 'discipline:' + id,
      kind: 'discipline',
      teamId: team,
      seasonId: season,
      now: at,
      values: { player: name },
      links: [
        kind === 'player'
          ? playerLink(actor, name)
          : {
              label: name,
              path: (kind === 'coach' ? '/coaches/' : '/managers/') + encodeURIComponent(actor),
            },
        gameLink(String(league), game),
      ],
    });
}

/** The writer applies only the obligations captured before this game started. */
export function recordDiscipline(db: DatabaseSync, game: string, uses: readonly TacticUse[]): void {
  if (!db.isTransaction) throw new Error('Discipline requires a writer transaction.');
  const row = db
    .prepare(
      `SELECT r.completed_at,r.forfeiting_side,g.season_id,g.away_season_id,
    g.home_team_id,g.away_team_id,run.inputs FROM league_game_results r
    JOIN scheduled_games g ON g.id=r.game_id JOIN league_game_runs run ON run.game_id=g.id
    WHERE r.game_id=?`,
    )
    .get(game);
  if (!row) return;
  const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
  if (!row.forfeiting_side) creditService(db, game, frozen);
  const policy = frozen.fixture.discipline?.policy;
  if (!policy) return;
  const seen = new Set<string>();
  const liable = new Map<string, TacticUse>();
  for (const use of uses) {
    const key = JSON.stringify([use.actorId, use.tactic]);
    if (seen.has(key)) continue;
    seen.add(key);
    const chance = Math.min(
      1,
      policy.detection + (use.checked || use.coordinatorChecked ? policy.returnDetection : 0),
    );
    if (randomFor(frozen.fixture.seed, `discipline/detection/${key}`)() >= chance) continue;
    const season = String(
      use.side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id,
    );
    const team = String(use.side === 'away' ? row.away_team_id : row.home_team_id);
    confirm(
      db,
      game,
      frozen,
      Number(row.completed_at),
      'player',
      use.actorId,
      use.tactic,
      season,
      team,
      { use, policy },
    );
    if (use.managerId) liable.set(use.managerId, use);
  }
  for (const [manager, use] of liable) {
    const season = String(
      use.side === 'away' ? (row.away_season_id ?? row.season_id) : row.season_id,
    );
    const team = String(use.side === 'away' ? row.away_team_id : row.home_team_id);
    const kind = frozen.fixture[use.side].actingCoachId === manager ? 'coach' : 'manager';
    confirm(
      db,
      game,
      frozen,
      Number(row.completed_at),
      kind,
      manager,
      'signStealing',
      season,
      team,
      { coordinatedPlayer: use.actorId, policy },
    );
  }
}

function creditService(db: DatabaseSync, game: string, frozen: FrozenGame) {
  const receipt =
    db.prepare(`INSERT INTO discipline_credits(game_id,case_id,actor_kind,actor_id,kind)
    VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING`);
  for (const service of frozen.disciplineService ?? []) {
    const row = db
      .prepare('SELECT served,games,checks FROM discipline_cases WHERE id=?')
      .get(service.caseId);
    if (!row) continue;
    if (service.kind === 'suspension' && Number(row.served) >= Number(row.games)) continue;
    if (service.kind === 'check' && (row.checks == null || Number(row.checks) >= 15)) continue;
    if (
      !receipt.run(game, service.caseId, service.actorKind, service.actorId, service.kind).changes
    )
      continue;
    if (service.kind === 'suspension') {
      db.prepare('UPDATE discipline_cases SET served=served+1 WHERE id=? AND served<games').run(
        service.caseId,
      );
      // Checks begin only after all of this actor's suspensions have ended.
      db.prepare(
        `UPDATE discipline_cases SET checks=0,returned_at=(SELECT completed_at FROM league_game_results WHERE game_id=?) WHERE actor_kind=? AND actor_id=?
        AND served=games AND checks IS NULL AND NOT EXISTS (
          SELECT 1 FROM discipline_cases pending WHERE pending.actor_kind=? AND pending.actor_id=?
            AND pending.served<pending.games)`,
      ).run(game, service.actorKind, service.actorId, service.actorKind, service.actorId);
    } else
      db.prepare('UPDATE discipline_cases SET checks=checks+1 WHERE id=? AND checks<15').run(
        service.caseId,
      );
  }
}
