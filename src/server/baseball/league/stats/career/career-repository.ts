import {
  publicSeasonValues,
  combinePublicValues,
  unavailablePublicValue,
} from '#server/baseball/statistics/public/public-values';
import { readSnapshot } from '#server/infrastructure/storage/database';
import { readScoutingReport } from '#server/baseball/league/scouting/repository';
import { playerBiography } from '#server/baseball/players/biography/projection';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { readSeasonClubBranding } from '#server/baseball/league/history/season-branding';
import { careerSummaryCredits, type LegacyCareerSummary } from './summary-credits.ts';
import { playerSummary } from '#server/baseball/statistics/summaries/credits';
import type { GameResult, PitchingDecisions } from '#models/game-result';
import { unrolledGameSides } from './unrolled-games.ts';
import { participation } from '#server/baseball/statistics/summaries/participation';
import { readPositionEvents } from '#server/baseball/statistics/summaries/position-events';
import type { DatabaseSync } from 'node:sqlite';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionTeam, Player } from '#models/exhibition';
import type { TeamBoxScore } from '#models/game-result';
import type { GamePhase, LeagueTeamSummary } from '#models/league/league';
import type { LeagueClass } from '#models/league/classification';
import type {
  CareerSeasonStats,
  PlayerBiography,
  PlayerCareerStats,
} from '#models/league/league-stats';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { careerTotals, fieldingCredits } from './career-totals.ts';
import { seasonLabel } from '#server/baseball/league/season-label';

type SeasonLabelInput = Omit<Parameters<typeof seasonLabel>[0], 'id'>;

interface CareerGameRow extends SeasonLabelInput {
  readonly seasonId: string;
  readonly leagueId: string;
  readonly phase: GamePhase;
  readonly teamId: string;
  readonly teamName: string;
  readonly teamAbbreviation: string;
  readonly location: string;
  readonly frozen: string;
  readonly box: string;
  readonly classification: LeagueClass;
  readonly farmKind: 'automatic' | 'explicit' | null;
  readonly parentId: string | null;
  readonly parentName: string | null;
  readonly parentAbbreviation: string | null;
  readonly parentLocation: string | null;
  readonly parentLeagueId: string | null;
  readonly unrolled: number;
  readonly engine: number | null;
  readonly homers: string | null;
  readonly decisions: string | null;
  readonly opponent: string | null;
  readonly gameId: string;
  readonly side: 'home' | 'away' | null;
  readonly snapshot: string | null;
  readonly sortTime: number;
}

interface FarmStintRow extends SeasonLabelInput {
  readonly seasonId: string;
  readonly number: number;
  readonly phase: GamePhase;
  readonly teamId: string;
  readonly teamName: string;
  readonly teamAbbreviation: string;
  readonly location: string;
  readonly leagueId: string;
  readonly classification: LeagueClass;
  readonly farmKind: 'automatic' | 'explicit' | null;
  readonly parentId: string | null;
  readonly parentName: string | null;
  readonly parentAbbreviation: string | null;
  readonly parentLocation: string | null;
  readonly parentLeagueId: string | null;
  readonly sortTime: number;
}

