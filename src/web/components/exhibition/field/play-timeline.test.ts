import { describe, expect, it } from 'vitest';
import type {
  BattedBall,
  DefensiveTouch,
  GamePitchEvent,
  PitchOutcome,
  PlayOutcome,
  RunnerMove,
} from '#models/game-result';
import { motionGeometry } from './field-motion.ts';
import {
  fieldBases,
  fielders,
  homePlate,
  projectField,
  projectedFielders,
} from './field-projection.ts';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { playTimeline } from './play-timeline.ts';
import { supportingMotion } from './supporting-motion.ts';
import { battingHand } from '#helpers/batting-hand';
import { baseCoordinates } from '#helpers/field-layout';

const pitch = {
  kind: 'fastball',
  velocity: 93,
  x: 0,
  y: 0,
  countBefore: { balls: 0, strikes: 0 },
} as const;
const contact: BattedBall = { x: -0.22, y: 0.33, kind: 'groundBall', launchAngle: -9 };

function eventWithPitch(outcome: PitchOutcome): GamePitchEvent {
  return {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    pitch: { ...pitch, outcome },
  };
}

function fieldedPlay(
  outcome: PlayOutcome,
  defense: DefensiveTouch[],
  runners: RunnerMove[],
): GamePitchEvent {
  const event = eventWithPitch('inPlay');
  return {
    ...event,
    contact,
    play: {
      inning: 1,
      batting: 'away',
      batterId: event.batterId,
      outcome,
      outsRecorded: defense.filter(({ retires }) => retires).length,
      scoredPlayerIds: [],
      pitches: [event.pitch],
      defense,
      runners,
    },
  };
}

