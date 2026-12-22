import { readPublicValues } from './public/public-values.ts';
import { resolveStatsScope } from '#helpers/statistics/stats-scope';
import {
  battingAppearancesPerClubGame,
  pitchingOutsPerClubGame,
} from '#helpers/statistics/qualification';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  hittingStats,
  pitchingStats,
  fieldingStats,
  type StatsQuery,
  type StatsMetadata,
  type StatsResponse,
  type StatsRow,
  type StatsAffiliation,
} from '#models/statistics';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { invalid } from '#server/application/management/errors';
import type { LineupPlayer, Player } from '#models/exhibition';
import { readProgress } from '#server/baseball/league/clock-repository';
import { scheduleLength } from '#server/baseball/league/scheduling/schedule-repository';
import { seasonHasChampion } from '#server/baseball/league/scheduling/playoff-repository';

const rawMetrics = [
  'g',
  'pa',
  'ab',
  'r',
  'h',
  'doubles',
  'triples',
  'hr',
  'rbi',
  'bb',
  'so',
  'sb',
  'cs',
  'gs',
  'w',
  'l',
  'sv',
  'hld',
  'cg',
  'sho',
  'nh',
  'pg',
  'outs',
  'er',
  'hbp',
  'wp',
  'bk',
  'tb',
  'sf',
  'sh',
  'gidp',
  'ph',
  'pitches',
  'strikes',
  'bf',
  'lob',
  'rispHits',
  'rispAb',
  'gf',
] as const;

export function createStatsReader(db: DatabaseSync) {
  const cache = new Map<string, StatsResponse>();
  return (query: StatsQuery): StatsResponse => {
    db.exec('BEGIN');
    try {
      const progress = db
        .prepare('SELECT ordinary_revision AS revision,ready FROM stats_progress WHERE singleton=1')
        .get()!;
      const key = JSON.stringify([progress.revision, progress.ready, query]);
      const previous = cache.get(key);
      if (previous) return previous;
      const result = readStats(db, query, Number(progress.revision), Boolean(progress.ready));
      if (cache.size >= 20) cache.delete(cache.keys().next().value!);
      cache.set(key, result);
      return result;
    } finally {
      db.exec('ROLLBACK');
    }
  };
}

function metadata(db: DatabaseSync): StatsMetadata {
  const leagueRows = db
    .prepare(
      "SELECT id,name,classification FROM leagues WHERE competition_kind='ordinary' ORDER BY name,id",
    )
    .all() as unknown as Omit<StatsMetadata['leagues'][number], 'currentSlate' | 'seasonCount'>[];
  const seasons = (
    db
      .prepare(
        `SELECT s.id,s.league_id AS leagueId,s.number,s.ecosystem,coalesce(s.display_name,'Season '||s.number) AS name,
    s.number=(SELECT max(number) FROM seasons n WHERE n.league_id=s.league_id) AS latest
    FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE l.competition_kind='ordinary'
    ORDER BY s.number DESC,s.id`,
      )
      .all() as unknown as StatsMetadata['seasons']
  ).map((season) => ({
    ...season,
    latest: Boolean(season.latest),
  }));
  const seasonCountByLeague = new Map<string, number>();
  const latestSeasonByLeague = new Map<string, string>();
  for (const season of seasons) {
    seasonCountByLeague.set(season.leagueId, (seasonCountByLeague.get(season.leagueId) ?? 0) + 1);
    if (season.latest) latestSeasonByLeague.set(season.leagueId, season.id);
  }
  const leagues = leagueRows.map((league) => {
    const seasonId = latestSeasonByLeague.get(league.id);
    const completedSlate =
      seasonId && seasonHasChampion(db, seasonId) ? scheduleLength(db, seasonId) : null;
    return {
      ...league,
      seasonCount: seasonCountByLeague.get(league.id) ?? 0,
      currentSlate: seasonId ? readProgress(db, seasonId, completedSlate).slate : 1,
    };
  });
  const teams = db
    .prepare(
      `SELECT t.id,t.name,s.league_id AS leagueId,s.number AS seasonNumber FROM season_clubs c
       JOIN teams t ON t.id=c.team_id JOIN seasons s ON s.id=c.season_id
       JOIN leagues l ON l.id=s.league_id WHERE l.competition_kind='ordinary' ORDER BY t.name,t.id`,
    )
    .all() as unknown as StatsMetadata['teams'];
  return { leagues, seasons, teams };
}