const careerGames = (includeLegacy: boolean) => `
  WITH ${includeLegacy ? `unrolled AS (${unrolledGameSides}),` : ''} credits AS (
    SELECT g.phase,r.completed_at,g.slate,g.id,p.season_id AS seasonId,p.team_id AS teamId,
      run.inputs -> '$.fixture.home' AS frozen,r.box_score -> '$.home' AS box,0 AS unrolled
    FROM stats_player_totals p CROSS JOIN scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id JOIN stats_receipts receipt ON receipt.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id
    WHERE p.player_id=$player AND g.season_id=p.season_id AND g.home_team_id=p.team_id AND g.phase=p.phase AND r.counts_stats=1
    UNION ALL
    SELECT g.phase,r.completed_at,g.slate,g.id,p.season_id,p.team_id,
      run.inputs -> '$.fixture.away',r.box_score -> '$.away',0
    FROM stats_player_totals p CROSS JOIN scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id JOIN stats_receipts receipt ON receipt.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id
    WHERE p.player_id=$player AND coalesce(g.away_season_id,g.season_id)=p.season_id AND g.away_team_id=p.team_id AND g.phase=p.phase AND r.counts_stats=1
    ${includeLegacy ? 'UNION ALL SELECT phase,completed_at,slate,id,seasonId,teamId,frozen,box,1 FROM unrolled' : ''}
  )
  SELECT c.seasonId,s.league_id AS leagueId,s.number,s.seed,s.display_name AS displayName,s.abbreviation AS abbreviation,
    c.phase,c.teamId,t.name AS teamName,t.abbreviation AS teamAbbreviation,t.location,c.frozen,c.box,
    l.classification,f.kind AS farmKind,pt.id AS parentId,pt.name AS parentName,
    pt.abbreviation AS parentAbbreviation,pt.location AS parentLocation,pd.league_id AS parentLeagueId,
    c.unrolled,c.id AS gameId,coalesce(s.started_at,s.published_at,c.completed_at) AS sortTime,
    ${
      includeLegacy
        ? `run.inputs ->> '$.engine' AS engine,r.home_runs_by_batter AS homers,
    r.pitching_decisions AS decisions,run.snapshot AS snapshot,
    CASE WHEN c.unrolled=1 THEN CASE WHEN c.teamId=g.home_team_id THEN 'home' ELSE 'away' END END AS side,
    CASE WHEN c.unrolled=1 THEN CASE WHEN c.teamId=g.home_team_id
      THEN r.box_score -> '$.away' ELSE r.box_score -> '$.home' END END AS opponent`
        : 'NULL AS engine,NULL AS homers,NULL AS decisions,NULL AS opponent,NULL AS side,NULL AS snapshot'
    }
  FROM credits c JOIN seasons s ON s.id=c.seasonId JOIN teams t ON t.id=c.teamId
  ${
    includeLegacy
      ? `LEFT JOIN scheduled_games g ON c.unrolled=1 AND g.id=c.id
  LEFT JOIN league_game_results r ON c.unrolled=1 AND r.game_id=c.id
  LEFT JOIN league_game_runs run ON c.unrolled=1 AND run.game_id=c.id`
      : ''
  }
  JOIN leagues l ON l.id=s.league_id AND l.competition_kind=$kind
  LEFT JOIN club_farm_links f ON f.farm_team_id=t.id
  LEFT JOIN teams pt ON pt.id=f.parent_team_id LEFT JOIN divisions pd ON pd.id=pt.division_id
  WHERE EXISTS (SELECT 1 FROM json_each(c.box, '$.batting') b WHERE b.value ->> '$.playerId' = $player)
     OR EXISTS (SELECT 1 FROM json_each(c.box, '$.pitchingAppearances') p WHERE p.value ->> '$.playerId' = $player)
     OR EXISTS (SELECT 1 FROM json_each(c.box, '$.fielding') f WHERE f.value ->> '$.playerId' = $player)
     OR (json_type(c.box, '$.pitchingAppearances') IS NULL AND c.frozen ->> '$.startingPitcher.id' = $player)
  ORDER BY coalesce(s.started_at,s.published_at,c.completed_at) DESC,s.number DESC,c.slate DESC,c.id
`;

type CareerProfile = Omit<PlayerCareerStats, 'seasons' | 'totals'>;

export function readPlayerCareer(
  database: DatabaseSync,
  playerId: string,
  leagueId = 'continental',
  number?: number,
): PlayerCareerStats | undefined {
  return readSnapshot(database, () => playerCareer(database, playerId, leagueId, number));
}

