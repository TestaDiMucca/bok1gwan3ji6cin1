import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ExhibitionTeam, OpeningLineupChange } from '#models/exhibition';
import type { GameResult, GameSubstitution } from '#models/game-result';
import { neutralManagerTraits } from '#models/league/manager';
import type { FrozenManagerStrategy } from '#models/league/manager-strategy';
import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { managerMoveCredits } from './move-credits.ts';

function result(
  changes: readonly GameSubstitution[] = [],
): Pick<GameResult, 'forfeit' | 'substitutions'> {
  return {
    substitutions: [
      { sequence: 10, inning: 4, batting: 'away', afterPlateAppearances: 20, changes },
    ],
  };
}
function card(changes: readonly OpeningLineupChange[]): ExhibitionTeam {
  return { ...exhibitionFixture.away, openingChanges: changes };
}
const hitter = exhibitionFixture.away.lineup[0];
const pitcher = exhibitionFixture.away.startingPitcher;
const position = hitter.position;
const openingStrategy: FrozenManagerStrategy = {
  policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
  managerId: null,
  managerRevision: 0,
  traits: neutralManagerTraits,
  plan: {
    version: 1,
    baseline: 'opening',
    managerId: null,
    managerRevision: 0,
    completedGames: 0,
    lineup: [],
    rotation: [],
    nextDue: [],
    changedAt: {},
  },
};

it('counts final-net discretionary lineup and starter changes, excluding transient and forced moves', () => {
  const rest: OpeningLineupChange = { reason: 'rest', player: hitter, position };
  const changes: OpeningLineupChange[] = [
    rest,
    rest,
    { reason: 'matchup', player: { id: 'transient', name: 'Transient' }, position },
    { reason: 'battingOrder', player: hitter, position, battingSlot: 2 },
    { reason: 'performance', player: pitcher, position: 'P' },
    { reason: 'availability', player: hitter, position },
    { reason: 'injury', player: pitcher, position: 'P' },
  ];
  expect(managerMoveCredits(result(), 'away', card(changes))).toEqual({
    lineupChanges: 1,
    rotationChanges: 1,
    openingChanges: 2,
    tacticalMoves: 0,
    substitutions: 0,
    mandatoryChanges: 2,
  });
});

it('counts final batting-slot moves rather than intermediate ordering attempts', () => {
  const change: OpeningLineupChange = {
    reason: 'battingOrder',
    player: hitter,
    position,
    battingSlot: 1,
  };
  expect(managerMoveCredits(result(), 'away', card([change, change])).lineupChanges).toBe(1);
  expect(
    managerMoveCredits(result(), 'away', card([{ ...change, battingSlot: 2 }])).lineupChanges,
  ).toBe(0);
});

it('retains overlapping substitution and tactical-decision counts, grouping a double switch once', () => {
  const move = (
    reason: GameSubstitution['reason'],
    id: string,
    team: GameSubstitution['team'] = 'away',
  ): GameSubstitution => ({ team, reason, outgoingId: `old-${id}`, incomingId: id, position: 'P' });
  const changes = [
    move('workload', 'reliever'),
    move('pinchHit', 'hitter'),
    move('doubleSwitch', 'arm'),
    move('doubleSwitch', 'fielder'),
    move('injuredPitcher', 'injury'),
    move('reassignment', 'position'),
    move('dhLost', 'dh'),
    move('pitcherSlot', 'slot'),
    move('defense', 'other', 'home'),
    { ...move('defense', 'same'), outgoingId: 'same' },
  ];
  expect(managerMoveCredits(result(changes), 'away')).toEqual({
    lineupChanges: 0,
    rotationChanges: 0,
    openingChanges: 0,
    tacticalMoves: 3,
    substitutions: 4,
    mandatoryChanges: 1,
  });
});

it('does not credit a pregame forfeit even if prepared changes or stale substitutions exist', () => {
  const outcome = {
    ...result([
      {
        team: 'away' as const,
        reason: 'workload' as const,
        outgoingId: 'old',
        incomingId: 'new',
        position: 'P' as const,
      },
    ]),
    forfeit: {
      losingSide: 'away' as const,
      inning: 1,
      stage: 'pregame' as const,
      countsStats: false,
    },
  };
  expect(
    managerMoveCredits(outcome, 'away', card([{ reason: 'rest', player: hitter, position }])),
  ).toEqual({
    lineupChanges: 0,
    rotationChanges: 0,
    openingChanges: 0,
    tacticalMoves: 0,
    substitutions: 0,
    mandatoryChanges: 0,
  });
});

it('does not credit discretionary opening-season lineup and rotation setup', () => {
  const changes: OpeningLineupChange[] = [
    { reason: 'battingOrder', player: hitter, position, battingSlot: 2 },
    { reason: 'performance', player: pitcher, position: 'P' },
    { reason: 'availability', player: hitter, position },
  ];
  const openingCard = {
    ...card(changes),
    managerStrategy: openingStrategy,
  } satisfies ExhibitionTeam;

  expect(managerMoveCredits(result(), 'away', openingCard)).toEqual({
    lineupChanges: 0,
    rotationChanges: 0,
    openingChanges: 0,
    tacticalMoves: 0,
    substitutions: 0,
    mandatoryChanges: 1,
  });
});

it('credits ejection replacements as mandatory instead of tactical moves', () => {
  const changes: GameSubstitution[] = [
    {
      team: 'away',
      reason: 'ejectedPositionPlayer',
      outgoingId: 'batter',
      incomingId: 'reserve',
      position: 'PH',
    },
    {
      team: 'home',
      reason: 'ejectedPitcher',
      outgoingId: 'pitcher',
      incomingId: 'reliever',
      position: 'P',
    },
  ];
  for (const side of ['away', 'home'] as const) {
    expect(managerMoveCredits(result(changes), side)).toMatchObject({
      mandatoryChanges: 1,
      tacticalMoves: 0,
      substitutions: 0,
    });
  }
});
