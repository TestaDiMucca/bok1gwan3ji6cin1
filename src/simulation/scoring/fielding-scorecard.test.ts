import { describe, expect, it } from 'vitest';
import { exhibitionCoverageTuning } from '#data/simulation/exhibition-tuning';
import { exhibitionFixture, exhibitionPitching, exhibitionV3Fixture } from '#fixtures/exhibition';
import type {
  ActiveFielders,
  DefensiveTouch,
  GamePitchEvent,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';
import { playGame } from '#simulation/game';
import { playGameV3 } from '#simulation/game-v3';
import { createFieldingScorecard, fieldingBoxScore } from './fielding-scorecard.ts';
import { createScorecard } from './score-game.ts';

const home = {
  P: 'starter',
  C: 'catcher',
  '1B': 'first',
  '2B': 'second',
  '3B': 'third',
  SS: 'short',
  LF: 'left',
  CF: 'center',
  RF: 'right',
};
const away: ActiveFielders = Object.fromEntries(
  Object.entries(home).map(([position, id]) => [position, `away-${id}`]),
);
const pitch = {
  kind: 'fastball',
  x: 0,
  y: 0,
  velocity: 92,
  outcome: 'inPlay',
  countBefore: { balls: 0, strikes: 0 },
} as const;
const centerCatch = { fielder: 'CF', at: { kind: 'contact' }, retires: 'batter' } as const;

function event(overrides: Partial<GamePitchEvent> = {}): GamePitchEvent {
  return {
    sequence: 1,
    batting: 'away',
    inning: 1,
    batterId: 'batter',
    pitch,
    fielders: home,
    ...overrides,
  };
}

function play(
  outcome: PlateAppearanceEvent['outcome'],
  outsRecorded: number,
  defense: readonly DefensiveTouch[] = [],
): PlateAppearanceEvent {
  return {
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    outcome,
    outsRecorded,
    defense,
    pitches: [pitch],
    scoredPlayerIds: [],
    runners: [],
  };
}

describe('fielding scorecard', () => {
  it('records designated hitter games and starts without defensive statistics', () => {
    const starter = exhibitionFixture.home.lineup.find(({ position }) => position === 'DH');
    if (!starter) throw new Error('The exhibition fixture must include a designated hitter.');
    const scorecard = createScorecard(exhibitionFixture, 5);
    const slot = exhibitionFixture.home.lineup.findIndex(({ position }) => position === 'DH');
    scorecard.enterBatter('home', 'dh-replacement', slot, 'PH');
    scorecard.enterBatter('home', 'dh-replacement', slot, 'DH');
    const render = fieldingBoxScore(true, { home, away }, { home: starter.id, away: undefined });
    const box = render(scorecard.boxScore());
    expect(box.home.fielding).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ playerId: starter.id, position: 'DH', games: 1, starts: 1 }),
        expect.objectContaining({
          playerId: 'dh-replacement',
          position: 'DH',
          games: 1,
          starts: 0,
          outs: 0,
          putouts: 0,
          assists: 0,
          errors: 0,
          doublePlays: 0,
        }),
      ]),
    );
  });

  it('credits fielding outs for automatic outs without putouts or assists', () => {
    const score = createScorecard(exhibitionFixture, 3);
    const pitcherId = exhibitionFixture.home.startingPitcher.id;
    score.recordAutomaticOut('away', 1, [null, null, null], pitcherId);
    const render = fieldingBoxScore(true, { home, away });
    const box = render(score.boxScore(), {
      type: 'automaticOut',
      sequence: 1,
      inning: 1,
      batting: 'away',
      slot: 0,
      pitcherId,
      afterPlateAppearances: 0,
      fielders: home,
    });

    const defenders = (box.home.fielding ?? []).filter(({ position }) => position !== 'DH');
    expect(defenders).toHaveLength(9);
    expect(defenders).toEqual(
      expect.arrayContaining(
        Object.entries(home).map(([position, playerId]) =>
          expect.objectContaining({
            playerId,
            position,
            starts: 1,
            outs: 1,
            putouts: 0,
            assists: 0,
          }),
        ),
      ),
    );
  });

  it('credits appearances only on defense and separates the same player’s actual positions and innings', () => {
    const score = createFieldingScorecard({ home, away });
    expect(score.lines('home')).toEqual([]);
    score.record(event({ fielders: { ...home, LF: 'left-replacement' } }));
    const firstPitch = score.lines('home');
    expect(firstPitch).toHaveLength(9);
    expect(firstPitch).toContainEqual(
      expect.objectContaining({
        playerId: 'left-replacement',
        position: 'LF',
        games: 1,
        starts: 0,
        outs: 0,
      }),
    );
    expect(firstPitch.some(({ playerId }) => playerId === 'left')).toBe(false);

    score.record(
      event({
        play: play('flyout', 1, [centerCatch]),
        fielders: { ...home, LF: 'left-replacement' },
      }),
    );
    score.record(
      event({
        inning: 2,
        play: play('groundout', 1, [
          { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
        ]),
        fielders: { ...home, '1B': 'catcher', C: 'relief-catcher', LF: 'left-replacement' },
      }),
    );
    const lines = score.lines('home');
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          playerId: 'catcher',
          position: 'C',
          games: 1,
          starts: 1,
          outs: 1,
        }),
        expect.objectContaining({
          playerId: 'catcher',
          position: '1B',
          games: 1,
          starts: 0,
          outs: 1,
          putouts: 1,
        }),
        expect.objectContaining({
          playerId: 'relief-catcher',
          position: 'C',
          games: 1,
          starts: 0,
          outs: 1,
        }),
      ]),
    );
    expect(lines.reduce((total, { outs }) => total + outs, 0)).toBe(18);
    expect(firstPitch.every(({ outs }) => outs === 0)).toBe(true);
    expect(score.lines('away')).toEqual([]);
  });

  it('splits assists and putouts across both legs of a 6–4–3 and omits backup fielders', () => {
    const score = createFieldingScorecard({ home, away });
    score.record(
      event({
        play: {
          ...play('doublePlay', 2, [
            { fielder: 'SS', at: { kind: 'contact' } },
            { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'lead' },
            { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
          ]),
          coverage: [{ fielder: 'RF', at: { kind: 'point', point: { x: 0.32, y: 0.17 } } }],
        },
      }),
    );

    const lines = score.lines('home');
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          position: 'SS',
          outs: 2,
          putouts: 0,
          assists: 1,
          doublePlays: 1,
        }),
        expect.objectContaining({
          position: '2B',
          outs: 2,
          putouts: 1,
          assists: 1,
          doublePlays: 1,
        }),
        expect.objectContaining({
          position: '1B',
          outs: 2,
          putouts: 1,
          assists: 0,
          doublePlays: 1,
        }),
        expect.objectContaining({
          position: 'RF',
          outs: 2,
          putouts: 0,
          assists: 0,
          doublePlays: 0,
        }),
      ]),
    );
  });

  it('gives the catcher strikeout putouts and a distinct caught-stealing assist', () => {
    const score = createFieldingScorecard({ home, away });
    score.record(event({ play: play('strikeout', 1) }));
    const attempt: RunnerPlayEvent = {
      inning: 1,
      batting: 'away',
      runnerId: 'lead',
      from: 1,
      to: 2,
      outcome: 'caughtStealing',
      thrown: true,
      afterPlateAppearances: 1,
      defense: [
        { fielder: 'C', at: { kind: 'position' } },
        { fielder: 'SS', at: { kind: 'base', base: 2 }, retires: 'lead' },
      ],
    };
    score.record(event({ runnerPlay: attempt }));
    score.record(
      event({
        runnerPlay: {
          ...attempt,
          outcome: 'stolenBase',
          defense: [{ fielder: 'C', at: { kind: 'position' } }],
        },
      }),
    );
    expect(score.lines('home')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ position: 'C', outs: 2, putouts: 1, assists: 1 }),
        expect.objectContaining({ position: 'SS', outs: 2, putouts: 1, assists: 0 }),
        expect.objectContaining({ position: 'P', outs: 2, putouts: 0, assists: 0 }),
      ]),
    );
  });

  it('credits the catch and the entire tag-up relay on an air-ball double play', () => {
    const score = createFieldingScorecard({ home, away });
    score.record(
      event({
        play: play('flyout', 2, [
          centerCatch,
          { fielder: '3B', at: { kind: 'point', point: { x: 0, y: 0.25 } } },
          { fielder: 'C', at: { kind: 'base', base: 4 }, retires: 'lead' },
        ]),
      }),
    );
    expect(score.lines('home')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ position: 'CF', putouts: 1, assists: 1, doublePlays: 1 }),
        expect.objectContaining({ position: '3B', putouts: 0, assists: 1, doublePlays: 1 }),
        expect.objectContaining({ position: 'C', putouts: 1, assists: 0, doublePlays: 1 }),
      ]),
    );
  });

  it('credits the catch once when a walk-off reconstruction repeats the batter retirement at first', () => {
    const score = createFieldingScorecard({ home, away });
    score.record(
      event({
        inning: 9,
        play: play('sacrificeFly', 1, [
          centerCatch,
          { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
          { fielder: 'C', at: { kind: 'base', base: 4 } },
        ]),
      }),
    );
    expect(score.lines('home')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ position: 'CF', putouts: 1, assists: 0, doublePlays: 0 }),
        expect.objectContaining({ position: '1B', putouts: 0, assists: 0, doublePlays: 0 }),
        expect.objectContaining({ position: 'C', putouts: 0, assists: 0, doublePlays: 0 }),
      ]),
    );
  });

  it('charges the recorded pickup error without manufacturing putouts or assists', () => {
    const score = createFieldingScorecard({ home, away });
    const defense = [
      { fielder: 'SS', at: { kind: 'contact' } },
      { fielder: '1B', at: { kind: 'base', base: 1 } },
    ] as const;
    const contact = {
      x: -0.2,
      y: 0.4,
      launchAngle: 0,
      kind: 'groundBall',
      fielding: {
        fielder: 'SS',
        reactionMs: 200,
        arrivalMs: 900,
        ballArrivalMs: 900,
        misplay: 'muff',
        ordinaryOut: 'groundout',
      },
    } as const;
    score.record(event({ play: { ...play('reachedOnError', 0, defense), contact } }));
    score.record(
      event({
        play: {
          ...play('groundout', 1, [defense[0], { ...defense[1], retires: 'batter' }]),
          contact,
        },
      }),
    );
    expect(score.lines('home')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ position: 'SS', putouts: 0, assists: 1, errors: 1 }),
        expect.objectContaining({ position: '1B', putouts: 1, assists: 0, errors: 0 }),
      ]),
    );
  });
});

