import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { pitchSelectionV1 } from '#data/simulation/profiles/slice1/standard-v17';
import { standardV28 } from '#data/simulation/profiles/slice1/standard-v28';
import { exhibitionFixture } from '#fixtures/exhibition';
import { seededRandom } from '#helpers/random';
import { selectPlannedPitch } from './pitch-plan.ts';
import { pitchQualityAdjustment, pitchSequence, plannedResponse } from './pitch-response.ts';
import { applyPitchMatchup } from './matchups/pitch-matchup.ts';
import { reducedPitchVelocity } from './pitching.ts';
import { battingHand, executePitch, respondV3 } from './plate-pitch-v3.ts';

const batter = exhibitionFixture.away.lineup[0];
const repertoire = [
  { kind: 'fastball', velocity: 93 },
  { kind: 'slider', velocity: 85 },
] as const;
const context = {
  batter,
  battingHand: 'right' as const,
  throwingHand: 'right' as const,
  count: { balls: 0, strikes: 0 },
};

it('reduces delivered speed within pitch bounds without changing the saved velocity', () => {
  const offering = { kind: 'changeup' as const, velocity: 84 };
  expect(reducedPitchVelocity(offering.kind, offering.velocity, 1, 15)).toBe(69);
  expect(reducedPitchVelocity(offering.kind, offering.velocity, 0, 15)).toBe(84);
  expect(reducedPitchVelocity(offering.kind, 46, 1, 15)).toBe(45);
  expect(offering.velocity).toBe(84);
});

it('changes contact for paired pitches with equal speed, location and hitter inputs', () => {
  const pitch = { kind: 'slider' as const, velocity: 85, x: 0.2, y: 0.1 };
  const { v3, batter: batting } = standardV28;
  function outcomes(quality: number) {
    const adjustment = applyPitchMatchup(
      pitch,
      batter,
      'right',
      batting,
      -pitchQualityAdjustment(quality, v3.pitchSelection.qualityContact),
      v3.pitchMatchup,
    );
    const random = seededRandom(811);
    let contacts = 0;
    for (let i = 0; i < 20000; i++) {
      const result = respondV3(
        pitch,
        context.count,
        batter,
        adjustment.contactAdjustment,
        false,
        adjustment.batting,
        v3,
        random,
        undefined,
        'right',
      );
      contacts += Number(result === 'foul' || result === 'inPlay');
    }
    return contacts;
  }
  expect(outcomes(1)).toBeLessThan(outcomes(-1));
});

it('classifies only nearby repeats and different pitches with a speed change', () => {
  const previous = {
    kind: 'slider' as const,
    velocity: 85,
    x: 0,
    y: 0,
    outcome: 'ball' as const,
    countBefore: context.count,
  };
  expect(pitchSequence(previous, undefined, pitchSelectionV1)).toBe('first');
  expect(
    pitchSequence({ ...previous, x: pitchSelectionV1.repeatDistance }, previous, pitchSelectionV1),
  ).toBe('repeatNear');
  expect(pitchSequence({ ...previous, x: 1, velocity: 95 }, previous, pitchSelectionV1)).toBe(
    'other',
  );
  expect(
    pitchSequence({ ...previous, kind: 'fastball', velocity: 91 }, previous, pitchSelectionV1),
  ).toBe('speedChange');
  expect(pitchSequence(previous, { ...previous, intentional: true }, pitchSelectionV1)).toBe(
    'first',
  );
});

it('favors strikes on three balls and chase targets on two strikes', () => {
  function chase(balls: number, strikes: number) {
    const random = seededRandom(91);
    let total = 0;
    for (let i = 0; i < 5000; i++) {
      const plan = selectPlannedPitch(
        repertoire,
        { ...context, count: { balls, strikes } },
        standardV16.pitching,
        pitchSelectionV1,
        random,
      );
      total += Number(plan.intent === 'chase');
    }
    return total;
  }
  expect(chase(3, 0)).toBeLessThan(chase(0, 0));
  expect(chase(0, 2)).toBeGreaterThan(chase(0, 0));
});

it('handles a single offering and mirrors targets for opposite hands', () => {
  const single = [repertoire[1]] as const;
  const right = selectPlannedPitch(
    single,
    context,
    standardV16.pitching,
    pitchSelectionV1,
    seededRandom(2),
  );
  const left = selectPlannedPitch(
    single,
    { ...context, battingHand: 'left', throwingHand: 'left' },
    standardV16.pitching,
    pitchSelectionV1,
    seededRandom(2),
  );
  expect(right.target.kind).toBe('slider');
  expect(left.intent).toBe(right.intent);
  expect(left.target.x).toBeCloseTo(-right.target.x);
  expect(left.target.y).toBeCloseTo(right.target.y);
});

