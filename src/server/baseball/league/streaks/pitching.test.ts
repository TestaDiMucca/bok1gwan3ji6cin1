import { expect, it } from 'vitest';
import type { GameEvent, PlateAppearanceEvent, TeamBoxScore } from '#models/game-result';
import { pitchingObservations } from './pitching.ts';
import {
  InsufficientPitchingEvidenceError,
  recordPitchingEvent,
  type PitchingState,
} from './pitching-plays.ts';

const context = { starter: 'starter', regulationInnings: 9, automaticRunner: false };

function pitch(
  sequence: number,
  pitcherId: string,
  play: Partial<PlateAppearanceEvent>,
): GameEvent {
  const batterId = play.batterId ?? `b${sequence}`;
  return {
    sequence,
    inning: 1,
    batting: 'away',
    batterId,
    pitcherId,
    pitch: {
      kind: 'fastball',
      velocity: 90,
      x: 0,
      y: 0,
      outcome: 'inPlay',
      countBefore: { balls: 0, strikes: 0 },
    },
    play: {
      inning: 1,
      batting: 'away',
      batterId,
      outcome: 'groundout',
      outsRecorded: 1,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
      ...play,
    },
  };
}

function box(lines: { playerId: string; outs: number; runs: number }[]): TeamBoxScore {
  return {
    pitchingAppearances: lines,
    pitching: {
      outs: lines.reduce((n, line) => n + line.outs, 0),
      runs: lines.reduce((n, line) => n + line.runs, 0),
    },
  } as unknown as TeamBoxScore;
}

function walk(sequence: number, pitcherId: string, id: string) {
  return pitch(sequence, pitcherId, {
    batterId: id,
    outcome: 'walk',
    outsRecorded: 0,
    runners: [{ playerId: id, from: 0, to: 1, result: 'safe' }],
  });
}

it('counts scoreless outs and a run in the correct order', () => {
  const events = [
    pitch(1, 'starter', {}),
    walk(2, 'starter', 'runner'),
    pitch(3, 'starter', {}),
    pitch(4, 'starter', {
      outcome: 'homeRun',
      outsRecorded: 0,
      batterId: 'homer',
      scoredPlayerIds: ['runner', 'homer'],
      runners: [
        { playerId: 'runner', from: 1, to: 4, result: 'run' },
        { playerId: 'homer', from: 0, to: 4, result: 'run' },
      ],
    }),
    pitch(5, 'starter', {}),
  ];
  const result = pitchingObservations(
    box([{ playerId: 'starter', outs: 3, runs: 2 }]),
    events,
    context,
    true,
  );
  expect(result.complete).toBe(true);
  expect(result.pitchers.get('starter')).toBe('++--+');
});

it('charges inherited runners to the departed pitcher in scoring order', () => {
  const events = [
    walk(1, 'starter', 'inherited'),
    pitch(2, 'reliever', {}),
    pitch(3, 'reliever', {
      outcome: 'homeRun',
      outsRecorded: 0,
      batterId: 'homer',
      scoredPlayerIds: ['inherited', 'homer'],
      runners: [
        { playerId: 'inherited', from: 1, to: 4, result: 'run' },
        { playerId: 'homer', from: 0, to: 4, result: 'run' },
      ],
    }),
    pitch(4, 'reliever', {}),
  ];
  const result = pitchingObservations(
    box([
      { playerId: 'starter', outs: 0, runs: 1 },
      { playerId: 'reliever', outs: 2, runs: 1 },
    ]),
    events,
    context,
    true,
  );
  expect(result.complete).toBe(true);
  expect(result.pitchers.get('starter')).toBe('-');
  expect(result.pitchers.get('reliever')).toBe('+-+');
});

it('uses ordered play actions and refuses to guess their absence', () => {
  const triple = pitch(1, 'starter', {
    batterId: 'runner',
    outcome: 'triple',
    outsRecorded: 0,
    runners: [{ playerId: 'runner', from: 0, to: 3, result: 'safe' }],
  });
  const sacrifice = pitch(2, 'starter', {
    batterId: 'batter',
    outcome: 'sacrificeFly',
    outsRecorded: 1,
    scoredPlayerIds: ['runner'],
    runners: [{ playerId: 'runner', from: 3, to: 4, result: 'run' }],
    actions: [
      { type: 'run', playerId: 'runner' },
      { type: 'out', playerId: 'batter', base: 1, kind: 'batterBeforeFirst' },
    ],
  });
  const score = box([{ playerId: 'starter', outs: 1, runs: 1 }]);
  expect(
    pitchingObservations(score, [triple, sacrifice], context, true).pitchers.get('starter'),
  ).toBe('-+');
  const missing = { ...sacrifice, play: { ...sacrifice.play!, actions: undefined } } as GameEvent;
  expect(pitchingObservations(score, [triple, missing], context, true)).toMatchObject({
    complete: false,
  });
  expect(
    pitchingObservations(score, [triple, missing], context, true).pitchers.get('starter'),
  ).toBe('?');
});

