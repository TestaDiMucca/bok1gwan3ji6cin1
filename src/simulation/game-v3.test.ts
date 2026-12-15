import { expect, it } from 'vitest';
import { standardV3 } from '#data/simulation/profiles/standard-v3';
import { standardV10 } from '#data/simulation/profiles/slice1/standard-v10';
import { standardV11 } from '#data/simulation/profiles/slice1/standard-v11';
import { standardV15 } from '#data/simulation/profiles/slice1/standard-v15';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import { randomFor } from '#helpers/generation/selection';
import {
  emergencyExhibitionFixture,
  exhibitionFixture,
  exhibitionPitching,
} from '#fixtures/exhibition';
import { playGame } from './game.ts';
import { playGameV3, willBunt } from './game-v3.ts';
import { managerBuntAttemptMultiplier } from '#simulation/decisions/managers/personalities/policy';
import { openingState } from '#simulation/rules/game-flow';

it('raises situational sacrifice-bunt attempts without bypassing eligibility', () => {
  const state = {
    ...openingState,
    inning: 7,
    bases: [exhibitionFixture.away.lineup[0].id, null, null] as [string, null, null],
  };
  const tuning = { ...standardV16.v3!, buntAttempt: 0.2 };
  const multiplier = managerBuntAttemptMultiplier({
    managerQuirks: [{ key: 'smallBaller', strength: 1 }],
    managerQuirkTuning: smallBallerTuning,
  });
  expect(willBunt(state, { balls: 0, strikes: 0 }, 0, tuning, 0.4, 1)).toBe(false);
  expect(willBunt(state, { balls: 0, strikes: 0 }, 0, tuning, 0.4, multiplier)).toBe(true);

  const ineligible = [
    { ...state, outs: 2 },
    { ...state, bases: [null, null, exhibitionFixture.away.lineup[0].id] as [null, null, string] },
    { ...state, bases: [null, null, null] as [null, null, null] },
  ];
  for (const situation of ineligible)
    expect(willBunt(situation, { balls: 0, strikes: 0 }, 0, tuning, 0, multiplier)).toBe(false);
  expect(willBunt(state, { balls: 0, strikes: 2 }, 0, tuning, 0, multiplier)).toBe(false);
});

it('records a vacant continuous-order slot as an out before starting the next batter', () => {
  const continuousClub = (team: typeof emergencyExhibitionFixture.away) => ({
    ...team,
    assignments: {
      battingOrder: [null, ...team.lineup.slice(1).map(({ id }) => id)],
      fielders: {
        ...Object.fromEntries(
          team.lineup
            .filter(({ position }) => position !== 'P')
            .map(({ id, position }) => [position, id]),
        ),
        P: team.startingPitcher.id,
      },
      pitcherSlot: team.lineup.findIndex(({ position }) => position === 'P'),
      continuousOrder: true as const,
    },
  });
  const fixture = {
    ...emergencyExhibitionFixture,
    rules: {
      ...emergencyExhibitionFixture.rules,
      designatedHitter: false,
      continuousBattingOrder: true,
    },
    away: continuousClub(emergencyExhibitionFixture.away),
    home: continuousClub(emergencyExhibitionFixture.home),
  };
  const game = playGameV3(fixture, exhibitionPitching, standardV16, 5);
  const first = game.next();
  if (first.done || !first.value || !('event' in first.value))
    throw new Error('Expected an automatic-out game frame.');
  const frame = first.value;

  expect(frame.event).toMatchObject({
    type: 'automaticOut',
    batting: 'away',
    slot: 0,
    pitcherId: fixture.home.startingPitcher.id,
  });
  expect(frame.event).not.toHaveProperty('pitch');
  expect(frame.event).not.toHaveProperty('play');
  expect(frame.position).toMatchObject({
    batterId: emergencyExhibitionFixture.away.lineup[1].id,
    outs: 1,
  });
  expect(frame.boxScore.home.pitching.outs).toBe(1);
});

