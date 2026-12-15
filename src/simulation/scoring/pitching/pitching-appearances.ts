import type { ExhibitionFixture } from '#models/exhibition';
import type {
  BattingSide,
  Count,
  GamePosition,
  IncidentDetail,
  PitchingAppearance,
  PlateAppearanceEvent,
  PitchOutcome,
  RunnerPlayEvent,
} from '#models/game-result';
import { createEarnedRunTracker } from './earned-runs.ts';
import { inheritedWalkOwner } from './inherited-count.ts';
import {
  emptyPitching,
  emptyPitchingDetails,
  recordPitchCredits,
  recordPitchingCredits,
} from './pitching-credits.ts';
import {
  pitcherResponsibilityAfterPlay,
  replaceResponsibleRunner,
  retireResponsibleRunner,
  type RunnerResponsibility,
} from './pitcher-responsibility.ts';
import type {
  plateAppearanceCredits,
  PlateAppearanceScoringContext,
  ScoringResolution,
} from '#simulation/scoring/plate-appearance-credits';

type Bases = GamePosition['bases'];
type Credits = ReturnType<typeof plateAppearanceCredits>;
export type PitcherEntryContext = Pick<GamePosition, 'inning' | 'outs' | 'bases'> & {
  readonly count?: Count;
};

function pitchingAppearance(playerId: string, started: boolean) {
  return {
    ...emptyPitching(),
    playerId,
    started,
    details: { ...emptyPitchingDetails(), earnedRuns: 0, hitBatters: 0 } as ReturnType<
      typeof emptyPitchingDetails
    > & {
      earnedRuns: number;
      hitBatters: number;
      wildPitches?: number;
      balks?: number;
      pickoffs?: number;
    },
  };
}

type Appearance = ReturnType<typeof pitchingAppearance>;

interface PitcherShadow {
  readonly tracker: ReturnType<typeof createEarnedRunTracker>;
  responsibility: RunnerResponsibility;
}

interface DefensiveHalf {
  readonly inning: number;
  readonly shadows: Map<string, PitcherShadow>;
  responsibility: RunnerResponsibility;
  automaticRunner?: string;
}

function clubPitching(starterId: string) {
  return {
    active: starterId,
    appearances: new Map([[starterId, pitchingAppearance(starterId, true)]]),
    half: undefined as DefensiveHalf | undefined,
    inheritedWalk: undefined as string | undefined,
  };
}

