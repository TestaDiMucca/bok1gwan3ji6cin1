import type { DatabaseSync } from 'node:sqlite';
import type { Player } from '#models/exhibition';
import { randomFor, randomInteger } from '#helpers/generation/selection';
import { projectGameSkills, readinessPolicy } from '#server/baseball/players/readiness/policy';

// Apply each decline after its peak. The cap limits the effect on long careers.
export const ageCurves = {
  speed: [25, 0.025, 0.45],
  handling: [28, 0.015, 0.35],
  arm: [28, 0.015, 0.35],
  exchange: [28, 0.015, 0.35],
  contact: [30, 0.01, 0.25],
  zoneCoverage: [30, 0.01, 0.25],
  power: [29, 0.015, 0.35],
  whiff: [28, 0.015, 0.35],
  delivery: [28, 0.015, 0.35],
  command: [31, 0.008, 0.2],
  stamina: [29, 0.015, 0.35],
} as const;
export type TimeSkill = keyof typeof ageCurves;
export type SkillOverrides = Partial<Record<TimeSkill, number>>;
export const skillGroups = {
  traits: ['speed'],
  fieldingProfile: ['handling', 'arm', 'exchange'],
  battingProfile: ['contact', 'zoneCoverage', 'power'],
  pitchingProfile: ['whiff', 'delivery', 'command', 'stamina'],
} as const;

export function ageModifier(id: string, age: number, skill: TimeSkill) {
  const [peak, rate, cap] = ageCurves[skill];
  // A stable two-year offset gives players different peak ages.
  const offset = randomInteger(randomFor(0, `age/peak/${id}/${skill}`), -2, 2);
  return -Math.min(cap, Math.max(0, age - peak - offset) * rate) || 0;
}

export function readSkillOverrides(db: DatabaseSync, id: string): SkillOverrides {
  const value = db
    .prepare('SELECT overrides FROM player_time WHERE player_id=?')
    .get(id)?.overrides;
  return value ? (JSON.parse(String(value)) as SkillOverrides) : {};
}

export function projectTimeSkills<T extends Player>(
  base: T,
  readiness: number,
  overrides: SkillOverrides = {},
): T {
  const projected = projectGameSkills(base, readiness);
  const age = (base as T & { age?: number }).age;
  const adjust = (
    profile: object | undefined,
    keys: readonly TimeSkill[],
    original = profile,
    ready: readonly TimeSkill[] = [],
  ) => {
    if (!profile) return undefined;
    const result = { ...profile } as Record<string, number>;
    for (const key of keys) {
      const raw = Number((original as Record<string, number> | undefined)?.[key] ?? 0);
      const modifier = ready.includes(key)
        ? Math.max(readinessPolicy.minimum, Math.min(readinessPolicy.maximum, readiness))
        : 0;
      const value = raw + modifier + (age === undefined ? 0 : ageModifier(base.id, age, key));
      result[key] = overrides[key] ?? Math.max(-1, Math.min(1, value));
    }
    return result;
  };
  const skills = projected as T & { battingProfile?: object; pitchingProfile?: object };
  const original = base as T & { battingProfile?: object; pitchingProfile?: object };
  return {
    ...projected,
    traits: adjust(projected.traits ?? {}, skillGroups.traits),
    fieldingProfile: adjust(
      projected.fieldingProfile,
      skillGroups.fieldingProfile,
      base.fieldingProfile,
      skillGroups.fieldingProfile,
    ),
    battingProfile: adjust(
      skills.battingProfile,
      skillGroups.battingProfile,
      original.battingProfile,
      skillGroups.battingProfile,
    ),
    ...(skills.pitchingProfile && {
      pitchingProfile: adjust(
        skills.pitchingProfile,
        skillGroups.pitchingProfile,
        original.pitchingProfile,
        ['whiff', 'command', 'stamina'],
      ),
    }),
    ...(projected.twoWay && {
      twoWay:
        projected.twoWay.role === 'batter'
          ? {
              ...projected.twoWay,
              battingProfile: adjust(
                projected.twoWay.battingProfile,
                skillGroups.battingProfile,
                base.twoWay?.role === 'batter' ? base.twoWay.battingProfile : undefined,
                skillGroups.battingProfile,
              ),
            }
          : {
              ...projected.twoWay,
              pitchingProfile: adjust(
                projected.twoWay.pitchingProfile,
                skillGroups.pitchingProfile,
                base.twoWay?.role === 'pitcher' ? base.twoWay.pitchingProfile : undefined,
                ['whiff', 'command', 'stamina'],
              ),
            },
    }),
  } as T;
}

export function projectPlayerSkills<T extends Player>(
  db: DatabaseSync,
  base: T,
  readiness: number,
): T {
  return projectTimeSkills(base, readiness, readSkillOverrides(db, base.id));
}