function readStats(
  db: DatabaseSync,
  query: StatsQuery,
  revision: number,
  ready: boolean,
  all = false,
): StatsResponse {
  const meta = metadata(db);
  if (query.league && !meta.leagues.some((l) => l.id === query.league))
    invalid('League not found.');
  query = resolveStatsScope(query, meta);
  if (
    query.team &&
    !meta.teams.some((t) => t.id === query.team && (!query.league || t.leagueId === query.league))
  )
    invalid('Team not found in this league.');
  const selected = meta.seasons.filter(
    (s) =>
      (!query.league || s.leagueId === query.league) &&
      (!query.ecosystem || s.ecosystem === query.ecosystem) &&
      (query.timeframe === 'career' ||
        (query.season === 'latest' ? s.latest : s.number === query.season)),
  );
  const base = {
    status: ready ? ('ready' as const) : ('preparing' as const),
    view: query.view,
    query,
    metadata: meta,
    resolvedSeasons: selected.map((s) => s.id),
    revision,
  };
  if (!ready || !selected.length) return { ...base, rows: [], total: 0 } as StatsResponse;
  const publicValues =
    query.view === 'players' && query.phase === 'regular'
      ? readPublicValues(
          db,
          selected.map((s) => s.id),
          query.team,
        )
      : new Map();
  const { cte, values } = statsSql(
    query,
    selected.map((s) => s.id),
  );
  values.push(
    JSON.stringify(
      Object.fromEntries(
        [...publicValues].map(([id, v]) => [
          id,
          {
            opsPlus: v.opsPlus,
            eraPlus: v.eraPlus,
            eraPlusProvisional: v.eraPlusProvisional,
            war: v.war.total,
            provisional: v.provisional,
          },
        ]),
      ),
    ),
  );
  const total = Number(db.prepare(`${cte} SELECT count(*) AS n FROM totals`).get(...values)!.n);
  const columns = [
    ...(query.discipline === 'hitting'
      ? hittingStats
      : query.discipline === 'pitching'
        ? pitchingStats
        : fieldingStats),
    ...(query.view === 'players' && query.phase === 'regular' ? ['opsPlus', 'eraPlus', 'war'] : []),
  ];
  const rows = db
    .prepare(
      `${cte}, ranked AS (SELECT *,CASE WHEN ${query.sort} IS NULL THEN NULL ELSE rank() OVER (ORDER BY (${query.sort} IS NULL),${query.sort} ${query.direction}) END AS rank FROM totals)
    SELECT ranked.*,p.player AS profile,p.role AS profileRole,coalesce(p.player ->> '$.name',ranked.fallbackName) AS name FROM ranked LEFT JOIN players p ON p.id=ranked.id
    ORDER BY (${query.sort} IS NULL),${query.sort} ${query.direction},name COLLATE NOCASE,ranked.id LIMIT ? OFFSET ?`,
    )
    .all(...values, all ? -1 : query.limit, all ? 0 : (query.page - 1) * query.limit);
  return {
    ...base,
    total,
    rows: rows.map((row) => publicRow(row, columns, query)),
  } as StatsResponse;
}

