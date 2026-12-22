import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { battingValue, defenseValue } from '#simulation/decisions/managers/manager';
import { pitchingStrength } from '#server/baseball/offseason/evaluation/valuation';
import { projectTimeSkills, readSkillOverrides } from './projection.ts';
import { readReadiness } from '#server/baseball/players/readiness/repository';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { tryRetireClubPlayer } from '#server/application/management/players/retirement';
import { managedPlayers, reorderRoster } from '#server/application/management/players/rosters';
import { managedTeam } from '#server/application/management/leagues/clubs';
import {
  effectiveRoleRating,
  farmStarterRested,
} from '#server/baseball/farms/decisions/repository';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { readSpecialistCareerProtection } from './knuckleball-career.ts';

export function retirementRate(age: number) {
  return age < 28 ? 0 : age < 32 ? 0.005 : age < 36 ? 0.02 : age < 40 ? 0.08 : 0.2;
}

export function managerRetirementRate(age: number) {
  return age < 45 ? 0 : age < 55 ? 0.01 : age < 65 ? 0.04 : age < 70 ? 0.12 : 0.3;
}

export function playerRetirementChance(age: number, ability: number, role: number) {
  const value = Math.max(-1, Math.min(1, ability));
  const roleProtection = 1 - 0.15 * Math.max(0, value) * Math.max(0, Math.min(1, role));
  return Math.min(1, retirementRate(age) * (1 - 0.25 * value) * roleProtection);
}

/** One decision per person and world year, independent of league speed. */
export function reviewPlayerYear(db: DatabaseSync, id: string, age: number, year: number) {
  if (
    db
      .prepare(
        `SELECT 1 FROM career_year_reviews WHERE person_kind='player' AND person_id=? AND world_year=?`,
      )
      .get(id, year)
  )
    return;
  const row = db
    .prepare(
      `SELECT p.player,p.role,m.team_id,m.slot FROM players p
    LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL WHERE p.id=? AND p.retired=0`,
    )
    .get(id);
  if (!row) return;
  const base = JSON.parse(String(row.player)) as LeagueBatter | LeaguePitcher;
  const player = projectTimeSkills(
    { ...base, age },
    readReadiness(db, id)?.readiness ?? 0,
    readSkillOverrides(db, id),
  );
  const ability =
    row.role === 'pitcher'
      ? pitchingStrength((player as LeaguePitcher).pitchingProfile)
      : (battingValue(player as LeagueBatter) + defenseValue(player as LeagueBatter)) / 2;
  const exposure = db
    .prepare(
      'SELECT count(*) AS total,coalesce(sum(missed),0) AS missed FROM injury_game_exposure WHERE player_id=? AND world_year=?',
    )
    .get(id, year - 1)!;
  const injuryReview =
    Number(exposure.total) >= 40 && Number(exposure.missed) / Number(exposure.total) > 0.2;
  const role = age >= 28 ? roleEvidence(db, id, year, row.role === 'pitcher') : 0;
  const protection = row.role === 'pitcher' ? readSpecialistCareerProtection(db, base, year) : 0;
  const chance = playerRetirementChance(age, ability, role) * (1 - protection);
  const retire = randomFor(0, `career/retirement/${id}/${year}`)() < chance;
  const reason = retire ? 'age' : injuryReview ? 'injury-review' : 'unchanged';
  db.prepare("INSERT INTO career_year_reviews VALUES('player',?,?,?)").run(id, year, reason);
  if (retire)
    db.prepare(
      `INSERT OR IGNORE INTO player_career_intents(player_id,world_year,reason,team_id)
    VALUES(?,?,?,?)`,
    ).run(id, year, reason, row.team_id ?? null);
  else if (row.team_id && (injuryReview || age >= 36))
    db.prepare(
      "INSERT OR IGNORE INTO player_role_reviews(player_id,world_year,status) VALUES(?,?,'pending')",
    ).run(id, year);
}

