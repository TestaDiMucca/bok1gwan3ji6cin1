import type { DatabaseSync } from 'node:sqlite';
import { readRecords } from '#server/baseball/league/stats/stats-repository';
import { seasonPlayoffFormat } from '#simulation/league/season-format';
import type { LeagueRules, SeasonPreset } from '#models/league/league';
import { headlineTitle, publishHeadline, teamLink, writeHeadline } from './headlines.ts';

/** Announce the schedule only after publication has made it available. */
export function seasonPublishedHeadline(db: DatabaseSync, seasonId: string, now: number) {
  const row = db
    .prepare(
      `SELECT s.league_id,l.name FROM seasons s JOIN leagues l ON l.id=s.league_id
    WHERE s.id=? AND s.schedule_published=1 AND l.competition_kind='ordinary'`,
    )
    .get(seasonId);
  if (!row) return;
  const id = 'published:' + seasonId;
  if (
    !db.prepare('INSERT INTO headline_announcements(id) VALUES(?) ON CONFLICT DO NOTHING').run(id)
      .changes
  )
    return;
  writeHeadline(db, {
    id,
    kind: 'seasonPublished',
    leagueId: String(row.league_id),
    seasonId,
    now,
    title: headlineTitle('seasonPublished', id, { league: String(row.name) }),
    links: [
      { label: String(row.name), path: '/leagues/' + encodeURIComponent(String(row.league_id)) },
    ],
  });
}

/** Use the completed game count across the league calendar, including interleague games. */
export function halfwayHeadline(db: DatabaseSync, seasonId: string, now: number) {
  const row = db
    .prepare(
      `SELECT s.league_id,l.name,
    (SELECT count(*) FROM season_schedule g WHERE g.calendar_season_id=s.id AND g.phase='regular') total,
    (SELECT count(*) FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id
      WHERE g.calendar_season_id=s.id AND g.phase='regular') completed
    FROM seasons s JOIN leagues l ON l.id=s.league_id
    WHERE s.id=? AND s.schedule_published=1 AND l.competition_kind='ordinary'`,
    )
    .get(seasonId);
  if (!row || !Number(row.total) || Number(row.completed) !== Math.ceil(Number(row.total) / 2))
    return;
  const records = readRecords(db, seasonId);
  const teams = db
    .prepare(
      `SELECT t.id,t.name FROM season_clubs sc JOIN teams t ON t.id=sc.team_id
    WHERE sc.season_id=? ORDER BY t.name,t.id`,
    )
    .all(seasonId);
  const max = Math.max(0, ...teams.map((t) => records.get(String(t.id))?.wins ?? 0));
  const leaders = teams.filter((t) => (records.get(String(t.id))?.wins ?? 0) === max);
  if (!leaders.length) return;
  publishHeadline(db, {
    id: seasonId + ':halfway',
    kind: leaders.length > 1 ? 'halfwayTie' : 'halfway',
    teamId: String(leaders[0].id),
    seasonId,
    now,
    milestone: true,
    values: { league: String(row.name), leaders: leaders.map((t) => t.name).join(', ') },
    links: leaders.slice(1).map((t) => teamLink(String(t.id), String(t.name))),
  });
}

/** Use strict bounds so a possible tie never produces a premature berth. */
export function clinchHeadlines(db: DatabaseSync, seasonId: string, now: number) {
  const season = db.prepare('SELECT league_id,preset,rules FROM seasons WHERE id=?').get(seasonId);
  if (!season) return;
  const rules = JSON.parse(String(season.rules)) as LeagueRules;
  const format = seasonPlayoffFormat(season.preset as SeasonPreset, rules);
  const entrants = 'teams' in format ? format.teams : 4;
  const divisions = db
    .prepare('SELECT division_id id FROM season_divisions WHERE season_id=?')
    .all(seasonId);
  if (!divisions.length || divisions.length > entrants) return;
  const records = readRecords(db, seasonId);
  const rows = db
    .prepare(
      `WITH pending AS (
      SELECT g.home_team_id,g.away_team_id FROM season_schedule g
      LEFT JOIN league_game_results done ON done.game_id=g.id
      WHERE g.calendar_season_id=? AND g.phase='regular' AND done.game_id IS NULL
    ), sides AS (
      SELECT home_team_id id FROM pending UNION ALL SELECT away_team_id FROM pending
    ), remaining AS (SELECT id,count(*) n FROM sides GROUP BY id)
    SELECT sc.team_id id,sc.division_id,coalesce(p.n,0) remaining
    FROM season_clubs sc
    LEFT JOIN remaining p ON p.id=sc.team_id
    WHERE sc.season_id=?`,
    )
    .all(seasonId, seasonId)
    .map((row) => {
      const record = records.get(String(row.id));
      return {
        id: String(row.id),
        division_id: String(row.division_id),
        remaining: Number(row.remaining),
        wins: record?.wins ?? 0,
        losses: record?.losses ?? 0,
      };
    });
  const outranks = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
    if (rules.playoffSeeding === 'wins')
      return Number(a.wins) > Number(b.wins) + Number(b.remaining);
    const playedA = Number(a.wins) + Number(a.losses) + Number(a.remaining);
    const playedB = Number(b.wins) + Number(b.losses) + Number(b.remaining);
    return (
      playedA > 0 &&
      playedB > 0 &&
      Number(a.wins) * playedB > (Number(b.wins) + Number(b.remaining)) * playedA
    );
  };
  for (const team of rows) {
    if (!Number(team.wins)) continue;
    const rivals = rows.filter((r) => r.id !== team.id);
    const divisionWon = rivals
      .filter((r) => r.division_id === team.division_id)
      .every((r) => outranks(team, r));
    const possibleAhead = divisions.reduce((count, division) => {
      const candidates = rivals.filter(
        (r) => r.division_id === division.id && !outranks(team, r),
      ).length;
      return count + Math.max(0, candidates - 1);
    }, 0);
    if (divisionWon || (entrants > divisions.length && possibleAhead < entrants - divisions.length))
      publishHeadline(db, {
        id: seasonId + ':berth:' + team.id,
        kind: divisionWon ? 'division' : 'playoffClinch',
        teamId: String(team.id),
        seasonId,
        now,
        milestone: true,
      });
  }
}
