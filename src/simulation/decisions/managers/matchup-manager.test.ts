import { expect, it } from 'vitest';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { AvailablePitcher, LineupPlayer, ThrowingHand } from '#models/exhibition';
import { openingState } from '#simulation/rules/game-flow';
import {
  battingMatchupValue,
  chooseMatchupRelief,
  shouldConsiderPinchHitter,
  upcomingBatters,
} from './matchup-manager.ts';

const staff = standardV7.staff;
const policy = staff.substitutions;

function arm(
  id: string,
  throws: ThrowingHand,
  workloadRole: AvailablePitcher['workloadRole'] = 'short',
): AvailablePitcher {
  return {
    ...exhibitionFixture.home.startingPitcher,
    id,
    throws,
    workloadRole,
    pitchingProfile: { stamina: 0 },
    repertoire: [{ kind: 'fastball', velocity: 94 }],
  };
}

it('uses the actual hitter sequence through the batting-order wrap and gives switch hitters the opposite side', () => {
  const lineup: LineupPlayer[] = exhibitionFixture.away.lineup.map((player, slot) => ({
    ...player,
    bats: slot === 0 ? 'right' : slot === 1 ? 'switch' : 'left',
  }));
  const hitters = upcomingBatters(lineup, 8);
  expect(hitters.map(({ id }) => id)).toEqual([lineup[8].id, lineup[0].id, lineup[1].id]);
  const [left, right] = [arm('left', 'left'), arm('right', 'right')];
  const game = { innings: 9, lead: 1, hitters, state: { ...openingState, inning: 9 } };
  expect(chooseMatchupRelief([right, left], game, staff, policy)?.id).toBe('left');
  expect(battingMatchupValue(lineup[1], 'left', policy)).toBe(
    battingMatchupValue(lineup[1], 'right', policy),
  );
});

it('prefers a rested comparable reliever late and favors bulk work after an early hook', () => {
  const short = arm('short', 'right');
  const long = arm('long', 'right', 'long');
  const tired = { ...short, id: 'tired', recentPitches: 40 };
  const game = { innings: 9, lead: 1, hitters: [], state: { ...openingState, inning: 8 } };
  expect(chooseMatchupRelief([tired, long, short], game, staff, policy)?.id).toBe('short');
  expect(
    chooseMatchupRelief(
      [short, long],
      { ...game, state: { ...game.state, inning: 3 } },
      staff,
      policy,
    )?.id,
  ).toBe('long');
});

it('considers the potential winning batter with two outs and nobody on without burning the bench in a blowout', () => {
  const home = { ...openingState, batting: 'home', inning: 9, outs: 2 } as const;
  expect(shouldConsiderPinchHitter(home, 0, 9)).toBe(true);
  expect(shouldConsiderPinchHitter({ ...home, batting: 'away' }, 0, 9)).toBe(false);
  expect(shouldConsiderPinchHitter(home, 5, 9)).toBe(false);
});