export function createPitchingAppearances({ away, home, rules }: ExhibitionFixture) {
  const clubs = {
    away: clubPitching(away.startingPitcher.id),
    home: clubPitching(home.startingPitcher.id),
  };

  function enterPitcher(side: BattingSide, id: string, context?: PitcherEntryContext) {
    const club = clubs[side];
    if (club.active === id) return;
    if (club.appearances.has(id)) throw new Error(`Pitcher ${id} cannot re-enter the game.`);
    if (context?.count) halfAt(opposite(side), context.inning, context.bases);
    club.inheritedWalk = inheritedWalkOwner(club.inheritedWalk, club.active, context?.count);
    club.active = id;
    club.appearances.set(id, pitchingAppearance(id, false));
    if (context && club.half?.inning === context.inning) {
      club.half.shadows.set(id, startShadow(opposite(side), context, club.half));
    }
  }

  function halfAt(batting: BattingSide, inning: number, bases: Bases): DefensiveHalf {
    const club = clubs[opposite(batting)];
    if (club.half?.inning !== inning) {
      club.inheritedWalk = undefined;
      const automaticRunner =
        rules.automaticRunner && inning > rules.regulationInnings
          ? (bases[1] ?? undefined)
          : undefined;
      const responsibility = automaticRunner
        ? new Map([[automaticRunner, club.active]])
        : new Map<string, string>();
      club.half = {
        inning,
        automaticRunner,
        responsibility,
        shadows: new Map([
          [
            club.active,
            {
              tracker: createEarnedRunTracker(),
              responsibility: new Map(),
            },
          ],
        ]),
      };
    }
    return club.half;
  }

  function activeAppearance(side: BattingSide, pitcherId?: string) {
    const { active, appearances } = clubs[side];
    if (pitcherId !== undefined && pitcherId !== active)
      throw new Error(`Unexpected pitcher ${pitcherId}, active pitcher is ${active}.`);
    return appearances.get(active)!;
  }

  function recordPitch(side: BattingSide, outcome: PitchOutcome, pitcherId?: string) {
    const appearance = activeAppearance(side, pitcherId);
    recordPitchCredits(appearance, appearance.details, outcome);
  }

  function record(
    play: PlateAppearanceEvent,
    context: PlateAppearanceScoringContext,
    credits: Credits,
    pitcherId?: string,
  ) {
    const fielding = opposite(play.batting);
    const club = clubs[fielding];
    const active = activeAppearance(fielding, pitcherId);
    const half = halfAt(play.batting, play.inning, context.basesBefore);
    const credited =
      play.outcome === 'walk' && club.inheritedWalk
        ? club.appearances.get(club.inheritedWalk)!
        : active;
    club.inheritedWalk = undefined;
    recordPitchingCredits(credited, credited.details, play, credits);
    credited.details.hitBatters += credits.hitByPitch;

    const { onBase, scored } = pitcherResponsibilityAfterPlay(half.responsibility, {
      pitcherId: credited.playerId,
      batterId: play.batterId,
      outcome: play.outcome,
      actions: play.actions,
      basesBefore: context.basesBefore,
      basesAfter: context.basesAfter,
      scoredPlayerIds: play.scoredPlayerIds,
    });
    half.responsibility = onBase;
    half.automaticRunner = remainingAutomaticRunner(half.automaticRunner, onBase);
    for (const id of scored.values()) club.appearances.get(id)!.runs++;
    for (const [id, shadow] of half.shadows) {
      club.appearances.get(id)!.details.earnedRuns += creditEarnedRuns(
        shadow,
        id,
        credited,
        play,
        context,
        scored,
      );
    }
  }

  function recordRunner(play: RunnerPlayEvent, pitcherId?: string) {
    const fielding = opposite(play.batting);
    const bases: Bases =
      play.from === 1 ? [play.runnerId, null, null] : [null, play.runnerId, null];
    const half = halfAt(play.batting, play.inning, bases);
    const active = activeAppearance(fielding, pitcherId);
    if (play.outcome === 'caughtStealing') {
      active.outs++;
      half.responsibility = retireResponsibleRunner(half.responsibility, play.runnerId);
      half.automaticRunner = remainingAutomaticRunner(half.automaticRunner, half.responsibility);
    }
    for (const shadow of half.shadows.values()) {
      if (shadow.tracker.recordRunner(play) && play.outcome === 'caughtStealing') {
        shadow.responsibility = retireResponsibleRunner(shadow.responsibility, play.runnerId);
      }
    }
  }

  function recordAutomaticOut(
    batting: BattingSide,
    inning: number,
    bases: Bases,
    pitcherId?: string,
  ) {
    const fielding = opposite(batting);
    activeAppearance(fielding, pitcherId).outs++;
    const half = halfAt(batting, inning, bases);
    for (const shadow of half.shadows.values())
      shadow.tracker.recordAutomaticOut({ batting, inning });
  }

  function recordIncident(
    incident: IncidentDetail,
    basesBefore: Bases,
    basesAfter: Bases,
    scoredPlayerIds: readonly string[],
  ) {
    const club = clubs[opposite(incident.batting)];
    const active = activeAppearance(opposite(incident.batting), incident.pitcherId);
    const half = halfAt(incident.batting, incident.inning, basesBefore);
    const scored = new Map(
      scoredPlayerIds.map((runner) => [runner, half.responsibility.get(runner)]),
    );
    for (const owner of scored.values()) {
      if (!owner) throw new Error('Missing pitching responsibility for incident runner.');
      club.appearances.get(owner)!.runs++;
    }
    const runnerOuts = incident.actions.filter(
      (action) => action.type === 'out' && action.from !== 0,
    );
    active.outs += runnerOuts.length;
    if (incident.charge === 'wildPitch')
      active.details.wildPitches = (active.details.wildPitches ?? 0) + 1;
    if (incident.charge === 'balk') active.details.balks = (active.details.balks ?? 0) + 1;
    if (incident.kind === 'pickoff' && runnerOuts.length)
      active.details.pickoffs = (active.details.pickoffs ?? 0) + runnerOuts.length;
    half.responsibility = retainRunners(half.responsibility, basesAfter);
    half.automaticRunner = remainingAutomaticRunner(half.automaticRunner, half.responsibility);
    for (const [id, shadow] of half.shadows) {
      const actual = [...scored].flatMap(([runner, owner]) => (owner === id ? [runner] : []));
      club.appearances.get(id)!.details.earnedRuns += shadow.tracker.recordIncident(
        incident,
        actual,
        (_before, clean) => {
          const cleanScored = clean.scoredPlayerIds.filter(
            (runner) => shadow.responsibility.get(runner) === id,
          );
          shadow.responsibility = retainRunners(shadow.responsibility, clean.bases);
          return cleanScored;
        },
      );
    }
  }

  function replaceRunner(batting: BattingSide, outgoing: string, incoming: string) {
    const half = clubs[opposite(batting)].half;
    if (!half) return;
    half.responsibility = replaceResponsibleRunner(half.responsibility, outgoing, incoming);
    if (half.automaticRunner === outgoing) half.automaticRunner = incoming;
    for (const shadow of half.shadows.values()) {
      shadow.tracker.replaceRunner(batting, outgoing, incoming);
      shadow.responsibility = replaceResponsibleRunner(shadow.responsibility, outgoing, incoming);
    }
  }

  function removeRunner(batting: BattingSide, runnerId: string) {
    const half = clubs[opposite(batting)].half;
    if (!half) return;
    half.responsibility = retireResponsibleRunner(half.responsibility, runnerId);
    if (half.automaticRunner === runnerId) half.automaticRunner = undefined;
    for (const shadow of half.shadows.values()) {
      shadow.tracker.removeRunner(runnerId);
      shadow.responsibility = retireResponsibleRunner(shadow.responsibility, runnerId);
    }
  }

  function snapshot(side: BattingSide): PitchingAppearance[] {
    return [...clubs[side].appearances.values()].map(({ details, ...appearance }) => ({
      ...appearance,
      details: { ...details },
    }));
  }

  return {
    enterPitcher,
    recordPitch,
    record,
    recordRunner,
    recordAutomaticOut,
    recordIncident,
    replaceRunner,
    removeRunner,
    snapshot,
  };
}

