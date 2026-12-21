import type { DatabaseSync } from 'node:sqlite';
import type { LeagueRules } from '#models/league/league';
import type { PlayoffMatchup } from '#models/league/playoffs';
import type { WriteOperation, WriteStatement } from '#server/infrastructure/storage/write-queue';
import { projectPlayoffs } from '#simulation/league/postseason/playoff-bracket';
import { qualifyPlayoffs } from '#simulation/league/postseason/qualify-playoffs';
import { seasonPlayoffFormat } from '#simulation/league/season-format';
import { readRegularSeasonDecisions, readStoredPlayoffs } from './playoff-repository.ts';
import { readDivisions, type readSeason } from '#server/baseball/league/repository';
import { readPlayoffGames, regularScheduleLength } from './schedule-repository.ts';
import { calendarGameStart } from '#server/baseball/league/season-publication';

export function nextPostseasonWrites(
  database: DatabaseSync,
  season: NonNullable<ReturnType<typeof readSeason>>,
  slate: number,
  now = Date.now(),
): WriteOperation[] {
  const stored = readStoredPlayoffs(database, season.id);
  if (stored?.championId) return [{ contractSeasonId: season.id, now }];
  const rules = JSON.parse(season.rules) as LeagueRules;
  const format = seasonPlayoffFormat(season.preset, rules);
  const seeds =
    stored?.seeds ??
    qualifyPlayoffs(
      readDivisions(database, season.leagueId, season.id),
      readRegularSeasonDecisions(database, season.id),
      season.seed,
      rules.playoffSeeding ?? 'percentage',
      'teams' in format && format.teams === 2 ? 2 : 4,
    );
  const { bracket, nextGames } = projectPlayoffs(
    seeds,
    format,
    readPlayoffGames(database, season.id),
  );

  const series = bracket.series.flatMap((s) =>
    s.winner && s.round !== 'final' && s.higher && s.lower
      ? [
          {
            id: s.id,
            winner: s.winner.team.id,
            opponent:
              s.winner.team.id === s.higher.team.id ? s.lower.team.name : s.higher.team.name,
          },
        ]
      : [],
  );
  if (bracket.champion)
    return [
      {
        sql: 'UPDATE season_playoffs SET champion_team_id = ? WHERE season_id = ? AND champion_team_id IS NULL',
        values: [bracket.champion.id, season.id],
        expectChanges: 1,
      },
      { postseasonNews: { seasonId: season.id, now, series } },
      { contractSeasonId: season.id, now },
    ];
  if (nextGames.length === 0) throw new Error(`No eligible postseason games for slate ${slate}.`);
  const regularSlates = regularScheduleLength(database, season.id);
  const games = nextGames.map((game, slot) =>
    schedulePlayoffGame(season, regularSlates, slate, slot + 1, game),
  );
  if (stored) return [...games, { postseasonNews: { seasonId: season.id, now, series } }];
  return [
    {
      sql: 'INSERT INTO season_playoffs (season_id, seeds) VALUES (?, ?)',
      values: [season.id, JSON.stringify(seeds)],
      expectChanges: 1,
    },
    ...games,
    { postseasonNews: { seasonId: season.id, now, series } },
  ];
}

function schedulePlayoffGame(
  season: NonNullable<ReturnType<typeof readSeason>>,
  regularSlates: number,
  slate: number,
  slot: number,
  game: PlayoffMatchup,
): WriteStatement {
  const zone = game.home.timeZone ?? 'America/New_York';
  return {
    sql: `INSERT INTO scheduled_games (id, season_id, slate, slot, home_team_id, away_team_id, phase, playoff_series,
          playoff_game, scheduled_at, home_time_zone) VALUES (?, ?, ?, ?, ?, ?, 'postseason', ?, ?, ?, ?)`,
    values: [
      `${season.id}-postseason-${game.seriesId}-${game.gameNumber}`,
      season.id,
      slate,
      slot,
      game.home.id,
      game.away.id,
      game.seriesId,
      game.gameNumber,
      calendarGameStart(season, slate, zone, regularSlates, slot),
      zone,
    ],
    expectChanges: 1,
  };
}