function playerCareer(
  database: DatabaseSync,
  playerId: string,
  leagueId: string,
  number?: number,
): PlayerCareerStats | undefined {
  if (!database.prepare('SELECT 1 FROM players WHERE id=? AND public_known=1').get(playerId))
    return undefined;
  const profile = currentProfile(database, playerId);
  const rows = readCareerGames(database, playerId, 'ordinary');
  const { totals, aggregate, missingRecord, byStint, historical } = compileCareer(
    database,
    playerId,
    rows,
    profile,
  );
  if (
    profile?.team.leagueId !== leagueId &&
    ![...byStint.values()].some(({ context }) => context.team.leagueId === leagueId)
  )
    return undefined;

  const firstStint = [...byStint.values()][0];
  const firstTeam = firstStint?.context.team;
  const identity =
    profile ??
    worldProfile(
      database,
      playerId,
      firstStint?.gameBacked && historical?.team.id === firstTeam?.id ? historical : undefined,
      firstTeam,
    );
  if (!identity) return undefined;
  const seasons = [...byStint.values()].map((entry) => ({
    ...entry.context,
    ...entry.totals.read(),
    ...summaryTotals(entry.statistics.read(), entry.totals.read(), entry.missingRecord),
    ...(entry.context.phase === 'regular' && {
      publicValue: publicSeasonValues(database, entry.context.seasonId, entry.context.team.id).get(
        playerId,
      )?.value,
    }),
  }));
  const requested = seasons.find(
    ({ team, season }) => team.leagueId === leagueId && season.number === number,
  );
  const team = requested?.team ?? profileTeam(database, identity.team, leagueId, number);
  const evaluation = playerScouting(database, leagueId, playerId, number);
  const farm = readFarmCareer(database, playerId);
  const regularSeasons = [
    ...new Set(seasons.filter((s) => s.phase === 'regular').map((s) => s.seasonId)),
  ];
  const publicEntries = regularSeasons.map(
    (id) => publicSeasonValues(database, id).get(playerId) ?? unavailablePublicValue(),
  );
  const leagueNameQuery = database.prepare('SELECT name FROM leagues WHERE id=?');
  const leagueNames = new Map<string, string | undefined>();
  const publicSeasons = regularSeasons.map((id, index) => {
    const row = seasons.find((s) => s.seasonId === id && s.phase === 'regular')!;
    const leagueId =
      row.team.leagueId ??
      String(database.prepare('SELECT league_id FROM seasons WHERE id=?').get(id)?.league_id ?? '');
    if (!leagueNames.has(leagueId)) {
      const name = leagueNameQuery.get(leagueId)?.name;
      leagueNames.set(leagueId, typeof name === 'string' ? name : undefined);
    }
    return {
      seasonId: id,
      season: row.season,
      leagueId,
      leagueName: leagueNames.get(leagueId),
      value: publicEntries[index].value,
    };
  });
  return {
    ...identity,
    ...(publicEntries.length && { publicValue: combinePublicValues(publicEntries), publicSeasons }),
    team,
    leagueName: teamLeagueName(database, team, leagueId),
    seasons,
    ...(farm && { farm }),
    ...evaluation,
    totals: {
      regular: summaryTotals(
        aggregate.regular.read(),
        totals.regular.read(),
        missingRecord.regular,
      ),
      postseason: summaryTotals(
        aggregate.postseason.read(),
        totals.postseason.read(),
        missingRecord.postseason,
      ),
    },
  };
}

