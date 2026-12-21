import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { coachRoles, type Coach, type CoachRole, type CoachProfile } from '#models/league/coach';
import { readCoach, createCoach, coachIdentity } from './staff.ts';
import { disciplineHistory } from '#server/baseball/discipline/history';
import {
  conflict,
  invalid,
  missing,
  object,
  validateText,
} from '#server/application/management/errors';
import {
  validatedNonPlayerPortrait,
  defaultNonPlayerPortrait,
} from '#server/application/management/portraits';
import {
  validateManagerTraits,
  generatedManagerTraits,
} from '#server/baseball/league/managers/strategy/traits';

function roles(value: unknown): CoachRole[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((r) => !coachRoles.includes(r)) ||
    new Set(value).size !== value.length
  )
    invalid('Choose distinct coach qualifications.');
  return value as CoachRole[];
}

function strength(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)
    invalid('Coaching strengths must be between zero and one.');
  return value;
}

export function saveCoach(db: DatabaseSync, id: string, value: unknown): Coach {
  const body = object(value);
  const previous = readCoach(db, id);
  if (!previous) missing('Coach not found.');
  if (body.revision !== previous.revision) conflict();
  const qualifications = roles(body.qualifications);
  const active = db
    .prepare('SELECT role FROM coach_assignments WHERE coach_id=? AND ended_at IS NULL')
    .get(id);
  if (active && !qualifications.includes(active.role as CoachRole) && body.retired !== true)
    invalid('Release the current assignment before removing its qualification.');
  if (
    typeof body.age !== 'number' ||
    !Number.isInteger(body.age) ||
    body.age < 18 ||
    body.age > 120
  )
    invalid('Choose a valid age.');
  if (body.ageLines !== 1 && body.ageLines !== 2) invalid('Choose a valid age overlay.');
  if (typeof body.retired !== 'boolean') invalid('Choose a valid retirement state.');
  if (!body.retired && previous.sourcePlayerId) {
    const link = db
      .prepare('SELECT career FROM player_career_links WHERE player_id=?')
      .get(previous.sourcePlayerId);
    if (link && link.career !== 'coach' && link.career !== 'retired')
      invalid('This player has another active career.');
    db.prepare(
      "UPDATE player_career_links SET career='coach' WHERE player_id=? AND career='retired'",
    ).run(previous.sourcePlayerId);
  }
  const portrait = coachPortrait(body.portrait, previous.portrait);
  const strengths = object(body.strengths);
  const values = {
    bench: strength(strengths.bench),
    batting: strength(strengths.batting),
    pitching: strength(strengths.pitching),
  };
  db.prepare(
    `UPDATE coaches SET name=?,portrait=?,age_lines=?,age=?,retired=?,retirement_pending=0,
    qualifications=?,strengths=?,traits=?,revision=revision+1 WHERE id=?`,
  ).run(
    validateText(body.name, 'coach name'),
    JSON.stringify(portrait),
    body.ageLines,
    body.age,
    Number(body.retired),
    JSON.stringify(qualifications),
    JSON.stringify(values),
    JSON.stringify(validateManagerTraits(body.traits)),
    id,
  );
  if (body.retired) {
    db.prepare('UPDATE coach_assignments SET ended_at=? WHERE coach_id=? AND ended_at IS NULL').run(
      Date.now(),
      id,
    );
    if (previous.sourcePlayerId)
      db.prepare(
        "UPDATE player_career_links SET career='retired' WHERE player_id=? AND career='coach'",
      ).run(previous.sourcePlayerId);
  }
  return readCoach(db, id)!;
}

function coachPortrait(value: unknown, fallback: Coach['portrait']) {
  return validatedNonPlayerPortrait(value ?? fallback);
}

export function previewManagedCoach(name = ''): Coach {
  const id = randomUUID();
  return {
    id,
    name,
    portrait: defaultNonPlayerPortrait(id),
    ageLines: 2,
    age: 45,
    retired: false,
    revision: 0,
    qualifications: ['bench'],
    strengths: { bench: 0.5, batting: 0.5, pitching: 0.5 },
    traits: generatedManagerTraits(id, []),
  };
}