it('allows a pitching change after a third-out continuous-order vacancy', () => {
  const continuousClub = (team: typeof emergencyExhibitionFixture.away) => {
    const order: (string | null)[] = team.lineup.map(({ id }) => id);
    order.splice(0, 3, null, null, null);
    const relief = {
      ...team.startingPitcher,
      id: `${team.id}-relief`,
      workloadRole: 'long' as const,
      recentPitches: 0,
      repertoire: [{ kind: 'fastball' as const, velocity: 91 }] as const,
    };
    return {
      ...team,
      managerAbsent: true,
      available: { bench: [], relief: [relief] },
      assignments: {
        battingOrder: order,
        fielders: {
          ...Object.fromEntries(
            team.lineup
              .filter(({ position }) => position !== 'P')
              .map(({ id, position }) => [position, id]),
          ),
          P: team.startingPitcher.id,
        },
        pitcherSlot: team.lineup.findIndex(({ position }) => position === 'P'),
        continuousOrder: true as const,
      },
    };
  };
  const fixture = {
    ...emergencyExhibitionFixture,
    rules: {
      ...emergencyExhibitionFixture.rules,
      designatedHitter: false,
      regulationInnings: 2,
      continuousBattingOrder: true,
    },
    away: continuousClub(emergencyExhibitionFixture.away),
    home: continuousClub(emergencyExhibitionFixture.home),
  };
  const staff = {
    ...standardV16.staff,
    manager: { ...standardV16.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const frames = [];
  const game = playGameV3(fixture, exhibitionPitching, standardV16, 5, undefined, staff);
  for (let next = game.next(); !next.done; next = game.next()) {
    if (!next.value || !('event' in next.value)) continue;
    frames.push(next.value);
    if (
      next.value.event.inning === 2 &&
      next.value.event.batting === 'away' &&
      next.value.event.substitutions?.some(({ reason }) => reason === 'workload')
    )
      break;
  }

  expect(
    frames.filter(
      ({ event }) =>
        event.type === 'automaticOut' && event.inning === 1 && event.batting === 'away',
    ),
  ).toHaveLength(3);
  expect(
    frames.some(
      ({ event }) =>
        event.inning === 2 &&
        event.batting === 'away' &&
        event.substitutions?.some(({ reason }) => reason === 'workload'),
    ),
  ).toBe(true);
});

it('replays frozen groundouts and records forced advancement in new games', () => {
  const fixture = { ...exhibitionFixture, seed: 2009 };
  const before = [...playGame(fixture, exhibitionPitching, standardV15, 9)];
  const replay = [...playGame(fixture, exhibitionPitching, standardV15, 9)];
  expect(replay).toEqual(before);
  const index = before.findIndex(
    ({ event }, index) =>
      index > 0 &&
      before[index - 1].position.outs < 2 &&
      before[index - 1].position.bases[0] !== null &&
      event.play?.outcome === 'groundout' &&
      !event.play.runners.some((runner) => runner.from === 1),
  );
  expect(index).toBeGreaterThan(0);
  const after = [...playGame(fixture, exhibitionPitching, standardV16, 9)];
  expect(after.slice(0, index)).toEqual(before.slice(0, index));
  const runner = before[index - 1].position.bases[0];
  expect(after[index].event.play?.runners).toContainEqual({
    playerId: runner,
    from: 1,
    to: 2,
    result: 'safe',
  });
  expect([...playGame(fixture, exhibitionPitching, standardV16, 9)]).toEqual(after);
});

it('waives a delayed balk when an intentional fourth ball and steal advance everyone', () => {
  const tuning = {
    ...standardV11,
    v3: {
      ...standardV11.v3,
      intentionalWalk: {
        ...standardV11.v3.intentionalWalk,
        minimumInning: 1,
        maximumMargin: 100,
        minimumAdvantage: -100,
        probability: 1,
      },
      stealThird: { ...standardV11.v3.stealThird, attempt: 0.2, safe: 1 },
      incidents: {
        ...standardV11.v3.incidents,
        balk: 0.1,
        delayedBalkChance: 1,
        pickoffAttempt: 0,
        wildPitch: 0,
        passedBall: 0,
      },
    },
  };
  let found = false;
  for (let seed = 1; seed <= 300 && !found; seed++) {
    const frames = playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 9);
    for (const { event } of frames) {
      if (
        event.pitch?.intentional &&
        event.play?.outcome === 'walk' &&
        event.runnerPlay?.outcome === 'stolenBase' &&
        randomFor(seed, `${event.sequence}/pre/balk`)() < 0.1
      ) {
        found = true;
        break;
      }
    }
  }
  expect(found).toBe(true);
});

it('records no wild-pitch charge when sampled loose-pitch advances are all declined', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 0,
        uncaughtThirdSafe: 0,
      },
    },
  };
  const frames = [...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, tuning, 8)];
  expect(frames.some(({ event }) => event.incident?.kind === 'uncaughtThirdStrike')).toBe(false);
  const loose = frames.find(({ event }) => event.incident?.kind === 'wildPitch')?.event.incident;
  expect(loose).toBeDefined();
  expect(loose?.actions).toEqual([]);
  expect(loose?.charge).toBeUndefined();
});