function statsSql(query: StatsQuery, seasons: readonly string[]) {
  const fielding = query.discipline === 'fielding';
  const table = fielding
    ? 'stats_fielding_totals'
    : query.view === 'players'
      ? 'stats_player_totals'
      : 'stats_team_totals';
  const id = query.view === 'players' ? 'a.player_id' : 'a.team_id';
  const career = query.timeframe === 'career';
  const values: SQLInputValue[] = career ? [query.phase] : [...seasons, query.phase];
  let where = career
    ? 'a.phase=?'
    : `a.season_id IN (${seasons.map(() => '?').join(',')}) AND a.phase=?`;
  if (career && query.ecosystem) {
    where += ' AND s.ecosystem=?';
    values.push(query.ecosystem);
  }
  if (career && query.league) {
    where += ' AND s.league_id=?';
    values.push(query.league);
  }
  if (query.team) {
    where += ' AND a.team_id=?';
    values.push(query.team);
  }
  if (fielding) {
    where += query.view === 'players' ? " AND a.player_id<>''" : " AND a.player_id=''";
    const positions = [
      ...new Set(query.positions.flatMap((p) => (p === 'OF' ? ['LF', 'CF', 'RF'] : [p]))),
    ];
    if (positions.length) {
      where += ` AND a.position IN (${positions.map(() => '?').join(',')})`;
      values.push(...positions);
    } else where += " AND a.position='ALL'";
  }
  const expressions = fielding
    ? fieldingExpressions()
    : rawMetrics.map(
        (metric) =>
          `CASE WHEN ${['lob', 'rispHits', 'rispAb', 'gf', 'ph'].includes(metric) ? `count(json_extract(${query.discipline === 'hitting' ? 'batting' : 'pitching'},'$.${metric}'))=0 OR ` : ''}sum(coalesce(json_extract(${query.discipline === 'hitting' ? 'batting' : 'pitching'}_missing,'$.${metric}'),0))>0 THEN NULL ELSE sum(coalesce(json_extract(${query.discipline === 'hitting' ? 'batting' : 'pitching'},'$.${metric}'),0)) END AS ${metric}`,
      );
  let eligibility = '';
  if (query.view === 'players' && !fielding) eligibility = playerEligibility(query, values);
  const affiliation = `json_object('teamId',team_id,'teamName',teamName,'abbreviation',abbreviation,'leagueId',leagueId,'leagueName',leagueName,'leagueLogoId',leagueLogoId,'leagueColor',leagueColor,'leagueAccent',leagueAccent,'seasonId',season_id,'seasonNumber',seasonNumber,'seasonName',seasonName)`;
  const cte = `WITH scoped AS (SELECT a.*,${id} AS id,${query.view === 'players' ? 'a.player_id' : 't.name'} AS fallbackName,t.name AS teamName,t.abbreviation,s.league_id AS leagueId,l.name AS leagueName,CASE WHEN s.schedule_published=1 THEN b.logo_id ELSE l.logo_id END AS leagueLogoId,coalesce(b.color,l.color) AS leagueColor,coalesce(b.accent,l.accent) AS leagueAccent,s.number AS seasonNumber,coalesce(s.display_name,'Season '||s.number) AS seasonName,
    coalesce(tg.games,0) AS clubGames FROM ${table} a JOIN seasons s ON s.id=a.season_id JOIN leagues l ON l.id=s.league_id JOIN teams t ON t.id=a.team_id
    LEFT JOIN season_league_branding b ON b.season_id=s.id
    LEFT JOIN stats_team_totals tg ON tg.season_id=a.season_id AND tg.phase=a.phase AND tg.team_id=a.team_id
    WHERE ${where} AND l.competition_kind='ordinary'),
    combined AS (SELECT id,min(fallbackName) AS fallbackName, json_group_array(DISTINCT ${affiliation}) AS affiliations,${expressions.join(',')} FROM scoped a WHERE 1=1 ${eligibility} GROUP BY id),
    base_totals AS (SELECT *,${fielding ? fieldingRates() : rateExpressions(query.discipline)} FROM combined),
    totals AS (SELECT b.*,json_extract(p.value,'$.opsPlus') AS opsPlus,json_extract(p.value,'$.eraPlus') AS eraPlus,
      json_extract(p.value,'$.eraPlusProvisional') AS eraPlusProvisional,json_extract(p.value,'$.war') AS war,json_extract(p.value,'$.provisional') AS provisional
      FROM base_totals b LEFT JOIN json_each(?) p ON p.key=b.id)`;
  return { cte, values };
}

