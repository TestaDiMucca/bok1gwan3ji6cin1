import type { DatabaseSync } from 'node:sqlite';
import { tradePolicy as policy } from '#data/offseason/trade-policy';
import { randomFor } from '#helpers/generation/selection';
import { captureTradeClub, tradeProposals } from './decisions.ts';
import { rosterBusy } from './roster-pressure.ts';
import { settleProposals } from './round.ts';
import { regularTradeWindow } from './season-window.ts';
import { tradeRoot } from './settlement.ts';
import { resolveNextWaiver, type TradeWindow } from './waivers.ts';

/** Run after committed game statistics, inside the existing final-game writer. */
export function advanceInSeasonTrades(db: DatabaseSync, gameId: string, now: number) {
  if (!db.isTransaction) throw new Error('In-season trades require a writer transaction.');
  const game = db
    .prepare(
      `SELECT g.home_team_id AS home,g.away_team_id AS away,g.season_id AS homeSeason,
    coalesce(g.away_season_id,g.season_id) AS awaySeason FROM scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id WHERE g.id=? AND g.phase='regular'`,
    )
    .get(gameId);
  if (!game) return;
  for (const [team, season] of [
    [game.home, game.homeSeason],
    [game.away, game.awaySeason],
  ]) {
    resolveInSeasonDesignation(db, String(team), String(season), now);
    checkClub(db, String(team), String(season), now);
  }
}

function resolveInSeasonDesignation(db: DatabaseSync, team: string, season: string, now: number) {
  const pending = db
    .prepare(
      `SELECT 1 FROM player_designations d JOIN club_trades t ON t.id=d.trade_id
    WHERE d.team_id=? AND d.resolved_at IS NULL AND json_extract(t.payload,'$.a.kind')='midseason'`,
    )
    .get(team);
  if (!pending) return;
  const context = db.prepare('SELECT classification,seed FROM seasons WHERE id=?').get(season)!;
  const source: TradeWindow = {
    teamId: team,
    seasonId: season,
    classification: String(context.classification),
    seed: Number(context.seed),
  };
  const candidates = db
    .prepare(
      `SELECT c.team_id AS team,c.season_id AS season FROM season_clubs c
    JOIN seasons s ON s.id=c.season_id JOIN leagues l ON l.id=s.league_id
    WHERE s.classification=? AND l.competition_kind='ordinary' AND l.archived=0
      AND s.schedule_published=1 AND c.team_id<>?`,
    )
    .all(source.classification, team);
  const windows: TradeWindow[] = [source];
  for (const candidate of candidates) {
    const window = regularTradeWindow(db, String(candidate.team), String(candidate.season));
    if (window)
      windows.push({
        teamId: String(candidate.team),
        seasonId: String(candidate.season),
        classification: window.classification,
        seed: window.seed,
      });
  }
  resolveNextWaiver(db, windows, now, team);
}

function due(db: DatabaseSync, team: string, season: string, count: number, scheduled: number) {
  const last = db
    .prepare('SELECT game_count FROM in_season_trade_checks WHERE team_id=? AND season_id=?')
    .get(team, season);
  const interval = Math.min(policy.inSeasonCheckGames, Math.max(1, Math.ceil(scheduled / 4)));
  return count - Number(last?.game_count ?? 0) >= interval;
}

function mark(db: DatabaseSync, team: string, season: string, count: number, now: number) {
  db.prepare(
    `INSERT INTO in_season_trade_checks VALUES(?,?,?,?)
    ON CONFLICT(team_id,season_id) DO UPDATE SET game_count=excluded.game_count,checked_at=excluded.checked_at`,
  ).run(team, season, count, now);
}

function checkClub(db: DatabaseSync, team: string, season: string, now: number) {
  const window = regularTradeWindow(db, team, season);
  if (
    !window ||
    !due(db, team, season, window.completed, window.scheduled) ||
    rosterBusy(db, [team])
  )
    return;
  const root = tradeRoot(db, team);
  if (!root) return;
  const candidates = db
    .prepare(
      `SELECT c.team_id AS team,c.season_id AS season FROM season_clubs c
    JOIN seasons s ON s.id=c.season_id JOIN leagues l ON l.id=s.league_id
    WHERE s.schedule_published=1 AND s.classification=? AND l.competition_kind='ordinary' AND l.archived=0
      AND c.team_id<>? AND NOT EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id
        AND n.number>s.number AND n.schedule_published=1)`,
    )
    .all(window.classification, team)
    .map((row) => ({ team: String(row.team), season: String(row.season) }))
    .map((candidate) => ({
      ...candidate,
      rank: randomFor(
        window.seed,
        `${season}/${team}/${window.completed}/${candidate.team}/in-season-trade`,
      )(),
    }))
    .sort((a, b) => a.rank - b.rank || a.team.localeCompare(b.team));
  const left = captureTradeClub(db, team, season, 'midseason');
  if (!left) return;
  let attempts = 0;
  for (const candidate of candidates) {
    const other = regularTradeWindow(db, candidate.team, candidate.season);
    if (
      !other ||
      !due(db, candidate.team, candidate.season, other.completed, other.scheduled) ||
      tradeRoot(db, candidate.team) === root ||
      rosterBusy(db, [candidate.team])
    )
      continue;
    const right = captureTradeClub(db, candidate.team, candidate.season, 'midseason');
    if (!right) continue;
    if (++attempts > policy.neighbors) break;
    const result = tradeProposals(left, right);
    const outcome = settleProposals(db, result.proposals, now);
    mark(db, candidate.team, candidate.season, other.completed, now);
    if (outcome.traded) break;
  }
  mark(db, team, season, window.completed, now);
}
