import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { coachRoles, type Coach, type CoachRole, type CoachIdentity } from '#models/league/coach';
import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';
import { defaultNonPlayerPortrait, defaultArtwork } from '#server/application/management/portraits';
import { rosterPlayerName } from '#server/world/seeding/players/localized-player-names';
import { worldYear } from '#server/baseball/players/time/clock';
import { careerPositionWeights } from '#server/baseball/players/time/transitions';
import type { Random } from '#helpers/random';

export function coachIdentity(coach: Coach): CoachIdentity {
  const { id, name, portrait, ageLines, age, retired, sourcePlayerId, qualifications } = coach;
  return { id, name, portrait, ageLines, age, retired, sourcePlayerId, qualifications };
}

export function readCoach(db: DatabaseSync, id: string): Coach | undefined {
  const row = db.prepare('SELECT * FROM coaches WHERE id=?').get(id);
  if (!row) return;
  return {
    id,
    name: String(row.name),
    portrait: JSON.parse(String(row.portrait)),
    ageLines: Number(row.age_lines) as Coach['ageLines'],
    age: Number(row.age),
    retired: Boolean(row.retired),
    revision: Number(row.revision),
    sourcePlayerId: row.source_player_id == null ? undefined : String(row.source_player_id),
    qualifications: JSON.parse(String(row.qualifications)),
    strengths: JSON.parse(String(row.strengths)),
    traits: JSON.parse(String(row.traits)),
  };
}

export function seasonCoaches(db: DatabaseSync, season: string, team: string) {
  const staff: Partial<Record<CoachRole, Coach>> = {};
  for (const row of db
    .prepare(
      'SELECT role,coach_id FROM coach_assignments WHERE season_id=? AND team_id=? AND ended_at IS NULL',
    )
    .all(season, team)) {
    const coach = readCoach(db, String(row.coach_id));
    if (coach && !coach.retired) staff[row.role as CoachRole] = coach;
  }
  return staff;
}

function fit(coach: Coach, role: CoachRole) {
  return coach.strengths[role];
}

function availableCoaches(db: DatabaseSync, role: CoachRole) {
  const interim = Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='discipline_interims'")
      .get(),
  );
  return db
    .prepare(
      `SELECT id FROM coaches c WHERE retired=0
    AND EXISTS(SELECT 1 FROM json_each(c.qualifications) q WHERE q.value=?)
    AND NOT EXISTS(SELECT 1 FROM coach_assignments a WHERE a.coach_id=c.id AND a.ended_at IS NULL)
    ${interim ? "AND NOT EXISTS(SELECT 1 FROM discipline_interims i WHERE i.acting_kind='coach' AND i.acting_id=c.id)" : ''}
    AND NOT EXISTS(SELECT 1 FROM league_game_runs r WHERE r.status='live'
      AND (json_extract(r.inputs,'$.fixture.away.coaching.bench.id')=c.id OR
        json_extract(r.inputs,'$.fixture.home.coaching.bench.id')=c.id))
    ORDER BY id`,
    )
    .all(role)
    .map(({ id }) => readCoach(db, String(id))!);
}

