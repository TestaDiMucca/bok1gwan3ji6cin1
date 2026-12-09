/** Count defensive disengagements within the current plate appearance. */
export interface DisengagementState {
  readonly count: number;
}

export function beginDisengagementCount(): DisengagementState {
  return { count: 0 };
}

export function recordDisengagement(
  state: DisengagementState,
  input: {
    readonly runnersPresent: boolean;
    readonly outRecorded: boolean;
    readonly limit: number | null;
  },
): { readonly state: DisengagementState; readonly balk: boolean } {
  if (!input.runnersPresent) return { state, balk: false };
  if (
    !Number.isInteger(state.count) ||
    state.count < 0 ||
    (input.limit !== null && (!Number.isInteger(input.limit) || input.limit < 0))
  )
    throw new Error('Invalid disengagement count or limit.');
  const count = state.count + 1;
  const balk = input.limit !== null && count > input.limit && !input.outRecorded;
  return { state: { ...state, count }, balk };
}

/** A runner advancing resets the count even when the batter is unchanged. */
export function resetDisengagements(state: DisengagementState): DisengagementState {
  return { ...state, count: 0 };
}
