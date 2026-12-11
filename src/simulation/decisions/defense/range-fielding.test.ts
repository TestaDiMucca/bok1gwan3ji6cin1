import { describe, expect, it } from 'vitest';
import { standardRangeFielding } from '#data/simulation/range-fielding';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { modifierContact } from '#simulation/differentiation/game-modifiers';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { contactPhysics } from '#data/simulation/profiles/slice1/matchup-tuning';
import { forceRace } from '#data/simulation/profiles/slice1/matchup-tuning';
import { resolveForceRace } from '#simulation/decisions/defense/force-race';
import {
  annotateParkGroundMuff,
  applyParkGroundError,
  resolveV3Play,
} from '#simulation/decisions/pitch-contact/contact-v3';
import type { FrozenParkContext } from '#models/park';
import type { PlayerTraits } from '#models/player-profile';
import type { RangeFieldingTuning } from '#simulation/models/fielding-tuning';
import { resolveRangeFielding } from './range-fielding.ts';

const { home, away } = exhibitionFixture;
const batter = away.lineup[0];

const deepPark: FrozenParkContext = {
  id: 'deep',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Deep Park',
  capacity: 30000,
  tier: 'earth',
  quirks: [],
  wallDistances: { leftField: 350, centerField: 440, rightField: 350 },
  policy: parkEffectPolicy,
};

function rateDefense(traits: PlayerTraits) {
  return {
    ...home,
    startingPitcher: { ...home.startingPitcher, traits },
    lineup: home.lineup.map((player) => ({ ...player, traits })),
  };
}

function draws(...values: number[]) {
  return () => values.shift() ?? 0.5;
}

function profiles(distance = 0.4) {
  return {
    ...standardV2.contact,
    profiles: {
      ...standardV2.contact.profiles,
      groundout: { angle: [-9, -9], distance: [distance, distance] },
      single: { angle: [24, 24], distance: [0.55, 0.55] },
    },
  } as const;
}

