import type { DatabaseSync } from 'node:sqlite';
import type { FieldingLine, GameResult } from '#models/game-result';
import type { HeadlineLink } from '#models/headline';
import { readDivisions } from '#server/baseball/league/repository';
import { divisionStandings, readRecords } from '#server/baseball/league/stats/stats-repository';
import { plateAppearanceReachedBase } from '#server/baseball/league/streaks/observations';
import { plateAppearanceCredits } from '#simulation/scoring/plate-appearance-credits';
import {
  gameLink,
  playerLink,
  publishHeadline,
  publicHeadlinePlayerName,
  teamLink,
} from './headlines.ts';
import { seasonPlayoffFormat } from '#simulation/league/season-format';
import { regularScheduleLength } from '#server/baseball/league/scheduling/schedule-repository';

type Side = 'away' | 'home';
// Require this many plate appearances for an all-reach headline; higher values make it rarer.
const minimumAllPaHeadlineTrips = 4;

export interface GameHeadlineBase {
  readonly teamId: string;
  readonly seasonId: string;
  readonly now: number;
  readonly links: readonly HeadlineLink[];
}
interface GameHeadlines {
  readonly away: GameHeadlineBase;
  readonly home: GameHeadlineBase;
}
interface ScheduleGame {
  readonly id: string;
  readonly slate: number;
  readonly slot: number;
  readonly home_team_id: string;
  readonly away_team_id: string;
}
interface RegularSeries {
  readonly games: readonly ScheduleGame[];
  readonly index: number;
  readonly teamId: string;
  readonly opponentId: string;
}
interface TeamRecord {
  readonly teamId: string;
  readonly wins: number;
  readonly losses: number;
  readonly runsFor: number;
  readonly runsAgainst: number;
}

export function publishGameMilestones(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  phase: string,
  bases: GameHeadlines,
) {
  if (!result.forfeit) {
    walkoffRbiHeadline(db, gameId, result, bases);
    offPositionHeadlines(db, gameId, result, bases);
    allPlateAppearancesReachedHeadline(db, gameId, result, bases);
  }
  if (phase === 'regular') standingsHeadlines(db, gameId, result, bases);
  if (phase === 'regular') regularSeriesSweep(db, gameId, result, bases);
  else if (phase === 'postseason') postseasonSeriesSweep(db, gameId, result, bases);
}

export function announceSeriesOpening(db: DatabaseSync, gameId: string, now: number) {
  const game = db.prepare('SELECT * FROM scheduled_games WHERE id=?').get(gameId);
  if (!game) return;
  const homeId = String(game.home_team_id);
  const awayId = String(game.away_team_id);
  if (game.phase !== 'regular' && game.phase !== 'postseason') return;
  if (game.phase === 'postseason' && Number(game.playoff_game) !== 1) return;
  const seasons = new Set([String(game.season_id), String(game.away_season_id ?? game.season_id)]);
  for (const seasonId of seasons)
    announceSeriesOpeningForSeason(db, game, gameId, seasonId, homeId, awayId, now);
}

function announceSeriesOpeningForSeason(
  db: DatabaseSync,
  game: Record<string, unknown>,
  gameId: string,
  seasonId: string,
  homeId: string,
  awayId: string,
  now: number,
) {
  const series = game.phase === 'regular' ? regularSeries(db, seasonId, gameId) : undefined;
  if (game.phase === 'regular' && (!series || series.index !== 0 || series.games.length !== 3))
    return;
  const teamId = series?.teamId ?? homeId;
  const opponentId = teamId === homeId ? awayId : homeId;
  const standings = leagueStandings(db, seasonId);
  const opponentSeasonId =
    opponentId === awayId ? String(game.away_season_id ?? game.season_id) : String(game.season_id);
  const opponentStandings = leagueStandings(db, opponentSeasonId);
  if (
    !isHighStakesMatchup(standings, teamId, opponentId) &&
    !isCrossLeagueLeaderMatchup(standings, teamId, opponentStandings, opponentId)
  )
    return;
  const opponent = db.prepare('SELECT name FROM teams WHERE id=?').get(opponentId);
  if (!opponent) return;
  const opponentName = String(opponent.name);
  publishHeadline(db, {
    id: gameId + ':series-opener:' + seasonId,
    kind: 'seriesOpener',
    teamId,
    seasonId,
    now,
    values: { opponent: opponentName },
    links: [
      teamLink(opponentId, opponentName),
      gameLink(leagueId(db, String(game.season_id)), gameId),
    ],
  });
}