it('adds fielding to the live and final box only when the game enables it', () => {
  const fixture = { ...exhibitionV3Fixture, seed: 13 };
  const { staff, v3 } = exhibitionCoverageTuning;
  const carry = v3?.range.ground.firstBaseCarryDistance;
  const first = playGame(fixture, exhibitionPitching, exhibitionCoverageTuning, 7).next();
  if (first.done) throw new Error('Expected a pitch in the new engine.');
  expect(first.value.boxScore.home.fielding).toHaveLength(10);
  const frames = [
    ...playGameV3(
      fixture,
      exhibitionPitching,
      exhibitionCoverageTuning,
      3,
      undefined,
      staff,
      carry,
      { fielding: true },
    ),
  ];
  const legacy = [
    ...playGameV3(
      fixture,
      exhibitionPitching,
      exhibitionCoverageTuning,
      3,
      undefined,
      staff,
      carry,
    ),
  ];
  expect(frames[0].boxScore.home.fielding).toHaveLength(10);
  expect(frames[0].boxScore.away.fielding).toEqual([
    expect.objectContaining({ position: 'DH', games: 1, starts: 1 }),
  ]);
  expect('fielding' in legacy[0].boxScore.home).toBe(false);
  expect(frames.map(({ event, position, lineScore }) => ({ event, position, lineScore }))).toEqual(
    legacy.map(({ event, position, lineScore }) => ({ event, position, lineScore })),
  );
  const final = frames.at(-1)?.result;
  expect(final).toBeDefined();
  for (const team of [final!.away, final!.home]) {
    const lines = team.fielding!;
    expect(lines.reduce((total, line) => total + line.outs, 0)).toBe(team.pitching.outs * 9);
    expect(lines.reduce((total, line) => total + line.putouts, 0)).toBe(team.pitching.outs);
    expect(lines.reduce((total, line) => total + line.errors, 0)).toBe(team.errors);
  }
});