/** Use recent playing time only when it shows a useful reduced role. */
export function roleEvidence(db: DatabaseSync, id: string, year: number, pitcher: boolean) {
  const row = db
    .prepare(
      `SELECT count(*) AS games,sum(pitching_outs) AS pitch,sum(start_outs) AS starts,sum(batting_pa) AS pa,
        sum(field_outs) AS field,sum(dh_outs) AS dh FROM injury_game_exposure
        WHERE player_id=? AND world_year BETWEEN ? AND ?`,
    )
    .get(id, year - 2, year - 1)!;
  const pitch = Number(row.pitch ?? 0);
  // Scale role protection by opportunities per rostered game. Four PA or outs is the full-use reference.
  const opportunity = (usage: number) => Math.min(1, usage / Math.max(1, Number(row.games) * 4));
  if (pitcher)
    return pitch >= 90 ? Math.max(0, 1 - Number(row.starts ?? 0) / pitch) * opportunity(pitch) : 0;
  const dh = Number(row.dh ?? 0),
    field = Number(row.field ?? 0);
  const pa = Number(row.pa ?? 0);
  return pa >= 100 && dh + field > 0 ? ((0.5 * dh) / (dh + field)) * opportunity(pa) : 0;
}

export function activeManagerSupply(db: DatabaseSync) {
  const clubs = Number(
    db
      .prepare(
        `SELECT count(DISTINCT sc.team_id) AS n FROM season_clubs sc
    JOIN seasons s ON s.id=sc.season_id JOIN leagues l ON l.id=s.league_id
    WHERE l.archived=0 AND l.competition_kind='ordinary' AND s.schedule_published=1
    AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1)`,
      )
      .get()?.n ?? 0,
  );
  const available = Number(
    db
      .prepare(
        `SELECT count(*) AS n FROM managers m JOIN manager_time t ON t.manager_id=m.id
    WHERE t.retired=0 AND t.retirement_pending=0 AND NOT EXISTS(
      SELECT 1 FROM season_managers a JOIN seasons s ON s.id=a.season_id
      LEFT JOIN season_playoffs p ON p.season_id=s.id WHERE a.manager_id=m.id AND
      (s.schedule_published=0 OR (p.champion_team_id IS NULL AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1))))`,
      )
      .get()?.n ?? 0,
  );
  const vacancies = Number(
    db
      .prepare(
        `SELECT count(*) AS n FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
    JOIN leagues l ON l.id=s.league_id LEFT JOIN season_playoffs p ON p.season_id=s.id
    LEFT JOIN season_managers a ON a.season_id=sc.season_id AND a.team_id=sc.team_id
    WHERE l.archived=0 AND l.competition_kind='ordinary' AND s.schedule_published=1 AND p.champion_team_id IS NULL
    AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1)
    AND a.manager_id IS NULL`,
      )
      .get()?.n ?? 0,
  );
  return { available, reserve: Math.ceil(clubs * 0.15), vacancies };
}

export function reviewManagerYear(db: DatabaseSync, id: string, age: number, year: number) {
  if (
    db
      .prepare(
        "SELECT 1 FROM career_year_reviews WHERE person_kind='manager' AND person_id=? AND world_year=?",
      )
      .get(id, year)
  )
    return;
  const draw = randomFor(0, `manager/retirement/${id}/${year}`)();
  const supply = activeManagerSupply(db);
  const retire =
    draw < managerRetirementRate(age) && supply.available > supply.reserve + supply.vacancies;
  db.prepare("INSERT INTO career_year_reviews VALUES('manager',?,?,?)").run(
    id,
    year,
    retire ? 'retirement-pending' : 'unchanged',
  );
  if (retire) db.prepare('UPDATE manager_time SET retirement_pending=1 WHERE manager_id=?').run(id);
}

/** Exit only when the identity has no current or unpublished assignment. */
export function finishManagerRetirements(db: DatabaseSync) {
  if (!db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled)
    return;
  db.exec(`UPDATE manager_time SET retired=1,retirement_pending=0 WHERE retirement_pending=1
    AND NOT EXISTS(SELECT 1 FROM season_managers a JOIN seasons s ON s.id=a.season_id
      LEFT JOIN season_playoffs p ON p.season_id=s.id WHERE a.manager_id=manager_time.manager_id
      AND (s.schedule_published=0 OR (p.champion_team_id IS NULL AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1))))`);
}

