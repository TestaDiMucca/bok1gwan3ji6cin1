import type { FieldingPosition } from '#models/exhibition';
import type { IncidentDetail, DefensiveTouch } from '#models/game-result';
import type { GameState } from '#simulation/rules/game-flow';

type Bases = [string | null, string | null, string | null];
type Action = IncidentDetail['actions'][number];

export interface LooseRaceTuning {
  readonly attempt: number;
  readonly extraBase: number;
  readonly thrownOut: number;
}

/** Resolve lead-first runner races. The caller handles the pitch and any batter award. */
export function resolveLooseRaces(
  state: Pick<GameState, 'bases' | 'outs'>,
  tuning: LooseRaceTuning,
  draw: (base: 1 | 2 | 3, decision: 'attempt' | 'extra' | 'out') => number,
  forced: readonly (1 | 2 | 3)[] = [],
  recovery?: FieldingPosition,
  lead?: { readonly from: 1 | 2 | 3; readonly ms: number },
) {
  const bases: Bases = [...state.bases];
  const actions: Action[] = [];
  const defense: DefensiveTouch[] = [];
  let outs = state.outs;
  for (let index = 2; index >= 0 && outs < 3; index--) {
    const runner = bases[index];
    if (!runner || (index < 2 && bases[index + 1])) continue;
    const from = (index + 1) as 1 | 2 | 3;
    if (!forced.includes(from) && draw(from, 'attempt') >= tuning.attempt) continue;
    let destination = index + 1;
    if (destination < 3 && !bases[destination + 1] && draw(from, 'extra') < tuning.extraBase)
      destination++;
    const to = (destination + 1) as 2 | 3 | 4;
    bases[index] = null;
    // A runner already moving gives the defense less time to make the play.
    const outChance =
      tuning.thrownOut * (lead?.from === from ? Math.max(0, 1 - lead.ms / 1000) : 1);
    if (draw(from, 'out') < outChance) {
      recordRaceOut(actions, defense, runner, from, to, recovery);
      outs++;
    } else {
      actions.push({ type: 'advance', runnerId: runner, from, to });
      if (destination < 3) bases[destination] = runner;
    }
  }
  return { bases, actions, defense };
}

function recordRaceOut(
  actions: Action[],
  defense: DefensiveTouch[],
  runner: string,
  from: 1 | 2 | 3,
  to: 2 | 3 | 4,
  recovery?: FieldingPosition,
) {
  const intermediate = to - from > 1 ? ((from + 1) as 2 | 3) : undefined;
  if (intermediate) actions.push({ type: 'advance', runnerId: runner, from, to: intermediate });
  actions.push({ type: 'out', runnerId: runner, from: intermediate ?? from, at: to });
  defense.push(
    { fielder: recovery ?? (to === 4 ? 'P' : 'C'), at: { kind: 'position' } },
    {
      fielder: to === 2 ? 'SS' : to === 3 ? '3B' : 'C',
      at: { kind: 'base', base: to },
      retires: runner,
    },
  );
}

/** Score a loose delivery only when the recorded play meets the advancement rule. */
export function loosePitchCharge(
  kind: 'wildPitch' | 'passedBall',
  actions: readonly Action[],
  batterRetiredOnThirdStrike: boolean,
): 'wildPitch' | 'passedBall' | undefined {
  if (batterRetiredOnThirdStrike) return undefined;
  for (const action of actions) {
    if (action.type === 'out') return undefined;
    if (action.type === 'advance') return kind;
  }
  return undefined;
}
