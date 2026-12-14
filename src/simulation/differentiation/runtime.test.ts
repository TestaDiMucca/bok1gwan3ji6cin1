import { expect, it } from 'vitest';
import { differentiationPolicy as policy } from '#data/differentiation/policy';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { standardV11 } from '#data/simulation/profiles/slice1/standard-v11';
import { exhibitionFixture } from '#fixtures/exhibition';
import { playerQuirkCatalog } from '#data/differentiation/quirks';
import { openingState } from '#simulation/rules/game-flow';
import { pitchContext } from './pitch-context.ts';
import { generateQuirks, validQuirks } from './quirks.ts';
import { batterDecisionTuning, modifierEffect, runtimeBatter } from './runtime.ts';

const tuning = leagueTuningProfiles['standard-v8'];
const team = exhibitionFixture.away;
const original = team.lineup[0];
const quirk = (key: (typeof playerQuirkCatalog)[number]['key']) => ({
  ...original,
  quirks: [{ key, strength: 1 }],
  seasonAppearances: 0,
});

it('applies the homesick quirk as hot form only to the home side', () => {
  const home = {
    ...exhibitionFixture.home,
    lineup: exhibitionFixture.home.lineup.map((player) => ({
      ...player,
      quirks: [{ key: 'homesick', strength: 1 }] as const,
    })),
    startingPitcher: {
      ...exhibitionFixture.home.startingPitcher,
      quirks: [{ key: 'homesick', strength: 1 }] as const,
    },
  };
  const fixture = {
    ...exhibitionFixture,
    home,
    differentiationPolicy: policy,
    differentiation: { modifiers: false, quirks: true },
  };
  const enabled = standardV11.v3.extendedQuirks;
  const legacyPitcher = pitchContext(fixture, home, openingState);
  const homePitcher = pitchContext(fixture, home, openingState, enabled);
  expect(homePitcher.pitcher.pitchingProfile!.command).toBeGreaterThan(
    legacyPitcher.pitcher.pitchingProfile!.command!,
  );
  expect(homePitcher.velocity).toBeGreaterThan(legacyPitcher.velocity);
  const hotPitcher = {
    ...home.startingPitcher,
    quirks: [],
    modifiers: [{ kind: 'hot', magnitude: policy.formStrength, remainingInnings: 9 }] as const,
  };
  const hotFixture = {
    ...fixture,
    differentiation: { modifiers: true, quirks: true },
    home: { ...home, startingPitcher: hotPitcher },
  };
  const hot = pitchContext(hotFixture, hotFixture.home, openingState, enabled);
  expect(homePitcher.pitcher.pitchingProfile?.command).toBe(hot.pitcher.pitchingProfile?.command);
  expect(homePitcher.velocity).toBe(hot.velocity);
  const homeBattingState = { ...openingState, batting: 'home' as const };
  const legacyBatter = pitchContext(fixture, fixture.away, homeBattingState);
  const homeBatter = pitchContext(fixture, fixture.away, homeBattingState, enabled);
  expect(homeBatter.batter.battingProfile!.contact).toBeGreaterThan(
    legacyBatter.batter.battingProfile!.contact!,
  );
  const disabled = { ...fixture, differentiation: { modifiers: false, quirks: false } };
  expect(pitchContext(disabled, home, openingState, enabled).pitcher).toEqual(
    pitchContext(disabled, home, openingState).pitcher,
  );
  expect(pitchContext(fixture, fixture.away, openingState, enabled).batter).toEqual(
    legacyPitcher.batter,
  );
});

