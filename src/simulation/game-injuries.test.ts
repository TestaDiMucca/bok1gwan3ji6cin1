import { expect, it } from 'vitest';
import { standardInjuries } from '#data/simulation/standard-injuries';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import {
  emergencyExhibitionFixture,
  exhibitionFixture,
  exhibitionPitching,
} from '#fixtures/exhibition';
import type { GameInjury } from '#models/game-result';
import type { InjuryRate, InjuryTuning } from '#simulation/models/injury-tuning';
import { playGame } from './game.ts';

function injuriesOf(only: GameInjury['role']): InjuryTuning {
  const rate = (role: GameInjury['role']): InjuryRate => ({
    chance: Number(role === only),
    gamesOut: [4, 4],
  });
  return {
    version: 1,
    pitcher: rate('pitcher'),
    batter: rate('batter'),
    runner: rate('runner'),
    fielder: rate('fielder'),
  };
}

it('records a pitcher injury on the completing pitch of a no-next-pitch forfeit', () => {
  const tuning = { ...standardV5, injuries: injuriesOf('pitcher') };
  const game = playGame(emergencyExhibitionFixture, exhibitionPitching, tuning, 7);
  const first = game.next();
  expect(first.value).toMatchObject({ event: { sequence: 1 } });
  if (first.done) throw new Error('Expected a pitch.');
  expect(first.value.event.injuries).toBeUndefined();
  const injuries: GameInjury[] = [];
  for (let next = game.next(); ; next = game.next()) {
    if (next.done) {
      expect(next.value?.result).toMatchObject({
        forfeit: { losingSide: 'home', countsStats: false },
        injuries,
      });
      break;
    }
    injuries.push(...(next.value.event.injuries ?? []));
  }
  expect(injuries).toEqual([
    {
      sequence: 4,
      inning: 1,
      batting: 'away',
      afterPlateAppearances: 1,
      side: 'home',
      playerId: 'theo-reed',
      role: 'pitcher',
      gamesOut: 4,
    },
  ]);
});

it('preserves a runner injury on a walkoff in both the last pitch and the result', () => {
  const fixture = {
    ...exhibitionFixture,
    seed: 2002,
    rules: { ...exhibitionFixture.rules, regulationInnings: 1, automaticRunner: true },
  };
  const tuning = { ...standardV5, injuries: injuriesOf('runner') };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
  const final = frames.at(-1)!;
  expect(final.event.batting).toBe('home');
  expect(final.event.play?.scoredPlayerIds).toContain('joel-navarro');
  expect(final.event.injuries).toEqual([
    expect.objectContaining({
      sequence: 47,
      side: 'home',
      playerId: 'joel-navarro',
      role: 'runner',
    }),
  ]);
  expect(final.result?.injuries).toEqual(frames.flatMap(({ event }) => event.injuries ?? []));
});

it('leaves engines outside the injury policy unchanged and reproduces an enabled game from frozen inputs', () => {
  const fixture = exhibitionFixture;
  const tuning = { ...standardV5, injuries: standardInjuries };
  const frames = (revision: 6 | 7, policy: typeof standardV5 & { injuries?: InjuryTuning }) => [
    ...playGame(fixture, exhibitionPitching, policy, revision),
  ];
  expect(frames(6, tuning)).toEqual(frames(6, standardV5));
  const frozen = JSON.parse(JSON.stringify(tuning)) as typeof tuning;
  expect(JSON.stringify(frames(7, frozen))).toBe(JSON.stringify(frames(7, tuning)));
});
