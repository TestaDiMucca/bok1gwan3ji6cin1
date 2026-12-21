import type { DatabaseSync } from 'node:sqlite';
import { farmDecisionPolicy as policy } from '#data/farm-policy';
import { normalizedPerformance } from '#server/baseball/farms/evidence/projection';
import { readFrontOfficePolicy } from '#server/baseball/offseason/windows/repository';
import { clubRosterClock, clubRosterGames } from '#server/baseball/league/game/roster-clock';

export function decisionCooldown(
  clock: Pick<ReturnType<typeof clubRosterClock>, 'games' | 'accelerated'>,
  lastAt: number | null,
  lastGames: number | null,
  now: number,
) {
  if (lastAt === null) return true;
  return clock.accelerated
    ? lastGames !== null && clock.games - lastGames >= policy.cooldownGames
    : now - lastAt >= policy.cooldownDays * 86_400_000;
}

export function readDecisionControl(
  db: DatabaseSync,
  teams: readonly string[],
  parent: string,
  farm: string,
  now: number,
) {
  const state = db
    .prepare(
      `SELECT last_cutoff AS cutoff FROM farm_decision_state
    WHERE parent_team_id=? AND farm_team_id=?`,
    )
    .get(parent, farm);
  const last = db
    .prepare(
      `SELECT last_merit_at AS at,last_merit_game_count AS games FROM farm_decision_state
    WHERE parent_team_id IN (SELECT value FROM json_each(?)) AND last_merit_at IS NOT NULL
    ORDER BY last_merit_at DESC LIMIT 1`,
    )
    .get(JSON.stringify(teams));
  const clock = clubRosterClock(db, teams[0]);
  const previousMeritAt = last?.at == null ? null : Number(last.at);
  const previousGames =
    last?.games == null
      ? previousMeritAt === null
        ? null
        : clubRosterGames(db, teams[0], previousMeritAt)
      : Number(last.games);
  return {
    state: { cutoff: state?.cutoff == null ? null : String(state.cutoff) },
    clock,
    previousMeritAt,
    cooldownComplete: decisionCooldown(clock, previousMeritAt, previousGames, now),
  };
}

export function optionSignals(
  db: DatabaseSync,
  input: {
    parentTeam: string;
    farmTeam: string;
    now: number;
    season?: string;
    parent: readonly { id: string; role: 'batter' | 'pitcher' }[];
    farm: readonly { id: string }[];
    stats: ReadonlyMap<string, { sample: number; valueAboveAverage: number | null }>;
  },
) {
  const { parentTeam, farmTeam, now, season, parent, farm, stats } = input;
  let root = parentTeam;
  const visited = new Set<string>();
  while (!visited.has(root)) {
    visited.add(root);
    const next = db
      .prepare(
        'SELECT parent_team_id AS parent FROM club_farm_links WHERE farm_team_id=? AND active=1',
      )
      .get(root)?.parent;
    if (typeof next !== 'string') break;
    root = next;
  }
  const clock = clubRosterClock(db, root);
  const sustained = new Map(
    parent.map((player) => {
      const evidence = stats.get(player.id);
      return [
        player.id,
        performanceObservation(
          db,
          parentTeam,
          player.id,
          season,
          player.role,
          evidence?.sample ?? 0,
          evidence?.valueAboveAverage ?? null,
        ),
      ];
    }),
  );
  const blocked = new Set(
    [
      ...parent.filter((p) => reversalBlocked(db, p.id, parentTeam, farmTeam, clock, now)),
      ...farm.filter((p) => reversalBlocked(db, p.id, farmTeam, parentTeam, clock, now)),
    ].map(({ id }) => id),
  );
  return { sustained, blocked };
}

export function clubDecisionPreferences(db: DatabaseSync, teamId: string, seasonId?: string) {
  const market = readFrontOfficePolicy(db, teamId).effective.market;
  const record = seasonId
    ? db
        .prepare(
          'SELECT last_ten_wins AS wins,last_ten_losses AS losses FROM stats_team_form WHERE team_id=? AND season_id=?',
        )
        .get(teamId, seasonId)
    : undefined;
  return {
    willingness: market.willingnessToChange,
    continuity: market.continuity,
    clubRecord: record ? { wins: Number(record.wins), losses: Number(record.losses) } : undefined,
  };
}

export function performanceObservation(
  db: DatabaseSync,
  team: string,
  player: string,
  season: string | undefined,
  role: 'batter' | 'pitcher',
  sample: number,
  value: number | null,
) {
  const signal = normalizedPerformance(role, value);
  if (!season || signal === null) return false;
  const floor = role === 'batter' ? policy.minimumBattingPA : policy.minimumPitchingOuts;
  if (sample < floor) return false;
  const prior = db
    .prepare(
      `SELECT sample,signal FROM farm_performance_observations
    WHERE team_id=? AND player_id=? AND season_id=?`,
    )
    .get(team, player, season);
  const increment = role === 'batter' ? policy.sustainedBattingPA : policy.sustainedPitchingOuts;
  const sustained = Boolean(
    prior &&
    sample - Number(prior.sample) >= increment &&
    Number(prior.signal) <= -policy.minimumPerformanceSignal &&
    signal <= -policy.minimumPerformanceSignal,
  );
  if (
    !prior ||
    sample < Number(prior.sample) ||
    (signal > -policy.minimumPerformanceSignal &&
      Number(prior.signal) <= -policy.minimumPerformanceSignal) ||
    (!sustained && sample - Number(prior.sample) >= increment)
  )
    db.prepare(
      `INSERT INTO farm_performance_observations VALUES(?,?,?,?,?)
      ON CONFLICT(team_id,player_id,season_id) DO UPDATE SET sample=excluded.sample,signal=excluded.signal`,
    ).run(team, player, season, sample, signal);
  return sustained;
}

export function reversalBlocked(
  db: DatabaseSync,
  player: string,
  from: string,
  to: string,
  clock: ReturnType<typeof clubRosterClock>,
  now: number,
) {
  const last = db
    .prepare(
      `SELECT from_team_id,to_team_id,organization_game_count AS games,completed_at AS at FROM farm_move_receipts
    WHERE player_id=? ORDER BY completed_at DESC,rowid DESC LIMIT 1`,
    )
    .get(player);
  return Boolean(
    last &&
    last.from_team_id === to &&
    last.to_team_id === from &&
    !decisionCooldown(
      clock,
      Number(last.at),
      last.games == null ? clubRosterGames(db, clock.teamId, Number(last.at)) : Number(last.games),
      now,
    ),
  );
}