function fieldingExpressions() {
  return [
    'g',
    'fieldOuts',
    'po',
    'assists',
    'errors',
    'dp',
    'pb',
    'pbGames',
    'dpGames',
    'referenceGames',
    'opportunities',
    'expectedOuts',
    'recordedOuts',
    'catcherGames',
    'catcherSb',
    'catcherCs',
  ].map((key) => {
    const sum = `sum(coalesce(json_extract(a.counts,'$.${key}'),0))`;
    if (key === 'pb' || key === 'dp')
      return `CASE WHEN sum(coalesce(json_extract(a.counts,'$.${key}Games'),0))=sum(coalesce(json_extract(a.counts,'$.g'),0)) THEN ${sum} END AS ${key}`;
    return `${sum} AS ${key === 'catcherSb' || key === 'catcherCs' ? `${key}Raw` : key}`;
  });
}

function fieldingRates() {
  return `fieldOuts AS defOuts, 1.0*(po+assists)/nullif(po+assists+errors,0) AS fpct,
    CASE WHEN referenceGames=g AND opportunities>0 THEN recordedOuts-expectedOuts END AS oaa,
    1.0*(po+assists)/nullif(g,0) AS rf, 27.0*(po+assists)/nullif(fieldOuts,0) AS rf9,
    CASE WHEN referenceGames=g AND catcherGames>0 THEN catcherSbRaw END AS catcherSb,
    CASE WHEN referenceGames=g AND catcherGames>0 THEN catcherCsRaw END AS catcherCs,
    CASE WHEN referenceGames=g AND catcherGames>0 THEN 1.0*catcherCsRaw/nullif(catcherCsRaw+catcherSbRaw,0) END AS catcherCsPct`;
}

function playerEligibility(query: StatsQuery, values: SQLInputValue[]) {
  let where = '';
  if (query.positions.length) {
    const positions = [
      ...new Set(query.positions.flatMap((p) => (p === 'OF' ? ['LF', 'CF', 'RF'] : [p]))),
    ];
    where += ` AND id IN (SELECT b.player_id FROM scoped b JOIN stats_positions p ON p.season_id=b.season_id AND p.phase=b.phase AND p.team_id=b.team_id AND p.player_id=b.player_id WHERE p.position IN (${positions.map(() => '?').join(',')}))`;
    values.push(...positions);
  }
  if (query.qualified) {
    const field = query.discipline === 'hitting' ? 'batting' : 'pitching';
    const metric = field === 'batting' ? 'pa' : 'outs';
    const threshold =
      field === 'batting'
        ? `round(${battingAppearancesPerClubGame}*max(clubGames))`
        : `${pitchingOutsPerClubGame}*max(clubGames)`;
    where += ` AND id IN (SELECT id FROM scoped GROUP BY id,season_id HAVING max(clubGames)>0 AND sum(coalesce(json_extract(${field}_missing,'$.${metric}'),0))=0 AND sum(coalesce(json_extract(${field},'$.${metric}'),0))>0 AND sum(coalesce(json_extract(${field},'$.${metric}'),0))>=${threshold})`;
  }
  if (query.hideNoStats && !query.qualified) {
    const field = query.discipline === 'hitting' ? 'batting' : 'pitching';
    const metric = query.discipline === 'hitting' ? 'pa' : 'outs';
    where += ` AND id IN (SELECT id FROM scoped GROUP BY id
      HAVING sum(coalesce(json_extract(${field},'$.${metric}'),0))>0
        OR sum(coalesce(json_extract(${field}_missing,'$.${metric}'),0))>0)`;
  }
  return where;
}

