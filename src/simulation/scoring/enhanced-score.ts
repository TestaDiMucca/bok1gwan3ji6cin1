import type { ExhibitionFixture } from '#models/exhibition';
import type {
  BattingSide,
  GamePosition,
  IncidentDetail,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';
import { createEarnedRunTracker } from '#simulation/scoring/pitching/earned-runs';
import type {
  plateAppearanceCredits,
  PlateAppearanceScoringContext,
} from './plate-appearance-credits.ts';

type Half = Pick<PlateAppearanceEvent, 'batting' | 'inning'>;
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
    batting: new Map(team.lineup.map(({ id }) => [id, emptyBattingDetails(intentionalWalks)])),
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
  let half: (Half & { leftOnBase: number }) | undefined;

  function halfAt({ batting, inning }: Half) {
    if (half?.batting !== batting || half.inning !== inning) {
      const automaticRunner =
        fixture.rules.automaticRunner && inning > fixture.rules.regulationInnings;
      half = { batting, inning, leftOnBase: Number(automaticRunner) };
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
    halfAt(play).leftOnBase += 1 - credits.runs - play.outsRecorded;
  }

  function recordRunner(play: RunnerPlayEvent) {
    const runner = teams[play.batting].batting.get(play.runnerId);
    if (!runner) throw new Error(`Unknown runner ${play.runnerId}.`);
    const caught = Number(play.outcome === 'caughtStealing');
    runner.stolenBases += 1 - caught;
    runner.caughtStealing += caught;
    halfAt(play).leftOnBase -= caught;
    earned.recordRunner(play);
  }

  function recordIncident(incident: IncidentDetail, scoredPlayerIds: readonly string[]) {
    const defense = teams[incident.batting === 'away' ? 'home' : 'away'];
    const outs = incident.actions.filter(
      (action) => action.type === 'out' && action.from !== 0,
    ).length;
    halfAt(incident).leftOnBase -= outs + scoredPlayerIds.length;
    defense.pitching.earnedRuns += earned.recordIncident(incident, scoredPlayerIds);
    if (incident.charge === 'wildPitch')
      defense.pitching.wildPitches = (defense.pitching.wildPitches ?? 0) + 1;
    if (incident.charge === 'balk') defense.pitching.balks = (defense.pitching.balks ?? 0) + 1;
    if (incident.kind === 'pickoff' && outs)
      defense.pitching.pickoffs = (defense.pitching.pickoffs ?? 0) + outs;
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
    finishHalf,
    enterBatter,
    replaceRunner: earned.replaceRunner,
  };
}
