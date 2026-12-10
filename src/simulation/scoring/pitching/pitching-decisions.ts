import type { ExhibitionFixture } from '#models/exhibition';
import type {
  BattingSide,
  GameEvent,
  GamePosition,
  GameResult,
  PitchingAppearance,
  PitchingDecisions,
  PlateAppearanceEvent,
} from '#models/game-result';
import { opposite } from '#simulation/rules/substitutions/active-clubs';
import {
  pitcherResponsibilityAfterPlay,
  replaceResponsibleRunner,
  retireResponsibleRunner,
  type RunnerResponsibility,
} from './pitcher-responsibility.ts';

type Bases = GamePosition['bases'];
const emptyBases: Bases = [null, null, null];

interface LeadChange {
  readonly winner: BattingSide;
  readonly winnerOfRecord: string;
  readonly loserOfRecord: string;
}

interface Outing {
  readonly id: string;
  readonly entryLead: number;
  readonly tyingRunOnDeckOrCloser: boolean;
  preservedLead: boolean;
  earnedWhilePitching: number;
}

function outing(id: string, entryLead: number, bases: Bases): Outing {
  const runners = bases.filter(Boolean).length;
  return {
    id,
    entryLead,
    tyingRunOnDeckOrCloser: entryLead > 0 && entryLead <= runners + 2,
    preservedLead: entryLead > 0,
    earnedWhilePitching: 0,
  };
}

function club(id: string) {
  const starter = outing(id, 0, emptyBases);
  return { active: starter, appearances: new Map([[id, starter]]), defensiveInning: 0 };
}