it('generates enforced and waived delayed balks deterministically', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: { ...standardV10.v3.incidents, balk: 1, delayedBalkChance: 1, pickoffAttempt: 0 },
    },
  };
  const fixture = { ...exhibitionFixture, seed: 2009 };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 8)];
  expect(frames.some(({ event }) => !event.pitch && event.incident?.kind === 'balk')).toBe(true);
  expect(
    frames.some(
      ({ event }, index) =>
        index > 0 && Boolean(event.pitch) && frames[index - 1].position.bases.some(Boolean),
    ),
  ).toBe(true);
  const replay = [...playGame(fixture, exhibitionPitching, tuning, 8)];
  expect(replay).toEqual(frames);
});

it('ends the half cleanly when a runner is thrown out on ball four', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 1,
        looseExtraBase: 0,
        looseThrownOut: 1,
        uncaughtThirdSafe: 0,
      },
    },
  };
  const ending = Array.from({ length: 30 }, (_, seed) => seed + 2000)
    .flatMap((seed) => [...playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 8)])
    .find(
      ({ event, position }) =>
        event.play?.outcome === 'walk' &&
        event.incident?.actions.some((action) => action.type === 'out') &&
        event.batting !== position.batting,
    );
  expect(ending).toBeDefined();
  expect(ending?.position.count).toEqual({ balls: 0, strikes: 0 });
});

it('credits a pre-pitch steal on a loose pitch without double-counting the misplay', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      stealSecond: { ...standardV10.v3.stealSecond, attempt: 1 },
      stealThird: { ...standardV10.v3.stealThird, attempt: 1 },
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 0,
        looseExtraBase: 0,
        looseThrownOut: 0,
        uncaughtThirdSafe: 0,
      },
    },
  };
  const frames = [...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, tuning, 8)];
  const found = frames.find(
    ({ event }) =>
      event.runnerPlay?.outcome === 'stolenBase' && event.incident?.kind === 'wildPitch',
  );
  expect(found).toBeDefined();
  expect(found!.event.incident!.charge).toBeUndefined();
  const runner = found!.event.runnerPlay!.runnerId;
  expect(
    found!.boxScore[found!.event.batting].details?.batting[runner].stolenBases,
  ).toBeGreaterThan(0);
});

it('ends the half without charging caught stealing when a loose-pitch runner is tagged out', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      stealSecond: { ...standardV10.v3.stealSecond, attempt: 1 },
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 1,
        looseExtraBase: 0,
        looseThrownOut: 1,
        uncaughtThirdSafe: 0,
      },
    },
  };
  const frames = [...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, tuning, 8)];
  const tagged = frames.find(
    ({ event, position }) =>
      event.incident?.kind === 'wildPitch' &&
      !event.play &&
      event.incident.actions.some((action) => action.type === 'out') &&
      event.batting !== position.batting,
  );
  expect(tagged).toBeDefined();
  expect(tagged!.event.runnerPlay).toBeUndefined();
  expect(tagged!.position.count).toEqual({ balls: 0, strikes: 0 });
});

it('credits an unforced pre-pitch steal on ball four and a loose pitch', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      stealSecond: { ...standardV10.v3.stealSecond, attempt: 1 },
      stealThird: { ...standardV10.v3.stealThird, attempt: 1 },
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 0,
        looseExtraBase: 0,
        looseThrownOut: 0,
        uncaughtThirdSafe: 0,
      },
    },
  };
  const found = Array.from({ length: 40 }, (_, seed) => seed + 2000)
    .flatMap((seed) => [...playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 8)])
    .find(
      ({ event }) =>
        event.play?.outcome === 'walk' &&
        event.runnerPlay?.outcome === 'stolenBase' &&
        event.incident?.kind === 'wildPitch',
    );
  expect(found).toBeDefined();
  expect(found!.event.incident!.charge).toBeUndefined();
});

it('does not credit forced advances as a double steal on ball four', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      stealThird: { ...standardV10.v3.stealThird, attempt: 1 },
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 0,
        looseExtraBase: 0,
        looseThrownOut: 0,
        doubleStealAttempt: 1,
      },
    },
  };
  const games = Array.from({ length: 40 }, (_, seed) => [
    ...playGame({ ...exhibitionFixture, seed: seed + 2000 }, exhibitionPitching, tuning, 8),
  ]);
  const found = games.flatMap((frames) =>
    frames.flatMap((frame, index) => {
      const bases = frames[index - 1]?.position.bases;
      return frame.event.play?.outcome === 'walk' && bases?.[0] && bases[1] && !bases[2]
        ? [frame]
        : [];
    }),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const frame of found) {
    expect(frame.event.runnerPlay).toBeUndefined();
    expect(frame.event.runnerPlays).toBeUndefined();
  }
});

