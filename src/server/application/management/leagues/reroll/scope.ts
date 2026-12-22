import type { DatabaseSync } from 'node:sqlite';
import { conflict, missing } from '#server/application/management/errors';
import { readDraft } from '#server/application/management/leagues/drafts';
import { readCurrentSeasons, type StoredSeason } from '#server/baseball/league/repository';
import { readClock } from '#server/baseball/league/clock-repository';
import type { SimulationLimit } from '#server/baseball/league/running/slate-runner';

export type ReplayTarget = {
  leagueId: string;
  seasonId: string;
  limit: SimulationLimit;
  maxSlate: number;
  postseasonThroughSlates: Record<string, number>;
  frontiers: Record<string, { slate: number; slots: number[] }>;
};

function selectRerollGroup(db: DatabaseSync, leagueId: string, revision: number) {
  const league = db
    .prepare(
      "SELECT revision FROM leagues WHERE id=? AND archived=0 AND competition_kind='ordinary'",
    )
    .get(leagueId);
  if (!league) missing('League not found.');
  if (league.revision !== revision) conflict();
  const seasons = readCurrentSeasons(db);
  const selected = seasons.find((season) => season.leagueId === leagueId);
  const group = selected ? [selected] : [];
  const leagueIds = [leagueId];
  if (selected?.partnerSeasonId) {
    const partner = seasons.find((season) => season.id === selected.partnerSeasonId);
    if (
      !partner ||
      partner.partnerSeasonId !== selected.id ||
      partner.mode !== selected.mode ||
      partner.schedulePublished !== selected.schedulePublished
    )
      conflict('The paired seasons must reference each other and share a scheduling mode.');
    group.push(partner);
    leagueIds.push(partner.leagueId);
  } else if (!selected?.schedulePublished) {
    const partnerId = readDraft(db, leagueId).draft.partner;
    if (partnerId) {
      if (readDraft(db, partnerId).draft.partner !== leagueId)
        conflict('The paired league must reference this league.');
      if (seasons.some((s) => s.leagueId === partnerId && s.schedulePublished))
        conflict('The paired league has a published season.');
      leagueIds.push(partnerId);
    }
  }
  return { seasons, selected, group, leagueIds };
}

export function isUnpublishedReroll(db: DatabaseSync, leagueId: string, revision: number) {
  const { group } = selectRerollGroup(db, leagueId, revision);
  return group.every((season) => !season.schedulePublished);
}