function walkoffRbiHeadline(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  bases: GameHeadlines,
) {
  if (result.home.runs <= result.away.runs) return;
  const play = result.plays.at(-1);
  if (
    !play ||
    play.batting !== 'home' ||
    play.outcome === 'reachedOnError' ||
    !play.scoredPlayerIds.length ||
    plateAppearanceCredits(play).runsBattedIn < play.scoredPlayerIds.length
  )
    return;
  const player = publicHeadlinePlayerName(db, play.batterId);
  if (!player) return;
  publishHeadline(db, {
    ...bases.home,
    id: gameId + ':walkoff-rbi',
    kind: 'walkoffRbi',
    values: { player },
    subject: playerLink(play.batterId, player),
  });
}

function offPositionHeadlines(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  bases: GameHeadlines,
) {
  const rules = db
    .prepare(
      "SELECT json_extract(inputs,'$.fixture.rules.continuousBattingOrder') AS continuous FROM league_game_runs WHERE game_id=?",
    )
    .get(gameId);
  if (rules?.continuous) return;
  for (const side of ['away', 'home'] as const)
    for (const [playerId, positions] of offPositionAppearances(db, result[side].fielding ?? [])) {
      const player = publicHeadlinePlayerName(db, playerId);
      if (!player) continue;
      publishHeadline(db, {
        ...bases[side],
        id: gameId + ':off-position:' + playerId,
        kind: 'offPosition',
        values: { player, positions: [...positions].join(', ') },
        subject: playerLink(playerId, player),
      });
    }
}

function offPositionAppearances(db: DatabaseSync, lines: readonly FieldingLine[]) {
  const rarePositions = new Map<string, Set<string>>();
  const findPlayer = db.prepare('SELECT role,player FROM players WHERE id=? AND public_known=1');
  for (const line of lines) {
    if (!line.games || line.position === 'DH') continue;
    const row = findPlayer.get(line.playerId);
    if (!row || isTrainedPosition(row.role, String(row.player), line.position)) continue;
    const positions = rarePositions.get(line.playerId) ?? new Set<string>();
    positions.add(outfieldLabel(line.position));
    rarePositions.set(line.playerId, positions);
  }
  return rarePositions;
}

function isTrainedPosition(role: unknown, playerJson: string, position: FieldingLine['position']) {
  const player = JSON.parse(playerJson) as {
    position?: string;
    secondaryPositions?: readonly string[];
    twoWay?: { role?: string; position?: string };
  };
  const trained = new Set<string>(role === 'pitcher' ? ['P'] : [player.position ?? '']);
  for (const secondary of player.secondaryPositions ?? []) trained.add(secondary);
  if (player.twoWay?.role === 'pitcher') trained.add('P');
  if (role === 'pitcher' && player.twoWay?.role === 'batter' && player.twoWay.position)
    trained.add(player.twoWay.position);
  return (
    trained.has(position) ||
    (outfieldLabel(position) === 'OF' &&
      [...trained].some((p) => outfieldLabel(p) === 'OF' || p === 'OF'))
  );
}

function outfieldLabel(position: string) {
  return position === 'LF' || position === 'CF' || position === 'RF' ? 'OF' : position;
}

function allPlateAppearancesReachedHeadline(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  bases: GameHeadlines,
) {
  const appearances = new Map<string, { side: Side; trips: number; reached: number }>();
  for (const play of result.plays) {
    const item = appearances.get(play.batterId) ?? { side: play.batting, trips: 0, reached: 0 };
    item.trips++;
    item.reached += Number(plateAppearanceReachedBase(play));
    appearances.set(play.batterId, item);
  }
  for (const [playerId, appearance] of appearances) {
    if (appearance.trips < minimumAllPaHeadlineTrips || appearance.trips !== appearance.reached)
      continue;
    const player = publicHeadlinePlayerName(db, playerId);
    if (!player) continue;
    publishHeadline(db, {
      ...bases[appearance.side],
      id: gameId + ':all-pa-reached:' + playerId,
      kind: 'allPaReached',
      values: { player, trips: String(appearance.trips) },
      subject: playerLink(playerId, player),
    });
  }
}