/** Apply club decisions only after the current season and any frozen games finish. */
export function finishCareerIntents(db: DatabaseSync, now: number) {
  if (!db.prepare('SELECT aging_enabled FROM world_settings WHERE id=1').get()?.aging_enabled)
    return;
  const intents = db
    .prepare(
      `SELECT i.player_id,m.team_id FROM player_career_intents i
    JOIN players p ON p.id=i.player_id LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE p.retired=0 AND m.team_id IS NOT NULL ORDER BY i.attempts,i.world_year,i.player_id LIMIT 100`,
    )
    .all();
  for (const row of intents) {
    const id = String(row.player_id);
    db.prepare('UPDATE player_career_intents SET attempts=attempts+1 WHERE player_id=?').run(id);
    if (row.team_id == null) continue;
    const team = String(row.team_id);
    // Continuing contracts retain their guarantees until the market closes them.
    if (
      db.prepare("SELECT 1 FROM player_contracts WHERE player_id=? AND status='active'").get(id) ||
      !safeRosterBoundary(db, team)
    )
      continue;
    if (tryRetireClubPlayer(db, team, id, now))
      db.prepare('DELETE FROM player_career_intents WHERE player_id=?').run(id);
  }
  db.exec(
    'DELETE FROM player_career_intents WHERE player_id IN (SELECT id FROM players WHERE retired=1)',
  );
  finishRoleReviews(db, now);
}

function safeRosterBoundary(db: DatabaseSync, team: string) {
  // Farm rosters use their own assignment rules and cannot use the club editor.
  const club = db
    .prepare(
      `SELECT 1 FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE t.id=? AND l.competition_kind='ordinary'`,
    )
    .get(team);
  if (!club) return false;
  const active = db
    .prepare(
      `SELECT 1 FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
    JOIN leagues l ON l.id=s.league_id LEFT JOIN season_playoffs p ON p.season_id=s.id
    WHERE sc.team_id=? AND l.competition_kind='ordinary' AND s.started_at IS NOT NULL
    AND p.champion_team_id IS NULL AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1) LIMIT 1`,
    )
    .get(team);
  return !active && !hasFrozenRoster(db, [team]);
}

/** Reuse the legal roster editor to move a starter to the bench or bullpen. */
function finishRoleReviews(db: DatabaseSync, now: number) {
  const reviews = db
    .prepare(
      `SELECT r.player_id,r.world_year,m.team_id FROM player_role_reviews r
    LEFT JOIN player_memberships m ON m.player_id=r.player_id AND m.ended_at IS NULL
    WHERE r.status='pending' ORDER BY r.attempts,r.world_year,r.player_id LIMIT 100`,
    )
    .all();
  for (const review of reviews) {
    const id = String(review.player_id),
      team = review.team_id == null ? undefined : String(review.team_id);
    db.prepare(
      'UPDATE player_role_reviews SET attempts=attempts+1 WHERE player_id=? AND world_year=?',
    ).run(id, review.world_year);
    if (team && !safeRosterBoundary(db, team)) continue;
    let changed = false;
    if (team) {
      const players = managedPlayers(db, team).filter((p) => !p.retired);
      const player = players.find((p) => p.id === id);
      if (player) {
        const size = player.role === 'batter' ? 9 : 5;
        const rate = (p: typeof player) =>
          effectiveRoleRating(db, { id: p.id, role: p.role, profile: JSON.stringify(p.profile) });
        const injured = new Set(readInjuredList(db, team).map(({ id }) => id));
        const candidates = players
          .filter(
            (p) =>
              p.role === player.role &&
              p.slot > size &&
              !injured.has(p.id) &&
              (p.role !== 'pitcher' || farmStarterRested(db, team, p.id, now)) &&
              (p.role === 'pitcher' || p.profile.position === player.profile.position) &&
              rate(p) > rate(player) + 0.05,
          )
          .sort((a, b) => rate(b) - rate(a) || a.id.localeCompare(b.id));
        if (player.slot <= size && candidates.length) {
          const starters = (role: 'batter' | 'pitcher') =>
            players
              .filter((p) => p.role === role && p.slot <= (role === 'batter' ? 9 : 5))
              .sort((a, b) => a.slot - b.slot)
              .map((p) => (p.id === id ? candidates[0]!.id : p.id));
          try {
            reorderRoster(
              db,
              team,
              {
                revision: managedTeam(db, team).revision,
                lineup: starters('batter'),
                rotation: starters('pitcher'),
              },
              now,
            );
            changed = true;
          } catch (error) {
            if (!(error instanceof Error) || !('statusCode' in error)) throw error;
          }
        }
      }
    }
    db.prepare('UPDATE player_role_reviews SET status=? WHERE player_id=? AND world_year=?').run(
      changed ? 'changed' : 'unchanged',
      id,
      review.world_year,
    );
  }
}
