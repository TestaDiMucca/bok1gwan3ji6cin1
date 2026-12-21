import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GameBoxScore, PitchingDecisions, TeamBoxScore } from '#models/game-result';
import type { BoxSeasonTotals } from '#models/league/league-stats';
import { careerTotals, gameCredits } from '#server/baseball/league/stats/career/career-totals';

const sides = ['away', 'home'] as const;
type Totals = ReturnType<typeof careerTotals>;
type Source = {
  box: TeamBoxScore;
  starter?: string;
  engine: number;
  homers: Record<string, number>;
  decisions?: PitchingDecisions;
};
type SeasonSoFar = { key: string; totals: BoxSeasonTotals };
type BoxGame = Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;

const earlierGames = `
  SELECT r.box_score -> ('$.' || $side) AS box, r.home_runs_by_batter AS homers,
         run.inputs ->> ('$.fixture.' || $side || '.startingPitcher.id') AS starter,
         coalesce(run.inputs ->> '$.engine', 1) AS engine,r.pitching_decisions AS decisions
  FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
  JOIN league_game_runs run ON run.game_id=g.id
  WHERE r.counts_stats=1 AND g.phase=$phase AND g.id<>$game AND g.slate<$slate AND r.completed_at<=$cutoff AND
        CASE $side WHEN 'away' THEN coalesce(g.away_season_id,g.season_id)=$season AND g.away_team_id=$club
                   ELSE g.season_id=$season AND g.home_team_id=$club END
`;

export function createBoxSeasonReader(db: DatabaseSync) {
  const cache = new Map<string, SeasonSoFar>();
  const games = db.prepare(earlierGames);
  const context =
    db.prepare(`SELECT g.phase,g.slate,g.season_id AS homeSeason,coalesce(g.away_season_id,g.season_id) AS awaySeason,
    home.started_at AS homeStarted,away.started_at AS awayStarted, coalesce(run.inputs ->> '$.engine',1) AS engine,
    r.completed_at AS completedAt,r.home_runs_by_batter AS homers,r.pitching_decisions AS decisions
    FROM scheduled_games g JOIN league_game_runs run ON run.game_id=g.id
    JOIN seasons home ON home.id=g.season_id JOIN seasons away ON away.id=coalesce(g.away_season_id,g.season_id)
    LEFT JOIN league_game_results r ON r.game_id=g.id WHERE g.id=?`);

  return function read(id: string, snapshot: BoxGame) {
    const game = context.get(id);
    if (!game) return {};
    const key = JSON.stringify([game.homeStarted, game.awayStarted, game.completedAt]);
    const previous = cache.get(id);
    const baseline = previous?.key === key ? previous.totals : beforeGame(game, id, snapshot);
    if (baseline !== previous?.totals) {
      cache.delete(id);
      cache.set(id, { key, totals: baseline });
      if (cache.size > 32) cache.delete(cache.keys().next().value!);
    }

    const box = snapshot.status === 'final' ? snapshot.result : snapshot.boxScore;
    const homers = game.homers
      ? (JSON.parse(String(game.homers)) as Record<string, number>)
      : gameHomers(box);
    const decisions = game.decisions
      ? (JSON.parse(String(game.decisions)) as PitchingDecisions)
      : undefined;
    const current = buildCurrent(
      snapshot,
      box,
      { engine: Number(game.engine), homers, decisions },
      baseline,
    );
    return {
      seasonBox: current,
      seasonBoxPhase: game.phase === 'postseason' ? ('postseason' as const) : ('regular' as const),
      pitchingDecisions: decisions,
    };
  };

  function beforeGame(
    game: NonNullable<ReturnType<typeof context.get>>,
    id: string,
    snapshot: BoxGame,
  ) {
    const totals = new Map<string, Totals>();
    const shared = {
      $game: id,
      $phase: game.phase,
      $slate: game.slate,
      $cutoff: game.completedAt ?? Number.MAX_SAFE_INTEGER,
    };
    for (const side of sides) {
      const season = side === 'away' ? game.awaySeason : game.homeSeason;
      for (const as of sides) {
        for (const row of games.all({
          ...shared,
          $side: as,
          $season: season,
          $club: snapshot[side].id,
        })) {
          const box = JSON.parse(String(row.box)) as TeamBoxScore;
          addLines(totals, {
            box,
            starter: String(row.starter ?? ''),
            engine: Number(row.engine),
            homers: JSON.parse(String(row.homers)),
            decisions: row.decisions ? JSON.parse(String(row.decisions)) : undefined,
          });
        }
      }
    }
    return Object.fromEntries([...totals].map(([player, total]) => [player, total.read()]));
  }
}

function buildCurrent(
  snapshot: BoxGame,
  box: GameBoxScore,
  facts: Pick<Source, 'engine' | 'homers' | 'decisions'>,
  baseline: BoxSeasonTotals,
) {
  const totals = new Map<string, Totals>();
  const currentCounts =
    snapshot.status !== 'final' || snapshot.result.forfeit?.countsStats !== false;
  for (const side of sides) {
    const score = box[side];
    const starter = snapshot[side].startingPitcher.id;
    const pitchers = pitcherIds(score, starter);
    const players = new Set([
      ...score.batting.map(({ playerId }) => playerId),
      ...pitchers,
      ...(snapshot[side].available?.bench.map(({ id }) => id) ?? []),
      ...(snapshot[side].available?.relief.map(({ id }) => id) ?? []),
    ]);
    for (const player of players) {
      const prior = baseline[player];
      if (prior) {
        const total = careerTotals();
        total.add(prior);
        totals.set(player, total);
      }
    }
    if (currentCounts) addLines(totals, { box: score, starter, ...facts });
  }
  return Object.fromEntries([...totals].map(([player, total]) => [player, total.read()]));
}

function pitcherIds(box: TeamBoxScore, starter = ''): string[] {
  return box.pitchingAppearances?.map(({ playerId }) => playerId) ?? (starter ? [starter] : []);
}

function addLines(
  totals: Map<string, Totals>,
  { box, starter, engine, homers, decisions }: Source,
) {
  const players = new Set([
    ...box.batting.map(({ playerId }) => playerId),
    ...pitcherIds(box, starter),
  ]);
  for (const player of players) {
    const total = totals.get(player) ?? careerTotals();
    const credits = gameCredits(box, player, starter, {
      engine,
      homers: homers[player] ?? 0,
      homeRunsAllowed: box.details?.pitching.homeRunsAllowed ?? null,
    });
    total.add({
      ...credits,
      ...(credits.pitching &&
        decisions && {
          pitchingRecord: {
            wins: Number(decisions.winningPitcherId === player),
            losses: Number(decisions.losingPitcherId === player),
            saves: Number(decisions.savePitcherId === player),
            holds: Number(decisions.holdPitcherIds.includes(player)),
          },
        }),
    });
    totals.set(player, total);
  }
}

function gameHomers(box: GameBoxScore) {
  return Object.fromEntries(
    sides.flatMap((side) =>
      Object.entries(box[side].details?.batting ?? {}).map(([id, details]) => [
        id,
        details.homeRuns,
      ]),
    ),
  );
}
