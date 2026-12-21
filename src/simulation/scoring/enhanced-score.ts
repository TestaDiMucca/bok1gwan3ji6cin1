import type { ExhibitionFixture } from '#models/exhibition';
import type {
  BattingSide,
  GamePosition,
  IncidentDetail,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';
import { createEarnedRunTracker } from '#simulation/scoring/pitching/earned-runs';
import { battingOrder } from '#simulation/rules/assignments';
import type {
  plateAppearanceCredits,
  PlateAppearanceScoringContext,
} from './plate-appearance-credits.ts';

type Half = Pick<PlateAppearanceEvent, 'batting' | 'inning'>;
type Bases = GamePosition['bases'];
type Credits = ReturnType<typeof plateAppearanceCredits>;

export type HalfScoringContext = Half & { readonly bases?: GamePosition['bases'] };

function emptyBattingDetails(intentionalWalks: boolean) {
  return {
    ...(intentionalWalks && { intentionalWalks: 0 }),
    plateAppearances: 0,
    hitByPitch: 0,
    sacrificeFlies: 0,
    sacrificeBunts: 0,
    groundedIntoDoublePlay: 0,
    stolenBases: 0,
    caughtStealing: 0,
  };
}

function teamDetails(team: ExhibitionFixture['away'], intentionalWalks: boolean) {
  return {
    batting: new Map(
      battingOrder(team)
        .flatMap((player) => (player ? [player.id] : []))
        .map((id) => [id, emptyBattingDetails(intentionalWalks)]),
    ),
    pitching: { earnedRuns: 0, hitBatters: 0 } as {
      earnedRuns: number;
      hitBatters: number;
      wildPitches?: number;
      balks?: number;
      pickoffs?: number;
    },
    risp: { hits: 0, atBats: 0 },
    leftOnBase: 0,
  };
}

export function createEnhancedScoring(fixture: ExhibitionFixture, intentionalWalks = false) {
  const teams = {
    away: teamDetails(fixture.away, intentionalWalks),
    home: teamDetails(fixture.home, intentionalWalks),
  };
  const earned = createEarnedRunTracker();
  let half: (Half & { leftOnBase: number; bases: Bases }) | undefined;

  function halfAt({ batting, inning }: Half, bases: Bases = [null, null, null]) {
    if (half?.batting !== batting || half.inning !== inning) {
      const automaticRunner =
        fixture.rules.automaticRunner && inning > fixture.rules.regulationInnings;
      half = { batting, inning, leftOnBase: Number(automaticRunner), bases };
    }
    return half;
  }

  function record(
    play: PlateAppearanceEvent,
    context: PlateAppearanceScoringContext,
    credits: Credits,
  ) {
    const offense = teams[play.batting];
    const defense = teams[play.batting === 'away' ? 'home' : 'away'];
    const batterId =
      play.outcome === 'strikeout' ? (play.strikeoutBatterId ?? play.batterId) : play.batterId;
    const batter = offense.batting.get(batterId);
    if (!batter) throw new Error(`Unknown batter ${batterId}.`);

    const homeSteal = play.uncaughtThirdStrike?.homeStealRunnerId;
    if (homeSteal) {
      const runner = offense.batting.get(homeSteal);
      if (!runner) throw new Error(`Unknown runner ${homeSteal}.`);
      runner.stolenBases++;
    }
    batter.plateAppearances++;
    if (batter.intentionalWalks !== undefined && play.outcome === 'walk' && play.intentionalWalk)
      batter.intentionalWalks++;
    batter.hitByPitch += credits.hitByPitch;
    batter.sacrificeFlies += credits.sacrificeFlies;
    batter.sacrificeBunts += credits.sacrificeBunts;
    batter.groundedIntoDoublePlay += credits.groundedIntoDoublePlay;
    defense.pitching.hitBatters += credits.hitByPitch;
    defense.pitching.earnedRuns += earned.record(play, context);
    if (context.basesBefore[1] !== null || context.basesBefore[2] !== null) {
      offense.risp.hits += credits.hits;
      offense.risp.atBats += credits.atBats;
    }
    // A third-out force or tag can truncate the recorded destinations. Prove
    // the half's LOB from completed appearances, the automatic runner, runs and outs.
    const half = halfAt(play);
    half.leftOnBase += 1 - credits.runs - play.outsRecorded;
    half.bases = context.basesAfter;
  }

  function recordRunner(play: RunnerPlayEvent) {
    const runner = teams[play.batting].batting.get(play.runnerId);
    if (!runner) throw new Error(`Unknown runner ${play.runnerId}.`);
    const caught = Number(play.outcome === 'caughtStealing');
    runner.stolenBases += 1 - caught;
    runner.caughtStealing += caught;
    const half = halfAt(play);
    half.leftOnBase -= caught;
    const bases: [string | null, string | null, string | null] = [...half.bases];
    bases[play.from - 1] = null;
    if (play.outcome === 'stolenBase') bases[play.to - 1] = play.runnerId;
    half.bases = bases;
    earned.recordRunner(play);
  }

  function recordIncident(incident: IncidentDetail, scoredPlayerIds: readonly string[]) {
    const defense = teams[incident.batting === 'away' ? 'home' : 'away'];
    const outs = incident.actions.filter(
      (action) => action.type === 'out' && action.from !== 0,
    ).length;
    const half = halfAt(incident);
    half.leftOnBase -= outs + scoredPlayerIds.length;
    const bases: [string | null, string | null, string | null] = [...half.bases];
    for (const action of incident.actions) {
      if (incident.kind === 'stealHome' || incident.homeStealRunnerId === action.runnerId) {
        const runner = teams[incident.batting].batting.get(action.runnerId);
        if (!runner) throw new Error(`Unknown runner ${action.runnerId}.`);
        if (action.type === 'advance') runner.stolenBases++;
        else runner.caughtStealing++;
      }
      if (action.from > 0) bases[action.from - 1] = null;
      if (action.type === 'advance' && action.to < 4) bases[action.to - 1] = action.runnerId;
    }
    half.bases = bases;
    defense.pitching.earnedRuns += earned.recordIncident(incident, scoredPlayerIds);
    if (incident.charge === 'wildPitch')
      defense.pitching.wildPitches = (defense.pitching.wildPitches ?? 0) + 1;
    if (incident.charge === 'balk') defense.pitching.balks = (defense.pitching.balks ?? 0) + 1;
    if (incident.kind === 'pickoff' && outs)
      defense.pitching.pickoffs = (defense.pitching.pickoffs ?? 0) + outs;
  }

  function recordAutomaticOut({ batting, inning }: Half, bases: Bases) {
    earned.recordAutomaticOut({ batting, inning });
    halfAt({ batting, inning }, bases).bases = bases;
  }

  function removeRunner(runnerId: string) {
    if (half?.bases.includes(runnerId)) {
      half.leftOnBase--;
      const bases: [string | null, string | null, string | null] = [...half.bases];
      for (const index of [0, 1, 2] as const) if (bases[index] === runnerId) bases[index] = null;
      half.bases = bases;
    }
    earned.removeRunner(runnerId);
  }

  function replaceRunner(side: BattingSide, outgoing: string, incoming: string) {
    if (half?.batting === side) {
      const bases: [string | null, string | null, string | null] = [...half.bases];
      for (const index of [0, 1, 2] as const)
        if (bases[index] === outgoing) bases[index] = incoming;
      half.bases = bases;
    }
    earned.replaceRunner(side, outgoing, incoming);
  }

  function finishHalf({ batting, inning }: HalfScoringContext) {
    if (half?.batting !== batting || half.inning !== inning) return;
    teams[batting].leftOnBase += half.leftOnBase;
    half = undefined;
  }

  function enterBatter(side: BattingSide, id: string) {
    const { batting } = teams[side];
    if (!batting.has(id)) batting.set(id, emptyBattingDetails(intentionalWalks));
  }

  return {
    teams,
    record,
    recordRunner,
    recordIncident,
    recordAutomaticOut,
    removeRunner,
    finishHalf,
    enterBatter,
    replaceRunner,
  };
}
