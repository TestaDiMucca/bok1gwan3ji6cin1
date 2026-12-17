import { readScoutingReport } from '#server/league/scouting/repository';
import { interestNames } from '#server/players/interests';
import { readInjuredList } from '#server/league/workload/injured-list';
import { readSeasonClubBranding } from '#server/league/history/season-branding';
import { careerSummaryCredits } from './summary-credits.ts';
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
import { displayPlayerName } from '#server/players/display-name';
import { careerTotals } from './career-totals.ts';
import { seasonLabel } from '#server/league/season-label';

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
}

interface FarmStintRow {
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
}

const careerGames = `
  WITH credits AS (
    SELECT g.phase,r.completed_at,g.slate,g.id,p.season_id AS seasonId,p.team_id AS teamId,
      run.inputs -> '$.fixture.home' AS frozen,r.box_score -> '$.home' AS box
    FROM stats_player_totals p CROSS JOIN scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id JOIN stats_receipts receipt ON receipt.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id
    WHERE p.player_id=$player AND g.season_id=p.season_id AND g.home_team_id=p.team_id AND g.phase=p.phase AND r.counts_stats=1
    UNION ALL
    SELECT g.phase,r.completed_at,g.slate,g.id,p.season_id,p.team_id,
      run.inputs -> '$.fixture.away',r.box_score -> '$.away'
    FROM stats_player_totals p CROSS JOIN scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id JOIN stats_receipts receipt ON receipt.game_id=g.id
    JOIN league_game_runs run ON run.game_id=g.id
    WHERE p.player_id=$player AND coalesce(g.away_season_id,g.season_id)=p.season_id AND g.away_team_id=p.team_id AND g.phase=p.phase AND r.counts_stats=1
  )
  SELECT c.seasonId,s.league_id AS leagueId,s.number,s.seed,s.display_name AS displayName,s.abbreviation AS abbreviation,
    c.phase,c.teamId,t.name AS teamName,t.abbreviation AS teamAbbreviation,t.location,c.frozen,c.box,
    l.classification,f.kind AS farmKind,pt.id AS parentId,pt.name AS parentName,
    pt.abbreviation AS parentAbbreviation,pt.location AS parentLocation,pd.league_id AS parentLeagueId
  FROM credits c JOIN seasons s ON s.id=c.seasonId JOIN teams t ON t.id=c.teamId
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
  if (!database.prepare('SELECT 1 FROM players WHERE id=? AND public_known=1').get(playerId))
    return undefined;
  const profile = currentProfile(database, playerId);
  const rows = database
    .prepare(careerGames)
    .all({ $player: playerId, $kind: 'ordinary' }) as unknown as CareerGameRow[];
  if (profile?.team.leagueId !== leagueId && !rows.some((row) => row.leagueId === leagueId))
    return undefined;
  const { totals, aggregate, missingRecord, byStint, historical } = compileCareer(
    database,
    playerId,
    rows,
    profile,
  );

  const identity = profile ?? worldProfile(database, playerId, historical);
  if (!identity) return undefined;
  const seasons = [...byStint.values()].map((entry) => ({
    ...entry.context,
    ...entry.totals.read(),
    ...summaryTotals(entry.statistics.read(), entry.totals.read(), entry.missingRecord),
  }));
  const requested = seasons.find(
    ({ team, season }) => team.leagueId === leagueId && season.number === number,
  );
  const team = requested?.team ?? profileTeam(database, identity.team, leagueId, number);
  const evaluation = playerScouting(database, leagueId, playerId, number);
  const farm = readFarmCareer(database, playerId);
  return {
    ...identity,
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
  const summaries = careerSummaryCredits(database, playerId, 'farm');
  if (!summaries.size) return undefined;
  const rows = database
    .prepare(careerGames)
    .all({ $player: playerId, $kind: 'farm' }) as unknown as CareerGameRow[];
  const { totals, aggregate, missingRecord, byStint } = compileCareer(
    database,
    playerId,
    rows,
    undefined,
    'farm',
    summaries,
  );
  const stints = database
    .prepare(
      `
    SELECT p.season_id AS seasonId,p.phase,p.team_id AS teamId,s.number,l.classification,l.id AS leagueId,
      t.name AS teamName,t.abbreviation AS teamAbbreviation,t.location,f.kind AS farmKind,
      pt.id AS parentId,pt.name AS parentName,pt.abbreviation AS parentAbbreviation,
      pt.location AS parentLocation,pd.league_id AS parentLeagueId
    FROM stats_player_totals p JOIN seasons s ON s.id=p.season_id
    JOIN leagues l ON l.id=s.league_id AND l.competition_kind='farm'
    JOIN teams t ON t.id=p.team_id LEFT JOIN club_farm_links f ON f.farm_team_id=t.id
    LEFT JOIN teams pt ON pt.id=f.parent_team_id LEFT JOIN divisions pd ON pd.id=pt.division_id
    WHERE p.player_id=? AND p.phase='regular' ORDER BY s.number DESC,p.team_id
  `,
    )
    .all(playerId) as unknown as FarmStintRow[];
  return {
    seasons: stints.flatMap((row) => {
      const key = JSON.stringify([row.seasonId, row.phase, row.teamId]);
      const summary = summaries.get(key);
      if (!summary) return [];
      const fielding = byStint.get(key)?.totals.read() ?? careerTotals().read();
      const statistics = careerTotals();
      statistics.add(summary.credits);
      return [
        {
          seasonId: row.seasonId,
          season: { number: row.number, name: '', abbreviation: '' },
          team: farmTeam(row),
          phase: row.phase,
          farmTier: row.classification,
          ...summaryTotals(statistics.read(), fielding, summary.missingRecord),
        },
      ];
    }),
    totals: summaryTotals(aggregate.regular.read(), totals.regular.read(), missingRecord.regular),
  };
}

function compileCareer(
  database: DatabaseSync,
  playerId: string,
  rows: readonly CareerGameRow[],
  profile: CareerProfile | undefined,
  competitionKind: 'ordinary' | 'farm' = 'ordinary',
  summaries = careerSummaryCredits(database, playerId, competitionKind),
) {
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
      context: Pick<CareerSeasonStats, 'seasonId' | 'season' | 'team' | 'phase'>;
      totals: ReturnType<typeof careerTotals>;
      statistics: ReturnType<typeof careerTotals>;
      missingRecord: boolean;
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
    };
    if (!byStint.has(key)) {
      const summary = summaries.get(key);
      if (summary) stint.statistics.add(summary.credits);
    }
    if (competitionKind === 'ordinary' && !profile && !historical)
      historical = frozenProfile(database, frozen, playerId, stint.context.team);
    const box = JSON.parse(row.box) as TeamBoxScore;
    const fielding = box.fielding
      ?.filter((line) => line.playerId === playerId)
      .map((line) => ({
        ...line,
        passedBalls: (box.details?.scoringVersion ?? 0) >= 4 ? (line.passedBalls ?? 0) : null,
      }));
    const fieldingOnly = { batting: null, pitching: null, fielding };
    totals[row.phase].add(fieldingOnly);
    stint.totals.add(fieldingOnly);
    byStint.set(key, stint);
  }

  return { totals, aggregate, missingRecord, byStint, historical };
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
): CareerProfile | undefined {
  const world = database.prepare('SELECT player FROM players WHERE id=?').get(id);
  if (!world || !historical) return historical;
  return profileFromPlayer(
    database,
    JSON.parse(String(world.player)),
    historical.team,
    historical.position,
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
  const {
    id,
    name,
    firstName,
    lastName,
    traits,
    nickname,
    hometown,
    age,
    height,
    weight,
    interests,
    bats,
    throws,
    secondaryPositions,
  } = player;
  const hometownId =
    hometown ?? (player.birthplace?.kind === 'city' ? player.birthplace.cityId : undefined);
  const city = hometownId
    ? database.prepare('SELECT name FROM world_cities WHERE id=?').get(hometownId)?.name
    : undefined;
  return {
    ...displayPlayerName({ id, name, firstName, lastName }),
    traits,
    position,
    team,
    quirks: player.quirks,
    portrait: player.portrait,
    biography: {
      nickname,
      hometown:
        typeof city === 'string'
          ? city
          : player.birthplace?.kind === 'abroad'
            ? player.birthplace.placeName
            : undefined,
      birthplace: player.birthplace,
      hometownId: typeof city === 'string' ? hometownId : undefined,
      age,
      height,
      weight,
      interests: interestNames(database, interests),
      bats,
      throws,
      secondaryPositions,
      twoWayPosition: player.twoWay?.role === 'pitcher' ? 'P' : player.twoWay?.position,
    },
  };
}
