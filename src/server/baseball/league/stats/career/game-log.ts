import type { DatabaseSync } from 'node:sqlite';
import type { ExhibitionTeam } from '#models/exhibition';
import type { GameBoxScore, PitchingDecisions } from '#models/game-result';
import type { PitcherRecord, PlayerGameLog } from '#models/league/league-stats';
import type { GamePhase } from '#models/league/league';
import { readSeason } from '#server/baseball/league/repository';
import { careerTotals, gameCredits } from './career-totals.ts';
import { unrolledGameSides } from './unrolled-games.ts';
import { readSnapshot } from '#server/infrastructure/storage/database';

interface GameLogRow {
  readonly id: string;
  readonly slate: number;
  readonly calendarSlot: number;
  readonly scheduledAt: number | null;
  readonly homeTimeZone: string | null;
  readonly teamId: string;
  readonly homeTeamId: string;
  readonly awayTeamId: string;
  readonly teamName: string;
  readonly teamAbbreviation: string;
  readonly boxScore: string;
  readonly homers: string;
  readonly decisions: string | null;
  readonly inputs: string;
}

type FrozenClub = Omit<ExhibitionTeam, 'startingPitcher'> & {
  readonly location?: string;
  readonly startingPitcher?: Pick<ExhibitionTeam['startingPitcher'], 'id'>;
};

interface GameInputs {
  readonly engine?: number;
  readonly fixture: Readonly<Record<'away' | 'home', FrozenClub>>;
}

const gameRows = (includeLegacy: boolean) => `
  ${includeLegacy ? `WITH unrolled AS (${unrolledGameSides})` : ''}
  SELECT g.id,g.slate,g.calendar_slot AS calendarSlot,g.scheduled_at AS scheduledAt,
    coalesce(g.home_time_zone,home.time_zone) AS homeTimeZone,p.team_id AS teamId,
    g.home_team_id AS homeTeamId,g.away_team_id AS awayTeamId,
    t.name AS teamName,t.abbreviation AS teamAbbreviation,r.box_score AS boxScore,
    r.home_runs_by_batter AS homers,r.pitching_decisions AS decisions,run.inputs
  FROM stats_player_totals p
  JOIN season_schedule g ON g.calendar_season_id=p.season_id AND g.phase=p.phase
    AND p.team_id IN (g.home_team_id,g.away_team_id)
  JOIN teams t ON t.id=p.team_id
  JOIN teams home ON home.id=g.home_team_id
  JOIN league_game_results r ON r.game_id=g.id
  JOIN stats_receipts receipt ON receipt.game_id=g.id
  JOIN league_game_runs run ON run.game_id=g.id
  WHERE p.player_id=? AND p.season_id=? AND p.phase=? AND r.counts_stats=1
  ${
    includeLegacy
      ? `UNION ALL
    SELECT g.id,g.slate,g.calendar_slot,g.scheduled_at,coalesce(g.home_time_zone,home.time_zone),
      u.teamId,g.home_team_id,g.away_team_id,t.name,t.abbreviation,r.box_score,
      r.home_runs_by_batter,r.pitching_decisions,run.inputs
    FROM unrolled u JOIN season_schedule g ON g.id=u.id AND g.calendar_season_id=u.seasonId
    JOIN teams t ON t.id=u.teamId JOIN teams home ON home.id=g.home_team_id
    JOIN league_game_results r ON r.game_id=g.id JOIN league_game_runs run ON run.game_id=g.id
    WHERE u.seasonId=? AND u.phase=? AND (
      EXISTS(SELECT 1 FROM json_each(u.box,'$.batting') b WHERE b.value ->> '$.playerId' = ?)
      OR EXISTS(SELECT 1 FROM json_each(u.box,'$.pitchingAppearances') p WHERE p.value ->> '$.playerId' = ?)
      OR (json_type(u.box,'$.pitchingAppearances') IS NULL AND u.frozen ->> '$.startingPitcher.id' = ?)
    )`
      : ''
  }
  ORDER BY 2,3,1
`;

