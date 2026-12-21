import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import type { PlayerTimeView, TimeSkillRow } from '#models/time-progression';
import { conflict, invalid, missing, object } from '#server/application/management/errors';
import { readReadiness, initializeReadiness } from '#server/baseball/players/readiness/repository';
import {
  ageCurves,
  ageModifier,
  projectTimeSkills,
  readSkillOverrides,
  skillGroups,
  type SkillOverrides,
  type TimeSkill,
} from './projection.ts';
import { durationFactor, readBurden } from './injury.ts';
import { readinessPolicy } from '#server/baseball/players/readiness/policy';

export function readPlayerTime(db: DatabaseSync, id: string): PlayerTimeView {
  const row = db.prepare('SELECT player,role,revision,retired FROM players WHERE id=?').get(id);
  if (!row) missing('Player not found.');
  const base = JSON.parse(String(row.player)) as LeagueBatter | LeaguePitcher;
  const readiness = readReadiness(db, id);
  const time = db
    .prepare('SELECT revision,burden_override FROM player_time WHERE player_id=?')
    .get(id)!;
  const skills = readTimeSkills(db, id, base, row.role === 'batter', readiness?.readiness ?? 0);
  const burden = readBurden(db, id);
  const age = base.age ?? 27;
  const pending = db.prepare('SELECT reason FROM player_career_intents WHERE player_id=?').get(id);
  return {
    age,
    potential: readiness?.potential ?? 0,
    readiness: readiness?.readiness ?? 0,
    peak: readiness?.peak ?? 0,
    skills,
    years: burden.years,
    burden: burden.observed ?? null,
    burdenOverride: burden.override == null ? null : Number(burden.override),
    durationFactor: durationFactor(burden.effective, age),
    pending: pending ? String(pending.reason) : null,
    retired: Boolean(row.retired),
    revision: {
      player: Number(row.revision),
      readiness: readiness?.revision ?? -1,
      time: Number(time.revision),
    },
  };
}

function readTimeSkills(
  db: DatabaseSync,
  id: string,
  base: LeagueBatter | LeaguePitcher,
  batter: boolean,
  readiness: number,
) {
  const overrides = readSkillOverrides(db, id);
  const computed = projectTimeSkills(base, readiness);
  const groups: {
    keys: readonly TimeSkill[];
    original: object | undefined;
    projected: object | undefined;
  }[] = [
    { keys: skillGroups.traits, original: base.traits, projected: computed.traits },
    {
      keys: skillGroups.fieldingProfile,
      original: base.fieldingProfile,
      projected: computed.fieldingProfile,
    },
  ];
  const original = base as LeagueBatter & LeaguePitcher;
  const projected = computed as LeagueBatter & LeaguePitcher;
  if (batter)
    groups.push({
      keys: skillGroups.battingProfile,
      original: original.battingProfile,
      projected: projected.battingProfile,
    });
  else
    groups.push({
      keys: skillGroups.pitchingProfile,
      original: original.pitchingProfile,
      projected: projected.pitchingProfile,
    });
  if (base.twoWay?.role === 'batter' && computed.twoWay?.role === 'batter')
    groups.push({
      keys: skillGroups.battingProfile,
      original: base.twoWay.battingProfile,
      projected: computed.twoWay.battingProfile,
    });
  if (base.twoWay?.role === 'pitcher' && computed.twoWay?.role === 'pitcher')
    groups.push({
      keys: skillGroups.pitchingProfile,
      original: base.twoWay.pitchingProfile,
      projected: computed.twoWay.pitchingProfile,
    });
  const skills: TimeSkillRow[] = [];
  for (const { keys, original: raw, projected: effective } of groups) {
    const original = raw as Record<string, number> | undefined;
    const projected = effective as Record<string, number> | undefined;
    if (!original || !projected) continue;
    for (const key of keys)
      skills.push({
        key,
        base: original[key] ?? 0,
        computed: projected[key] ?? 0,
        ageModifier: ageModifier(id, base.age ?? 27, key),
        override: overrides[key] ?? null,
      });
  }
  return skills;
}

export function savePlayerTime(db: DatabaseSync, id: string, input: unknown, actor: string) {
  const body = object(input),
    current = readPlayerTime(db, id);
  const revision = object(body.revision);
  if (
    revision.player !== current.revision.player ||
    revision.readiness !== current.revision.readiness ||
    revision.time !== current.revision.time
  )
    conflict();
  if (current.retired && body.correctRetired !== true)
    invalid('Confirm the retired player correction.');
  const number = (value: unknown, min: number, max: number, label: string) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      invalid(`Choose a valid ${label}.`);
    return value;
  };
  const age = number(body.age, 18, 120, 'age');
  if (!Number.isInteger(age)) invalid('Choose a whole age.');
  const potential = number(body.potential, 0, 1, 'potential');
  const readiness = number(
    body.readiness,
    readinessPolicy.minimum,
    readinessPolicy.ceiling * potential,
    'readiness',
  );
  const peak = number(body.peak, readiness, readinessPolicy.ceiling * potential, 'peak');
  const requested = object(body.overrides);
  const allowed = new Set(current.skills.map(({ key }) => key));
  const overrides: SkillOverrides = {};
  for (const [key, value] of Object.entries(requested)) {
    if (!allowed.has(key) || !Object.hasOwn(ageCurves, key))
      invalid('Choose a skill for this player’s role.');
    overrides[key as TimeSkill] = number(value, -1, 1, key);
  }
  const burden =
    body.burdenOverride == null ? null : number(body.burdenOverride, 0, 1, 'burden override');
  const previous = JSON.stringify(current);
  if (current.revision.readiness < 0) initializeReadiness(db, id);
  db.prepare(
    `UPDATE player_readiness SET potential=?,readiness=?,peak=?,revision=revision+1 WHERE player_id=?`,
  ).run(potential, readiness, peak, id);
  db.prepare(
    `UPDATE players SET player=json_set(player,'$.age',?),revision=revision+1 WHERE id=?`,
  ).run(age, id);
  db.prepare(
    `UPDATE player_time SET overrides=?,burden_override=?,revision=revision+1,
    last_tick=(SELECT tick FROM world_time_state WHERE id=1) WHERE player_id=?`,
  ).run(JSON.stringify(overrides), burden, id);
  const next = readPlayerTime(db, id);
  db.prepare(
    'INSERT INTO time_admin_audit(player_id,actor,at,previous,next) VALUES(?,?,?,?,?)',
  ).run(id, actor, Date.now(), previous, JSON.stringify(next));
  return next;
}
