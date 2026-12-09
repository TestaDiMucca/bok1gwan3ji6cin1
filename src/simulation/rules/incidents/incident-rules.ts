/** Pure rules for a deliberately limited set of runner incidents. */
export type IncidentBases = readonly [string | null, string | null, string | null];
export type IncidentBase = 1 | 2 | 3 | 4;
export type IncidentAction =
  | {
      readonly type: 'advance';
      readonly runnerId: string;
      readonly from: 1 | 2 | 3;
      readonly to: IncidentBase;
    }
  | {
      readonly type: 'out';
      readonly runnerId: string;
      readonly from: 0 | 1 | 2 | 3;
      readonly at: 1 | 2 | 3;
    };

export interface IncidentState {
  readonly bases: IncidentBases;
  readonly outs: 0 | 1 | 2;
}

export interface IncidentResult {
  readonly bases: IncidentBases;
  readonly outsRecorded: number;
  readonly scoredPlayerIds: readonly string[];
  readonly actions: readonly IncidentAction[];
  readonly endsHalf: boolean;
}

/** A no-throw pickoff attempt leaves the runner and count unchanged. */
export function resolvePickoff(
  state: IncidentState,
  base: 1 | 2 | 3,
  out: boolean,
): IncidentResult {
  const runner = state.bases[base - 1];
  if (!runner) throw new Error('Pickoff target must be occupied.');
  const bases: [string | null, string | null, string | null] = [...state.bases];
  if (out) bases[base - 1] = null;
  return {
    bases,
    outsRecorded: Number(out),
    scoredPlayerIds: [],
    actions: out ? [{ type: 'out', runnerId: runner, from: base, at: base }] : [],
    endsHalf: out && state.outs === 2,
  };
}

/** Dead-ball balk: each runner receives exactly one base. */
export function resolveBalk(state: IncidentState): IncidentResult {
  if (!state.bases.some(Boolean)) throw new Error('A balk requires a runner.');
  return advanceRunners(
    state,
    state.bases.flatMap((runner, index) => (runner ? [(index + 1) as 1 | 2 | 3] : [])),
  );
}

/** Specified occupied bases advance one base. Actions are ordered lead runner first. */
export function advanceRunners(state: IncidentState, from: readonly (1 | 2 | 3)[]): IncidentResult {
  const bases: [string | null, string | null, string | null] = [...state.bases];
  const unique = new Set(from);
  if (unique.size !== from.length || from.some((base) => !bases[base - 1]))
    throw new Error('Advances must refer to distinct occupied bases.');
  const actions: IncidentAction[] = [];
  const scoredPlayerIds: string[] = [];
  for (const base of [...from].sort((a, b) => b - a)) {
    const runnerId = bases[base - 1]!;
    const to = (base + 1) as IncidentBase;
    if (to < 4 && bases[to - 1]) throw new Error('A runner cannot advance into an occupied base.');
    bases[base - 1] = null;
    if (to === 4) scoredPlayerIds.push(runnerId);
    else bases[to - 1] = runnerId;
    actions.push({ type: 'advance', runnerId, from: base, to });
  }
  return { bases, outsRecorded: 0, scoredPlayerIds, actions, endsHalf: false };
}

/** No WP/PB is charged when nobody advances; the caller resolves the pitch and any walk separately. */
export function resolveLoosePitch(
  state: IncidentState,
  kind: 'wildPitch' | 'passedBall',
  from: readonly (1 | 2 | 3)[],
) {
  const movement = advanceRunners(state, from);
  return {
    ...movement,
    charge: from.length ? kind : undefined,
    cleanInningAdvances: kind === 'wildPitch' ? movement.actions : [],
  };
}

/** The third strike is always a strikeout; reach requires first empty or two outs. */
export function uncaughtThirdStrikeEligibility(state: IncidentState) {
  return { strikeout: true as const, mayAttemptFirst: !state.bases[0] || state.outs === 2 };
}

/** A failed pickoff throw may let any specified runners advance, without a pitch. */
export function resolvePickoffThrowError(state: IncidentState, from: readonly (1 | 2 | 3)[]) {
  const movement = advanceRunners(state, from);
  return { ...movement, throwingError: from.length > 0 };
}

/** A balk is disregarded only if the batter and all original runners advance at least one base. */
export function resolveDelayedBalk(
  state: IncidentState,
  played: IncidentResult,
  batterReachedFirst: boolean,
): IncidentResult & { readonly balkEnforced: boolean } {
  const allAdvanced = state.bases.every(
    (runner, index) =>
      !runner ||
      played.actions.some(
        (action) =>
          action.type === 'advance' && action.runnerId === runner && action.to > index + 1,
      ),
  );
  return batterReachedFirst && allAdvanced
    ? { ...played, balkEnforced: false }
    : { ...resolveBalk(state), balkEnforced: true };
}

/** Resolve runner movement first; a successful eligible batter then occupies first. */
export function resolveUncaughtThirdStrike(
  state: IncidentState,
  batterId: string,
  batterSafe: boolean,
  runnerAdvances: readonly (1 | 2 | 3)[],
) {
  if (!batterId || state.bases.includes(batterId))
    throw new Error('Batter must be distinct from runners.');
  const eligible = uncaughtThirdStrikeEligibility(state).mayAttemptFirst;
  const movement = advanceRunners(state, runnerAdvances);
  const safe = eligible && batterSafe;
  if (safe && movement.bases[0]) throw new Error('First base must be open for the batter.');
  const endsHalf = !safe && state.outs === 2;
  const bases: [string | null, string | null, string | null] = [
    ...(endsHalf ? state.bases : movement.bases),
  ];
  if (safe) bases[0] = batterId;
  const moves = endsHalf ? [] : movement.actions;
  const actions: IncidentAction[] = safe
    ? [...moves]
    : [{ type: 'out', runnerId: batterId, from: 0, at: 1 }, ...moves];
  return {
    ...movement,
    bases,
    actions,
    outcome: 'strikeout' as const,
    scoredPlayerIds: endsHalf ? [] : movement.scoredPlayerIds,
    outsRecorded: Number(!safe),
    endsHalf,
    strikeout: true as const,
    batterReached: safe,
  };
}