export function readPlayerGameLog(
  database: DatabaseSync,
  playerId: string,
  leagueId = 'continental',
  number?: number,
  phase: GamePhase = 'regular',
): PlayerGameLog | undefined {
  return readSnapshot(database, () => playerGameLog(database, playerId, leagueId, number, phase));
}

function playerGameLog(
  database: DatabaseSync,
  playerId: string,
  leagueId: string,
  number: number | undefined,
  phase: GamePhase,
) {
  const season = readSeason(database, leagueId, number);
  if (!season) return undefined;

  const pending = !database.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()
    ?.ready;
  const rows = database
    .prepare(gameRows(pending))
    .all(
      playerId,
      season.id,
      phase,
      ...(pending ? [season.id, phase, playerId, playerId, playerId] : []),
    ) as unknown as GameLogRow[];
  const { hitting, pitching } = compilePlayerGameLog(rows, playerId);
  return { mode: season.mode, hitting, pitching };
}

function compilePlayerGameLog(rows: readonly GameLogRow[], playerId: string) {
  const hitting: PlayerGameLog['hitting'][number][] = [];
  const pitching: PlayerGameLog['pitching'][number][] = [];
  const totals = careerTotals();

  for (const row of rows) {
    const { game, credits, pitchingRecord } = gameLogGame(row, playerId);
    if (!credits.batting && !credits.pitching) continue;

    totals.add({ ...credits, ...(pitchingRecord && { pitchingRecord }) });
    const throughGame = totals.read();

    if (credits.batting && throughGame.batting) {
      hitting.push({
        ...game,
        line: credits.batting,
        seasonToDate: throughGame.batting,
      });
    }
    if (credits.pitching && throughGame.pitching) {
      pitching.push({
        ...game,
        line: credits.pitching,
        seasonToDate: throughGame.pitching,
        pitchingRecord: throughGame.pitchingRecord,
        pitchingRecordPartial: throughGame.pitchingRecordPartial,
      });
    }
  }

  return { hitting, pitching };
}

function gameLogGame(row: GameLogRow, playerId: string) {
  const side = row.teamId === row.homeTeamId ? 'home' : 'away';
  const inputs = JSON.parse(row.inputs) as GameInputs;
  const box = (JSON.parse(row.boxScore) as GameBoxScore)[side];
  const homers = JSON.parse(row.homers) as Record<string, number>;
  const decisions = row.decisions ? (JSON.parse(row.decisions) as PitchingDecisions) : undefined;
  const credits = gameCredits(box, playerId, inputs.fixture[side].startingPitcher?.id, {
    engine: inputs.engine ?? 1,
    homers: homers[playerId] ?? 0,
    homeRunsAllowed: box.details?.pitching.homeRunsAllowed ?? null,
  });
  const club = inputs.fixture[side];
  return {
    credits,
    pitchingRecord: credits.pitching ? recordFor(decisions, playerId) : undefined,
    game: {
      gameId: row.id,
      day: Number(row.slate),
      slot: Number(row.calendarSlot),
      scheduledAt: row.scheduledAt === null ? undefined : Number(row.scheduledAt),
      homeTimeZone: row.homeTimeZone ?? undefined,
      team: {
        id: club.id ?? row.teamId,
        name: club.name ?? row.teamName,
        abbreviation: club.abbreviation ?? row.teamAbbreviation,
      },
    },
  };
}

function recordFor(
  decisions: PitchingDecisions | undefined,
  playerId: string,
): PitcherRecord | undefined {
  if (!decisions) return undefined;
  return {
    wins: Number(decisions.winningPitcherId === playerId),
    losses: Number(decisions.losingPitcherId === playerId),
    saves: Number(decisions.savePitcherId === playerId),
    holds: Number(decisions.holdPitcherIds.includes(playerId)),
  };
}