function draftManagers(db: DatabaseSync, leagueIds: string[]) {
  const ids = [
    ...new Set(
      leagueIds.flatMap((id) =>
        readDraft(db, id).draft.divisions.flatMap(({ teams }) =>
          teams.flatMap(({ managerId }) => (managerId ? [managerId] : [])),
        ),
      ),
    ),
  ];
  if (!ids.length) return ids;
  if (
    db
      .prepare(
        `SELECT 1 FROM season_managers m JOIN seasons s ON s.id=m.season_id
        LEFT JOIN season_playoffs p ON p.season_id=s.id
        WHERE m.manager_id IN (SELECT value FROM json_each(?)) AND s.schedule_published=1
        AND p.champion_team_id IS NULL
        AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1)
        AND s.league_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(JSON.stringify(ids), JSON.stringify(leagueIds))
  )
    conflict('A draft manager is assigned to another active league.');
  if (
    db
      .prepare(
        `SELECT 1 FROM league_drafts d,json_tree(d.configuration,'$.divisions') j
        WHERE j.key='managerId' AND j.value IN (SELECT value FROM json_each(?))
        AND d.league_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(JSON.stringify(ids), JSON.stringify(leagueIds))
  )
    conflict('A draft manager is also selected by another league.');
  return ids;
}

function validateRerollSafety(
  db: DatabaseSync,
  leagueIds: string[],
  seasonIds: string[],
  seasons: StoredSeason[],
) {
  const ids = JSON.stringify(leagueIds);
  if (
    db
      .prepare(
        'SELECT 1 FROM season_publication_targets WHERE active=1 AND league_id IN (SELECT value FROM json_each(?))',
      )
      .get(ids)
  )
    conflict('Finish or cancel the pending league publication first.');
  if (db.prepare('SELECT 1 FROM offseason_clock WHERE active_tick IS NOT NULL').get())
    conflict('Wait for the current offseason round to finish.');
  if (
    db
      .prepare(
        `SELECT 1 FROM player_designations d JOIN teams t ON t.id=d.team_id
    JOIN divisions v ON v.id=t.division_id WHERE d.resolved_at IS NULL
    AND v.league_id IN (SELECT value FROM json_each(?))`,
      )
      .get(ids)
  )
    conflict('Resolve pending roster designations before re-rolling.');
  const teamIds = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    WHERE d.league_id IN (SELECT value FROM json_each(?))
    UNION SELECT f.farm_team_id FROM club_farm_links f JOIN teams t ON t.id=f.parent_team_id
    JOIN divisions d ON d.id=t.division_id WHERE f.kind='automatic' AND f.active=1
    AND d.league_id IN (SELECT value FROM json_each(?))`,
    )
    .all(ids, ids)
    .map(({ id }) => String(id));
  if (
    db
      .prepare(
        `SELECT 1 FROM farm_provisioning WHERE status<>'ready'
      AND parent_team_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(JSON.stringify(teamIds))
  )
    conflict('Finish provisioning the affiliated farm before re-rolling.');
  if (
    db
      .prepare(
        `SELECT 1 FROM farm_day_teams t JOIN farm_days d USING(local_date)
    WHERE d.status IN ('preparing','playing') AND t.team_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(JSON.stringify(teamIds))
  )
    conflict('Wait for the active farm slate to finish.');
  const seasonsJson = JSON.stringify(seasonIds);
  if (
    db
      .prepare(
        `SELECT 1 FROM league_game_runs r JOIN scheduled_games g ON g.id=r.game_id
    WHERE r.status='live' AND (g.home_team_id IN (SELECT value FROM json_each(?))
      OR g.away_team_id IN (SELECT value FROM json_each(?)))
    AND g.season_id NOT IN (SELECT value FROM json_each(?)) AND
      coalesce(g.away_season_id,g.season_id) NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(JSON.stringify(teamIds), JSON.stringify(teamIds), seasonsJson, seasonsJson)
  )
    conflict('Wait for games involving affiliated teams to finish.');
  if (
    db
      .prepare(
        `WITH assigned AS (
      SELECT season_id,manager_id AS person FROM season_managers
      UNION ALL SELECT season_id,coach_id FROM coach_assignments WHERE ended_at IS NULL
    ) SELECT 1 FROM assigned a JOIN assigned b ON a.person=b.person
    JOIN seasons s ON s.id=b.season_id JOIN leagues l ON l.id=s.league_id
    WHERE a.season_id IN (SELECT value FROM json_each(?))
      AND b.season_id NOT IN (SELECT value FROM json_each(?)) AND l.archived=0
      AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id) LIMIT 1`,
      )
      .get(seasonsJson, seasonsJson)
  )
    conflict('A staff member is assigned to another current league.');
  if (
    seasons.some(
      (s) =>
        s.partnerSeasonId && seasonIds.includes(s.partnerSeasonId) && !seasonIds.includes(s.id),
    )
  )
    conflict('Another season references this league without a reciprocal pairing.');
  if (
    db
      .prepare(
        `SELECT 1 FROM season_closures WHERE state IN ('pending','committed')
    AND season_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(seasonsJson)
  )
    conflict('Resolve the season closure before re-rolling.');
  if (
    db
      .prepare(
        `SELECT 1 FROM world_honor_games h JOIN scheduled_games g ON g.id=h.game_id
    JOIN world_honor_windows w ON h.completed_at>=w.start_at AND h.completed_at<w.cutoff
    WHERE g.season_id IN (SELECT value FROM json_each(?))
      OR g.away_season_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(seasonsJson, seasonsJson) ||
    db
      .prepare(
        `SELECT 1 FROM honor_season_completions c JOIN world_honor_windows w ON c.recorded_at<w.cutoff
      WHERE c.season_id IN (SELECT value FROM json_each(?)) LIMIT 1`,
      )
      .get(seasonsJson)
  )
    conflict(
      'This season contributes to a closed world honor window and cannot be safely re-rolled.',
    );
  return teamIds;
}

function savedReplay(
  db: DatabaseSync,
  leagueId: string,
  selected: StoredSeason | undefined,
  seasonIds: string[],
  now: number,
) {
  const clocks = seasonIds.map((id) => ({ id, clock: readClock(db, id) }));
  const targets: ReplayTarget[] = [];
  if (clocks.some(({ clock }) => clock)) {
    if (clocks.some(({ clock }) => !clock)) conflict('The paired season clocks disagree.');
    const slates = clocks.map(({ id, clock }) => {
      const started = db
        .prepare(
          `SELECT 1 FROM season_schedule g JOIN league_game_runs r ON r.game_id=g.id
        WHERE g.calendar_season_id=? AND g.slate=? LIMIT 1`,
        )
        .get(id, clock!.slate);
      return [id, clock!.slate - (started ? 0 : 1)] as const;
    });
    const regularLength = Number(
      db
        .prepare(
          "SELECT coalesce(max(slate),0) AS n FROM season_schedule WHERE calendar_season_id=? AND phase='regular'",
        )
        .get(seasonIds[0])?.n,
    );
    const regular = clocks.filter(({ clock }) => clock!.slate <= regularLength);
    if (new Set(regular.map(({ clock }) => clock!.slate)).size > 1)
      conflict('The paired regular-season clocks disagree.');
    const maxSlate = Math.max(...slates.map(([, slate]) => slate));
    const frontiers = Object.fromEntries(
      clocks.map(({ id, clock }) => [
        id,
        {
          slate: clock!.slate,
          slots: db
            .prepare(
              `SELECT g.slot FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
        WHERE g.season_id=? AND g.slate=? ORDER BY g.slot`,
            )
            .all(id, clock!.slate)
            .map((g) => Number(g.slot)),
        },
      ]),
    );
    if (maxSlate > 0)
      targets.push({
        leagueId,
        seasonId: selected!.id,
        maxSlate,
        limit:
          selected!.mode === 'constant'
            ? { kind: 'through-progress', slate: maxSlate }
            : { kind: 'through-now', instant: now },
        postseasonThroughSlates: Object.fromEntries(slates),
        frontiers,
      });
  }
  return targets;
}

export function rerollScope(db: DatabaseSync, leagueId: string, revision: number, now: number) {
  const { seasons, selected, group, leagueIds } = selectRerollGroup(db, leagueId, revision);
  const seasonIds = group.filter((s) => s.schedulePublished).map(({ id }) => id);
  const teamIds = validateRerollSafety(db, leagueIds, seasonIds, seasons);
  const targets = savedReplay(db, leagueId, selected, seasonIds, now);
  const managerIds = seasonIds.length ? [] : draftManagers(db, leagueIds);
  return { leagueIds, seasonIds, teamIds, targets, managerIds };
}