function readFarmCareer(database: DatabaseSync, playerId: string) {
  const pending = !database.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()
    ?.ready;
  if (
    !pending &&
    !database
      .prepare(
        `
    SELECT 1 FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind='farm'
    WHERE p.player_id=? LIMIT 1
  `,
      )
      .get(playerId)
  )
    return undefined;
  const rows = readCareerGames(database, playerId, 'farm', pending);
  const { totals, aggregate, missingRecord, byStint, summaries } = compileCareer(
    database,
    playerId,
    rows,
    undefined,
    'farm',
  );
  if (!summaries.size) return undefined;
  const stints = readStintRows(database, playerId, 'farm');
  const contexts = new Map<
    string,
    Pick<CareerSeasonStats, 'seasonId' | 'season' | 'team' | 'phase' | 'farmTier'>
  >(
    stints.map((row) => [
      JSON.stringify([row.seasonId, row.phase, row.teamId]),
      {
        seasonId: row.seasonId,
        season: { number: row.number, name: '', abbreviation: '' },
        team: farmTeam(row),
        phase: row.phase,
        farmTier: row.classification,
      },
    ]),
  );
  for (const [key, stint] of byStint) if (!contexts.has(key)) contexts.set(key, stint.context);
  return {
    seasons: [...contexts]
      .sort(([a, x], [b, y]) => {
        const first = (JSON.parse(a) as [string, string, string])[2];
        const second = (JSON.parse(b) as [string, string, string])[2];
        return y.season.number - x.season.number || (first < second ? -1 : first > second ? 1 : 0);
      })
      .flatMap(([key, context]) => {
        const summary = summaries.get(key);
        if (!summary || context.phase !== 'regular') return [];
        const fielding = byStint.get(key)?.totals.read() ?? careerTotals().read();
        const statistics = careerTotals();
        statistics.add(summary.credits);
        return [
          {
            ...context,
            ...summaryTotals(statistics.read(), fielding, summary.missingRecord),
          },
        ];
      }),
    totals: summaryTotals(aggregate.regular.read(), totals.regular.read(), missingRecord.regular),
  };
}

function readStintRows(db: DatabaseSync, playerId: string, kind: 'ordinary' | 'farm') {
  return db
    .prepare(
      `
    SELECT p.season_id AS seasonId,p.phase,p.team_id AS teamId,s.number,s.seed,
      coalesce(s.started_at,s.published_at,0) AS sortTime,
      s.display_name AS displayName,s.abbreviation,l.classification,l.id AS leagueId,
      t.name AS teamName,t.abbreviation AS teamAbbreviation,t.location,f.kind AS farmKind,
      pt.id AS parentId,pt.name AS parentName,pt.abbreviation AS parentAbbreviation,
      pt.location AS parentLocation,pd.league_id AS parentLeagueId
    FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind=?
    JOIN teams t ON t.id=p.team_id LEFT JOIN club_farm_links f ON f.farm_team_id=t.id
    LEFT JOIN teams pt ON pt.id=f.parent_team_id LEFT JOIN divisions pd ON pd.id=pt.division_id
    WHERE p.player_id=? ORDER BY s.number DESC,p.team_id
  `,
    )
    .all(kind, playerId) as unknown as FarmStintRow[];
}

function readCareerGames(
  db: DatabaseSync,
  playerId: string,
  kind: 'ordinary' | 'farm',
  pending = !db.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready,
) {
  return db
    .prepare(careerGames(pending))
    .all({ $player: playerId, $kind: kind }) as unknown as CareerGameRow[];
}

