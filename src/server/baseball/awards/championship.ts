import type { DatabaseSync } from 'node:sqlite';
import type { TeamBoxScore } from '#models/game-result';
import type { CareerTotals } from '#models/league/league-stats';
import { scoutingValuation as weights } from '#data/scouting/valuation';
import { careerTotals, gameCredits } from '#server/baseball/league/stats/career/career-totals';
import type { AwardChoice } from './ranking.ts';
import {
  battingRuns,
  completeBatting,
  completePitching,
  leagueBaselines,
  pitchingNumerator,
  type ScoutingInput,
} from '#server/baseball/league/scouting/valuation';
import { participation } from '#server/baseball/statistics/summaries/participation';
import { wasPlayed } from '#server/baseball/league/analysis/postgame';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameResult } from '#models/game-result';

type SeriesGame = Record<string, unknown>;
type SeriesPlayers = Map<string, ReturnType<typeof careerTotals>>;
const unavailable: AwardChoice = {
  category: 'championshipMvp',
  reason: 'Final-series evidence is unavailable.',
};

/** Score only the champion's appearances in the final series. */
export function championshipMvp(
  db: DatabaseSync,
  season: string,
  champion: string,
  inputs: readonly ScoutingInput[],
): AwardChoice {
  const baseline = leagueBaselines(inputs);
  const games = db
    .prepare(
      `SELECT g.id,g.home_team_id,g.away_team_id,run.inputs,run.snapshot,r.box_score,r.home_runs_by_batter
    FROM scheduled_games g LEFT JOIN league_game_results r ON r.game_id=g.id
    LEFT JOIN league_game_runs run ON run.game_id=g.id
    WHERE g.season_id=? AND g.phase='postseason' AND g.playoff_series='final'
    ORDER BY g.playoff_game,g.id`,
    )
    .all(season);
  if (!games.length || games.some((g) => !g.inputs || !g.box_score)) return unavailable;
  const players: SeriesPlayers = new Map();
  for (const game of games) {
    if (!addSeriesGame(game, champion, players)) return unavailable;
  }
  const totals = [...players].map(([id, total]) => ({ id, totals: total.read() }));
  const fielding = new Map<string, { errors: number; chances: number }>();
  for (const { totals: t } of totals)
    for (const line of t.fielding) {
      const prior = fielding.get(line.position) ?? { errors: 0, chances: 0 };
      fielding.set(line.position, {
        errors: prior.errors + line.errors,
        chances: prior.chances + line.putouts + line.assists + line.errors,
      });
    }
  const ranked = totals
    .flatMap(({ id, totals: t }) => {
      const score = seriesScore(t, fielding, baseline);
      return score === undefined ? [] : [{ playerId: id, score }];
    })
    .sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));
  return ranked[0]
    ? { category: 'championshipMvp', ...ranked[0], gameIds: games.map((g) => String(g.id)) }
    : unavailable;
}

function addSeriesGame(game: SeriesGame, champion: string, players: SeriesPlayers): boolean {
  const side =
    game.home_team_id === champion ? 'home' : game.away_team_id === champion ? 'away' : undefined;
  if (!side) return false;
  const other = side === 'home' ? 'away' : 'home';
  const boxes = JSON.parse(String(game.box_score)) as Record<'home' | 'away', TeamBoxScore>;
  const frozen = JSON.parse(String(game.inputs)) as {
    fixture?: Record<'home' | 'away', ExhibitionTeam>;
    engine?: number;
  };
  const result = (JSON.parse(String(game.snapshot)) as { result?: GameResult }).result;
  if (!boxes[side]?.batting || !boxes[other]?.batting || !frozen.fixture?.[side] || !result)
    return false;
  if (!wasPlayed(result)) return true;
  const homers = JSON.parse(String(game.home_runs_by_batter ?? '{}')) as Record<string, number>;
  const allowed = boxes[other].batting.reduce((sum, b) => sum + (homers[b.playerId] ?? 0), 0);
  const box = boxes[side];
  const starter = frozen.fixture[side].startingPitcher.id;
  const ids = participation(box, frozen.fixture[side], result, side, frozen.engine ?? 1, []).keys();
  for (const id of ids) {
    const total = players.get(id) ?? careerTotals();
    total.add(
      gameCredits(box, id, starter, {
        homers: homers[id] ?? 0,
        homeRunsAllowed: allowed,
        engine: frozen.engine ?? 1,
      }),
    );
    players.set(id, total);
  }
  return true;
}

export function seriesScore(
  t: CareerTotals,
  fielding: ReadonlyMap<string, { errors: number; chances: number }>,
  baseline: ReturnType<typeof leagueBaselines>,
) {
  let runs = 0;
  let known = false;
  const b = t.batting;
  if (b) {
    if (!completeBatting(b)) return undefined;
    runs +=
      battingRuns(b) -
      baseline.batting * b.plateAppearances +
      (weights.replacementRuns * b.plateAppearances) / weights.replacementPA;
    known = true;
  }
  const p = t.pitching;
  if (p) {
    if (!completePitching(p)) return undefined;
    const innings = p.outs / 3;
    runs +=
      (weights.replacementRuns * innings) / weights.replacementIP +
      (baseline.pitching * innings - pitchingNumerator(p)) / 9;
    known = true;
  }
  if (t.fieldingAvailability === 'recorded')
    for (const line of t.fielding) {
      const baseline = fielding.get(line.position);
      const chances = line.putouts + line.assists + line.errors;
      if (!baseline?.chances || !chances) continue;
      // Shrink short-series error differences toward the series position rate.
      runs +=
        (weights.fielding.errorRuns *
          ((baseline.errors / baseline.chances) * chances - line.errors) *
          chances) /
        (chances + weights.fielding.priorChances);
      known = true;
    }
  return known ? runs : undefined;
}
