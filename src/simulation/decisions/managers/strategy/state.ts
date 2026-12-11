import type { LineupPlayer } from '#models/exhibition';
import type { ManagerWorkingPlan, PreferredPlayer } from '#models/league/manager-strategy';
import { canCover } from '#simulation/rules/substitutions/position-eligibility';

interface Baseline {
  lineup: readonly PreferredPlayer[];
  rotation: readonly string[];
  pool: readonly LineupPlayer[];
  managerId: string | null;
  managerRevision: number;
}
export function reconcilePlan(
  saved: ManagerWorkingPlan | undefined,
  input: Baseline,
): ManagerWorkingPlan {
  const baseline = JSON.stringify([input.lineup.map((p) => [p.id, p.position]), input.rotation]);
  const previous = saved ? (JSON.parse(saved.baseline) as unknown[]) : [];
  const lineupChanged =
    JSON.stringify(previous[0]) !== JSON.stringify(input.lineup.map((p) => [p.id, p.position]));
  const rotationChanged = JSON.stringify(previous[1]) !== JSON.stringify(input.rotation);
  const lineup = repairPreferences(lineupChanged ? input.lineup : saved!.lineup, input);
  return {
    version: 1,
    baseline,
    managerId: input.managerId,
    managerRevision: input.managerRevision,
    ...(saved?.workingRevision === undefined ? {} : { workingRevision: saved.workingRevision }),
    completedGames: saved?.completedGames ?? 0,
    lineup,
    rotation: rotationChanged ? input.rotation : saved!.rotation,
    nextDue: rotationChanged ? input.rotation : saved!.nextDue,
    changedAt: lineupChanged ? {} : saved!.changedAt,
    temporaryAt: lineupChanged ? {} : saved?.temporaryAt,
    pitchingEvidence: saved?.pitchingEvidence,
    rotationChangedAt: rotationChanged ? undefined : saved?.rotationChangedAt,
    deferredStarts: rotationChanged ? {} : saved?.deferredStarts,
  };
}
function repairPreferences(
  preferences: readonly PreferredPlayer[],
  input: Baseline,
): readonly PreferredPlayer[] {
  const pool = new Map(input.pool.map((p) => [p.id, p]));
  const valid = (entry: PreferredPlayer) => {
    const player = pool.get(entry.id);
    return player !== undefined && canCover(player, entry.position);
  };
  const protectedIds = new Set(preferences.filter(valid).map((p) => p.id));
  const used = new Set<string>();
  const repaired = preferences.map((entry) => {
    if (valid(entry) && !used.has(entry.id)) {
      used.add(entry.id);
      return entry;
    }
    const replacement = input.lineup.find(
      (p) =>
        p.position === entry.position && !used.has(p.id) && !protectedIds.has(p.id) && valid(p),
    );
    if (!replacement) return undefined;
    used.add(replacement.id);
    return replacement;
  });
  return repaired.every((entry): entry is PreferredPlayer => entry !== undefined)
    ? repaired
    : input.lineup;
}