function compileCareer(
  database: DatabaseSync,
  playerId: string,
  rows: readonly CareerGameRow[],
  profile: CareerProfile | undefined,
  competitionKind: 'ordinary' | 'farm' = 'ordinary',
) {
  const legacy = rows
    .filter((row) => row.unrolled)
    .flatMap((row) => {
      const summary = legacySummary(database, row, playerId);
      return summary ? [summary] : [];
    });
  const summaries = careerSummaryCredits(database, playerId, competitionKind, legacy);
  const totals = { regular: careerTotals(), postseason: careerTotals() };
  const aggregate = { regular: careerTotals(), postseason: careerTotals() };
  const missingRecord = { regular: false, postseason: false };
  for (const summary of summaries.values()) {
    aggregate[summary.phase].add(summary.credits);
    missingRecord[summary.phase] ||= summary.missingRecord;
  }
  const byStint = new Map<
    string,
    {
      context: Pick<CareerSeasonStats, 'seasonId' | 'season' | 'team' | 'phase' | 'farmTier'>;
      totals: ReturnType<typeof careerTotals>;
      statistics: ReturnType<typeof careerTotals>;
      missingRecord: boolean;
      sortTime: number;
      gameBacked: boolean;
    }
  >();
  let historical: CareerProfile | undefined;

  for (const row of rows) {
    const frozen = JSON.parse(row.frozen) as ExhibitionTeam &
      Partial<Pick<LeagueTeamSummary, 'location'>>;
    const key = JSON.stringify([row.seasonId, row.phase, row.teamId]);
    const stint = byStint.get(key) ?? {
      context: {
        seasonId: row.seasonId,
        season:
          competitionKind === 'farm'
            ? { number: row.number, name: '', abbreviation: '' }
            : seasonLabel({ ...row, id: row.seasonId }),
        team: {
          ...(competitionKind === 'farm'
            ? farmTeam(row)
            : {
                ...creditedTeam(row, frozen),
                ...readSeasonClubBranding(database, row.seasonId, row.teamId),
              }),
        },
        phase: row.phase,
        ...(competitionKind === 'farm' && { farmTier: row.classification }),
      },
      totals: careerTotals(),
      statistics: careerTotals(),
      missingRecord: summaries.get(key)?.missingRecord ?? false,
      sortTime: row.sortTime,
      gameBacked: true,
    };
    if (!byStint.has(key)) {
      const summary = summaries.get(key);
      if (summary) stint.statistics.add(summary.credits);
    }
    if (competitionKind === 'ordinary' && !profile && !historical)
      historical = frozenProfile(database, frozen, playerId, stint.context.team);
    const box = JSON.parse(row.box) as TeamBoxScore;
    const fielding = fieldingCredits(box, playerId);
    const fieldingOnly = { batting: null, pitching: null, fielding };
    totals[row.phase].add(fieldingOnly);
    stint.totals.add(fieldingOnly);
    byStint.set(key, stint);
  }

  for (const row of missingStintRows(database, playerId, competitionKind, summaries, byStint)) {
    const key = JSON.stringify([row.seasonId, row.phase, row.teamId]);
    const summary = summaries.get(key)!;
    const statistics = careerTotals();
    statistics.add(summary.credits);
    byStint.set(key, {
      context: archivedStintContext(database, row, competitionKind),
      totals: careerTotals(),
      statistics,
      missingRecord: summary.missingRecord,
      sortTime: row.sortTime,
      gameBacked: false,
    });
  }

  const ordered = new Map(
    [...byStint].sort(
      ([, a], [, b]) =>
        b.sortTime - a.sortTime || b.context.season.number - a.context.season.number,
    ),
  );
  return { totals, aggregate, missingRecord, byStint: ordered, historical, summaries };
}

function missingStintRows(
  db: DatabaseSync,
  playerId: string,
  kind: 'ordinary' | 'farm',
  summaries: ReturnType<typeof careerSummaryCredits>,
  existing: ReadonlyMap<string, unknown>,
) {
  if (![...summaries.keys()].some((key) => !existing.has(key))) return [];
  return readStintRows(db, playerId, kind).filter((row) => {
    const key = JSON.stringify([row.seasonId, row.phase, row.teamId]);
    return summaries.has(key) && !existing.has(key);
  });
}

function archivedStintContext(db: DatabaseSync, row: FarmStintRow, kind: 'ordinary' | 'farm') {
  return {
    seasonId: row.seasonId,
    season:
      kind === 'farm'
        ? { number: row.number, name: '', abbreviation: '' }
        : seasonLabel({ ...row, id: row.seasonId }),
    team:
      kind === 'farm'
        ? farmTeam(row)
        : {
            id: row.teamId,
            name: row.teamName,
            abbreviation: row.teamAbbreviation,
            location: row.location,
            leagueId: row.leagueId,
            ...readSeasonClubBranding(db, row.seasonId, row.teamId),
          },
    phase: row.phase,
    ...(kind === 'farm' && { farmTier: row.classification }),
  };
}