describe('field timelines', () => {
  it('plays a recorded shallow flight, roll, throw and tag on one clock', () => {
    const event = fieldedPlay(
      'flyout',
      [
        { fielder: 'CF', at: { kind: 'contact' } },
        { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'runner' },
      ],
      [{ playerId: 'runner', from: 1, to: 2, result: 'out' }],
    );
    const landing = { x: 0, y: 0.55 };
    const pickup = { x: 0, y: 0.58 };
    const recorded: BattedBall = {
      ...contact,
      ...landing,
      kind: 'flyBall',
      fielding: {
        fielder: 'CF',
        reactionMs: 200,
        arrivalMs: 3100,
        ballArrivalMs: 2800,
        possessionMs: 3200,
      },
      motion: [
        { kind: 'flight', from: baseCoordinates[4], to: landing, startMs: 0, endMs: 2800 },
        { kind: 'roll', from: landing, to: pickup, startMs: 2800, endMs: 3200 },
        { kind: 'throw', from: pickup, to: baseCoordinates[2], startMs: 3400, endMs: 3900 },
      ],
    };
    const timeline = playTimeline({
      ...event,
      contact: recorded,
      play: {
        ...event.play!,
        liveBallRulings: [{ kind: 'tag', atMs: 4050, playerId: 'runner', base: 2 }],
      },
    });
    const clock = (ms: number) => 420 + (ms * 0.28) / 0.6;
    expect(timeline.contactTrail?.bounce?.point).toEqual(projectField(landing));
    expect(timeline.contactTrail?.bounce?.at).toBeCloseTo(clock(2800));
    expect(timeline.ball.steps.at(-1)?.at).toBeCloseTo(clock(4050));
    expect(timeline.fielders.get('CF')?.steps.at(-1)?.point).toEqual(projectField(pickup));
    expect(timeline.runners[0].track.steps.at(-1)?.at).toBeCloseTo(clock(4050));
    expect(motionGeometry(timeline.ball).end).toEqual(fieldBases[2]);
  });

  it('shows an early departure on a retouch appeal', () => {
    const event = fieldedPlay(
      'flyout',
      [{ fielder: 'CF', at: { kind: 'contact' }, retires: 'batter' }],
      [{ playerId: 'runner', from: 2, to: 2, result: 'out' }],
    );
    const timeline = playTimeline({
      ...event,
      play: {
        ...event.play!,
        liveBallRulings: [
          { kind: 'firstTouch', atMs: 3000, playerId: 'fielder' },
          { kind: 'secureCatch', atMs: 3100, playerId: 'fielder' },
          { kind: 'appeal', atMs: 4200, playerId: 'runner', base: 2, reason: 'retouch' },
        ],
      },
    });
    expect(timeline.runners[0].track.steps).toHaveLength(3);
    expect(timeline.runners[0].track.steps[1].point).not.toEqual(fieldBases[2]);
  });

  it.each(['away', 'home'] as const)('keeps %s playback aligned in a short park', (batting) => {
    const park = {
      id: 'short',
      revision: 1,
      cityId: 'city',
      city: 'City',
      name: 'Short Park',
      capacity: 10000,
      tier: 'earth' as const,
      quirks: [],
      policy: parkEffectPolicy,
      wallDistances: { leftField: 270, centerField: 310, rightField: 290 },
    };
    const event = fieldedPlay(
      'flyout',
      [{ fielder: 'CF', at: { kind: 'contact' }, retires: 'batter' }],
      [],
    );
    const landing = { x: 0, y: 0.7 };
    const timeline = playTimeline(
      {
        ...event,
        batting,
        contact: {
          ...landing,
          kind: 'flyBall',
          launchAngle: 30,
          fielder: 'CF',
          motion: [
            { kind: 'flight', from: baseCoordinates[4], to: landing, startMs: 0, endMs: 3000 },
          ],
        },
      },
      park,
    );
    expect(timeline.fielders.get('CF')?.start).toEqual(projectedFielders(park).CF);
    expect(motionGeometry(timeline.ball).end).toEqual(projectField(landing));
  });
  it.each(['ball', 'calledStrike', 'swingingStrike', 'foul', 'hitByPitch'] as const)(
    'leaves supporting fielders stationary on a %s without contact',
    (outcome) => {
      const timeline = playTimeline(eventWithPitch(outcome));
      expect(timeline.supporting.size).toBe(0);
      expect(timeline.fielders.size).toBe(0);
    },
  );

  it('uses recorded recovery and throw times for an uncaught third strike', () => {
    const event = eventWithPitch('swingingStrike');
    const incident = {
      kind: 'uncaughtThirdStrike' as const,
      inning: 1,
      batting: 'away' as const,
      pitcherId: 'pitcher',
      uncaughtThirdFailure: 'wildPitch' as const,
      uncaughtThirdTiming: {
        recoveryMs: 2000,
        race: { exchangeMs: 700, flightMs: 850, tagMs: 80, runnerArrivalMs: 4200 },
      },
      actions: [],
      defense: [
        { fielder: 'C' as const, at: { kind: 'position' as const } },
        {
          fielder: '1B' as const,
          at: { kind: 'base' as const, base: 1 as const },
          retires: 'batter',
        },
      ],
    };
    const timeline = playTimeline({ ...event, incident });
    expect(timeline.fielders.get('C')).toBeDefined();
    expect(timeline.fielders.get('1B')).toBeDefined();
    expect(timeline.ball.steps.at(-1)!.at).toBeCloseTo(560 + (2000 + 700 + 850 + 80) * 0.28);
    const automatic = playTimeline({
      ...event,
      incident: {
        ...incident,
        defense: incident.defense.slice(0, 1),
        uncaughtThirdTiming: { recoveryMs: 2000 },
      },
    });
    expect(automatic.fielders.get('1B')).toBeUndefined();
    expect(automatic.ball.steps.at(-1)!.at).toBeCloseTo(560 + 2000 * 0.28);
  });

  it('returns supporting fielders to their positions without replacing recorded touches', () => {
    const event = fieldedPlay(
      'groundout',
      [{ fielder: 'SS', at: { kind: 'position' }, retires: 'batter' }],
      [],
    );
    const original = structuredClone(event);
    const start = fielders.LF;
    const motion = supportingMotion(event, 'LF', start, 300, 1000);
    expect(motion.length).toBeGreaterThan(1);
    expect(motion.at(-1)?.point).toEqual(start);
    expect(
      Math.hypot(motion[0].point.x - start.x, motion[0].point.y - start.y),
    ).toBeLessThanOrEqual(7.001);
    expect(supportingMotion(event, 'C', start, 300, 1000)).toEqual([]);
    expect(playTimeline(event).fielders.get('SS')).toBeDefined();
    expect(event).toEqual(original);
  });

  it('uses recorded catcher timing for a steal and leaves held throws at the catcher', () => {
    const event = eventWithPitch('ball');
    const runnerPlay = {
      inning: 1,
      batting: 'away' as const,
      runnerId: 'runner',
      from: 1 as const,
      to: 2 as const,
      outcome: 'stolenBase' as const,
      thrown: true,
      afterPlateAppearances: 0,
      timing: { runnerArrivalMs: 1900, exchangeMs: 700, flightMs: 1100, tagMs: 170 },
      defense: [
        { fielder: 'C' as const, at: { kind: 'position' as const } },
        { fielder: '2B' as const, at: { kind: 'base' as const, base: 2 as const } },
      ],
    };
    const thrown = playTimeline({ ...event, runnerPlay });
    expect(thrown.ball.steps.length).toBeGreaterThan(
      playTimeline({
        ...event,
        runnerPlay: { ...runnerPlay, thrown: false, defense: runnerPlay.defense.slice(0, 1) },
      }).ball.steps.length,
    );
    expect(thrown.runners[0].track.steps.at(-1)?.at).toBeGreaterThan(0);
    const caught = playTimeline({
      ...event,
      runnerPlay: {
        ...runnerPlay,
        outcome: 'caughtStealing',
        defense: [runnerPlay.defense[0], { ...runnerPlay.defense[1], retires: 'runner' }],
        timing: { ...runnerPlay.timing, runnerArrivalMs: 6000 },
      },
    });
    expect(caught.runners[0].track.steps.at(-1)?.at).toBeCloseTo(560 + (700 + 1100 + 170) * 0.28);
    expect(caught.fielders.get('2B')?.steps.at(-1)?.at).toBeCloseTo(560 + (700 + 1100) * 0.28);
    expect(caught.ball.steps.at(-2)?.at).toBeCloseTo(caught.fielders.get('2B')!.steps.at(-1)!.at);
  });

  it('places switch hitters opposite the active pitcher and defaults to the right side', () => {
    expect(battingHand({ bats: 'switch' }, 'right')).toBe('left');
    expect(battingHand({ bats: 'switch' }, 'left')).toBe('right');
    expect(battingHand({ bats: 'switch' })).toBe('right');
    expect(battingHand({ bats: 'left' }, 'left')).toBe('left');
  });
  it('shows both runners on an ordinary double steal', () => {
    const common = {
      inning: 1,
      batting: 'away' as const,
      outcome: 'stolenBase' as const,
      thrown: false,
      defense: [],
      afterPlateAppearances: 0,
    };
    const result = playTimeline({
      ...eventWithPitch('ball'),
      runnerPlay: { ...common, runnerId: 'lead', from: 2, to: 3 },
      runnerPlays: [{ ...common, runnerId: 'follower', from: 1, to: 2 }],
    });
    expect(result.runners.map(({ move }) => move.playerId)).toEqual(['lead', 'follower']);
  });
  it('shows the batter reaching first alongside a steal on ball four', () => {
    const event = fieldedPlay('walk', [], [{ playerId: 'batter', from: 0, to: 1, result: 'safe' }]);
    const result = playTimeline({
      ...event,
      runnerPlay: {
        inning: 1,
        batting: 'away',
        runnerId: 'runner',
        from: 2,
        to: 3,
        outcome: 'stolenBase',
        thrown: false,
        defense: [],
        afterPlateAppearances: 0,
      },
    });
    expect(result.runners.map(({ move }) => move.playerId)).toEqual(['batter', 'runner']);
  });
  it('shows a pre-pitch pickoff throw and runner return without a pitch to home', () => {
    const incident = {
      kind: 'pickoff' as const,
      inning: 1,
      batting: 'away' as const,
      pitcherId: 'p',
      actions: [{ type: 'out' as const, runnerId: 'runner', from: 1 as const, at: 1 as const }],
      defense: [
        { fielder: 'P' as const, at: { kind: 'position' as const } },
        {
          fielder: '1B' as const,
          at: { kind: 'base' as const, base: 1 as const },
          retires: 'runner',
        },
      ],
    };
    const event = {
      type: 'prePitch' as const,
      sequence: 1,
      inning: 1,
      batting: 'away' as const,
      batterId: 'batter',
      pitcherId: 'p',
      fielders: {
        P: 'p',
        C: 'c',
        '1B': '1',
        '2B': '2',
        '3B': '3',
        SS: 's',
        LF: 'l',
        CF: 'f',
        RF: 'r',
      },
      incident,
    };
    const result = playTimeline(event);
    expect(result.ball.steps.map(({ point }) => point)).not.toContainEqual(homePlate);
    expect(motionGeometry(result.ball).end).toEqual(fieldBases[1]);
    expect(result.runners[0].track.steps).toHaveLength(3);
    expect(result.runners[0].track.steps.at(-1)?.at).toBe(result.ball.steps.at(-1)?.at);
  });

  it('merges a walk and later loose-pitch movement for the same runner', () => {
    const event = fieldedPlay('walk', [], [{ playerId: 'batter', from: 0, to: 1, result: 'safe' }]);
    const result = playTimeline({
      ...event,
      contact: undefined,
      pitch: { ...pitch, outcome: 'ball' },
      incident: {
        kind: 'wildPitch',
        inning: 1,
        batting: 'away',
        pitcherId: 'p',
        actions: [{ type: 'advance', runnerId: 'batter', from: 1, to: 2 }],
        defense: [],
      },
    });
    expect(result.runners).toHaveLength(1);
    expect(result.runners[0].move).toMatchObject({ from: 0, to: 2, result: 'safe' });
  });
  it.each(['ball', 'calledStrike', 'swingingStrike'] as const)(
    'takes a %s across the plate to the catcher',
    (outcome) => {
      const { ball } = playTimeline(eventWithPitch(outcome));
      expect(ball.steps.map(({ point }) => point)).toEqual([homePlate, fielders.C]);
      expect(motionGeometry(ball).end).toEqual(fielders.C);
    },
  );

  it('keeps an ordinary foul separate from a catcher reception', () => {
    expect(motionGeometry(playTimeline(eventWithPitch('foul')).ball).end).toEqual(homePlate);
  });

  it('reveals the contact trail over the same interval as the batted ball flight', () => {
    const timeline = playTimeline({ ...eventWithPitch('inPlay'), contact });
    const [plate, landing] = timeline.ball.steps;
    expect(timeline.contactTrail).toMatchObject({
      start: plate.at,
      duration: landing.at - plate.at,
    });
    const pitchOnly = playTimeline(eventWithPitch('ball'));
    expect(plate.at).toBe(pitchOnly.ball.steps[0].at);
    expect(pitchOnly.ball.steps[1].at).toBe(560);
  });

  it('marks the first touchdown of a ground ball only', () => {
    const ground = playTimeline({
      ...eventWithPitch('inPlay'),
      contact: { ...contact, kind: 'groundBall', launchAngle: -5 },
    });
    const [, landing] = ground.ball.steps;
    expect(ground.contactTrail?.bounce).toEqual({ point: landing.point, at: landing.at });
    expect(ground.contactTrail?.afterContact).toBeUndefined();
    const fly = playTimeline({
      ...eventWithPitch('inPlay'),
      contact: { ...contact, kind: 'flyBall', launchAngle: 30 },
    });
    expect(fly.contactTrail?.bounce).toBeUndefined();
  });

  it('separates the flight from the path after a defensive touch', () => {
    const timeline = playTimeline(
      fieldedPlay(
        'groundout',
        [
          { fielder: 'SS', at: { kind: 'contact' } },
          { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
        ],
        [{ playerId: 'batter', from: 0, to: 1, result: 'out' }],
      ),
    );
    const landing = timeline.ball.steps[1];
    expect(timeline.contactTrail?.duration).toBe(landing.at - timeline.ball.steps[0].at);
    expect(timeline.contactTrail?.afterContact?.path).toMatch(/^M.* Q/);
    expect(timeline.contactTrail?.afterContact?.start).toBe(landing.at);
  });

  it('uses ordered throws for a two-out play and retires each runner short of the receiving base', () => {
    const event = fieldedPlay(
      'groundout',
      [
        { fielder: 'SS', at: { kind: 'contact' } },
        { fielder: '2B', at: { kind: 'base', base: 2 }, retires: 'lead' },
        { fielder: '1B', at: { kind: 'base', base: 1 }, retires: 'batter' },
      ],
      [
        { playerId: 'lead', from: 1, to: 2, result: 'out' },
        { playerId: 'batter', from: 0, to: 1, result: 'out' },
      ],
    );
    if (!event.play) throw new Error('Expected a completed play.');
    const timeline = playTimeline({
      ...event,
      play: {
        ...event.play,
        coverage: [
          { fielder: 'CF', at: { kind: 'point', point: { x: 0, y: 0.58 } } },
          { fielder: 'RF', at: { kind: 'point', point: { x: 0.32, y: 0.17 } } },
        ],
      },
    });
    expect(timeline.ball.steps.map(({ point }) => point)).toEqual([
      homePlate,
      projectField(contact),
      projectField(contact),
      fieldBases[2],
      fieldBases[2],
      fieldBases[1],
    ]);
    const geometry = motionGeometry(timeline.ball).motion;
    const keyPoints = geometry?.keyPoints.split(';').map(Number);
    expect(keyPoints?.[2]).toBe(keyPoints?.[3]);
    expect(keyPoints?.[4]).toBe(keyPoints?.[5]);
    expect(timeline.fielders.get('2B')?.steps.at(-1)?.point).toEqual(fieldBases[2]);
    expect(timeline.fielders.get('1B')?.steps.at(-1)?.point).toEqual(fieldBases[1]);
    expect(timeline.shades?.has('CF')).toBe(true);
    expect(timeline.backups?.has('CF')).toBe(false);
    expect(timeline.fielders.has('RF')).toBe(false);
    expect(timeline.runners[0].track.steps.at(-1)).toMatchObject({ at: timeline.ball.steps[3].at });
    expect(timeline.runners[0].track.steps.at(-1)?.point).not.toEqual(fieldBases[2]);
  });

  it('keeps an outfield return separate from a retirement and routes advances through each bag', () => {
    const event = fieldedPlay(
      'double',
      [
        { fielder: 'RF', at: { kind: 'contact' } },
        { fielder: '2B', at: { kind: 'position' } },
      ],
      [{ playerId: 'batter', from: 0, to: 2, result: 'safe' }],
    );
    const timeline = playTimeline(event);
    expect(motionGeometry(timeline.ball).end).toEqual(fielders['2B']);
    expect(timeline.runners[0].track.steps.map(({ point }) => point)).toEqual([
      homePlate,
      fieldBases[1],
      fieldBases[2],
    ]);
  });

  it('can represent an outfield assist through a cutoff without changing the scoring model', () => {
    const cutoff = { x: -0.2, y: 0.53 };
    const event = fieldedPlay(
      'single',
      [
        { fielder: 'LF', at: { kind: 'contact' } },
        { fielder: 'SS', at: { kind: 'point', point: cutoff } },
        { fielder: '3B', at: { kind: 'base', base: 3 }, retires: 'lead' },
      ],
      [{ playerId: 'lead', from: 1, to: 3, result: 'out' }],
    );
    const timeline = playTimeline(event);
    expect(timeline.ball.steps.map(({ point }) => point)).toContainEqual(projectField(cutoff));
    expect(motionGeometry(timeline.ball).end).toEqual(fieldBases[3]);
    expect(timeline.runners[0].track.steps.map(({ point }) => point)).toContain(fieldBases[2]);
    expect(timeline.runners[0].track.steps.at(-1)?.at).toBe(timeline.ball.steps.at(-1)?.at);
  });

  it('moves a backing fielder separately while the runner holds his base', () => {
    const backingPoint = { x: -0.12, y: 0.53 };
    const event = fieldedPlay(
      'single',
      [
        { fielder: 'RF', at: { kind: 'contact' } },
        { fielder: '2B', at: { kind: 'position' } },
      ],
      [{ playerId: 'batter', from: 0, to: 1, result: 'safe' }],
    );
    if (!event.play) throw new Error('Expected a completed play.');
    const timeline = playTimeline({
      ...event,
      play: {
        ...event.play,
        heldRunnerIds: ['lead'],
        coverage: [
          { fielder: 'SS', at: { kind: 'point', point: backingPoint } },
          { fielder: 'CF', at: { kind: 'point', point: { x: 0, y: 0.55 } } },
        ],
      },
    });
    expect(timeline.fielders.get('SS')?.steps.at(-1)?.point).toEqual(projectField(backingPoint));
    expect(timeline.fielders.has('CF')).toBe(false);
    expect(timeline.backups).toEqual(new Set(['SS']));
    expect(timeline.ball.steps.map(({ point }) => point)).not.toContainEqual(
      projectField(backingPoint),
    );
    expect(timeline.runners.map(({ move }) => move.playerId)).toEqual(['batter']);
  });

  it('lets a shallow single land and roll to the center fielder before the cutoff', () => {
    const landing = { x: -0.105, y: 0.463, kind: 'lineDrive', launchAngle: 12 } as const;
    const cutoff = { x: -0.07, y: 0.47 };
    const event = fieldedPlay(
      'single',
      [
        { fielder: 'CF', at: { kind: 'contact' } },
        { fielder: 'SS', at: { kind: 'point', point: cutoff } },
      ],
      [{ playerId: 'batter', from: 0, to: 1, result: 'safe' }],
    );
    const timeline = playTimeline({ ...event, contact: landing });
    const [, touchdown, pickup] = timeline.ball.steps;
    expect(touchdown.point).toEqual(projectField(landing));
    expect(pickup.point.y).toBeLessThan(touchdown.point.y);
    expect(pickup.at).toBeGreaterThan(touchdown.at);
    expect(timeline.fielders.get('CF')?.steps.at(-1)).toMatchObject({
      at: pickup.at,
      point: pickup.point,
    });
    expect(motionGeometry(timeline.ball).end).toEqual(projectField(cutoff));
  });

  it('keeps the ball at the recovery point until the recorded release and shows a late throw to first', () => {
    const event = fieldedPlay(
      'reachedOnError',
      [
        { fielder: 'SS', at: { kind: 'contact' } },
        { fielder: '1B', at: { kind: 'base', base: 1 } },
      ],
      [{ playerId: 'batter', from: 0, to: 1, result: 'safe' }],
    );
    const timeline = playTimeline({
      ...event,
      contact: {
        ...contact,
        fielding: {
          fielder: 'SS',
          reactionMs: 200,
          arrivalMs: 1150,
          ballArrivalMs: 1200,
          possessionMs: 2000,
          releaseMs: 2300,
          throwArrivalMs: 4400,
          runnerArrivalMs: 4100,
          misplay: 'muff',
          ordinaryOut: 'groundout',
        },
      },
    });
    expect(timeline.ball.steps.map(({ point }) => point)).toEqual([
      homePlate,
      projectField(contact),
      projectField(contact),
      projectField(contact),
      fieldBases[1],
    ]);
    expect(timeline.ball.steps[1].at).toBeGreaterThan(
      timeline.fielders.get('SS')?.steps.at(-1)?.at ?? Infinity,
    );
    expect(timeline.ball.steps.at(-1)?.at).toBeGreaterThan(
      timeline.runners[0].track.steps.at(-1)?.at ?? Infinity,
    );
  });

  it('animates a steal with the catcher holding the ball', () => {
    const event: GamePitchEvent = {
      ...eventWithPitch('ball'),
      runnerPlay: {
        inning: 1,
        batting: 'away',
        runnerId: 'runner',
        from: 1,
        to: 2,
        outcome: 'stolenBase',
        thrown: false,
        afterPlateAppearances: 0,
        defense: [{ fielder: 'C', at: { kind: 'position' } }],
      },
    };
    const timeline = playTimeline(event);
    expect(timeline.ball.steps.map(({ point }) => point)).toEqual([homePlate, fielders.C]);
    expect(timeline.runners[0].track.steps.at(-1)?.point).toEqual(fieldBases[2]);
  });

  it('starts a sacrifice fly runner at the catch and lets him beat the throw home', () => {
    const event = fieldedPlay(
      'sacrificeFly',
      [
        { fielder: 'RF', at: { kind: 'contact' }, retires: 'batter' },
        { fielder: 'C', at: { kind: 'base', base: 4 } },
      ],
      [{ playerId: 'runner', from: 3, to: 4, result: 'run' }],
    );
    const timeline = playTimeline({
      ...event,
      contact: { x: 0.34, y: 0.67, launchAngle: 35, kind: 'flyBall', fielder: 'RF' },
    });
    expect(timeline.runners[0].track.steps[0].at).toBe(timeline.ball.steps[1].at);
    expect(timeline.runners[0].track.steps.at(-1)?.at).toBeLessThan(
      timeline.ball.steps.at(-1)?.at ?? 0,
    );
  });
  it.each([
    { from: 1, to: 2, result: 'safe' },
    { from: 2, to: 3, result: 'out' },
  ] as const)('starts a tag-up from base $from at the catch', (move) => {
    const event = fieldedPlay(
      'flyout',
      [
        { fielder: 'CF', at: { kind: 'contact' }, retires: 'batter' },
        {
          fielder: move.to === 2 ? 'SS' : '3B',
          at: { kind: 'base', base: move.to },
          ...(move.result === 'out' && { retires: 'runner' }),
        },
      ],
      [{ playerId: 'runner', ...move }],
    );
    const timeline = playTimeline({
      ...event,
      contact: { x: 0, y: 0.8, launchAngle: 35, kind: 'flyBall', fielder: 'CF' },
    });
    expect(timeline.runners[0].track.steps[0].at).toBe(timeline.ball.steps[1].at);
  });
  it('shows a runner turn back to the held base as a throw arrives', () => {
    const event = fieldedPlay(
      'single',
      [
        { fielder: 'RF', at: { kind: 'contact' } },
        { fielder: '2B', at: { kind: 'point', point: { x: 0.1, y: 0.5 } } },
        { fielder: '3B', at: { kind: 'base', base: 3 } },
      ],
      [{ playerId: 'runner', from: 1, to: 2, result: 'safe' }],
    );
    if (!event.play) throw new Error('Expected a play.');
    const timeline = playTimeline({
      ...event,
      contact: { x: 0.2, y: 0.8, launchAngle: 12, kind: 'lineDrive' },
      play: { ...event.play, heldRunnerIds: ['runner'] },
    });
    const steps = timeline.runners[0].track.steps;
    expect(steps).toHaveLength(4);
    expect(steps[1].point).toEqual(fieldBases[2]);
    expect(steps[2].point).not.toEqual(fieldBases[2]);
    expect(steps[3].point).toEqual(fieldBases[2]);
  });
});
