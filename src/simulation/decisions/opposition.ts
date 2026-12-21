import type {
  BattingSide,
  GameBoxScore,
  GamePitchEvent,
  PitchingAppearance,
} from '#models/game-result';
import type { OppositionEvidence, OppositionPlayerReport } from '#models/opposition-report';
import { boundedRating } from './pitch-contact/ratings.ts';
import type { ExhibitionTeam } from '#models/exhibition';
import type { CoachRole } from '#models/league/coach';
import type { OppositionReport } from '#models/opposition-report';
import type { PitchingTuning } from '#simulation/models/tuning';

export type ObservedOpposition = Record<string, OppositionEvidence>;

export function observeOpposition(
  observed: ObservedOpposition,
  event: GamePitchEvent,
  bases?: readonly (string | null)[],
) {
  if (!event.batterId) return;
  if (event.pitch.intentional) return;
  observeRunnerOpportunity(observed, event, bases);
  const previous = observed[event.batterId] ?? {
    pitches: 0,
    shows: 0,
    attempts: 0,
    contacts: 0,
    left: 0,
    right: 0,
  };
  const x = event.play?.contact?.x;
  const contact = x !== undefined && x !== 0 && !event.pitch.buntAttempt;
  observed[event.batterId] = {
    ...previous,
    pitches: previous.pitches + 1,
    shows: previous.shows + Number(Boolean(event.pitch.buntShown)),
    attempts: previous.attempts + Number(Boolean(event.pitch.buntAttempt)),
    contacts: previous.contacts + Number(contact),
    left: previous.left + Number(contact && x! < 0),
    right: previous.right + Number(contact && x! > 0),
  };
}

/** Sync after scoring, including walks charged to a departed pitcher. */
export function syncOppositionPitching(
  evidence: Record<BattingSide, ObservedOpposition> | undefined,
  batting: BattingSide,
  box: GameBoxScore,
) {
  if (!evidence) return;
  const fielding = batting === 'away' ? 'home' : 'away';
  observePitchingScore(evidence[batting], box[fielding].pitchingAppearances);
}

/** Use the scorer's current lines so mixed incidents and automatic outs count once. */
export function observePitchingScore(
  observed: ObservedOpposition,
  appearances:
    readonly Pick<PitchingAppearance, 'playerId' | 'outs' | 'hits' | 'walks'>[] | undefined,
) {
  for (const line of appearances ?? []) {
    const opportunities = line.outs + line.hits + line.walks;
    const previous = observed[line.playerId];
    if (
      !opportunities ||
      (previous?.pitcherOpportunities === opportunities && previous.pitcherOuts === line.outs)
    )
      continue;
    observed[line.playerId] = {
      ...(previous ?? { pitches: 0, shows: 0, attempts: 0, contacts: 0, left: 0, right: 0 }),
      pitcherOpportunities: opportunities,
      pitcherOuts: line.outs,
    };
  }
}

function observeRunnerOpportunity(
  observed: ObservedOpposition,
  event: GamePitchEvent,
  bases?: readonly (string | null)[],
) {
  if (
    !bases ||
    !['ball', 'calledStrike', 'swingingStrike', 'foulTip'].includes(event.pitch.outcome)
  )
    return;
  const [first, second, third] = bases;
  const runner =
    second && !third ? second : first && !second ? first : !first && !second ? third : null;
  if (!runner) return;
  const previous = observed[runner] ?? {
    pitches: 0,
    shows: 0,
    attempts: 0,
    contacts: 0,
    left: 0,
    right: 0,
  };
  const attempted = runnerAttempted(event, runner);
  observed[runner] = {
    ...previous,
    runChances: (previous.runChances ?? 0) + 1,
    runAttempts: (previous.runAttempts ?? 0) + Number(Boolean(attempted)),
  };
}

function runnerAttempted(event: GamePitchEvent, runner: string) {
  return (
    event.runnerPlay?.runnerId === runner ||
    event.runnerPlays?.some((play) => play.runnerId === runner) ||
    (event.incident?.kind === 'stealHome' &&
      event.incident.actions.some((action) => action.runnerId === runner)) ||
    event.incident?.plateBlock?.runnerId === runner
  );
}

function estimateRate(
  prior: number,
  successes: number,
  count: number,
  recent: number,
  recentCount: number,
) {
  // Sparse evidence stays close to the league prior. Recent games add a modest weight.
  return (successes + prior * 12 + recent * 0.25) / (count + 12 + recentCount * 0.25);
}

function blendRate(
  pregame: number,
  successes: number,
  count: number,
  coach: number,
  manager: number,
) {
  const weight = Math.min(0.4, count / (count + 12 - 6 * boundedRating(coach)));
  const adjustment = count ? weight * (successes / count - pregame) : 0;
  return Math.max(0, Math.min(1, pregame + adjustment * (1 + 0.2 * boundedRating(manager))));
}

