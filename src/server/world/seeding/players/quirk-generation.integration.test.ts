import { expect, it } from 'vitest';
import { generateRoster } from './roster.ts';
import { applyGeneratedQuirks } from './quirk-generation.ts';
import { validQuirks } from '#simulation/differentiation/quirks';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { validatePlayerProfile } from '#server/application/management/players/rosters';

const roster = generateRoster({
  teamId: 'quirks',
  seed: 775,
  style: 'balanced',
  quirkRatings: false,
});
const batter = { ...roster.lineup[0], quirks: [] };
const pitcher = { ...roster.rotation[0], quirks: [] };

it('generates identical profiles from a seed and keeps the same identities and quirks for generation controls', () => {
  const options = { teamId: 'control', seed: 19, style: 'balanced' as const };
  const active = generateRoster(options);
  expect(active).toEqual(generateRoster(options));
  const control = generateRoster({ ...options, quirkRatings: false });
  expect(active.lineup.map(({ id, name, quirks }) => ({ id, name, quirks }))).toEqual(
    control.lineup.map(({ id, name, quirks }) => ({ id, name, quirks })),
  );
});

it.each([
  ['patient', 'composure'],
  ['workhorse', 'stamina'],
  ['flamethrower', 'arm'],
] as const)(
  'derives %s generation ratings once and honors the ratings-off control',
  (key, rating) => {
    const source = key === 'patient' ? batter : pitcher;
    const active = applyGeneratedQuirks(source, [{ key, strength: 1 }]);
    const control = applyGeneratedQuirks(source, [{ key, strength: 1 }], false);
    if (rating === 'composure')
      expect(active.traits!.composure).toBeGreaterThan(control.traits!.composure!);
    if (rating === 'arm')
      expect(active.fieldingProfile!.arm).toBeGreaterThan(control.fieldingProfile!.arm!);
    if (rating === 'stamina')
      expect((active as typeof pitcher).pitchingProfile.stamina).toBeGreaterThan(
        (control as typeof pitcher).pitchingProfile.stamina!,
      );
  },
);

it('trades offense for Finesse and defense, and builds both Full TWP role profiles', () => {
  const finesse = applyGeneratedQuirks(batter, [{ key: 'finesse', strength: 1 }]);
  expect(finesse.battingProfile!.contact).toBeGreaterThan(batter.battingProfile!.contact!);
  expect(finesse.battingProfile!.power).toBeLessThan(batter.battingProfile!.power!);
  const specialist = applyGeneratedQuirks(batter, [{ key: 'defensiveSpecialist', strength: 1 }]);
  expect(specialist.fieldingProfile!.handling).toBeGreaterThan(batter.fieldingProfile!.handling!);
  expect(specialist.battingProfile!.contact).toBeLessThan(batter.battingProfile!.contact!);
  expect(applyGeneratedQuirks(batter, [{ key: 'fullTwp', strength: 1 }]).twoWay?.role).toBe(
    'pitcher',
  );
  expect(applyGeneratedQuirks(pitcher, [{ key: 'fullTwp', strength: 1 }]).twoWay?.role).toBe(
    'batter',
  );
});

it('scales generated ratings for Journeyman and Born natural and applies Bullet skills', () => {
  const average = {
    ...batter,
    traits: { strength: 0, speed: 0, reads: 0, riskAppetite: 0, composure: 0 },
    battingProfile: { contact: 0.5, power: 0.5, zoneCoverage: 0.5 },
  };
  const journeyman = applyGeneratedQuirks(average, [{ key: 'journeyman', strength: 1 }]);
  const natural = applyGeneratedQuirks(average, [{ key: 'bornNatural', strength: 1 }]);
  expect(journeyman.battingProfile.contact).toBeCloseTo(-0.1);
  expect(journeyman.traits.speed).toBeCloseTo(-0.4);
  expect(natural.battingProfile.contact).toBeCloseTo(0.8);
  expect(natural.traits.speed).toBeCloseTo(0.2);
  const bullet = applyGeneratedQuirks(average, [{ key: 'bullet', strength: 1 }]);
  expect(bullet.traits.speed).toBeCloseTo(0.3);
  expect(bullet.battingProfile.contact).toBeGreaterThan(average.battingProfile.contact);
  expect(bullet.battingProfile.power).toBeLessThan(average.battingProfile.power);
  expect(
    validQuirks(
      [
        { key: 'journeyman', strength: 1 },
        { key: 'bornNatural', strength: 1 },
      ],
      'batter',
    ),
  ).toBe(false);
});

it('validates a generated knuckleball arsenal, usage and runtime grants without rewriting saved ratings', () => {
  using db = openLeagueDatabase();
  const specialist = applyGeneratedQuirks(pitcher, [{ key: 'kbSpecialist', strength: 1 }]);
  const saved = validatePlayerProfile(db, specialist.id, 'pitcher', {
    ...specialist,
  }) as unknown as typeof specialist;
  expect(saved.repertoire).toEqual(specialist.repertoire);
  const granted = validatePlayerProfile(
    db,
    pitcher.id,
    'pitcher',
    { ...pitcher, quirks: [{ key: 'workhorse', strength: 1 }] },
    { ...pitcher },
  ) as unknown as typeof pitcher;
  expect(granted.pitchingProfile).toEqual(pitcher.pitchingProfile);
  expect(granted.traits).toEqual(pitcher.traits);
  expect(() =>
    validatePlayerProfile(db, pitcher.id, 'pitcher', {
      ...pitcher,
      quirks: [{ key: 'fullTwp', strength: 1 }],
      twoWay: undefined,
    }),
  ).toThrow('both role profiles');
});