/** Observes recorded games without changing replayed snapshots or simulation draws. */
export function createPitchingDecisionScorer({ away, home, rules }: ExhibitionFixture) {
  const clubs = { away: club(away.startingPitcher.id), home: club(home.startingPitcher.id) };
  let lead: LeadChange | undefined;
  let responsibility: RunnerResponsibility = new Map();

  function enterPitcher(event: GameEvent, before: GamePosition) {
    const fielding = opposite(event.batting);
    const defense = clubs[fielding];
    if (event.pitcherId && event.pitcherId !== defense.active.id) {
      defense.active = outing(
        event.pitcherId,
        before.runs[fielding] - before.runs[event.batting],
        before.bases,
      );
      defense.appearances.set(event.pitcherId, defense.active);
    }
    if (defense.defensiveInning !== event.inning) {
      defense.defensiveInning = event.inning;
      const runner =
        rules.automaticRunner && event.inning > rules.regulationInnings ? before.bases[1] : null;
      responsibility = runner ? new Map([[runner, defense.active.id]]) : new Map();
    }
    return defense.active;
  }

  function replaceRunners(event: GameEvent, bases: Bases): Bases {
    if (!event.substitutions?.length) return bases;
    const adjusted: [string | null, string | null, string | null] = [...bases];
    for (const change of event.substitutions) {
      if (change.team !== event.batting || change.position !== 'PR') continue;
      const index = adjusted.indexOf(change.outgoingId);
      if (index < 0) continue;
      adjusted[index] = change.incomingId;
      responsibility = replaceResponsibleRunner(
        responsibility,
        change.outgoingId,
        change.incomingId,
      );
    }
    return adjusted;
  }

  function record(
    event: GameEvent,
    before: GamePosition,
    after: GamePosition,
    earnedRunsOnPlay = 0,
    responsibleWalkPitcher?: string,
  ) {
    const pitcher = enterPitcher(event, before);
    const bases = replaceRunners(event, before.bases);
    if (event.runnerPlay?.outcome === 'caughtStealing') {
      responsibility = retireResponsibleRunner(responsibility, event.runnerPlay.runnerId);
    }
    if (!event.play && !event.incident) return;
    pitcher.earnedWhilePitching += earnedRunsOnPlay;
    const allScored: string[] = [];
    const allOwners = new Map<string, string>();
    if (event.play)
      recordAppearance(
        event.play,
        event,
        before,
        after,
        event.play.outcome === 'walk' ? (responsibleWalkPitcher ?? pitcher.id) : pitcher.id,
        bases,
        allScored,
        allOwners,
      );
    recordIncident(event, allScored, allOwners);
    const marginBefore = margin(before, event.batting);
    const marginAfter = margin(after, event.batting);
    if (marginAfter >= 0) pitcher.preservedLead = false;
    if (marginAfter === 0) lead = undefined;
    if (marginBefore <= 0 && marginAfter > 0)
      lead = takingLead(event.batting, allScored, marginBefore, allOwners);
  }

  function recordIncident(event: GameEvent, scored: string[], owners: Map<string, string>) {
    if (!event.incident || (event.play && event.incident.kind === 'uncaughtThirdStrike')) return;
    for (const action of event.incident.actions) {
      if (action.type === 'out')
        responsibility = retireResponsibleRunner(responsibility, action.runnerId);
      else if (action.to === 4) {
        const owner = responsibility.get(action.runnerId);
        if (!owner)
          throw new Error(`Missing pitching responsibility for runner ${action.runnerId}.`);
        scored.push(action.runnerId);
        owners.set(action.runnerId, owner);
        responsibility = retireResponsibleRunner(responsibility, action.runnerId);
      }
    }
  }

  function recordAppearance(
    play: PlateAppearanceEvent,
    event: GameEvent,
    before: GamePosition,
    after: GamePosition,
    pitcherId: string,
    bases: Bases,
    allScored: string[],
    allOwners: Map<string, string>,
  ) {
    const nextBases =
      event.incident && event.incident.kind !== 'uncaughtThirdStrike'
        ? appearanceBases(bases, play)
        : play.batting === after.batting && play.inning === after.inning
          ? after.bases
          : emptyBases;
    const { onBase, scored } = pitcherResponsibilityAfterPlay(responsibility, {
      pitcherId,
      batterId: play.batterId,
      outcome: play.outcome,
      actions: play.actions,
      basesBefore: bases,
      basesAfter: nextBases,
      scoredPlayerIds: play.scoredPlayerIds,
    });
    responsibility = onBase;
    for (const runner of play.scoredPlayerIds) {
      allScored.push(runner);
      const owner = scored.get(runner);
      if (owner) allOwners.set(runner, owner);
    }
  }

  function takingLead(
    batting: BattingSide,
    runners: readonly string[],
    previousMargin: number,
    scored: RunnerResponsibility,
  ): LeadChange {
    const runner = runners[-previousMargin];
    const loserOfRecord = scored.get(runner);
    if (!loserOfRecord) throw new Error('The go-ahead runner must be charged to a pitcher.');
    return { winner: batting, winnerOfRecord: clubs[batting].active.id, loserOfRecord };
  }

  function decisions(result: GameResult): PitchingDecisions | undefined {
    if (
      !lead ||
      (result.forfeit && (!result.forfeit.countsStats || result.forfeit.losingSide === lead.winner))
    )
      return undefined;
    const { winner, winnerOfRecord, loserOfRecord } = lead;
    const winningClub = clubs[winner];
    const winningStaff = result[winner].pitchingAppearances ?? [];
    const winningPitcherId = creditWin(
      winningStaff,
      winningClub.appearances,
      winnerOfRecord,
      winningClub.defensiveInning,
    );
    const savePitcherId = result.forfeit
      ? undefined
      : creditSave(winningStaff.at(-1), winningClub.active, winningPitcherId);
    const holdPitcherIds = [
      ...holds(result.away.pitchingAppearances ?? [], clubs.away.appearances, winningPitcherId),
      ...holds(result.home.pitchingAppearances ?? [], clubs.home.appearances, winningPitcherId),
    ];
    return {
      winningPitcherId,
      losingPitcherId: loserOfRecord,
      ...(savePitcherId && { savePitcherId }),
      holdPitcherIds,
    };
  }

  return { record, decisions };
}