function isLateRegularSeason(db: DatabaseSync, seasonId: string, slate: number) {
  const length = regularScheduleLength(db, seasonId);
  return length > 0 && slate / length >= 0.7;
}

function standingsHeadlines(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  bases: GameHeadlines,
) {
  const winner = winnerSide(result);
  if (!winner) return;
  const game = db.prepare('SELECT slate FROM scheduled_games WHERE id=?').get(gameId);
  if (!game) return;
  for (const seasonId of new Set([bases.away.seasonId, bases.home.seasonId])) {
    if (!isLateRegularSeason(db, seasonId, Number(game.slate))) continue;
    const divisions = readDivisions(db, leagueId(db, seasonId), seasonId);
    const afterRecords = readRecords(db, seasonId);
    const beforeRecords = new Map(afterRecords);
    for (const side of ['away', 'home'] as const) {
      if (bases[side].seasonId !== seasonId) continue;
      subtractGameRecord(beforeRecords, bases[side].teamId, side, winner, result);
    }
    const before = divisionStandings(divisions, beforeRecords);
    const after = divisionStandings(divisions, afterRecords);
    for (const currentDivision of after) {
      const previousDivision = before.find(({ id }) => id === currentDivision.id);
      if (!previousDivision || currentDivision.clubs.length < 2) continue;
      for (const side of ['away', 'home'] as const) {
        if (bases[side].seasonId !== seasonId) continue;
        const teamId = bases[side].teamId;
        const currentIndex = currentDivision.clubs.findIndex(({ team }) => team.id === teamId);
        const previousIndex = previousDivision.clubs.findIndex(({ team }) => team.id === teamId);
        if (currentIndex < 0 || previousIndex < 0) continue;
        const previousRecord = beforeRecords.get(teamId);
        if (!previousRecord || previousRecord.wins + previousRecord.losses === 0) continue;
        const base = bases[side];
        if (currentIndex === 0 && previousIndex > 0) {
          const opponent = previousDivision.clubs[0].team;
          publishHeadline(db, {
            ...base,
            id: gameId + ':takes-first:' + teamId,
            kind: 'takesFirst',
            values: { opponent: opponent.name, division: currentDivision.name },
            links: [teamLink(opponent.id, opponent.name), ...base.links],
          });
        }
        if (
          currentIndex === currentDivision.clubs.length - 1 &&
          previousIndex < previousDivision.clubs.length - 1
        ) {
          const opponent = currentDivision.clubs.at(-2)!.team;
          publishHeadline(db, {
            ...base,
            id: gameId + ':falls-last:' + teamId,
            kind: 'fallsLast',
            values: { opponent: opponent.name, division: currentDivision.name },
            links: [teamLink(opponent.id, opponent.name), ...base.links],
          });
        }
      }
    }
  }
}

function subtractGameRecord(
  records: Map<string, TeamRecord>,
  teamId: string,
  side: Side,
  winner: Side,
  result: GameResult,
) {
  const existing = records.get(teamId) ?? {
    teamId,
    wins: 0,
    losses: 0,
    runsFor: 0,
    runsAgainst: 0,
  };
  const runsFor = result.forfeit?.countsStats === false ? 0 : result[side].runs;
  const runsAgainst =
    result.forfeit?.countsStats === false ? 0 : result[side === 'home' ? 'away' : 'home'].runs;
  records.set(teamId, {
    ...existing,
    wins: existing.wins - Number(side === winner),
    losses: existing.losses - Number(side !== winner),
    runsFor: existing.runsFor - runsFor,
    runsAgainst: existing.runsAgainst - runsAgainst,
  });
}

function leagueId(db: DatabaseSync, seasonId: string) {
  return String(
    db.prepare('SELECT league_id FROM seasons WHERE id=?').get(seasonId)?.league_id ?? '',
  );
}

function leagueStandings(db: DatabaseSync, seasonId: string) {
  const divisions = readDivisions(db, leagueId(db, seasonId), seasonId);
  return divisionStandings(divisions, readRecords(db, seasonId));
}

