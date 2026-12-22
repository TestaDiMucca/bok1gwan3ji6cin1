import { pickoffAttemptRate } from './pickoff-judgment.ts';
import { quirkStrength } from '#simulation/differentiation/quirks';
import { resolveLooseRaces } from './loose-races.ts';
import type { ExhibitionTeam } from '#models/exhibition';
import type { IncidentDetail, DefensiveTouch } from '#models/game-result';
import type { IncidentTuning } from '#simulation/models/v3-tuning';
import type { GameState } from '#simulation/rules/game-flow';
import {
  recordDisengagement,
  type DisengagementState,
} from '#simulation/rules/incidents/disengagement';
import {
  resolveBalk,
  resolvePickoff,
  type IncidentState,
} from '#simulation/rules/incidents/incident-rules';
import { fielderAt, gamePlayers } from '#simulation/rules/assignments';

export interface PrePitchDecision {
  readonly detail?: IncidentDetail;
  readonly disengagement: DisengagementState;
}

/** Uses independent keyed draws supplied by the game, and never consumes a pitch. */
export function decidePrePitchIncident(
  state: GameState,
  defense: ExhibitionTeam,
  disengagement: DisengagementState,
  limit: number | null,
  tuning: IncidentTuning,
  draw: (key: string) => number,
  quirksEnabled = false,
  offense?: ExhibitionTeam,
): PrePitchDecision {
  const occupied = state.bases.flatMap((runner, index) =>
    runner ? [(index + 1) as 1 | 2 | 3] : [],
  );
  if (!occupied.length) return { disengagement };
  const field = {
    inning: state.inning,
    batting: state.batting,
    pitcherId: defense.startingPitcher.id,
    catcherId: fielderAt(defense, 'C')?.id,
  };
  const context: IncidentState = { bases: state.bases, outs: state.outs as 0 | 1 | 2 };
  if (draw('balk') < tuning.balk) {
    const balk = resolveBalk(context);
    return {
      disengagement: { count: 0 },
      detail: { ...field, kind: 'balk', charge: 'balk', actions: balk.actions, defense: [] },
    };
  }
  const attempt = pickoffAttemptRate(
    state,
    defense,
    offense,
    tuning.pickoffAttempt,
    tuning.pickoffJudgment,
  );
  if (draw('pickoff-attempt') >= attempt) return { disengagement };
  const from = occupied[Math.floor(draw('pickoff-target') * occupied.length)];
  const ordinaryOut = draw('pickoff-out') < tuning.pickoffOut;
  const runner =
    quirksEnabled && offense && tuning.lapsingReturnChance
      ? gamePlayers(offense).find(({ id }) => id === state.bases[from - 1])
      : undefined;
  const lapse = runner ? quirkStrength(runner, 'lapsing') : 0;
  const out =
    ordinaryOut ||
    Boolean(lapse && draw('lapsing-return') < (tuning.lapsingReturnChance ?? 0) * lapse);
  const counted = recordDisengagement(disengagement, {
    runnersPresent: true,
    outRecorded: out,
    limit,
  });
  const airMailer = quirksEnabled ? quirkStrength(defense.startingPitcher, 'airMailer') : 0;
  const errorChance = Math.min(
    tuning.maxProbability,
    tuning.pickoffThrowError * (1 + airMailer * tuning.wildPitchAirMailer),
  );
  const error = !out && draw('pickoff-error') < errorChance;
  if (counted.balk) return pickoffBalk(context, field, from, error, tuning, draw);
  return finishPickoff(context, field, from, out, error, counted.state, tuning, draw);
}

function finishPickoff(
  context: IncidentState,
  field: Pick<IncidentDetail, 'inning' | 'batting' | 'pitcherId' | 'catcherId'>,
  from: 1 | 2 | 3,
  out: boolean,
  error: boolean,
  counted: DisengagementState,
  tuning: IncidentTuning,
  draw: (key: string) => number,
): PrePitchDecision {
  const throwing = error ? pickoffThrowRace(context, from, tuning, draw) : undefined;
  const creditedError = Boolean(throwing?.actions.some(({ type }) => type === 'advance'));
  const play = throwing ?? resolvePickoff(context, from, out);
  const position = from === 1 ? '1B' : from === 2 ? 'SS' : '3B';
  const touches: DefensiveTouch[] = [
    { fielder: 'P', at: { kind: 'position' } },
    {
      fielder: position,
      at: { kind: 'base', base: from },
      ...(out && { retires: context.bases[from - 1]! }),
    },
  ];
  return {
    disengagement: creditedError ? { count: 0 } : counted,
    detail: {
      ...field,
      kind: creditedError ? 'pickoffError' : 'pickoff',
      ...(creditedError && { charge: 'throwingError' as const }),
      actions: play.actions,
      defense: error ? [touches[0], ...(throwing?.defense ?? [])] : touches,
    },
  };
}

function pickoffThrowRace(
  context: IncidentState,
  from: 1 | 2 | 3,
  tuning: IncidentTuning,
  draw: (key: string) => number,
) {
  return resolveLooseRaces(
    context,
    {
      attempt: tuning.looseAdvance ?? 0.75,
      extraBase: tuning.looseExtraBase ?? 0,
      thrownOut: tuning.looseThrownOut ?? 0,
    },
    (base, decision) => draw(`pickoff-throw/${base}/${decision}`),
    [],
    from === 1 ? '1B' : from === 2 ? 'SS' : '3B',
  );
}

function pickoffBalk(
  state: IncidentState,
  field: Pick<IncidentDetail, 'inning' | 'batting' | 'pitcherId' | 'catcherId'>,
  from: 1 | 2 | 3,
  error: boolean,
  tuning: IncidentTuning,
  draw: (key: string) => number,
): PrePitchDecision {
  const balk = resolveBalk(state);
  if (!error)
    return {
      disengagement: { count: 0 },
      detail: {
        ...field,
        kind: 'balk',
        charge: 'balk',
        actions: balk.actions,
        defense: [
          { fielder: 'P', at: { kind: 'position' } },
          {
            fielder: from === 1 ? '1B' : from === 2 ? 'SS' : '3B',
            at: { kind: 'base', base: from },
          },
        ],
      },
    };
  const race = resolveLooseRaces(
    { bases: balk.bases, outs: state.outs },
    {
      attempt: tuning.looseAdvance ?? 0.75,
      extraBase: tuning.looseExtraBase ?? 0,
      thrownOut: tuning.looseThrownOut ?? 0,
    },
    (base, decision) => draw(`balk-throw/${base}/${decision}`),
    [],
    from === 1 ? '1B' : from === 2 ? 'SS' : '3B',
  );
  const firstAdvance = race.actions.findIndex(({ type }) => type === 'advance');
  const throwingError = firstAdvance >= 0;
  return {
    disengagement: { count: 0 },
    detail: {
      ...field,
      kind: 'balk',
      charge: 'balk',
      throwingError,
      errorAfterActions: balk.actions.length + (throwingError ? firstAdvance : race.actions.length),
      actions: [...balk.actions, ...race.actions],
      defense: [{ fielder: 'P', at: { kind: 'position' } }, ...race.defense],
    },
  };
}