describe('timed fielding', () => {
  it('uses the compact park starting position for the air-ball race', () => {
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        single: { angle: [30, 30], distance: [0.6, 0.6] },
      },
    } as const;
    const run = (parkContext?: FrozenParkContext) =>
      resolveRangeFielding(
        'single',
        { defense: home, batter, firstOccupied: false, parkContext },
        contact,
        { ...standardRangeFielding, travelPerSecond: 0.05 },
        () => 0.5,
        () => 0.5,
      );
    const neutral = { ...deepPark, wallDistances: parkEffectPolicy.neutralWalls };
    const compact = {
      ...deepPark,
      wallDistances: { leftField: 250, centerField: 250, rightField: 250 },
    };
    expect(run(neutral)).toEqual(run());
    expect(run(neutral)?.outcome).toBe('single');
    expect(run(compact)).toMatchObject({
      outcome: 'flyout',
      contact: { x: 0, y: 0.6, fielder: 'CF' },
    });
  });

  it('resolves a held-in home-run candidate as the same ball, with catch and hit possibilities', () => {
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        homeRun: { angle: [30, 30], distance: [1.05, 1.05] },
      },
    } as const;
    const run = (travelPerSecond: number) => {
      let samples = 0;
      const result = resolveRangeFielding(
        'homeRun',
        { defense: home, batter, firstOccupied: false, parkContext: deepPark },
        contact,
        { ...standardRangeFielding, travelPerSecond },
        () => {
          samples++;
          return 0.5;
        },
        () => 0.5,
      );
      expect(samples).toBe(4); // Angle, distance, spray, and existing hang-time variation.
      return result;
    };
    const caught = run(1);
    const hit = run(0.001);
    expect(caught).toMatchObject({ outcome: 'flyout', contact: { x: 0, y: 1.05 } });
    expect(hit).toMatchObject({ outcome: 'double', contact: { x: 0, y: 1.05 } });
    expect(hit?.contact.fielder).toBeUndefined();
    expect(hit?.contact.fielding?.ordinaryOut).toBeUndefined();
  });

  it('checks fence clearance before defender timing and preserves the no-park home-run path', () => {
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        flyout: { angle: [30, 30], distance: [1.2, 1.2] },
      },
    } as const;
    let samples = 0;
    const cleared = resolveRangeFielding(
      'flyout',
      { defense: home, batter, firstOccupied: false, parkContext: deepPark },
      contact,
      standardRangeFielding,
      () => {
        samples++;
        return 0.5;
      },
      () => {
        throw new Error('A ball over the wall has no defensive race.');
      },
    );
    expect(cleared).toMatchObject({ outcome: 'homeRun', contact: { x: 0, y: 1.2 } });
    expect(cleared?.contact.fielding).toBeUndefined();
    expect(samples).toBe(3);
    expect(
      resolveRangeFielding(
        'homeRun',
        { defense: home, batter, firstOccupied: false },
        contact,
        standardRangeFielding,
        () => {
          throw new Error('Legacy unsupported contact must not consume draws.');
        },
        () => {
          throw new Error('Legacy unsupported contact must not consume draws.');
        },
      ),
    ).toBeUndefined();
  });

  it('uses the same air ball and resolves a faster fielder’s marginal catch', () => {
    const run = (speed: number) =>
      resolveRangeFielding(
        'single',
        { defense: rateDefense({ speed }), batter, firstOccupied: false },
        profiles(),
        standardRangeFielding,
        () => 0.5,
        draws(0.435, 0.5),
      );
    const slow = run(-1);
    const fast = run(1);
    expect(slow).toMatchObject({
      outcome: 'single',
      contact: { x: 0, y: 0.55, fielding: { fielder: 'CF', ballArrivalMs: 3204 } },
    });
    expect(fast).toMatchObject({
      outcome: 'lineout',
      contact: { x: 0, y: 0.55, fielding: { fielder: 'CF', ballArrivalMs: 3204 } },
    });
    expect(fast?.contact.fielding?.arrivalMs).toBeLessThan(slow?.contact.fielding?.arrivalMs ?? 0);
    expect(slow?.contact.fielding?.ordinaryOut).toBeUndefined();
  });

  it('uses the same grounder and handling while a quicker read gives time to finish the play', () => {
    const tuning = {
      ...standardRangeFielding,
      recoveryMs: 720,
      ground: { ...standardRangeFielding.ground, misplay: 0.08 },
    };
    const run = (reads: number) =>
      resolveRangeFielding(
        'groundout',
        { defense: rateDefense({ reads }), batter, firstOccupied: false },
        profiles(0.24),
        tuning,
        draws(0.5, 0.5, 0.05, 0.12),
        draws(0.97, 0.3),
      );
    const slow = run(-1);
    const quick = run(1);
    expect(slow).toMatchObject({
      outcome: 'reachedOnError',
      contact: { fielding: { reactionMs: 280, misplay: 'muff', ordinaryOut: 'groundout' } },
    });
    expect(quick).toMatchObject({
      outcome: 'groundout',
      contact: { fielding: { reactionMs: 180 } },
    });
    expect(quick?.contact.fielding?.misplay).toBeUndefined();
    expect(quick?.contact.fielding?.releaseMs).toBeLessThan(slow?.contact.fielding?.releaseMs ?? 0);
  });

  it('records a routine muff as an error only when recovery costs the out', () => {
    const run = (race: number) =>
      resolveRangeFielding(
        'groundout',
        { defense: home, batter, firstOccupied: false },
        profiles(),
        standardRangeFielding,
        draws(0.5, 0.5, 0.2, 0.5),
        draws(race, 0),
      );
    expect(run(0.9998)).toMatchObject({
      outcome: 'reachedOnError',
      contact: { fielding: { misplay: 'muff', ordinaryOut: 'groundout' } },
    });
    const recovered = run(0);
    expect(recovered).toMatchObject({
      outcome: 'groundout',
      contact: { fielding: { misplay: 'muff' } },
    });
    expect(recovered?.contact.fielding?.ordinaryOut).toBeUndefined();
  });

  it('scores a clean throw that loses the race as a hit', () => {
    const tuning = {
      ...standardRangeFielding,
      ground: { ...standardRangeFielding.ground, runnerMs: 3650 },
    };
    const play = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: false },
      profiles(),
      tuning,
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0.99, 0.99),
    );
    expect(play?.outcome).toBe('single');
    expect(play?.contact.fielding?.ordinaryOut).toBeUndefined();
    expect(play?.contact.fielding?.runnerArrivalMs).toBeLessThan(
      play?.contact.fielding?.throwArrivalMs ?? 0,
    );
  });

  it('keeps grounders with runners on first on the existing force pathway', () => {
    const play = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: true },
      profiles(),
      standardRangeFielding,
      () => 0.5,
      () => {
        throw new Error('No fielding race expected.');
      },
    );
    expect(play?.outcome).toBe('groundout');
    expect(play?.contact.fielding).toBeUndefined();
  });
});