function legacySummary(
  db: DatabaseSync,
  row: CareerGameRow,
  playerId: string,
): LegacyCareerSummary | undefined {
  const box = JSON.parse(row.box) as TeamBoxScore;
  const opponent = JSON.parse(row.opponent!) as TeamBoxScore;
  const frozen = JSON.parse(row.frozen) as ExhibitionTeam;
  const homers = JSON.parse(row.homers!) as Record<string, number>;
  const decisions = row.decisions ? (JSON.parse(row.decisions) as PitchingDecisions) : undefined;
  const side = row.side!;
  const boxes = side === 'home' ? { home: box, away: opponent } : { home: opponent, away: box };
  const result = (JSON.parse(row.snapshot!) as { result?: GameResult }).result;
  const events = readPositionEvents(db, row.gameId, boxes, row.engine ?? 1);
  const positions = participation(box, frozen, result, side, row.engine ?? 1, events).get(playerId);
  if (!positions) return undefined;
  return {
    seasonId: row.seasonId,
    phase: row.phase,
    teamId: row.teamId,
    summary: playerSummary(
      box,
      playerId,
      {
        engine: row.engine ?? 1,
        starter: frozen.startingPitcher?.id ?? '',
        homers,
        opponentHomers: opponent.batting.reduce(
          (sum, line) => sum + (homers[line.playerId] ?? 0),
          0,
        ),
        decisions,
      },
      positions,
    ),
  };
}

function summaryTotals(
  stats: ReturnType<ReturnType<typeof careerTotals>['read']>,
  fielding: ReturnType<ReturnType<typeof careerTotals>['read']>,
  partial: boolean,
) {
  return {
    ...stats,
    fielding: fielding.fielding,
    fieldingAvailability: fielding.fieldingAvailability,
    ...(stats.pitchingRecord && { pitchingRecordPartial: partial }),
  };
}

function playerScouting(
  database: DatabaseSync,
  leagueId: string,
  playerId: string,
  number?: number,
) {
  const scouting = readScoutingReport(database, leagueId, playerId, number);
  return { scouting, scoutingGrade: scouting?.total.grade };
}

function worldProfile(
  database: DatabaseSync,
  id: string,
  historical?: CareerProfile,
  fallbackTeam?: LeagueTeamSummary,
): CareerProfile | undefined {
  const world = database.prepare('SELECT player,role FROM players WHERE id=?').get(id);
  const team = historical?.team ?? fallbackTeam;
  if (!world || !team) return historical;
  const player = JSON.parse(String(world.player)) as Player &
    PlayerBiography &
    Pick<CareerProfile, 'position'>;
  return profileFromPlayer(
    database,
    player,
    team,
    historical?.position ?? player.position ?? (world.role === 'pitcher' ? 'P' : undefined),
  );
}

function teamLeagueName(
  database: DatabaseSync,
  team: LeagueTeamSummary,
  fallback: string,
): string | undefined {
  const name = database
    .prepare('SELECT name FROM leagues WHERE id=?')
    .get(team.leagueId ?? fallback)?.name;
  return typeof name === 'string' ? name : undefined;
}

function creditedTeam(
  row: CareerGameRow,
  frozen: ExhibitionTeam & Partial<Pick<LeagueTeamSummary, 'location'>>,
): LeagueTeamSummary {
  return {
    id: frozen.id ?? row.teamId,
    name: frozen.name ?? row.teamName,
    abbreviation: frozen.abbreviation ?? row.teamAbbreviation,
    location: frozen.location ?? row.location,
    leagueId: row.leagueId,
  };
}

function farmTeam(row: FarmStintRow): LeagueTeamSummary {
  if (row.farmKind === 'automatic' && row.parentId && row.parentLeagueId) {
    return {
      id: row.parentId,
      name: row.parentName ?? '',
      abbreviation: `${row.parentAbbreviation ?? ''}-F`,
      location: row.parentLocation ?? '',
      leagueId: row.parentLeagueId,
    };
  }
  return {
    id: row.teamId,
    name: row.teamName,
    abbreviation: row.teamAbbreviation,
    location: row.location,
    leagueId: row.leagueId,
  };
}