function retainRunners(previous: RunnerResponsibility, bases: Bases): RunnerResponsibility {
  return new Map([...previous].filter(([runner]) => bases.includes(runner)));
}

function opposite(side: BattingSide): BattingSide {
  return side === 'away' ? 'home' : 'away';
}

function startShadow(
  batting: BattingSide,
  context: PitcherEntryContext,
  half: DefensiveHalf,
): PitcherShadow {
  const { automaticRunner, responsibility } = half;
  const [first, second, third] = context.bases;
  const clean = (id: string | null) => (id === automaticRunner ? null : id);
  const tracker = createEarnedRunTracker();
  tracker.beginHalf(
    { batting, inning: context.inning },
    [clean(first), clean(second), clean(third)],
    context.outs,
  );
  return {
    tracker,
    responsibility: automaticRunner
      ? retireResponsibleRunner(responsibility, automaticRunner)
      : responsibility,
  };
}

function remainingAutomaticRunner(
  runnerId: string | undefined,
  responsibility: RunnerResponsibility,
) {
  return runnerId && responsibility.has(runnerId) ? runnerId : undefined;
}

function creditEarnedRuns(
  shadow: PitcherShadow,
  id: string,
  active: Appearance,
  play: PlateAppearanceEvent,
  context: PlateAppearanceScoringContext,
  scored: ReadonlyMap<string, string>,
) {
  return shadow.tracker.record(play, context, runnersChargedTo(scored, id), (before, clean) => {
    const credit = reconstructCharges(shadow.responsibility, before, clean, active.playerId, play);
    shadow.responsibility = credit.onBase;
    return runnersChargedTo(credit.scored, id);
  });
}

function reconstructCharges(
  previous: RunnerResponsibility,
  before: Bases,
  clean: ScoringResolution,
  pitcherId: string,
  play: PlateAppearanceEvent,
) {
  return pitcherResponsibilityAfterPlay(previous, {
    pitcherId,
    batterId: play.batterId,
    outcome: clean.outcome ?? play.outcome,
    actions: clean.actions,
    basesBefore: before,
    basesAfter: clean.bases,
    scoredPlayerIds: clean.scoredPlayerIds,
  });
}

function runnersChargedTo(runs: ReadonlyMap<string, string>, pitcherId: string) {
  return [...runs].flatMap(([runner, owner]) => (owner === pitcherId ? [runner] : []));
}