it('lets command misses move an edge target into or out of the zone', () => {
  const target = { kind: 'slider' as const, velocity: 85, x: 0.99, y: 0 };
  const tuning = standardV16.v3;
  const inside = executePitch(target, 'right', { command: -1 }, tuning, () => 0, 2);
  const outside = executePitch(target, 'right', { command: -1 }, tuning, () => 0.99, 2);
  expect(inside.x).toBeLessThan(1);
  expect(outside.x).toBeGreaterThan(1);
  const precise = executePitch(target, 'right', { command: 1 }, tuning, () => 0.9, 2);
  const wild = executePitch(target, 'right', { command: -1 }, tuning, () => 0.9, 2);
  expect(Math.abs(precise.x - target.x)).toBeLessThan(Math.abs(wild.x - target.x));
});

it('scales forced inside misses without changing geometric hits', () => {
  const tuning = standardV16.v3;
  const target = { kind: 'slider' as const, velocity: 85, x: -1.6, y: 0 };
  function hits(scale: number, x = target.x) {
    const random = seededRandom(319);
    let count = 0;
    for (let i = 0; i < 40000; i++) {
      const pitch = executePitch({ ...target, x }, 'right', undefined, tuning, random, 1, scale);
      count += Number(pitch.x <= -tuning.bodyEdge && Math.abs(pitch.y) < tuning.bodyHeight);
    }
    return count;
  }
  const original = hits(1);
  expect(original).toBeGreaterThan(1000);
  expect(hits(0.4) / original).toBeCloseTo(0.4, 1);
  expect(hits(0)).toBe(0);
  expect(hits(0, -2.2)).toBe(40000);
});

it('only credits a hit by pitch on the batter side for either hand', () => {
  const pitch = { kind: 'fastball' as const, velocity: 93, x: -2, y: 0 };
  const respond = (x: number, hand: 'left' | 'right') =>
    respondV3(
      { ...pitch, x },
      context.count,
      batter,
      0,
      false,
      standardV16.batter,
      standardV16.v3,
      () => 1,
      undefined,
      hand,
    );
  const bodyEdge = standardV16.v3.bodyEdge;
  expect(respond(-bodyEdge, 'right')).toBe('hitByPitch');
  expect(respond(bodyEdge, 'right')).toBe('ball');
  expect(respond(bodyEdge, 'left')).toBe('hitByPitch');
  expect(respond(-bodyEdge, 'left')).toBe('ball');
  expect(battingHand({ ...batter, bats: 'switch' }, 'right')).toBe('left');
  expect(battingHand({ ...batter, bats: 'switch' }, 'left')).toBe('right');
});

it('separates location, risk and previous-pitch effects', () => {
  const pitch = {
    kind: 'slider' as const,
    velocity: 85,
    x: 0,
    y: 0,
    outcome: 'foul' as const,
    countBefore: context.count,
  };
  const center = plannedResponse(pitch, batter, standardV16.batter, 0, pitchSelectionV1);
  const edge = plannedResponse({ ...pitch, x: 1 }, batter, standardV16.batter, 0, pitchSelectionV1);
  const repeat = plannedResponse(pitch, batter, standardV16.batter, 0, pitchSelectionV1, pitch);
  const change = plannedResponse(pitch, batter, standardV16.batter, 0, pitchSelectionV1, {
    ...pitch,
    kind: 'fastball',
    velocity: 94,
  });
  const risk = plannedResponse(
    pitch,
    { ...batter, traits: { riskAppetite: 1 } },
    standardV16.batter,
    0,
    pitchSelectionV1,
  );
  expect(center.contact).toBeGreaterThan(edge.contact);
  expect(center.power).toBeGreaterThan(edge.power);
  expect(repeat.contact).toBeGreaterThan(center.contact);
  expect(change.contact).toBeLessThan(center.contact);
  expect(risk.batting.chaseSwingRate).toBeGreaterThan(center.batting.chaseSwingRate);
  expect(
    plannedResponse(pitch, batter, standardV16.batter, 0, pitchSelectionV1, {
      ...pitch,
      intentional: true,
    }).contact,
  ).toBe(center.contact);
});

it('changes a starter mix on later trips while keeping both offerings available', () => {
  const pitches = [
    { kind: 'fastball', velocity: 94, usage: 0.6, quality: 0 },
    { kind: 'slider', velocity: 85, usage: 0.4, quality: 0 },
  ] as const;
  function sliders(laterMix: number) {
    const random = seededRandom(188);
    let count = 0;
    for (let i = 0; i < 5000; i++) {
      const plan = selectPlannedPitch(
        pitches,
        { ...context, laterMix },
        standardV16.pitching,
        { ...pitchSelectionV1, qualityMix: 0.08 },
        random,
      );
      count += Number(plan.target.kind === 'slider');
    }
    return count;
  }
  const first = sliders(0);
  const later = sliders(0.12);
  expect(later).toBeGreaterThan(first);
  expect(later).toBeLessThan(5000);
});

it('keeps competitive targets available at three balls during a pitch-around', () => {
  const random = seededRandom(271);
  for (let i = 0; i < 1000; i++) {
    const plan = selectPlannedPitch(
      repertoire,
      {
        ...context,
        count: { balls: 3, strikes: 2 },
        around: 0.12,
      },
      standardV16.pitching,
      pitchSelectionV1,
      random,
    );
    if (plan.intent === 'zone')
      expect(Math.max(Math.abs(plan.target.x), Math.abs(plan.target.y))).toBeLessThanOrEqual(1);
  }
});