it('can turn an ordinary groundout into a recorded throwing error for an air mailer', async () => {
  const { contactPhysics } = await import('#data/simulation/profiles/slice1/matchup-tuning');
  const defense = {
    ...home,
    startingPitcher: {
      ...home.startingPitcher,
      quirks: [{ key: 'airMailer' as const, strength: 1 }],
    },
    lineup: home.lineup.map((player) => ({
      ...player,
      quirks: [{ key: 'airMailer' as const, strength: 1 }],
    })),
  };
  const run = (throwRoll: number, throwDefense = defense) =>
    resolveRangeFielding(
      'groundout',
      { defense: throwDefense, batter, firstOccupied: false },
      profiles(),
      standardRangeFielding,
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0, 0.99),
      {
        tuning: contactPhysics,
        exitSpeed: 88,
        recheckExtraBase: false,
        errorIncrease: 0.5,
        throwRandom: () => throwRoll,
        throwErrorChance: 0.005,
      },
    );
  expect(run(1)?.outcome).toBe('groundout');
  expect(
    run(0.006, {
      ...defense,
      startingPitcher: { ...defense.startingPitcher, quirks: [] },
      lineup: defense.lineup.map((player) => ({ ...player, quirks: [] })),
    })?.outcome,
  ).toBe('groundout');
  expect(run(0.006)?.outcome).toBe('reachedOnError');
  expect(run(0)).toMatchObject({
    outcome: 'reachedOnError',
    contact: { fielding: { misplay: 'throw', ordinaryOut: 'groundout' } },
  });
});

it('applies the losing-the-ball increase to recorded throwing errors', () => {
  const defense = {
    ...home,
    startingPitcher: { ...home.startingPitcher, quirks: [] },
    lineup: home.lineup.map((player) => ({ ...player, quirks: [] })),
  };
  const run = (withModifier: boolean) => {
    const tuning = modifierContact(
      standardV16,
      withModifier ? { fieldingErrorScale: 1.1 } : undefined,
    );
    return resolveRangeFielding(
      'groundout',
      { defense, batter, firstOccupied: false },
      profiles(),
      tuning.v3.range,
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0, 0.99),
      {
        tuning: tuning.v3.contactPhysics,
        exitSpeed: 88,
        recheckExtraBase: false,
        throwRandom: () => 0.00525,
        throwErrorChance: tuning.v3.extendedQuirks.throwErrorChance,
      },
    );
  };
  expect(run(false)?.outcome).toBe('groundout');
  expect(run(true)).toMatchObject({
    outcome: 'reachedOnError',
    contact: { fielding: { misplay: 'throw', ordinaryOut: 'groundout' } },
  });
});

it('increases ground-ball muffs without changing the fielding draw sequence', () => {
  const run = (scale: number, roll: number) =>
    resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: false },
      profiles(),
      { ...standardRangeFielding, errorScale: scale },
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0, roll),
    )?.contact.fielding?.misplay === 'muff';
  const rolls = Array.from({ length: 1000 }, (_, index) => index / 1000);
  const normal = rolls.filter((roll) => run(1, roll)).length;
  const modified = rolls.filter((roll) => run(1.1, roll)).length;
  expect(normal).toBeGreaterThan(0);
  expect(modified).toBeGreaterThan(normal);
});

it('does not charge a throwing error when the first baseman carries the ball', async () => {
  const { contactPhysics } = await import('#data/simulation/profiles/slice1/matchup-tuning');
  const tuning = {
    ...standardRangeFielding,
    ground: { ...standardRangeFielding.ground, firstBaseCarryDistance: 0.5 },
  };
  const play = resolveRangeFielding(
    'groundout',
    { defense: home, batter, firstOccupied: false },
    profiles(0.33),
    tuning,
    draws(0.5, 0.5, 0.99, 0.5),
    draws(0, 0.99),
    {
      tuning: contactPhysics,
      exitSpeed: 88,
      recheckExtraBase: false,
      errorIncrease: 0.5,
      throwErrorChance: 1,
      throwRandom: () => {
        throw new Error('No throw was made');
      },
    },
  );
  expect(play?.contact.fielding?.fielder).toBe('1B');
  expect(play?.outcome).toBe('groundout');
});

