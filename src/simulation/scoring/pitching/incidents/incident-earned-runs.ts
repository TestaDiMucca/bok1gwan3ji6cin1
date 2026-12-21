import type { GamePosition, IncidentDetail } from '#models/game-result';

export interface CleanIncidentResult {
  readonly bases: GamePosition['bases'];
  readonly outsRecorded: number;
  readonly scoredPlayerIds: readonly string[];
}

function awardBalk(bases: [string | null, string | null, string | null], scored: string[]) {
  for (let index = 2; index >= 0; index--) {
    const runner = bases[index];
    if (!runner) continue;
    bases[index] = null;
    if (index === 2) scored.push(runner);
    else bases[index + 1] = runner;
  }
}

/** Reconstruct runner-only incidents; plate-appearance consequences are handled separately. */
export function reconstructIncident(
  basesBefore: GamePosition['bases'],
  outsBefore: number,
  incident: IncidentDetail,
): CleanIncidentResult {
  const bases: [string | null, string | null, string | null] = [...basesBefore];
  if (outsBefore >= 3) return { bases, outsRecorded: 0, scoredPlayerIds: [] };
  const scoredPlayerIds: string[] = [];
  let outsRecorded = 0;
  if (incident.kind === 'balk' && incident.charge === 'balk') {
    awardBalk(bases, scoredPlayerIds);
  } else {
    for (const action of incident.actions) {
      if (outsBefore + outsRecorded >= 3) break;
      const index = bases.indexOf(action.runnerId);
      if (index < 0) continue;
      if (incident.plateBlock?.runnerId === action.runnerId && action.from === index + 1) {
        bases[index] = null;
        outsRecorded++;
        continue;
      }
      if (action.type === 'out') {
        // A pickoff at a different reconstructed base cannot retire that runner.
        if (action.from !== index + 1) continue;
        bases[index] = null;
        outsRecorded++;
      } else if (incident.kind === 'stealHome' || incident.kind === 'obstruction') {
        if (action.from === index + 1 && action.to === 4) {
          bases[index] = null;
          scoredPlayerIds.push(action.runnerId);
        }
      } else if (
        incident.charge === 'wildPitch' ||
        (!incident.charge && (incident.kind === 'wildPitch' || incident.kind === 'passedBall'))
      ) {
        advanceWildPitch(bases, index, action, scoredPlayerIds);
      }
    }
  }
  return { bases, outsRecorded, scoredPlayerIds };
}

function advanceWildPitch(
  bases: [string | null, string | null, string | null],
  index: number,
  action: Extract<IncidentDetail['actions'][number], { type: 'advance' }>,
  scored: string[],
) {
  const distance = action.to - action.from;
  let target = index;
  for (let step = 0; step < distance && target < 3; step++) {
    if (target < 2 && bases[target + 1]) break;
    target++;
  }
  if (target === index) return;
  bases[index] = null;
  if (target === 3) scored.push(action.runnerId);
  else bases[target] = action.runnerId;
}