function profileTeam(
  database: DatabaseSync,
  team: LeagueTeamSummary,
  leagueId: string,
  number?: number,
): LeagueTeamSummary {
  if (team.leagueId !== leagueId) return team;
  const row = database
    .prepare(
      `SELECT s.id FROM seasons s JOIN season_clubs sc ON sc.season_id=s.id
    WHERE s.league_id=? AND sc.team_id=? AND s.schedule_published=1 AND (? IS NULL OR s.number=?)
    ORDER BY s.number DESC LIMIT 1`,
    )
    .get(leagueId, team.id, number ?? null, number ?? null);
  return row ? { ...team, ...readSeasonClubBranding(database, String(row.id), team.id) } : team;
}

function currentProfile(database: DatabaseSync, id: string): CareerProfile | undefined {
  const row = database
    .prepare(
      `
    SELECT p.player, p.role,
      CASE WHEN l.competition_kind='farm' THEN pt.id ELSE t.id END AS teamId,
      CASE WHEN l.competition_kind='farm' THEN pt.name ELSE t.name END AS teamName,
      CASE WHEN l.competition_kind='farm' THEN pt.location ELSE t.location END AS location,
      CASE WHEN l.competition_kind='farm' THEN pt.abbreviation ELSE t.abbreviation END AS abbreviation,
      CASE WHEN l.competition_kind='farm' THEN pd.league_id ELSE d.league_id END AS leagueId,
      CASE WHEN l.competition_kind='farm' THEN pl.portrait_caps ELSE l.portrait_caps END AS caps
    FROM club_roster p JOIN teams t ON t.id = p.team_id JOIN divisions d ON d.id = t.division_id
    JOIN leagues l ON l.id=d.league_id LEFT JOIN club_farm_links f ON f.farm_team_id=t.id
    LEFT JOIN teams pt ON pt.id=f.parent_team_id LEFT JOIN divisions pd ON pd.id=pt.division_id
    LEFT JOIN leagues pl ON pl.id=pd.league_id WHERE p.id = ?
  `,
    )
    .get(id);
  if (!row) return undefined;
  const player = JSON.parse(String(row.player)) as Player &
    PlayerBiography &
    Pick<CareerProfile, 'position'>;
  const team = {
    id: String(row.teamId),
    name: String(row.teamName),
    location: String(row.location),
    abbreviation: String(row.abbreviation),
    leagueId: String(row.leagueId),
    portraitCaps: row.caps !== 0,
  };
  return {
    ...profileFromPlayer(
      database,
      player,
      team,
      player.position ?? (row.role === 'pitcher' ? 'P' : undefined),
    ),
    onInjuredList: readInjuredList(database, team.id).some((injury) => injury.id === id),
  };
}

function frozenProfile(
  database: DatabaseSync,
  frozen: ExhibitionTeam,
  id: string,
  team: LeagueTeamSummary,
): CareerProfile | undefined {
  const player = gamePlayers(frozen).find((candidate) => candidate.id === id);
  if (!player) return undefined;
  return profileFromPlayer(database, player, team, 'position' in player ? player.position : 'P');
}

function profileFromPlayer(
  database: DatabaseSync,
  player: Player & PlayerBiography,
  team: LeagueTeamSummary,
  position: CareerProfile['position'],
): CareerProfile {
  const { id, name, firstName, lastName, traits } = player;
  return {
    ...displayPlayerName({ id, name, firstName, lastName }),
    traits,
    position,
    team,
    quirks: player.quirks,
    portrait: player.portrait,
    biography: {
      ...playerBiography(database, player),
      twoWayPosition: player.twoWay?.role === 'pitcher' ? 'P' : player.twoWay?.position,
    },
  };
}