export function createManagedCoach(db: DatabaseSync, value: unknown) {
  const body = object(value);
  const coach = previewManagedCoach(validateText(body.name, 'coach name'));
  const { id } = coach;
  createCoach(db, coach, Date.now(), { policy: 'manual' });
  return Object.keys(body).some((k) => k !== 'name')
    ? saveCoach(db, id, { ...coach, ...body, revision: 0 })
    : coach;
}

export function assignCoach(db: DatabaseSync, value: unknown) {
  const body = object(value);
  if (
    typeof body.seasonId !== 'string' ||
    typeof body.teamId !== 'string' ||
    !coachRoles.includes(body.role as CoachRole) ||
    (body.coachId !== null && typeof body.coachId !== 'string')
  )
    invalid('Choose a valid coach assignment.');
  const role = body.role as CoachRole;
  const slot = db
    .prepare(
      `SELECT 1 FROM season_clubs c JOIN seasons s ON s.id=c.season_id
    JOIN leagues l ON l.id=s.league_id LEFT JOIN season_playoffs p ON p.season_id=s.id
    WHERE c.season_id=? AND c.team_id=? AND l.competition_kind='ordinary' AND s.schedule_published=1
      AND p.champion_team_id IS NULL
      AND s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id AND schedule_published=1)`,
    )
    .get(body.seasonId, body.teamId);
  if (!slot) invalid('Choose a current ordinary club.');
  const current = db
    .prepare(
      'SELECT coach_id FROM coach_assignments WHERE season_id=? AND team_id=? AND role=? AND ended_at IS NULL',
    )
    .get(body.seasonId, body.teamId, role);
  if ((current?.coach_id ?? null) !== (body.expectedCoachId ?? null)) conflict();
  if (body.coachId === current?.coach_id) return { assigned: true };
  if (body.coachId !== null) {
    const coach = readCoach(db, body.coachId);
    if (!coach || coach.retired || !coach.qualifications.includes(role))
      invalid('Choose an available qualified coach.');
    if (
      db
        .prepare('SELECT 1 FROM coach_assignments WHERE coach_id=? AND ended_at IS NULL')
        .get(coach.id)
    )
      conflict();
    if (
      db
        .prepare(
          `SELECT 1 FROM league_game_runs WHERE status='live' AND
      (json_extract(inputs,'$.fixture.away.coaching.bench.id')=? OR json_extract(inputs,'$.fixture.home.coaching.bench.id')=?) LIMIT 1`,
        )
        .get(coach.id, coach.id)
    )
      conflict();
  }
  const now = Date.now();
  db.prepare(
    'UPDATE coach_assignments SET ended_at=? WHERE season_id=? AND team_id=? AND role=? AND ended_at IS NULL',
  ).run(now, body.seasonId, body.teamId, role);
  if (body.coachId !== null)
    db.prepare(
      'INSERT INTO coach_assignments(season_id,team_id,role,coach_id,started_at) VALUES(?,?,?,?,?)',
    ).run(body.seasonId, body.teamId, role, body.coachId, now);
  return { assigned: true };
}

export function coachProfile(db: DatabaseSync, id: string): CoachProfile | undefined {
  const coach = readCoach(db, id);
  if (!coach) return;
  const assignments = db
    .prepare(
      `SELECT a.season_id AS seasonId,a.team_id AS teamId,t.name AS teamName,
    a.role,a.started_at AS startedAt,a.ended_at AS endedAt FROM coach_assignments a
    JOIN teams t ON t.id=a.team_id WHERE a.coach_id=? ORDER BY a.started_at DESC,a.id DESC`,
    )
    .all(id)
    .map((r) => ({
      seasonId: String(r.seasonId),
      teamId: String(r.teamId),
      teamName: String(r.teamName),
      role: r.role as CoachRole,
      startedAt: Number(r.startedAt),
      endedAt: r.endedAt == null ? null : Number(r.endedAt),
    }));
  return {
    ...coachIdentity(coach),
    traits: coach.traits,
    disciplineHistory: disciplineHistory(db, 'coach', id),
    assignments,
  };
}