it('generates deterministic eligible catalog entries and rejects conflicting or invalid grants', () => {
  const oneQuirk = [{ count: 1, weight: 1 }];
  for (let seed = 0; seed < 50; seed++) {
    const first = generateQuirks(seed, 'player', 'batter', oneQuirk);
    expect(first).toEqual(generateQuirks(seed, 'player', 'batter', oneQuirk));
    expect(validQuirks(first, 'batter')).toBe(true);
  }
  expect(
    validQuirks(
      [
        { key: 'hotStarter', strength: 1 },
        { key: 'lateStarter', strength: 1 },
      ],
      'batter',
    ),
  ).toBe(false);
  expect(validQuirks([{ key: 'kbSpecialist', strength: 1 }], 'batter')).toBe(false);
  expect(validQuirks([{ key: 'leader', strength: NaN }], 'pitcher')).toBe(false);
});

it.each(playerQuirkCatalog)(
  'accepts the forced $key fixture with finite bounded runtime decisions',
  ({ key, role }) => {
    const player = quirk(key);
    expect(validQuirks(player.quirks, role ?? 'batter')).toBe(true);
    const active = runtimeBatter(player, team, 1, true, policy);
    expect(active.battingProfile!.contact).toBeGreaterThanOrEqual(-1);
    expect(active.battingProfile!.contact).toBeLessThanOrEqual(1);
  },
);

it('scales Clutch only with RISP, limits opening effects by own appearances, and leaves input ratings intact', () => {
  const player = quirk('clutch');
  const before = JSON.stringify(player);
  expect(runtimeBatter(player, team, 1, true, policy).battingProfile!.contact).toBeGreaterThan(
    runtimeBatter(player, team, 1, false, policy).battingProfile!.contact!,
  );
  const hot = quirk('hotStarter');
  expect(runtimeBatter(hot, team, 1, false, policy).battingProfile!.contact).toBeGreaterThan(
    runtimeBatter({ ...hot, seasonAppearances: 8 }, team, 1, false, policy).battingProfile!
      .contact!,
  );
  expect(JSON.stringify(player)).toBe(before);
});

