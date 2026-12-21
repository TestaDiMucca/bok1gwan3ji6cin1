import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionSnapshot, Player } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';

type PlayingGame = Extract<ExhibitionSnapshot, { status: 'playing' }>;

/** Read only the two rates used by a score card from season summaries and the live box. */
export function slateScorebugRates(
  db: DatabaseSync,
  row: { homeSeasonId: string; awaySeasonId: string | null; phase: string },
  game: PlayingGame,
  batter?: Player,
  pitcher?: Player,
) {
  const awayBatting = game.position.batting === 'away';
  const awaySeason = row.awaySeasonId ?? row.homeSeasonId;
  const battingSeason = awayBatting ? awaySeason : row.homeSeasonId;
  const pitchingSeason = awayBatting ? row.homeSeasonId : awaySeason;
  const prior = db.prepare(`SELECT sum(batting ->> '$.h') AS hits,sum(batting ->> '$.ab') AS atBats,
    sum(pitching ->> '$.outs') AS outs,sum(pitching ->> '$.er') AS earnedRuns,
    sum(coalesce(pitching_missing ->> '$.er',0)) AS missingEarned
    FROM stats_player_totals WHERE season_id=? AND phase=? AND player_id=?`);
  const offense = game.boxScore[awayBatting ? 'away' : 'home'];
  const defense = game.boxScore[awayBatting ? 'home' : 'away'];
  const starter = game[awayBatting ? 'home' : 'away'].startingPitcher;
  return {
    ...(batter && {
      [batter.id]: {
        batting: battingCounts(prior.get(battingSeason, row.phase, batter.id), offense, batter.id),
      },
    }),
    ...(pitcher && {
      [pitcher.id]: {
        pitching: pitchingCounts(
          prior.get(pitchingSeason, row.phase, pitcher.id),
          defense,
          pitcher.id,
          starter.id,
        ),
      },
    }),
  };
}

function battingCounts(prior: Record<string, unknown> | undefined, box: TeamBoxScore, id: string) {
  const line = box.batting.find(({ playerId }) => playerId === id);
  return {
    hits: Number(prior?.hits ?? 0) + (line?.hits ?? 0),
    atBats: Number(prior?.atBats ?? 0) + (line?.atBats ?? 0),
  };
}

function pitchingCounts(
  prior: Record<string, unknown> | undefined,
  box: TeamBoxScore,
  id: string,
  starter: string,
) {
  const appearance = box.pitchingAppearances?.find(({ playerId }) => playerId === id);
  const legacy = !box.pitchingAppearances && id === starter ? box.pitching : undefined;
  const earned = appearance ? appearance.details.earnedRuns : legacyEarnedRuns(box, legacy);
  const unknown =
    Number(prior?.missingEarned ?? 0) > 0 || ((appearance || legacy) && earned == null);
  return {
    outs: Number(prior?.outs ?? 0) + (appearance?.outs ?? legacy?.outs ?? 0),
    earnedRuns: unknown ? null : Number(prior?.earnedRuns ?? 0) + (earned ?? 0),
  };
}

function legacyEarnedRuns(box: TeamBoxScore, legacy: TeamBoxScore['pitching'] | undefined) {
  if (!legacy) return undefined;
  return box.details?.pitching.earnedRuns ?? legacy.runs;
}