function isHighStakesMatchup(
  standings: ReturnType<typeof leagueStandings>,
  firstTeamId: string,
  secondTeamId: string,
) {
  let first: { division: string; place: number; gamesBack: number; played: number } | undefined;
  let second: { division: string; place: number; gamesBack: number; played: number } | undefined;
  for (const division of standings) {
    for (const [index, club] of division.clubs.entries()) {
      const position = {
        division: division.id,
        place: index + 1,
        gamesBack: club.gamesBack,
        played: club.wins + club.losses,
      };
      if (club.team.id === firstTeamId) first = position;
      if (club.team.id === secondTeamId) second = position;
    }
  }
  if (!first || !second) return false;
  if (!first.played || !second.played) return false;
  if (first.division !== second.division) return first.gamesBack === 0 && second.gamesBack === 0;
  return (
    (first.place <= 2 && second.place <= 2) || (first.gamesBack === 0 && second.gamesBack === 0)
  );
}

function isCrossLeagueLeaderMatchup(
  firstStandings: ReturnType<typeof leagueStandings>,
  firstTeamId: string,
  secondStandings: ReturnType<typeof leagueStandings>,
  secondTeamId: string,
) {
  const first = teamStanding(firstStandings, firstTeamId);
  const second = teamStanding(secondStandings, secondTeamId);
  return Boolean(
    first &&
    second &&
    first.played > 0 &&
    second.played > 0 &&
    first.gamesBack === 0 &&
    second.gamesBack === 0,
  );
}

function teamStanding(standings: ReturnType<typeof leagueStandings>, teamId: string) {
  for (const division of standings)
    for (const [index, club] of division.clubs.entries())
      if (club.team.id === teamId)
        return {
          division: division.id,
          place: index + 1,
          gamesBack: club.gamesBack,
          played: club.wins + club.losses,
        };
  return undefined;
}

export function regularSeries(
  db: DatabaseSync,
  seasonId: string,
  gameId: string,
  preferredTeamId?: string,
): RegularSeries | undefined {
  const current = db
    .prepare(
      `SELECT id,slate,calendar_slot AS slot,home_team_id,away_team_id
       FROM season_schedule WHERE calendar_season_id=? AND phase='regular' AND id=?`,
    )
    .get(seasonId, gameId) as ScheduleGame | undefined;
  if (!current) return undefined;
  const seasonTeams = new Set(
    db
      .prepare('SELECT team_id FROM season_clubs WHERE season_id=? AND team_id IN (?,?)')
      .all(seasonId, current.home_team_id, current.away_team_id)
      .map(({ team_id }) => String(team_id)),
  );
  const teamId =
    preferredTeamId && seasonTeams.has(preferredTeamId)
      ? preferredTeamId
      : seasonTeams.has(current.home_team_id)
        ? current.home_team_id
        : seasonTeams.has(current.away_team_id)
          ? current.away_team_id
          : undefined;
  if (!teamId) return undefined;
  const opponentId = current.home_team_id === teamId ? current.away_team_id : current.home_team_id;
  // Only three-game series produce headlines. Three slates on either side distinguish
  // an exact three-game run from any longer contiguous run.
  const games = db
    .prepare(
      `SELECT id,slate,calendar_slot AS slot,home_team_id,away_team_id
       FROM season_schedule WHERE calendar_season_id=? AND phase='regular'
         AND (home_team_id=? OR away_team_id=?) AND slate BETWEEN ? AND ? ORDER BY slate,calendar_slot`,
    )
    .all(
      seasonId,
      teamId,
      teamId,
      current.slate - 3,
      current.slate + 3,
    ) as unknown as ScheduleGame[];
  const index = games.findIndex(({ id }) => id === gameId);
  if (index < 0) return undefined;
  const facesOpponent = (game: ScheduleGame) =>
    (game.home_team_id === teamId ? game.away_team_id : game.home_team_id) === opponentId;
  let start = index;
  while (
    start > 0 &&
    games[start - 1].slate + 1 === games[start].slate &&
    facesOpponent(games[start - 1])
  )
    start--;
  let end = index;
  while (
    end + 1 < games.length &&
    games[end].slate + 1 === games[end + 1].slate &&
    facesOpponent(games[end + 1])
  )
    end++;
  const seriesGames = games.slice(start, end + 1);
  return seriesGames.length > 1
    ? { games: seriesGames, index: index - start, teamId, opponentId }
    : undefined;
}