it('keeps independent modifier/quirk bypasses and bounds combined effects with composure damping', () => {
  const player = {
    ...quirk('patient'),
    modifiers: [{ kind: 'cold', magnitude: 0.8, remainingInnings: 9 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    differentiationPolicy: policy,
    away: { ...team, lineup: [player, ...team.lineup.slice(1)] },
  };
  const baseline = pitchContext(
    { ...fixture, differentiation: { modifiers: false, quirks: false } },
    fixture.home,
    openingState,
  );
  expect(baseline.batter.battingProfile!.contact).toBe(original.battingProfile?.contact ?? 0);
  expect(baseline.batting(tuning.batter)).toEqual(tuning.batter);
  const quirksOnly = pitchContext(
    { ...fixture, differentiation: { modifiers: false, quirks: true } },
    fixture.home,
    openingState,
  );
  expect(quirksOnly.batter.battingProfile!.contact).toBe(original.battingProfile?.contact ?? 0);
  expect(quirksOnly.batting(tuning.batter).chaseSwingRate).toBeLessThan(
    tuning.batter.chaseSwingRate,
  );
  const cold = modifierEffect(player, { ...team, modifiers: player.modifiers }, 1, policy);
  expect(Math.abs(cold.form)).toBeLessThanOrEqual(policy.maximumDecisionEffect);
  expect(
    Math.abs(modifierEffect({ ...player, traits: { composure: 1 } }, team, 1, policy).form),
  ).toBeLessThanOrEqual(Math.abs(cold.form));
  expect(
    batterDecisionTuning(quirk('patient'), team, 1, tuning.batter, policy).chaseSwingRate,
  ).toBeLessThan(tuning.batter.chaseSwingRate);
});

it('grants a primary slow knuckleball at runtime without changing the saved repertoire', () => {
  const pitcher = {
    ...exhibitionFixture.home.startingPitcher,
    quirks: [{ key: 'kbSpecialist', strength: 1 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    differentiationPolicy: policy,
    differentiation: { modifiers: false, quirks: true },
    home: { ...exhibitionFixture.home, startingPitcher: pitcher },
  };
  const pitches = [
    { kind: 'fastball', velocity: 94 },
    { kind: 'slider', velocity: 85 },
  ] as const;
  expect(pitchContext(fixture, fixture.home, openingState).repertoire(pitches)).toMatchObject([
    { kind: 'knuckleball', velocity: 76, usage: 0.85 },
    { kind: 'fastball', velocity: 94 },
  ]);
  expect(pitches).toHaveLength(2);
  expect(pitches[0].kind).toBe('fastball');
});

it.each([
  ['arrogant', 0.2],
  ['desperate', -0.2],
] as const)(
  'exposes %s risk to runner decisions only after credible production',
  (key, recentProduction) => {
    const runner = { ...quirk(key), recentProduction };
    const fixture = {
      ...exhibitionFixture,
      differentiationPolicy: policy,
      differentiation: { modifiers: false, quirks: true },
      away: { ...team, lineup: [runner, ...team.lineup.slice(1)] },
    };
    const context = pitchContext(fixture, fixture.home, openingState);
    expect(context.offense.lineup[0].traits!.riskAppetite).toBeGreaterThan(
      runner.traits?.riskAppetite ?? 0,
    );
    expect(
      runtimeBatter({ ...runner, recentProduction: undefined }, team, 1, false, policy).traits!
        .riskAppetite,
    ).toBe(runner.traits?.riskAppetite ?? 0);
  },
);

it('keeps a short pep response separate from a sustained form state', () => {
  const player = {
    ...original,
    modifiers: [{ kind: 'hot', magnitude: 0.1, remainingInnings: 27 }] as const,
    pepTalk: { magnitude: -0.02, remainingInnings: 4 },
    traits: { composure: 0 },
  };
  expect(modifierEffect(player, team, 1, policy).form).toBeCloseTo(0.08);
  expect(modifierEffect(player, team, 5, policy).form).toBeCloseTo(0.1);
  expect(player.modifiers[0].remainingInnings).toBe(27);
});

it('uses configurable weights and excludes ineligible quirks with deterministic draws', async () => {
  const { playerQuirkTuning } = await import('#data/differentiation/quirk-tuning');
  const zero = Object.fromEntries(
    Object.keys(playerQuirkTuning.weights).map((key) => [key, 0]),
  ) as typeof playerQuirkTuning.weights;
  const weighted = { ...zero, patient: 1, flamethrower: 20 };
  const noQuirks = [{ count: 0, weight: 1 }];
  const oneQuirk = [{ count: 1, weight: 1 }];
  expect(generateQuirks(42, 'configured', 'batter', noQuirks, [], weighted)).toEqual([]);
  expect(generateQuirks(42, 'configured', 'batter', oneQuirk, [], weighted)).toEqual(
    generateQuirks(42, 'configured', 'batter', oneQuirk, [], weighted),
  );
  expect(generateQuirks(42, 'configured', 'batter', oneQuirk, [], weighted)[0].key).toBe('patient');
  expect(generateQuirks(42, 'configured', 'batter', oneQuirk, ['patient'], weighted)).toEqual([]);
  expect(() =>
    generateQuirks(42, 'configured', 'batter', oneQuirk, [], {
      ...weighted,
      patient: Infinity,
    }),
  ).toThrow('Invalid quirk weight');
  expect(() =>
    generateQuirks(42, 'configured', 'batter', [{ count: 1.5, weight: 1 }], [], weighted),
  ).toThrow('Invalid quirk count weights');
});

it('generates the requested number of non-conflicting quirks without replacement', () => {
  for (const count of [0, 1, 2, 3, 4]) {
    const quirks = generateQuirks(104, `player-${count}`, 'batter', [{ count, weight: 1 }]);
    expect(quirks).toHaveLength(count);
    expect(new Set(quirks.map(({ key }) => key)).size).toBe(count);
    expect(validQuirks(quirks, 'batter')).toBe(true);
  }
});