it('preserves the previous pitcher’s responsibility for an inherited walk', () => {
  const first = pitch(1, 'starter', {});
  const before = { ...first, play: undefined } as GameEvent;
  const issued = walk(2, 'reliever', 'runner');
  const inherited = {
    ...issued,
    pitch: { ...issued.pitch!, countBefore: { balls: 3, strikes: 1 } },
  } as GameEvent;
  const homer = pitch(3, 'reliever', {
    outcome: 'homeRun',
    outsRecorded: 0,
    batterId: 'homer',
    scoredPlayerIds: ['runner', 'homer'],
    runners: [
      { playerId: 'runner', from: 1, to: 4, result: 'run' },
      { playerId: 'homer', from: 0, to: 4, result: 'run' },
    ],
  });
  const result = pitchingObservations(
    box([
      { playerId: 'starter', outs: 0, runs: 1 },
      { playerId: 'reliever', outs: 0, runs: 1 },
    ]),
    [before, inherited, homer],
    context,
    true,
  );
  expect(result.complete).toBe(true);
  expect(result.pitchers.get('starter')).toBe('-');
  expect(result.pitchers.get('reliever')).toBe('-');
});

it('uses the next pitch count after an immediately preceding pre-pitch substitution', () => {
  const first = {
    ...pitch(1, 'starter', {}),
    batterId: 'runner',
    play: undefined,
    pitch: {
      ...pitch(1, 'starter', {}).pitch!,
      outcome: 'ball',
      countBefore: { balls: 2, strikes: 1 },
    },
  } as GameEvent;
  const prePitch: GameEvent = {
    type: 'prePitch',
    sequence: 2,
    inning: 1,
    batting: 'away',
    batterId: 'runner',
    pitcherId: 'reliever',
    fielders: {},
    substitutions: [
      {
        team: 'home',
        outgoingId: 'starter',
        incomingId: 'reliever',
        position: 'P',
        reason: 'workload',
      },
    ],
    incident: {
      inning: 1,
      batting: 'away',
      pitcherId: 'reliever',
      kind: 'pickoff',
      actions: [],
      defense: [],
    },
  };
  const issued = walk(3, 'reliever', 'runner');
  const inherited = {
    ...issued,
    pitch: { ...issued.pitch!, countBefore: { balls: 3, strikes: 1 } },
  } as GameEvent;
  const homer = pitch(4, 'reliever', {
    outcome: 'homeRun',
    outsRecorded: 0,
    batterId: 'homer',
    scoredPlayerIds: ['runner', 'homer'],
    runners: [
      { playerId: 'runner', from: 1, to: 4, result: 'run' },
      { playerId: 'homer', from: 0, to: 4, result: 'run' },
    ],
  });
  const score = box([
    { playerId: 'starter', outs: 0, runs: 1 },
    { playerId: 'reliever', outs: 0, runs: 1 },
  ]);
  expect([
    ...pitchingObservations(score, [first, prePitch, inherited, homer], context, true).pitchers,
  ]).toEqual([
    ['starter', '-'],
    ['reliever', '-'],
  ]);
  const skipped = { ...inherited, sequence: 4 } as GameEvent;
  expect(
    pitchingObservations(score, [first, prePitch, skipped, homer], context, true).complete,
  ).toBe(false);
});