it('credits coordinated double steals on a loose pitch once for each runner', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      stealThird: { ...standardV10.v3.stealThird, attempt: 1 },
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 1,
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 0,
        looseExtraBase: 0,
        looseThrownOut: 0,
        doubleStealAttempt: 1,
      },
    },
  };
  const found = Array.from({ length: 40 }, (_, seed) => seed + 2000)
    .flatMap((seed) => [...playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 8)])
    .find(({ event }) => event.runnerPlays?.length);
  expect(found).toBeDefined();
  const event = found!.event;
  expect(event.runnerPlay?.from).toBe(2);
  expect(event.runnerPlays?.[0].from).toBe(1);
  expect(event.incident?.charge).toBeUndefined();
  for (const runner of [event.runnerPlay!, ...event.runnerPlays!])
    expect(
      found!.boxScore[event.batting].details?.batting[runner.runnerId].stolenBases,
    ).toBeGreaterThan(0);
});

it('records both runners on a coordinated double steal on an ordinary pitch', () => {
  const tuning = {
    ...standardV10,
    v3: {
      ...standardV10.v3,
      stealThird: { ...standardV10.v3.stealThird, attempt: 1, safe: 1 },
      incidents: {
        ...standardV10.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 0,
        passedBall: 0,
        doubleStealAttempt: 1,
      },
    },
  };
  const found = Array.from({ length: 40 }, (_, seed) => seed + 2000)
    .flatMap((seed) => [...playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 8)])
    .find(({ event }) => event.runnerPlays?.length && !event.incident);
  expect(found).toBeDefined();
  expect(found!.event.runnerPlay).toMatchObject({ from: 2, to: 3, outcome: 'stolenBase' });
  expect(found!.event.runnerPlays?.[0]).toMatchObject({ from: 1, to: 2, outcome: 'stolenBase' });
  for (const runner of [found!.event.runnerPlay!, ...found!.event.runnerPlays!])
    expect(
      found!.boxScore[found!.event.batting].details?.batting[runner.runnerId].stolenBases,
    ).toBeGreaterThan(0);
});

it('scores a steal on the pitch without completing the plate appearance on a third-out tag', () => {
  const frames = [
    ...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, standardV3, 3),
  ];
  const taggedIndex = frames.findIndex(
    ({ event, position }) =>
      event.runnerPlay?.outcome === 'caughtStealing' && event.batting !== position.batting,
  );
  expect(taggedIndex).toBeGreaterThan(0);
  const { event, position, boxScore } = frames[taggedIndex];
  const before = frames[taggedIndex - 1].boxScore;
  expect(event.play).toBeUndefined();
  expect(position.bases).toEqual([null, null, null]);
  expect(position.count).toEqual({ balls: 0, strikes: 0 });
  const nextPitchForTeam = frames
    .slice(taggedIndex + 1)
    .find((frame) => frame.event.batting === event.batting)?.event;
  expect(nextPitchForTeam).toMatchObject({
    batterId: event.batterId,
    pitch: { countBefore: { balls: 0, strikes: 0 } },
  });

  const defending = event.batting === 'away' ? 'home' : 'away';
  expect(boxScore[defending].pitching.outs).toBe(before[defending].pitching.outs + 1);
  expect(boxScore[defending].details?.pitching.battersFaced).toBe(
    before[defending].details?.pitching.battersFaced,
  );
  expect(boxScore[event.batting].details?.batting[event.runnerPlay!.runnerId].caughtStealing).toBe(
    1,
  );
});

it('awards a taken body pitch without charging an at-bat, a walk, or a strike', () => {
  const frames = [
    ...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, standardV3, 3),
  ];
  const index = frames.findIndex(({ event }) => event.pitch?.outcome === 'hitByPitch');
  expect(index).toBeGreaterThan(0);
  const { event, boxScore } = frames[index];
  const before = frames[index - 1].boxScore;
  expect(event.play?.outcome).toBe('hitByPitch');
  const lines = (score: typeof boxScore) =>
    score[event.batting].batting.find(({ playerId }) => playerId === event.batterId);
  expect(lines(boxScore)?.atBats).toBe(lines(before)?.atBats);
  expect(lines(boxScore)?.walks).toBe(lines(before)?.walks);
  expect(boxScore[event.batting].details?.batting[event.batterId!].hitByPitch).toBe(1);
  const defending = event.batting === 'away' ? 'home' : 'away';
  expect(boxScore[defending].details?.pitching.strikes).toBe(
    before[defending].details?.pitching.strikes,
  );
});