function appearanceBases(before: Bases, play: PlateAppearanceEvent): Bases {
  const bases: [string | null, string | null, string | null] = [...before];
  for (const move of play.runners) if (move.from > 0) bases[move.from - 1] = null;
  for (const move of play.runners)
    if (move.result === 'safe' && move.to < 4) bases[move.to - 1] = move.playerId;
  return bases;
}

function margin(position: GamePosition, batting: BattingSide) {
  return position.runs[batting] - position.runs[opposite(batting)];
}

function creditWin(
  staff: readonly PitchingAppearance[],
  outings: ReadonlyMap<string, Outing>,
  ofRecord: string,
  innings: number,
) {
  const index = staff.findIndex(({ playerId }) => playerId === ofRecord);
  const pitcher = staff[index];
  if (!pitcher) return ofRecord;
  const successors = staff.slice(index + 1);
  const starterMinimum = 3 * Math.min(5, Math.max(0, innings - 1));
  if (pitcher.started && pitcher.outs < starterMinimum)
    return mostEffectiveReliever(successors, outings)?.playerId ?? ofRecord;
  if (briefAndIneffective(pitcher, outings.get(ofRecord))) {
    const effective = successors.filter((relief) => {
      const appearance = outings.get(relief.playerId);
      return (
        relief.outs > 0 && appearance?.preservedLead && !briefAndIneffective(relief, appearance)
      );
    });
    return mostEffectiveReliever(effective, outings)?.playerId ?? ofRecord;
  }
  return ofRecord;
}

function briefAndIneffective(pitcher: PitchingAppearance, appearance?: Outing) {
  const earned = Math.max(pitcher.details.earnedRuns ?? 0, appearance?.earnedWhilePitching ?? 0);
  return !pitcher.started && pitcher.outs < 3 && earned >= 2;
}

function mostEffectiveReliever(
  staff: readonly PitchingAppearance[],
  outings: ReadonlyMap<string, Outing>,
) {
  const substantial = staff.filter(
    ({ playerId, outs }) =>
      outs >= 3 || (outs > 0 && outings.get(playerId)?.tyingRunOnDeckOrCloser),
  );
  const candidates = substantial.length > 0 ? substantial : staff.filter(({ outs }) => outs > 0);
  // A deterministic scorer values recorded outs, with penalties for damage and traffic. Sorting keeps the earlier reliever on a tie.
  const effectiveness = ({ outs, runs, hits, walks, details }: PitchingAppearance) =>
    2 * outs - 3 * runs - (details.earnedRuns ?? runs) - hits - walks - (details.hitBatters ?? 0);
  return (
    candidates.sort((first, second) => effectiveness(second) - effectiveness(first))[0] ?? staff[0]
  );
}

function creditSave(finisher: PitchingAppearance | undefined, outing: Outing, winner: string) {
  if (
    !finisher ||
    finisher.started ||
    finisher.playerId === winner ||
    finisher.outs < 1 ||
    !outing.preservedLead
  )
    return undefined;
  const eligible =
    outing.tyingRunOnDeckOrCloser ||
    (outing.entryLead <= 3 && finisher.outs >= 3) ||
    finisher.outs >= 9;
  return eligible ? finisher.playerId : undefined;
}

function holds(
  staff: readonly PitchingAppearance[],
  outings: ReadonlyMap<string, Outing>,
  winner: string,
) {
  return staff.slice(0, -1).flatMap(({ started, playerId, outs }) => {
    const outing = outings.get(playerId);
    const eligible =
      outing?.preservedLead && (outing.entryLead <= 3 || outing.tyingRunOnDeckOrCloser);
    return !started && playerId !== winner && outs > 0 && eligible ? [playerId] : [];
  });
}