/** Blend the frozen estimate with visible events once, using the coach's adaptability. */
export function interpretOpposition(
  report: OppositionPlayerReport | undefined,
  observed: OppositionEvidence | undefined,
  rightHanded: boolean,
  coachAdaptability: number,
  managerAdaptability: number,
) {
  const empty: OppositionEvidence = {
    pitches: 0,
    shows: 0,
    attempts: 0,
    contacts: 0,
    left: 0,
    right: 0,
  };
  const season = report?.season ?? empty;
  const recent = report?.recent ?? empty;
  const current = observed ?? empty;
  const left = estimateRate(
    rightHanded ? 0.58 : 0.42,
    season.left,
    season.contacts,
    recent.left,
    recent.contacts,
  );
  const bunt = estimateRate(
    0.025,
    season.attempts,
    season.pitches,
    recent.attempts,
    recent.pitches,
  );
  const show = estimateRate(0.015, season.shows, season.pitches, recent.shows, recent.pitches);
  const run = estimateRate(
    0.008,
    season.runAttempts ?? 0,
    season.runChances ?? 0,
    recent.runAttempts ?? 0,
    recent.runChances ?? 0,
  );
  return {
    show: blendRate(show, current.shows, current.pitches, coachAdaptability, managerAdaptability),
    left: blendRate(left, current.left, current.contacts, coachAdaptability, managerAdaptability),
    bunt: blendRate(
      bunt,
      current.attempts,
      current.pitches,
      coachAdaptability,
      managerAdaptability,
    ),
    run: blendRate(
      run,
      current.runAttempts ?? 0,
      current.runChances ?? 0,
      coachAdaptability,
      managerAdaptability,
    ),
  };
}

/** Exclude an acting manager from a second coaching contribution. */
export function oppositionCoach(team: ExhibitionTeam, role: CoachRole) {
  const coach = team.coaching?.[role];
  if (!coach || coach.id === team.actingCoachId || coach.id === team.manager?.id)
    return { strength: 0, adaptability: 0 };
  return role === 'bench' && team.coaching?.bench
    ? {
        strength: boundedRating(team.coaching.bench.strategy.traits.tactics),
        adaptability: boundedRating(team.coaching.bench.strategy.traits.adaptability),
      }
    : {
        strength: boundedRating('strength' in coach ? coach.strength : 0),
        adaptability: boundedRating('adaptability' in coach ? coach.adaptability : 0),
      };
}

/** Shrink the observed pitcher result toward its league reference. */
export function battingMatchup(
  report: OppositionReport | undefined,
  pitcherId: string,
  team: ExhibitionTeam,
  observed?: OppositionEvidence,
) {
  const pitcher = report?.pitchers?.[pitcherId];
  const coach = oppositionCoach(team, 'batting');
  const sample = pitcher?.opportunities ?? 0;
  // Require a larger sample before the frozen pitcher result moves the plan.
  const pregame = pitcher ? ((pitcher.outRate - pitcher.reference) * sample) / (sample + 30) : 0;
  const current = observed?.pitcherOpportunities ?? 0;
  const adjustment =
    current && pitcher
      ? blendRate(
          pitcher.reference + pregame,
          observed?.pitcherOuts ?? 0,
          current,
          coach.adaptability,
          0,
        ) - pitcher.reference
      : pregame;
  return Math.max(-1, Math.min(1, adjustment * coach.strength * (1 + coach.adaptability * 0.5)));
}

/** Let the pitching coach prepare for observed bunts without changing player ratings. */
export function pitchingMatchup(
  report: OppositionPlayerReport | undefined,
  observed: OppositionEvidence | undefined,
  right: boolean,
  team: ExhibitionTeam,
) {
  const coach = oppositionCoach(team, 'pitching');
  const manager = (team.managerStrategy?.traits ?? team.manager?.traits)?.adaptability ?? 0;
  const { bunt } = interpretOpposition(report, observed, right, coach.adaptability, manager);
  return coach.strength * Math.max(-0.02, Math.min(0.02, (bunt - 0.025) * 0.2));
}

export function runnerTendency(
  report: OppositionPlayerReport | undefined,
  observed: OppositionEvidence | undefined,
  team: ExhibitionTeam,
) {
  const coach = oppositionCoach(team, 'bench');
  const manager = (team.managerStrategy?.traits ?? team.manager?.traits)?.adaptability ?? 0;
  return interpretOpposition(report, observed, true, coach.adaptability, manager).run;
}

export function oppositionPitching(
  tuning: PitchingTuning,
  report: OppositionPlayerReport | undefined,
  observed: OppositionEvidence | undefined,
  right: boolean,
  team: ExhibitionTeam,
): PitchingTuning {
  const adjustment = pitchingMatchup(report, observed, right, team);
  return adjustment
    ? { ...tuning, zoneRate: Math.max(0, Math.min(1, tuning.zoneRate + adjustment)) }
    : tuning;
}