it('records generation seeds and marks later manual quirk edits without losing provenance on unrelated edits', () => {
  using db = openLeagueDatabase();
  const generated = generateRoster({ teamId: 'provenance', seed: 275, style: 'balanced' })
    .lineup[0];
  const record = generated as unknown as Record<string, unknown>;
  expect(record.quirkGeneration).toMatchObject({
    source: 'generated',
    seed: 275,
    quirks: generated.quirks,
  });
  const saved = validatePlayerProfile(db, generated.id, 'batter', record, record);
  expect(saved.quirkGeneration).toEqual(record.quirkGeneration);
  const edited = validatePlayerProfile(
    db,
    generated.id,
    'batter',
    { ...record, quirks: [{ key: 'clutch', strength: 1 }] },
    record,
  );
  expect(edited.quirkGeneration).toEqual({ source: 'manual' });
  const cleared = validatePlayerProfile(
    db,
    generated.id,
    'batter',
    { ...record, quirks: [] },
    { ...record, quirks: [{ key: 'clutch', strength: 1 }] },
  );
  expect(cleared.quirkGeneration).toEqual({ source: 'manual' });
  const legacy = { ...record, quirks: undefined, quirkGeneration: undefined };
  expect(
    validatePlayerProfile(db, generated.id, 'batter', { ...legacy, quirks: [] }, legacy)
      .quirkGeneration,
  ).toBeUndefined();
  expect(
    validatePlayerProfile(
      db,
      generated.id,
      'batter',
      { ...legacy, quirks: [], quirksEdited: true },
      legacy,
    ).quirkGeneration,
  ).toEqual({ source: 'manual' });
});

it('generates broad utility training with a higher relative bench chance without losing backup coverage', async () => {
  const { generateUtilityPositions } = await import('#data/generation/secondary-positions');
  let ordinary = 0;
  let bench = 0;
  for (let seed = 0; seed < 500; seed++) {
    const normal = generateUtilityPositions('sample', seed, 'SS', 'right');
    const reserve = generateUtilityPositions('sample', seed, 'SS', 'right', 1.2);
    if (normal.length) {
      ordinary++;
      expect(reserve).toEqual(normal);
      expect(new Set(['SS', ...normal]).size).toBeGreaterThanOrEqual(4);
    }
    if (reserve.length) bench++;
    const left = generateUtilityPositions('left', seed, 'LF', 'left', 1.2);
    expect(left.every((position) => ['1B', 'CF', 'RF'].includes(position))).toBe(true);
  }
  expect(ordinary).toBeGreaterThan(0);
  expect(bench).toBeGreaterThan(ordinary);
  const first = generateRoster({ teamId: 'utility', seed: 20, style: 'balanced' });
  expect(first.bench[0].position).toBe('C');
  expect(first.bench[1].secondaryPositions).toEqual(expect.arrayContaining(['2B', '3B']));
  expect(
    first.bench.every(
      (player) =>
        (player as unknown as { quirkGeneration?: { utilityMultiplier?: number } }).quirkGeneration
          ?.utilityMultiplier === 1.2,
    ),
  ).toBe(true);
});

it('uses the bench multiplier as Super Utility weight without exceeding the sampled count', async () => {
  const { fillGeneratedQuirks } = await import('#server/application/management/players/quirks/backfill');
  const { playerQuirkTuning } = await import('#data/differentiation/quirk-tuning');
  const { generateQuirks } = await import('#simulation/differentiation/quirks');
  const countWeights = [{ count: 1, weight: 1 }];
  const weights = {
    ...Object.fromEntries(Object.keys(playerQuirkTuning.weights).map((key) => [key, 0])),
    patient: 1,
    superUtility: 1,
  } as typeof playerQuirkTuning.weights;
  const tuning = { ...playerQuirkTuning, countWeights, weights };
  const id = Array.from({ length: 1000 }, (_, index) => `reserve-${index}`).find((candidate) => {
    const normal = generateQuirks(7, candidate, 'batter', countWeights, [], weights);
    const reserve = generateQuirks(7, candidate, 'batter', countWeights, [], weights, 1.2);
    return (
      !normal.some(({ key }) => key === 'superUtility') &&
      reserve.some(({ key }) => key === 'superUtility')
    );
  })!;
  expect(id).toBeDefined();
  const generated = generateQuirks(7, id, 'batter', countWeights, ['fullTwp'], tuning.weights, 1.2);
  expect(generated).toHaveLength(1);
  const profile = {
    quirks: generated,
    quirkGeneration: { source: 'generated', seed: 7, quirks: generated, utilityMultiplier: 1.2 },
  };
  expect(fillGeneratedQuirks(profile, id, 'batter', tuning)).toBe(false);
  expect(profile.quirks.some(({ key }) => key === 'superUtility')).toBe(true);
});

it('applies the ordinary catcher-to-first training draw to generated bench catchers', async () => {
  const { generateSecondaryPositions } = await import('#data/generation/secondary-positions');
  const teamId = Array.from({ length: 200 }, (_, index) => `catcher-team-${index}`).find((id) =>
    generateSecondaryPositions(`${id}-b10`, 'C', 'right').includes('1B'),
  )!;
  expect(teamId).toBeDefined();
  const roster = generateRoster({ teamId, seed: 42, style: 'balanced' });
  expect(roster.bench[0]).toMatchObject({
    position: 'C',
    secondaryPositions: expect.arrayContaining(['1B']),
  });
  const starter = roster.lineup.find(({ position }) => position === 'C')!;
  expect(starter.secondaryPositions ?? []).toEqual(
    expect.arrayContaining([...generateSecondaryPositions(starter.id, 'C', 'right')]),
  );
});