export function createCoach(db: DatabaseSync, coach: Coach, now: number, evidence: unknown = {}) {
  db.prepare(
    `INSERT INTO coaches
    (id,name,portrait,age_lines,age,last_year,retired,source_player_id,revision,qualifications,strengths,traits,evidence)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    coach.id,
    coach.name,
    JSON.stringify(coach.portrait),
    coach.ageLines,
    coach.age,
    worldYear(now),
    Number(coach.retired),
    coach.sourcePlayerId ?? null,
    coach.revision,
    JSON.stringify(coach.qualifications),
    JSON.stringify(coach.strengths),
    JSON.stringify(coach.traits),
    JSON.stringify(evidence),
  );
  return coach;
}

function generatedCoach(id: string, role: CoachRole): Coach {
  const random = randomFor(22, id);
  const name = rosterPlayerName(random).name;
  const age = 35 + Math.floor(24 * random());
  return {
    id,
    name,
    portrait: defaultNonPlayerPortrait(id),
    ageLines: 2,
    age,
    retired: false,
    revision: 0,
    qualifications: [role],
    ...generatedCoachSkills(id, random),
  };
}

export function generatedCoachSkills(key: string, random: Random) {
  // Generated strengths range from 0.35 to 0.95 to keep staff quality varied.
  const strength = () => 0.35 + 0.6 * random();
  return {
    strengths: { bench: strength(), batting: strength(), pitching: strength() },
    traits: generatedManagerTraits(key, []),
  };
}

/** Call in the world writer transaction. Release ended seasons before reserving identities. */
export function fillSeasonCoaches(db: DatabaseSync, season: string, now: number) {
  if (!db.isTransaction) throw new Error('Coach assignments require a transaction.');
  const ordinary = db
    .prepare(
      `SELECT 1 FROM seasons s JOIN leagues l ON l.id=s.league_id
    WHERE s.id=? AND l.competition_kind='ordinary'`,
    )
    .get(season);
  if (!ordinary) return;
  const capacity =
    Number(db.prepare('SELECT count(*) AS n FROM season_clubs WHERE season_id=?').get(season)?.n) *
    coachRoles.length;
  const occupied = Number(
    db
      .prepare('SELECT count(*) AS n FROM coach_assignments WHERE season_id=? AND ended_at IS NULL')
      .get(season)?.n,
  );
  if (occupied === capacity) return;
  db.prepare(
    `UPDATE coach_assignments SET ended_at=? WHERE ended_at IS NULL AND season_id IN (
    SELECT s.id FROM seasons s LEFT JOIN season_playoffs p ON p.season_id=s.id
    WHERE p.champion_team_id IS NOT NULL OR EXISTS(
      SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.schedule_published=1 AND n.number>s.number))`,
  ).run(now);
  const slots = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
    .all(season);
  const assigned = db.prepare(`SELECT 1 FROM coach_assignments
    WHERE season_id=? AND team_id=? AND role=? AND ended_at IS NULL`);
  const assign =
    db.prepare(`INSERT INTO coach_assignments(season_id,team_id,role,coach_id,started_at)
    VALUES(?,?,?,?,?)`);
  const previous =
    db.prepare(`SELECT a.coach_id FROM coach_assignments a JOIN coaches c ON c.id=a.coach_id
    JOIN seasons old ON old.id=a.season_id JOIN seasons current ON current.id=?
    WHERE a.team_id=? AND a.role=? AND old.league_id=current.league_id AND old.number<current.number
      AND c.retired=0 AND EXISTS(SELECT 1 FROM json_each(c.qualifications) q WHERE q.value=a.role)
      AND NOT EXISTS(SELECT 1 FROM coach_assignments active WHERE active.coach_id=c.id AND active.ended_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM discipline_interims i WHERE i.acting_kind='coach' AND i.acting_id=c.id)
    ORDER BY old.number DESC,a.id DESC LIMIT 1`);
  for (const { team_id } of slots)
    for (const role of coachRoles) {
      if (assigned.get(season, team_id, role)) continue;
      const incumbent = previous.get(season, team_id, role);
      if (incumbent) assign.run(season, team_id, role, incumbent.coach_id, now);
    }
  for (const { team_id } of slots)
    for (const role of coachRoles) {
      const team = String(team_id);
      if (assigned.get(season, team, role)) continue;
      const available = availableCoaches(db, role).sort(
        (a, b) => fit(b, role) - fit(a, role) || a.id.localeCompare(b.id),
      )[0];
      const converted = available ? undefined : convertCoach(db, role, now);
      let coach = available ?? converted;
      if (!coach) {
        let ordinal = 1;
        let id = `coach-${season}-${team}-${role}-${ordinal}`;
        while (db.prepare('SELECT 1 FROM coaches WHERE id=?').get(id))
          id = `coach-${season}-${team}-${role}-${++ordinal}`;
        coach = createCoach(db, generatedCoach(id, role), now);
      }
      assign.run(season, team, role, coach.id, now);
    }
}

function convertCoach(db: DatabaseSync, role: CoachRole, now: number): Coach | undefined {
  if (!db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled)
    return;
  const rows = db
    .prepare(
      `SELECT p.id,p.player,
      sum(coalesce(st.batting ->> '$.pa',0)) AS pa,
      sum(coalesce(st.pitching ->> '$.outs',0)) AS outs
    FROM players p JOIN stats_player_totals st ON st.player_id=p.id AND st.phase='regular'
    JOIN seasons s ON s.id=st.season_id JOIN leagues l ON l.id=s.league_id
    LEFT JOIN player_career_links link ON link.player_id=p.id
    WHERE p.retired=1 AND p.public_known=1 AND l.competition_kind='ordinary'
      AND (link.career IS NULL OR link.career='retired')
      AND NOT EXISTS(SELECT 1 FROM coaches c WHERE c.source_player_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM managers m WHERE m.source_player_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM civic_figures f WHERE f.source_player_id=p.id)
    GROUP BY p.id ORDER BY p.id`,
    )
    .all();
  const candidates = rows
    .flatMap((row) => {
      const id = String(row.id);
      const catcher = role === 'bench' ? catchingOuts(db, id) : 0;
      // Require recorded experience at the plate, on the mound or behind the plate.
      if (
        (role === 'batting' && Number(row.pa) < 20) ||
        (role === 'pitching' && Number(row.outs) < 9) ||
        (role === 'bench' && catcher < 54)
      )
        return [];
      const component = role === 'bench' ? 'fielding' : role;
      const report = db
        .prepare(
          `SELECT avg(json_extract(public_report,?)) AS strength
      FROM scouting_evaluations e JOIN seasons s ON s.id=e.season_id
      JOIN leagues l ON l.id=s.league_id WHERE e.player_id=? AND l.competition_kind='ordinary'
      AND json_extract(public_report,?)='ready'`,
        )
        .get(`$.${component}.percentile`, id, `$.${component}.status`);
      const strength =
        report?.strength == null ? 0.5 : Math.max(0, Math.min(1, Number(report.strength) / 100));
      return [{ row, id, strength, catcher }];
    })
    .sort((a, b) => b.strength - a.strength || a.id.localeCompare(b.id));
  const best = candidates[0];
  if (!best) return;
  const player = JSON.parse(String(best.row.player));
  const id = `coach-player-${best.id}`;
  const traits = generatedManagerTraits(id, []);
  const catcher = role === 'bench' ? careerPositionWeights(db, best.id) : 0;
  const experience =
    role === 'bench'
      ? Math.min(
          1,
          Number(
            db
              .prepare(
                "SELECT count(DISTINCT season_id) n FROM stats_player_totals WHERE player_id=? AND phase='regular'",
              )
              .get(best.id)?.n ?? 0,
          ) / 10,
        )
      : 0;
  const coach: Coach = {
    id,
    name: player.name,
    portrait: {
      ...(player.portrait?.recipe ?? defaultArtwork(id, 'en-US').recipe),
      pool: player.gender === 'F' ? 'f' : 'm',
    },
    ageLines: 2,
    age: Math.max(35, Math.min(120, Number(player.age ?? 35))),
    retired: false,
    sourcePlayerId: best.id,
    revision: 0,
    qualifications: [role],
    strengths: {
      bench: role === 'bench' ? best.strength : 0.5,
      batting: role === 'batting' ? best.strength : 0.5,
      pitching: role === 'pitching' ? best.strength : 0.5,
    },
    traits:
      role === 'bench'
        ? {
            ...traits,
            tactics: Math.min(1, traits.tactics + 0.15 * catcher),
            staffManagement: Math.min(
              1,
              traits.staffManagement + 0.1 * catcher + 0.05 * experience,
            ),
          }
        : traits,
  };
  createCoach(db, coach, now, {
    policy: 1,
    role,
    strength: best.strength,
    catcherOuts: best.catcher,
  });
  db.prepare(
    `INSERT INTO player_career_links(player_id,career,evidence) VALUES(?,'coach',?)
    ON CONFLICT(player_id) DO UPDATE SET career='coach',evidence=excluded.evidence
    WHERE player_career_links.career='retired'`,
  ).run(best.id, JSON.stringify({ coachId: id, policy: 1 }));
  return coach;
}

function catchingOuts(db: DatabaseSync, player: string) {
  return Number(
    db
      .prepare(
        `SELECT coalesce(sum(json_extract(f.value,'$.outs')),0) AS n
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN seasons s ON s.id=g.season_id JOIN leagues l ON l.id=s.league_id,
    json_each(r.box_score,'$.away.fielding') f
    WHERE r.counts_stats=1 AND g.phase='regular' AND l.competition_kind='ordinary'
      AND json_extract(f.value,'$.playerId')=? AND json_extract(f.value,'$.position')='C'
    UNION ALL
    SELECT coalesce(sum(json_extract(f.value,'$.outs')),0) AS n
    FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
    JOIN seasons s ON s.id=g.season_id JOIN leagues l ON l.id=s.league_id,
    json_each(r.box_score,'$.home.fielding') f
    WHERE r.counts_stats=1 AND g.phase='regular' AND l.competition_kind='ordinary'
      AND json_extract(f.value,'$.playerId')=? AND json_extract(f.value,'$.position')='C'`,
      )
      .all(player, player)
      .reduce((sum, row) => sum + Number(row.n), 0),
  );
}