describe('optional park fielding effects', () => {
  const parkFielding = {
    lumpyGrassMisplayScale: 1.15,
    triplesAlley: {
      minimumDistance: 0.8,
      maximumDirection: 0.35,
      addedTravelMs: 400,
      tripleChance: 0.2,
    },
  };
  const tuning = { ...standardRangeFielding, parkFielding };
  const quirkPark = (key: string, strength = 1): FrozenParkContext => ({
    ...deepPark,
    quirks: [{ key: key as FrozenParkContext['quirks'][number]['key'], strength }],
  });

  it('scales ground muffs while preserving ordinary-effort scoring and throwing errors', () => {
    const run = (parkContext: FrozenParkContext | undefined, roll: number) =>
      resolveRangeFielding(
        'groundout',
        { defense: home, batter, firstOccupied: false, parkContext },
        profiles(),
        { ...tuning, recoveryMs: 0 },
        draws(0.5, 0.5, 0.2, 0.5),
        draws(0, roll),
      );
    const rolls = Array.from({ length: 10000 }, (_, index) => index / 10000);
    const count = (parkContext?: FrozenParkContext) =>
      rolls.filter((roll) => run(parkContext, roll)?.contact.fielding?.misplay === 'muff').length;
    expect(count(quirkPark('lumpyGrass')) / count()).toBeCloseTo(1.15, 2);
    expect(count(quirkPark('lumpyGrass', 0))).toBe(count());

    const error = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: false, parkContext: quirkPark('lumpyGrass') },
      profiles(),
      tuning,
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0.9998, 0),
    );
    expect(error).toMatchObject({
      outcome: 'reachedOnError',
      contact: { fielding: { misplay: 'muff', ordinaryOut: 'groundout' } },
    });
    const noOrdinaryOut = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: false, parkContext: quirkPark('lumpyGrass') },
      profiles(),
      { ...tuning, ordinaryMarginMs: 100000 },
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0.9998, 0),
    );
    expect(noOrdinaryOut?.outcome).toBe('single');
    expect(noOrdinaryOut?.contact.fielding?.ordinaryOut).toBeUndefined();
  });

  it('leaves old tuning and the runner-on-first force pathway unchanged without a park draw', () => {
    const run = (firstOccupied: boolean, range: RangeFieldingTuning = tuning) =>
      resolveRangeFielding(
        'groundout',
        { defense: home, batter, firstOccupied, parkContext: quirkPark('lumpyGrass') },
        profiles(),
        range,
        draws(0.5, 0.5, 0.2, 0.5),
        draws(0.9998, 0),
      );
    expect(run(true)).toMatchObject({ outcome: 'groundout' });
    expect(run(true)?.contact.fielding).toBeUndefined();
    expect(run(false, standardRangeFielding)).toEqual(
      resolveRangeFielding(
        'groundout',
        { defense: home, batter, firstOccupied: false, parkContext: deepPark },
        profiles(),
        standardRangeFielding,
        draws(0.5, 0.5, 0.2, 0.5),
        draws(0.9998, 0),
      ),
    );
  });

  it.each([
    ['groundout', true],
    ['groundout', false],
    ['single', true],
    ['double', true],
  ] as const)(
    'keeps %s with firstOccupied=%s unchanged without lumpy grass',
    (quality, firstOccupied) => {
      const contact = {
        ...standardV2.contact,
        profiles: {
          ...standardV2.contact.profiles,
          [quality]: { angle: [-9, -9], distance: [0.4, 0.4] },
        },
      } as const;
      const run = (range: RangeFieldingTuning, parkContext?: FrozenParkContext) => {
        const calls = { geometry: 0, fielding: 0, park: 0 };
        const play = resolveRangeFielding(
          quality,
          { defense: home, batter, firstOccupied, parkContext },
          contact,
          range,
          () => {
            calls.geometry++;
            return 0.5;
          },
          () => {
            calls.fielding++;
            return 0.5;
          },
          {
            tuning: contactPhysics,
            exitSpeed: 88,
            recheckExtraBase: false,
            parkGroundRandom: () => {
              calls.park++;
              return 0;
            },
          },
        );
        return { play, calls };
      };
      for (const parkContext of [undefined, deepPark, quirkPark('lumpyGrass', 0)]) {
        const actual = run(tuning, parkContext);
        expect(actual).toEqual(run(standardRangeFielding, parkContext));
        expect(actual.calls.park).toBe(0);
      }
    },
  );

  it('keeps force plays intact except for an ordinary out lost to a ground muff', () => {
    const first = away.lineup[1].id;
    const context = { batterId: batter.id, bases: [first, null, null] as const, outs: 0 };
    const run = (race: number, muff: number) =>
      resolveRangeFielding(
        'groundout',
        { defense: home, batter, firstOccupied: true, parkContext: quirkPark('lumpyGrass') },
        profiles(),
        tuning,
        draws(0.5, 0.5, 0.2, 0.5),
        () => {
          throw new Error('The force pathway must keep its fielding draw.');
        },
        {
          tuning: contactPhysics,
          exitSpeed: 88,
          recheckExtraBase: false,
          parkGroundRandom: draws(race, muff),
        },
      )!;
    const clean = run(0, 0.99);
    expect(clean.outcome).toBe('groundout');
    expect(clean.contact.fielding).toBeUndefined();
    const force = resolveForceRace(
      {
        outcome: clean.outcome,
        contact: clean.contact,
        context,
        offense: away,
        defense: home,
        batter,
      },
      forceRace,
      () => 0,
      () => 0,
    );
    expect(force?.play.outsRecorded).toBeGreaterThan(0);

    const candidate = run(0.9998, 0);
    expect(candidate).toMatchObject({
      outcome: 'groundout',
      parkGroundError: { fielding: { misplay: 'muff', ordinaryOut: 'groundout' } },
    });
    const missed = resolveForceRace(
      {
        outcome: candidate.outcome,
        contact: candidate.contact,
        context,
        offense: away,
        defense: home,
        batter,
      },
      { ...forceRace, reactionMs: 20000 },
      () => 0.5,
      () => 0.5,
    )!;
    expect(missed.play.outsRecorded).toBe(0);
    expect(applyParkGroundError(candidate, missed.play).outcome).toBe('groundout');
    const missedContact = {
      ...candidate.contact,
      fielding: { ...missed.fielding, ballArrivalMs: missed.fielding.arrivalMs },
    };
    const annotated = annotateParkGroundMuff(candidate, missed.play, missedContact);
    expect(annotated?.fielding).toMatchObject({ misplay: 'muff' });
    expect(annotated?.fielding?.ordinaryOut).toBeUndefined();
    const error = applyParkGroundError(candidate, force!.play);
    expect(resolveV3Play(error, context)).toMatchObject({
      outcome: 'reachedOnError',
      outsRecorded: 0,
      bases: [batter.id, first, null],
    });
    expect(force!.play.outsRecorded).toBeGreaterThan(0);
  });

  it('charges the clean force fielder when nearest-position and spray selectors differ', () => {
    const x = 0.25;
    const y = 0.416;
    const range = Math.hypot(x, y);
    const spray = (Math.atan(x / y) / (Math.PI / 4) + 1) / 2;
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        groundout: { angle: [-9, -9], distance: [range, range] },
      },
    } as const;
    const candidate = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: true, parkContext: quirkPark('lumpyGrass') },
      contact,
      {
        ...tuning,
        ordinaryMarginMs: -100000,
        recoveryMs: 10000,
        ground: { ...tuning.ground, runnerMs: 5000, misplay: 0.5 },
      },
      draws(0.5, 0.5, spray, 0.5),
      () => 0.5,
      {
        tuning: contactPhysics,
        exitSpeed: 88,
        recheckExtraBase: false,
        parkGroundRandom: draws(0.999999, 0),
      },
    )!;
    expect(candidate.contact.fielder).toBe('1B');
    expect(candidate.parkGroundError?.fielding?.fielder).toBe('1B');
    const first = away.lineup[1].id;
    const context = { batterId: batter.id, bases: [first, null, null] as const, outs: 0 };
    const force = resolveForceRace(
      { ...candidate, context, offense: away, defense: home, batter },
      { ...forceRace, runnerMs: 10000 },
      () => 0,
      () => 0,
    )!;
    expect(force.fielding.fielder).toBe('1B');
    expect(applyParkGroundError(candidate, force.play).contact?.fielding?.fielder).toBe('1B');
  });

  it('keeps a clean ground hit a hit even if the fielder muffs it', () => {
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        single: { angle: [-9, -9], distance: [0.4, 0.4] },
      },
    } as const;
    const run = (race: number, roll: number) =>
      resolveRangeFielding(
        'single',
        { defense: home, batter, firstOccupied: true, parkContext: quirkPark('lumpyGrass') },
        contact,
        tuning,
        draws(0.5, 0.5, 0.2, 0.5),
        () => 0.5,
        {
          tuning: contactPhysics,
          exitSpeed: 88,
          recheckExtraBase: false,
          parkGroundRandom: draws(race, roll),
        },
      )!;
    const hit = run(0.9998, 0);
    expect(hit.outcome).toBe('single');
    expect(hit.contact.fielding?.misplay).toBe('muff');
    expect(hit.contact.fielding?.ordinaryOut).toBeUndefined();
    expect(
      resolveV3Play(hit, { batterId: batter.id, bases: [null, null, null], outs: 0 }, true),
    ).toMatchObject({ outcome: 'single', outsRecorded: 0 });
    expect(run(0, 0.99).contact.fielding).toBeUndefined();
  });

  it('scales the ground-hit muff chance by lumpy-grass strength without scoring an error', () => {
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        single: { angle: [-9, -9], distance: [0.4, 0.4] },
      },
    } as const;
    const count = (parkContext: FrozenParkContext) =>
      Array.from({ length: 10000 }, (_, index) =>
        resolveRangeFielding(
          'single',
          { defense: home, batter, firstOccupied: true, parkContext },
          contact,
          { ...tuning, recoveryMs: 0 },
          draws(0.5, 0.5, 0.2, 0.5),
          () => 0.5,
          {
            tuning: contactPhysics,
            exitSpeed: 88,
            recheckExtraBase: false,
            parkGroundRandom: draws(0, index / 10000),
          },
        ),
      ).filter((play) => play?.contact.fielding?.misplay === 'muff').length;
    expect(count(quirkPark('lumpyGrass')) / count(quirkPark('lumpyGrass', 0.5))).toBeCloseTo(
      1.15 / 1.075,
      2,
    );
  });

  it.each(['double', 'triple'] as const)(
    'keeps a ground %s a hit when extra-base races are disabled',
    (quality) => {
      const contact = {
        ...standardV2.contact,
        profiles: {
          ...standardV2.contact.profiles,
          [quality]: { angle: [-9, -9], distance: [0.4, 0.4] },
        },
      } as const;
      const hit = resolveRangeFielding(
        quality,
        { defense: home, batter, firstOccupied: false, parkContext: quirkPark('lumpyGrass') },
        contact,
        tuning,
        draws(0.5, 0.5, 0.2, 0.5),
        () => 0.5,
        {
          tuning: contactPhysics,
          exitSpeed: 88,
          recheckExtraBase: false,
          parkGroundRandom: draws(0.9998, 0),
        },
      );
      expect(hit).toMatchObject({ outcome: quality, contact: { fielding: { misplay: 'muff' } } });
      expect(hit?.contact.fielding?.ordinaryOut).toBeUndefined();
    },
  );

  it('records an occupied-first muff through the game and scorecard', () => {
    const profile = {
      ...standardV16,
      advanced: { ...standardV16.advanced, doublePlay: 1 },
      v3: {
        ...standardV16.v3,
        range: {
          ...standardV16.v3.range,
          parkFielding,
          recoveryMs: 3000,
          ground: { ...standardV16.v3.range.ground, misplay: 0.5 },
        },
      },
    };
    const fixture = { ...exhibitionFixture, parkContext: quirkPark('lumpyGrass') };
    const frames = [...playGame({ ...fixture, seed: 1 }, exhibitionPitching, profile, 3)];
    const error = frames.find(
      ({ event }, index) =>
        index > 0 &&
        frames[index - 1].position.bases[0] &&
        event.play?.outcome === 'reachedOnError' &&
        event.play.contact?.fielding?.misplay === 'muff',
    );
    expect(error?.event.play).toMatchObject({
      outcome: 'reachedOnError',
      outsRecorded: 0,
      contact: { fielding: { ordinaryOut: 'groundout' } },
    });
    const defense = error?.event.batting === 'away' ? 'home' : 'away';
    expect(error?.boxScore[defense].errors).toBeGreaterThan(0);
  });

  it('records a muff on an already-safe force without charging an error', () => {
    const profile = {
      ...standardV16,
      advanced: { ...standardV16.advanced, doublePlay: 1 },
      v3: {
        ...standardV16.v3,
        forceRace: { ...forceRace, reactionMs: 20000 },
        range: {
          ...standardV16.v3.range,
          parkFielding,
          recoveryMs: 3000,
          ground: { ...standardV16.v3.range.ground, misplay: 0.5 },
        },
      },
    };
    const fixture = { ...exhibitionFixture, parkContext: quirkPark('lumpyGrass') };
    const frames = [...playGame({ ...fixture, seed: 1 }, exhibitionPitching, profile, 3)];
    const safe = frames.find(
      ({ event }) =>
        event.play?.outcome === 'fieldersChoice' &&
        event.play.outsRecorded === 0 &&
        event.play.contact?.fielding?.misplay === 'muff',
    );
    expect(safe?.event.play?.contact?.forceRace).toBeDefined();
    expect(safe?.event.play?.contact?.fielding?.ordinaryOut).toBeUndefined();
  });

  it('does not alter air-ball muffs or ground-ball throwing errors', () => {
    const run = (quality: 'single' | 'groundout', parkContext: FrozenParkContext) =>
      resolveRangeFielding(
        quality,
        { defense: home, batter, firstOccupied: false, parkContext },
        profiles(),
        tuning,
        draws(0.5, 0.5, 0.2, 0.5),
        draws(0, 0.99),
        {
          tuning: contactPhysics,
          exitSpeed: 88,
          recheckExtraBase: false,
          throwErrorChance: 0.1,
          throwRandom: () => 0.09,
        },
      );
    expect(run('single', quirkPark('lumpyGrass'))).toEqual(run('single', deepPark));
    expect(run('groundout', quirkPark('lumpyGrass'))).toEqual(run('groundout', deepPark));
    expect(run('groundout', deepPark)?.contact.fielding?.misplay).toBe('throw');
  });

  it('limits alley effects to uncaught deep central balls and uses a separate triple draw', () => {
    const contact = {
      ...standardV2.contact,
      profiles: {
        ...standardV2.contact.profiles,
        single: { angle: [30, 30], distance: [0.9, 0.9] },
      },
    } as const;
    const run = (options: {
      speed?: number;
      spray?: number;
      parkContext?: FrozenParkContext;
      tripleRoll?: number;
    }) =>
      resolveRangeFielding(
        'single',
        {
          defense: home,
          batter,
          firstOccupied: false,
          parkContext: options.parkContext ?? quirkPark('triplesAlley'),
        },
        contact,
        { ...tuning, travelPerSecond: options.speed ?? 0.001 },
        draws(0.5, 0.5, options.spray ?? 0.5, 0.5),
        draws(0.5, 0.5),
        {
          tuning: contactPhysics,
          exitSpeed: 88,
          recheckExtraBase: false,
          parkTripleRandom: () => options.tripleRoll ?? 0,
        },
      );
    expect(run({})?.outcome).toBe('triple');
    expect(run({ tripleRoll: 0.9 })?.outcome).toBe('single');
    expect(run({ spray: 0.9 })?.outcome).toBe('single');
    expect(run({ parkContext: deepPark })?.outcome).toBe('single');
    expect(run({ speed: 1 })?.outcome).toBe('flyout');
    expect(run({})!.contact.fielding!.arrivalMs).toBeGreaterThan(
      run({ parkContext: deepPark })!.contact.fielding!.arrivalMs,
    );
  });

  it('can extend a deep double but not a shallow ball, and needs its own draw', () => {
    const run = (distance: number, random?: () => number) => {
      const contact = {
        ...standardV2.contact,
        profiles: {
          ...standardV2.contact.profiles,
          double: { angle: [30, 30], distance: [distance, distance] },
        },
      } as const;
      return resolveRangeFielding(
        'double',
        { defense: home, batter, firstOccupied: false, parkContext: quirkPark('triplesAlley') },
        contact,
        { ...tuning, travelPerSecond: 0.001 },
        draws(0.5, 0.5, 0.5, 0.5),
        draws(0.5, 0.5),
        {
          tuning: contactPhysics,
          exitSpeed: 88,
          recheckExtraBase: true,
          parkTripleRandom: random,
        },
      );
    };
    expect(run(0.9, () => 0)?.outcome).toBe('triple');
    expect(run(0.9)?.outcome).toBe('double');
    expect(run(0.7, () => 0)?.outcome).toBe('double');
  });
});