it('resolves run-only extra innings but leaves mixed uncertain actions unknown', () => {
  const first = pitch(1, 'starter', {});
  const ninth = { ...first, inning: 9, play: { ...first.play!, inning: 9 } } as GameEvent;
  const homeRun = pitch(2, 'starter', {
    outcome: 'homeRun',
    outsRecorded: 0,
    batterId: 'homer',
    scoredPlayerIds: ['automatic', 'homer'],
    runners: [
      { playerId: 'automatic', from: 2, to: 4, result: 'run' },
      { playerId: 'homer', from: 0, to: 4, result: 'run' },
    ],
  });
  const tenth = { ...homeRun, inning: 10, play: { ...homeRun.play!, inning: 10 } } as GameEvent;
  expect(
    pitchingObservations(
      box([{ playerId: 'starter', outs: 1, runs: 2 }]),
      [ninth, tenth],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.get('starter'),
  ).toBe('+--');
  const extraOut = pitch(3, 'starter', {});
  const laterOut = {
    ...extraOut,
    inning: 10,
    play: { ...extraOut.play!, inning: 10 },
  } as GameEvent;
  expect(
    pitchingObservations(
      box([{ playerId: 'starter', outs: 2, runs: 2 }]),
      [ninth, tenth, laterOut],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.get('starter'),
  ).toBe('?');
});

it('preserves ordered extra-inning outs before a charged run and rejects the reverse order', () => {
  const first = pitch(1, 'starter', {});
  const ninth = { ...first, inning: 9, play: { ...first.play!, inning: 9 } } as GameEvent;
  const early = pitch(2, 'starter', {});
  const out = { ...early, inning: 10, play: { ...early.play!, inning: 10 } } as GameEvent;
  const finalPlay = pitch(3, 'starter', {
    batterId: 'batter',
    outcome: 'sacrificeFly',
    outsRecorded: 1,
    scoredPlayerIds: ['automatic'],
    runners: [{ playerId: 'automatic', from: 2, to: 4, result: 'run' }],
    actions: [
      { type: 'out', playerId: 'batter', base: 1, kind: 'batterBeforeFirst' },
      { type: 'run', playerId: 'automatic' },
    ],
  });
  const tenth = {
    ...finalPlay,
    inning: 10,
    play: { ...finalPlay.play!, inning: 10 },
  } as GameEvent;
  const score = box([{ playerId: 'starter', outs: 3, runs: 1 }]);
  expect(
    pitchingObservations(
      score,
      [ninth, out, tenth],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.get('starter'),
  ).toBe('+++-');
  const reversed = {
    ...tenth,
    play: { ...tenth.play!, actions: [...tenth.play!.actions!].reverse() },
  } as GameEvent;
  expect(
    pitchingObservations(
      score,
      [ninth, out, reversed],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.get('starter'),
  ).toBe('?');
});

it('counts automatic outs in extra-inning pitcher evidence', () => {
  const ninth = pitch(1, 'starter', {});
  const automaticOut: GameEvent = {
    type: 'automaticOut',
    sequence: 2,
    inning: 10,
    batting: 'away',
    slot: 4,
    pitcherId: 'starter',
    afterPlateAppearances: 1,
  };
  const result = pitchingObservations(
    box([{ playerId: 'starter', outs: 2, runs: 0 }]),
    [ninth, automaticOut],
    { ...context, automaticRunner: true },
    true,
  );

  expect(result.complete).toBe(true);
  expect(result.pitchers.get('starter')).toBe('++');
});

it('removes an injured runner from ordered pitching evidence before the next play', () => {
  const automaticOut: GameEvent = {
    type: 'automaticOut',
    sequence: 2,
    inning: 1,
    batting: 'away',
    slot: 1,
    pitcherId: 'starter',
    afterPlateAppearances: 1,
    runnerRemovals: [{ team: 'away', runnerId: 'runner' }],
  };
  const state: PitchingState = {
    pitcher: 'starter',
    inning: 1,
    bases: [null, null, null],
    responsibility: new Map(),
    actions: new Map([['starter', '']]),
  };
  recordPitchingEvent(state, walk(1, 'starter', 'runner'), false);
  recordPitchingEvent(state, automaticOut, true);
  recordPitchingEvent(state, walk(3, 'starter', 'next-runner'), false);

  expect(state.bases).toEqual(['next-runner', null, null]);
  expect(state.responsibility).toEqual(new Map([['next-runner', 'starter']]));
  expect(state.actions.get('starter')).toBe('+');
});

it('retains the run charge when an inherited runner is replaced before an incident', () => {
  const entry = pitch(2, 'reliever', {});
  const prePitch: GameEvent = {
    type: 'prePitch',
    sequence: 3,
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    pitcherId: 'reliever',
    fielders: {},
    substitutions: [
      {
        team: 'away',
        outgoingId: 'runner',
        incomingId: 'pinch',
        position: 'PR',
        reason: 'pinchRun',
      },
    ],
    incident: {
      kind: 'wildPitch',
      inning: 1,
      batting: 'away',
      pitcherId: 'reliever',
      actions: [{ type: 'advance', runnerId: 'pinch', from: 1, to: 4 }],
      defense: [],
    },
  };
  const result = pitchingObservations(
    box([
      { playerId: 'starter', outs: 0, runs: 1 },
      { playerId: 'reliever', outs: 0, runs: 0 },
    ]),
    [walk(1, 'starter', 'runner'), { ...entry, play: undefined } as GameEvent, prePitch],
    context,
    true,
  );
  expect(result.complete).toBe(true);
  expect(result.pitchers.get('starter')).toBe('-');
  expect(result.pitchers.get('reliever')).toBe('');
});

it('preserves a departed pitcher and reconciles scoreless extra-inning outs', () => {
  const first = pitch(1, 'starter', {});
  const ninth = { ...first, inning: 9, play: { ...first.play!, inning: 9 } } as GameEvent;
  const next = pitch(2, 'reliever', {});
  const tenth = {
    ...next,
    inning: 10,
    play: { ...next.play!, inning: 10 },
    substitutions: [
      {
        team: 'home',
        outgoingId: 'starter',
        incomingId: 'reliever',
        position: 'P',
        reason: 'workload',
      },
    ],
  } as GameEvent;
  const result = pitchingObservations(
    box([
      { playerId: 'starter', outs: 1, runs: 0 },
      { playerId: 'reliever', outs: 1, runs: 0 },
    ]),
    [ninth, tenth],
    { ...context, automaticRunner: true },
    true,
  );
  expect(result.complete).toBe(true);
  expect(result.pitchers.get('starter')).toBe('+');
  expect(result.pitchers.get('reliever')).toBe('+');
});

it('reconciles inherited runs and identities before preserving pre-extra pitchers', () => {
  const regulation = [
    walk(1, 'starter', 'inherited'),
    pitch(2, 'reliever', {
      outcome: 'single',
      outsRecorded: 0,
      scoredPlayerIds: ['inherited'],
      runners: [
        { playerId: 'inherited', from: 1, to: 4, result: 'run' },
        { playerId: 'b2', from: 0, to: 1, result: 'safe' },
      ],
    }),
    pitch(3, 'reliever', {}),
  ].map((event) => ({ ...event, inning: 9, play: { ...event.play!, inning: 9 } }) as GameEvent);
  const extra = pitch(4, 'closer', {});
  const tenth = { ...extra, inning: 10, play: { ...extra.play!, inning: 10 } } as GameEvent;
  const lines = [
    { playerId: 'starter', outs: 0, runs: 1 },
    { playerId: 'reliever', outs: 1, runs: 0 },
    { playerId: 'closer', outs: 1, runs: 0 },
  ];
  const result = pitchingObservations(
    box(lines),
    [...regulation, tenth],
    { ...context, automaticRunner: true },
    true,
  );
  expect([...result.pitchers]).toEqual([
    ['starter', '-'],
    ['reliever', '+'],
    ['closer', '+'],
  ]);
  const mismatch = box([{ ...lines[0], runs: 0 }, ...lines.slice(1)]);
  expect(
    pitchingObservations(
      mismatch,
      [...regulation, tenth],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.get('starter'),
  ).toBe('?');
  const missingIdentity = { ...tenth, pitcherId: undefined } as GameEvent;
  expect([
    ...pitchingObservations(
      box(lines),
      [...regulation, missingIdentity],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.values(),
  ]).toEqual(['?', '?', '?']);
});

it('marks missing rules and inconsistent box evidence unknown', () => {
  const score = box([{ playerId: 'starter', outs: 1, runs: 0 }]);
  const out = pitch(1, 'starter', {});
  expect(pitchingObservations(score, [out], { starter: 'starter' }, true).complete).toBe(false);
  const extra = { ...out, inning: 10, play: { ...out.play!, inning: 10 } } as GameEvent;
  expect(
    pitchingObservations(score, [extra], { ...context, automaticRunner: true }, true).pitchers.get(
      'starter',
    ),
  ).toBe('+');
  expect(
    pitchingObservations(
      box([{ playerId: 'starter', outs: 2, runs: 1 }]),
      [extra],
      { ...context, automaticRunner: true },
      true,
    ).pitchers.get('starter'),
  ).toBe('?');
  expect(
    pitchingObservations(box([{ playerId: 'starter', outs: 2, runs: 0 }]), [out], context, true)
      .complete,
  ).toBe(false);
});

it('treats a runner with missing pitching responsibility as insufficient evidence', () => {
  const state: PitchingState = {
    pitcher: 'starter',
    inning: 1,
    bases: ['runner', null, null],
    responsibility: new Map(),
    actions: new Map([['starter', '']]),
  };
  expect(() => recordPitchingEvent(state, pitch(1, 'starter', {}), false)).toThrow(
    InsufficientPitchingEvidenceError,
  );
});

it('propagates unexpected errors instead of reporting an unknown streak', () => {
  const failure = new Error('unexpected processing failure');
  const unexpected = {
    ...pitch(1, 'starter', {}),
    get play(): never {
      throw failure;
    },
  } as GameEvent;
  expect(() =>
    pitchingObservations(
      box([{ playerId: 'starter', outs: 1, runs: 0 }]),
      [unexpected],
      context,
      true,
    ),
  ).toThrow(failure);
});