function rateExpressions(discipline: StatsQuery['discipline']) {
  return discipline === 'hitting'
    ? '1.0*h/nullif(ab,0) AS avg,1.0*(h+bb+hbp)/nullif(ab+bb+hbp+sf,0) AS obp,1.0*tb/nullif(ab,0) AS slg,1.0*(h+bb+hbp)/nullif(ab+bb+hbp+sf,0)+1.0*tb/nullif(ab,0) AS ops,1.0*rispHits/nullif(rispAb,0) AS rispAvg'
    : '27.0*er/nullif(outs,0) AS era,3.0*(h+bb)/nullif(outs,0) AS whip,1.0*pitches/nullif(bf,0) AS pPerPa,1.0*strikes/nullif(pitches,0) AS strikePct,27.0*so/nullif(outs,0) AS kPer9,27.0*bb/nullif(outs,0) AS bbPer9';
}

function publicRow(
  row: Record<string, unknown>,
  columns: readonly string[],
  query: StatsQuery,
): StatsRow {
  const affiliations = JSON.parse(String(row.affiliations)) as StatsAffiliation[];
  const values = Object.fromEntries(
    columns.map((key) => [key, row[key] == null ? null : Number(row[key])]),
  );
  const base = {
    id: String(row.id),
    name: String(row.fallbackName),
    rank: row.rank == null ? null : Number(row.rank),
    values,
    ...(Boolean(row.provisional) && { publicProvisional: true }),
    ...(Boolean(row.eraPlusProvisional) && { eraPlusProvisional: true }),
    affiliations,
  };
  if (query.view === 'teams') return { ...base, kind: 'team' };
  const profile = row.profile
    ? displayPlayerName(JSON.parse(String(row.profile)) as Player & Partial<LineupPlayer>)
    : undefined;
  const name = profile?.name ?? String(row.name ?? row.id);
  const affiliation = affiliations[0];

  return {
    ...base,
    name,
    kind: 'player',
    player: {
      id: base.id,
      name,
      positions: previewPositions(profile, row.profileRole),
      team: affiliation && {
        id: affiliation.teamId,
        name: affiliation.teamName,
        leagueId: affiliation.leagueId,
        league: { id: affiliation.leagueId, name: affiliation.leagueName },
      },
      artwork: profile?.portrait,
      height: profile?.height,
      weight: profile?.weight,
    },
  };
}

function previewPositions(profile: (Player & Partial<LineupPlayer>) | undefined, role: unknown) {
  return profile
    ? [
        ...new Set([
          profile.position ?? (role === 'pitcher' ? 'P' : undefined),
          ...(profile.secondaryPositions ?? []),
          ...(profile.twoWay
            ? [profile.twoWay.role === 'pitcher' ? 'P' : profile.twoWay.position]
            : []),
        ]),
      ].filter((position): position is NonNullable<typeof position> => Boolean(position))
    : [];
}

/** Read a complete qualified cohort for one league season. */
export function readStatsCohort(db: DatabaseSync, query: StatsQuery) {
  if (!query.league || query.timeframe !== 'season' || query.discipline === 'fielding')
    invalid('Choose a league season and a batting or pitching role.');
  db.exec('BEGIN');
  try {
    const progress = db
      .prepare('SELECT ordinary_revision,ready FROM stats_progress WHERE singleton=1')
      .get()!;
    const scoped: StatsQuery = {
      ...query,
      view: 'players',
      team: undefined,
      qualified: true,
      hideNoStats: false,
      sort: query.discipline === 'hitting' ? 'ops' : 'era',
      direction: 'desc',
      page: 1,
    };
    const result = readStats(
      db,
      scoped,
      Number(progress.ordinary_revision),
      Boolean(progress.ready),
      true,
    );
    if (result.view !== 'players') return { ready: false, players: [] };
    const metric = query.discipline === 'hitting' ? 'ops' : 'era';
    const opportunities = query.discipline === 'hitting' ? 'pa' : 'outs';
    return {
      ready: result.status === 'ready',
      players: result.rows.flatMap((row) =>
        row.values[metric] == null
          ? []
          : [
              {
                id: row.id,
                name: row.name,
                value: row.values[metric]!,
                opportunities: row.values[opportunities] ?? null,
              },
            ],
      ),
    };
  } finally {
    db.exec('ROLLBACK');
  }
}
