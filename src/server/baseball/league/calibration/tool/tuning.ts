import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import type { SimulationTuning } from '#simulation/models/tuning';

const roots = new Set(['pitching', 'batter', 'contact', 'v3']);

export function parseOverrides(values: readonly string[], profile: LeagueTuningId) {
  const overrides: Record<string, number> = {};
  for (const value of values) {
    const match = /^([a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)*)=(.+)$/.exec(value);
    if (!match || !match[2].trim() || !Number.isFinite(Number(match[2])))
      throw new Error(`Use a numeric tuning override such as batter.zoneContactRate=0.82.`);
    const [, path, raw] = match;
    if (Object.hasOwn(overrides, path)) throw new Error(`Duplicate tuning override ${path}.`);
    overrides[path] = Number(raw);
  }
  applyOverrides(profile, overrides);
  return overrides;
}

export function applyOverrides(
  profile: LeagueTuningId,
  overrides: Readonly<Record<string, number>>,
): SimulationTuning {
  const tuning: SimulationTuning = structuredClone(leagueTuningProfiles[profile]);
  for (const [path, value] of Object.entries(overrides)) {
    const parts = path.split('.');
    if (
      !roots.has(parts[0]) ||
      parts.some((part) =>
        ['__proto__', 'constructor', 'prototype', 'version', 'stage'].includes(part),
      )
    )
      throw new Error(`Unsupported tuning path ${path}.`);
    let parent: unknown = tuning;
    for (const part of parts.slice(0, -1)) {
      if (
        !parent ||
        typeof parent !== 'object' ||
        Array.isArray(parent) ||
        !Object.hasOwn(parent, part)
      )
        throw new Error(`Unknown tuning path ${path} for ${profile}.`);
      parent = (parent as Record<string, unknown>)[part];
    }
    const key = parts.at(-1)!;
    if (
      !parent ||
      typeof parent !== 'object' ||
      Array.isArray(parent) ||
      !Object.hasOwn(parent, key) ||
      typeof (parent as Record<string, unknown>)[key] !== 'number' ||
      !Number.isFinite(value)
    )
      throw new Error(`Expected a numeric tuning field at ${path} for ${profile}.`);
    (parent as Record<string, unknown>)[key] = value;
  }
  return tuning;
}