function regularSeriesSweep(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  bases: GameHeadlines,
) {
  const winner = winnerSide(result);
  if (!winner) return;
  const base = bases[winner];
  const series = regularSeries(db, base.seasonId, gameId, base.teamId);
  if (
    !series ||
    series.teamId !== base.teamId ||
    series.games.length !== 3 ||
    series.index !== series.games.length - 1
  )
    return;
  const winners = seriesWinners(db, series.games);
  if (winners.length !== series.games.length || winners.some((teamId) => teamId !== base.teamId))
    return;
  const opponent = db.prepare('SELECT name FROM teams WHERE id=?').get(series.opponentId);
  if (!opponent) return;
  publishHeadline(db, {
    ...base,
    id: gameId + ':series-sweep',
    kind: 'seriesSweep',
    values: { opponent: String(opponent.name) },
    links: [teamLink(series.opponentId, String(opponent.name)), ...base.links],
  });
}

function postseasonSeriesSweep(
  db: DatabaseSync,
  gameId: string,
  result: GameResult,
  bases: GameHeadlines,
) {
  const winner = winnerSide(result);
  if (!winner) return;
  const game = db
    .prepare(
      'SELECT season_id,home_team_id,away_team_id,playoff_series,playoff_game FROM scheduled_games WHERE id=?',
    )
    .get(gameId);
  if (!game || !game.playoff_series || !Number.isSafeInteger(Number(game.playoff_game))) return;
  const season = db.prepare('SELECT preset,rules FROM seasons WHERE id=?').get(game.season_id);
  if (!season) return;
  const format = seasonPlayoffFormat(
    season.preset as Parameters<typeof seasonPlayoffFormat>[0],
    JSON.parse(String(season.rules)),
  );
  const bestOf = game.playoff_series === 'final' ? format.finalGames : format.semifinalGames;
  const needed = Math.floor(bestOf / 2) + 1;
  if (bestOf < 2 || Number(game.playoff_game) !== needed) return;
  const rows = db
    .prepare(
      `SELECT g.id,g.home_team_id,g.away_team_id,d.winner
       FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id
       WHERE g.season_id=? AND g.playoff_series=? AND g.playoff_game<=?
       ORDER BY g.playoff_game`,
    )
    .all(game.season_id, game.playoff_series, game.playoff_game) as {
    winner: unknown;
    home_team_id: unknown;
    away_team_id: unknown;
  }[];
  if (rows.length !== needed) return;
  const winnerId = String(game[winner + '_team_id']);
  if (
    rows.some((row) => {
      if (row.winner !== 'home' && row.winner !== 'away') return true;
      return (row.winner === 'home' ? row.home_team_id : row.away_team_id) !== winnerId;
    })
  )
    return;
  const loserId = String(game[winner === 'home' ? 'away_team_id' : 'home_team_id']);
  const opponent = db.prepare('SELECT name FROM teams WHERE id=?').get(loserId);
  if (!opponent) return;
  publishHeadline(db, {
    ...bases[winner],
    id: gameId + ':series-sweep',
    kind: 'seriesSweep',
    values: { opponent: String(opponent.name) },
    links: [teamLink(loserId, String(opponent.name)), ...bases[winner].links],
  });
}

function seriesWinners(db: DatabaseSync, games: readonly ScheduleGame[]) {
  const placeholders = games.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT CASE d.winner WHEN 'home' THEN g.home_team_id WHEN 'away' THEN g.away_team_id END AS winner
       FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id
       WHERE g.id IN (${placeholders}) ORDER BY g.slate,g.slot`,
    )
    .all(...games.map(({ id }) => id))
    .flatMap(({ winner }) => (typeof winner === 'string' ? [winner] : []));
}

function winnerSide(result: GameResult): Side | undefined {
  if (result.forfeit) return result.forfeit.losingSide === 'away' ? 'home' : 'away';
  if (result.home.runs > result.away.runs) return 'home';
  if (result.away.runs > result.home.runs) return 'away';
  return undefined;
}
