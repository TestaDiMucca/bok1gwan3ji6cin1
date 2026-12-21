import { expect, it } from 'vitest';
import { marketPolicy, defaultClubPolicy } from '#data/offseason/market-policy';
import { scoutingValuation } from '#data/scouting/valuation';
import type { PlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer, reservationSalary, shouldRenew } from './valuation.ts';
import { createPreferences, choosePlayerOffer, offerUtility } from './preferences.ts';
import type { PlayerOffer, PlayerPreferences, RoleNeed } from './models.ts';

function snapshot(): PlayerSnapshot {
  const base = {
    id: 'p',
    name: 'Person',
    firstName: 'Test',
    lastName: 'Person',
    position: 'CF' as const,
    bats: 'right' as const,
    throws: 'right' as const,
    battingProfile: { contact: 0.5, power: 0.5 },
    fieldingProfile: { handling: 0, arm: 0 },
    traits: { reads: 0, speed: 0 },
  };
  return {
    version: 1,
    operationKey: 'round',
    playerId: 'p',
    teamId: 'club',
    role: 'batter',
    playerRevision: 0,
    teamRevision: 0,
    base,
    projected: { ...base, battingProfile: { contact: 0, power: 0 } },
    readiness: { potential: 1, readiness: -0.5, peak: 0, policyVersion: 1, revision: 0 },
    affinity: { player: {}, city: null, value: { hometown: false, scene: 0 } },
    evidence: null,
  };
}
function evidence(pa = 600, war = 3): NonNullable<PlayerSnapshot['evidence']> {
  return {
    seasonId: 'old',
    leagueId: 'sun-league',
    classification: 'sun',
    modelVersion: scoutingValuation.version,
    completedAt: 1,
    report: {
      seasonId: 'old',
      leagueId: 'sun-league',
      games: 1,
      updatedAt: 1,
      total: { status: 'insufficient' },
      batting: { status: 'insufficient' },
      pitching: { status: 'insufficient' },
      fielding: { status: 'unavailable' },
    },
    valuation: {
      version: scoutingValuation.version,
      battingWAR: war,
      pitchingWAR: 0,
      fieldingWAR: 0,
      totalWAR: war,
      worthScore: 0,
      potential: 50,
    },
    sample: {
      plateAppearances: pa,
      pitchingOuts: 0,
      fieldingOuts: 0,
      fieldingChances: 0,
      fieldingCoverage: 'recorded',
    },
  };
}
const need: RoleNeed = { role: 'lineup', position: 'DH', classification: 'sun', need: 1 };

it('uses the frozen readiness projection once and never applies a destination-class ability or salary offset', () => {
  const source = snapshot();
  const before = JSON.stringify(source);
  const sun = evaluatePlayer(source, need);
  expect(sun.ability).toBe(50);
  for (const classification of ['sun', 'earth', 'moon'] as const) {
    const value = evaluatePlayer(source, { ...need, classification });
    expect(value.ability).toBe(sun.ability);
    expect(value.salaryAnchor).toBe(sun.salaryAnchor);
  }
  expect(evaluatePlayer(source, need)).toEqual(sun);
  expect(JSON.stringify(source)).toBe(before);
});

it('adds a small matching-style value preference without changing salary or role fit', () => {
  const source = snapshot();
  const skilled = {
    ...source,
    projected: {
      ...source.projected,
      battingProfile: { contact: 0.8, power: -0.4 },
    },
  };
  const balanced = evaluatePlayer(skilled, { ...need, style: 'balanced' });
  const contact = evaluatePlayer(skilled, { ...need, style: 'contact' });
  const power = evaluatePlayer(skilled, { ...need, style: 'power' });
  expect(contact.styleAdjustment).toBeGreaterThan(0);
  expect(power.styleAdjustment).toBeLessThan(0);
  expect(contact.value).toBeGreaterThan(balanced.value);
  expect(power.value).toBeLessThan(balanced.value);
  expect(contact.salaryAnchor).toBe(balanced.salaryAnchor);
  expect(power.salaryAnchor).toBe(balanced.salaryAnchor);
  expect(contact.ability).toBe(balanced.ability);
  expect(contact.fit).toBe(balanced.fit);
});

it('uses the evaluated role when valuing a two-way player for a club style', () => {
  const source = snapshot();
  const twoWay: PlayerSnapshot = {
    ...source,
    projected: {
      ...source.projected,
      twoWay: {
        role: 'pitcher',
        repertoire: [{ kind: 'fastball', velocity: 80 }],
        pitchingProfile: { whiff: 0.8, groundBallTendency: -0.4, command: 0.2, stamina: 0.2 },
      },
    },
  };
  const need: RoleNeed = { role: 'rotation', classification: 'sun' };
  const strikeout = evaluatePlayer(twoWay, { ...need, style: 'strikeout' });
  const groundBall = evaluatePlayer(twoWay, { ...need, style: 'groundBall' });
  expect(strikeout.styleAdjustment).toBeGreaterThan(0);
  expect(groundBall.styleAdjustment).toBeLessThan(0);
});

it('removes replacement credit, shrinks signed rate evidence, and applies proposed playing time only once', () => {
  const source = { ...snapshot(), evidence: evidence() };
  const starter = evaluatePlayer(source, need);
  const bench = evaluatePlayer(source, { ...need, role: 'bench' });
  expect(starter.historyAdjustment).toBeCloseTo(3.75);
  expect(bench.historyAdjustment).toBeCloseTo(1.125);
  const doubled = evaluatePlayer({ ...source, evidence: evidence(1200, 6) }, need);
  expect(doubled.historyAdjustment).toBeCloseTo((5 * 1200) / 1400);
  const replacementOnly = evaluatePlayer({ ...source, evidence: evidence(600, 2) }, need);
  expect(replacementOnly.historyAdjustment).toBe(0);
  const bad = evaluatePlayer({ ...source, evidence: evidence(600, -1) }, need);
  expect(bad.historyAdjustment).toBe(-bad.ability * marketPolicy.historicalCap);
  const inflatedWorth = {
    ...source.evidence,
    valuation: { ...source.evidence.valuation, worthScore: 999999 },
  };
  expect(evaluatePlayer({ ...source, evidence: inflatedWorth }, need).value).toBe(starter.value);
});

it('weights only source confidence by class and falls back safely for missing or unsupported evidence', () => {
  const source = { ...snapshot(), evidence: evidence() };
  const sun = evaluatePlayer(source, need);
  const moon = evaluatePlayer(
    { ...source, evidence: { ...source.evidence, classification: 'moon' } },
    need,
  );
  expect(moon.ability).toBe(sun.ability);
  expect(moon.historyAdjustment).toBeCloseTo(sun.historyAdjustment * 0.6);
  expect(evaluatePlayer(snapshot(), need).historyAdjustment).toBe(0);
  expect(
    evaluatePlayer({ ...source, evidence: { ...source.evidence, modelVersion: 'unknown' } }, need)
      .historyAdjustment,
  ).toBe(0);
  expect(
    evaluatePlayer(
      {
        ...source,
        evidence: {
          ...source.evidence,
          valuation: { ...source.evidence.valuation, battingWAR: null },
        },
      },
      need,
    ).historyAdjustment,
  ).toBe(0);
});

it('uses outs consistently for pitcher replacement and rate evidence before applying a bullpen role once', () => {
  const initial = snapshot();
  const report = evidence();
  const source: PlayerSnapshot = {
    ...initial,
    projected: {
      ...initial.projected,
      twoWay: {
        role: 'pitcher',
        repertoire: [{ kind: 'fastball', velocity: 90 }],
        pitchingProfile: { command: 0, whiff: 0, stamina: 0 },
      },
    },
    evidence: {
      ...report,
      valuation: { ...report.valuation, pitchingWAR: 3 },
      sample: { ...report.sample, pitchingOuts: 540 },
    },
  };
  const rotation = evaluatePlayer(source, { ...need, role: 'rotation' });
  const relief = evaluatePlayer(source, { ...need, role: 'bullpen' });
  expect(rotation.historyAdjustment).toBeCloseTo((5 * 540) / 690);
  expect(relief.historyAdjustment).toBeCloseTo(rotation.historyAdjustment / 3);
});

it('keeps fielding as a capped supporting signal and all private upside inside one five-percent budget', () => {
  const initial = snapshot();
  const report = evidence(600, 2);
  const source: PlayerSnapshot = {
    ...initial,
    evidence: {
      ...report,
      valuation: { ...report.valuation, fieldingWAR: 100, potential: 100 },
      sample: { ...report.sample, fieldingOuts: 270, fieldingChances: 100 },
    },
    readiness: { ...initial.readiness!, peak: 0.25 },
  };
  const value = evaluatePlayer(source, { ...need, position: 'CF' });
  expect(value.historyAdjustment).toBeCloseTo(value.ability * marketPolicy.fieldingCap);
  expect(value.upsideAdjustment).toBeCloseTo(value.ability * marketPolicy.upsideCap);
  expect(evaluatePlayer(source, need).historyAdjustment).toBe(0);
});

it('uses trained role fit for two-way people and lets club policy shape private bids without changing game ratings', () => {
  const source = snapshot();
  expect(evaluatePlayer(source, { ...need, role: 'rotation' }).legal).toBe(false);
  const twoWay = {
    ...source,
    projected: {
      ...source.projected,
      twoWay: {
        role: 'pitcher' as const,
        repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
        pitchingProfile: { command: 0, whiff: 0, stamina: 0 },
      },
    },
  };
  expect(evaluatePlayer(twoWay, { ...need, role: 'rotation' }).legal).toBe(true);
  expect(evaluatePlayer(source, { ...need, position: 'C' }).legal).toBe(false);
  const cautious = evaluatePlayer(source, {
    ...need,
    clubPolicy: { ...defaultClubPolicy, spendingAggressiveness: 0 },
  });
  const aggressive = evaluatePlayer(source, {
    ...need,
    clubPolicy: { ...defaultClubPolicy, spendingAggressiveness: 1 },
  });
  expect(aggressive.salaryAnchor).toBeGreaterThan(cautious.salaryAnchor);
  expect(aggressive.ability).toBe(cautious.ability);
  expect(aggressive.seasons).toBeGreaterThanOrEqual(1);
  expect(aggressive.seasons).toBeLessThanOrEqual(5);
});

function offer(id: string, overrides: Partial<PlayerOffer> = {}): PlayerOffer {
  return {
    id,
    teamId: id,
    salary: 30,
    seasons: 2,
    classification: 'sun',
    opportunity: 0.35,
    fit: 0.8,
    affinity: { hometown: false, scene: 0 },
    continuity: false,
    reservationSalary: 30,
    ...overrides,
  };
}

it('lets loyalty favor a lower incumbent offer without overriding eligibility or a much better offer', () => {
  const preferences = {
    ...createPreferences('loyal', 0),
    salary: 1,
    term: 0,
    opportunity: 0,
    prestige: 0,
    hometown: 0,
    scene: 0,
    continuity: 0,
    minimumSalaryFactor: 0,
  };
  const incumbent = offer('incumbent', { salary: 100, reservationSalary: 100, continuity: true });
  const close = offer('other', { salary: 105, reservationSalary: 100 });
  const rich = offer('rich', { salary: 200, reservationSalary: 100 });
  expect(choosePlayerOffer([incumbent, close], preferences, 0)).toBe(close);
  expect(choosePlayerOffer([incumbent, close], { ...preferences, loyalty: 1 }, 0)).toBe(incumbent);
  expect(choosePlayerOffer([incumbent, rich], { ...preferences, loyalty: 1 }, 0)).toBe(rich);
  expect(choosePlayerOffer([incumbent, close], { ...preferences, loyalty: 0 }, 0)).toBe(close);
  expect(offerUtility(incumbent, { ...preferences, loyalty: 0.5 })).toBeCloseTo(
    offerUtility(incumbent, preferences)! + marketPolicy.loyaltyContinuityBonus / 2,
  );
  expect(
    offerUtility(
      { ...incumbent, salary: 1 },
      { ...preferences, loyalty: 1, minimumSalaryFactor: 1 },
    ),
  ).toBeNull();
});

it('creates stable versioned preferences and lets role, hometown or money beat prestige', () => {
  const preferences = createPreferences('p', 0);
  expect(createPreferences('p', 0)).toEqual(preferences);
  expect(createPreferences('other', 0)).not.toEqual(preferences);
  const { policyVersion, minimumSalaryFactor, ...weights } = preferences;
  expect(policyVersion).toBe(marketPolicy.version);
  expect(Object.values(weights).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
  expect(minimumSalaryFactor).toBeGreaterThanOrEqual(0.65);
  const homebody: PlayerPreferences = {
    ...preferences,
    salary: 0,
    term: 0,
    opportunity: 0.5,
    prestige: 0.1,
    hometown: 0.4,
    scene: 0,
    continuity: 0,
    minimumSalaryFactor: 0.65,
  };
  const sun = offer('sun');
  const moon = offer('moon', {
    classification: 'moon',
    opportunity: 1,
    affinity: { hometown: true, scene: 1 },
  });
  expect(choosePlayerOffer([sun, moon], homebody, 7)?.id).toBe('moon');
  const money = { ...homebody, salary: 0.9, prestige: 0.1, opportunity: 0, hometown: 0 };
  expect(choosePlayerOffer([moon, offer('rich', { salary: 90 })], money, 7)?.id).toBe('rich');
});

it('permits refusal and uses input-order-independent keyed draws only after meaningful utility ties', () => {
  const prefs = { ...createPreferences('p', 1), minimumSalaryFactor: 1 };
  expect(
    choosePlayerOffer([offer('low', { salary: 5, reservationSalary: 100 })], prefs, 0),
  ).toBeNull();
  const left = offer('a', { salary: 100 }),
    right = offer('b', { salary: 100 });
  expect(offerUtility(left, prefs)).toBe(offerUtility(right, prefs));
  expect(choosePlayerOffer([left, right], prefs, 5)).toEqual(
    choosePlayerOffer([right, left], prefs, 5),
  );
  expect(offerUtility(offer('invalid', { salary: NaN }), prefs)).toBeNull();
  expect(offerUtility(offer('invalid', { seasons: 6 }), prefs)).toBeNull();
});

it('uses the authored incumbent-fit threshold to make turnover willingness and continuity affect renewal only', () => {
  const weak = { legal: true, fit: 0.25 };
  const reluctant = { ...defaultClubPolicy, willingnessToChange: 0, continuity: 0 };
  const turnover = { ...defaultClubPolicy, willingnessToChange: 1, continuity: 0 };
  expect(shouldRenew(weak, reluctant)).toBe(true);
  expect(shouldRenew(weak, turnover)).toBe(false);
  expect(shouldRenew({ legal: true, fit: 0.45 }, { ...turnover, continuity: 1 })).toBe(true);
  expect(shouldRenew({ legal: true, fit: 0.5 }, turnover)).toBe(true);
  expect(shouldRenew({ legal: false, fit: 1 }, reluctant)).toBe(false);
  expect(shouldRenew({ legal: true, fit: NaN }, reluctant)).toBe(false);
  expect(evaluatePlayer(snapshot(), need).legal).toBe(true);
});

it('keeps one neutral reserve salary reference when destination affinity, role and spending change', () => {
  const source = snapshot();
  const reference = reservationSalary(source);
  const hometown = {
    ...source,
    teamId: 'other-club',
    affinity: { ...source.affinity, value: { hometown: true, scene: 1 } },
  };
  expect(reservationSalary(hometown)).toBe(reference);
  expect(reference).toBe(
    evaluatePlayer(source, { role: 'bench', classification: 'moon' }).salaryAnchor,
  );
  const aggressive = evaluatePlayer(hometown, {
    ...need,
    clubPolicy: { ...defaultClubPolicy, spendingAggressiveness: 1 },
  });
  expect(aggressive.salaryAnchor).toBeGreaterThan(reference);
  const preferences = {
    ...createPreferences('p', 0),
    salary: 1,
    term: 0,
    opportunity: 0,
    prestige: 0,
    hometown: 0,
    scene: 0,
    continuity: 0,
    minimumSalaryFactor: 0,
  };
  const cheap = offer('cheap', { salary: reference, reservationSalary: reference });
  const rich = offer('rich', { salary: reference * 2, reservationSalary: reference });
  expect(choosePlayerOffer([cheap, rich], preferences, 0)).toEqual(rich);
});

it('uses frozen farm performance in role value and keeps ordinary history under its existing cap', () => {
  const source = snapshot();
  const baseline = evaluatePlayer(source, need);
  const improved = evaluatePlayer(source, need, marketPolicy, {
    role: 'batter',
    classification: 'earth',
    year: 2026,
    sample: 600,
    valueAboveAverage: 0.2,
  });
  const declined = evaluatePlayer(source, need, marketPolicy, {
    role: 'batter',
    classification: 'earth',
    year: 2026,
    sample: 600,
    valueAboveAverage: -0.2,
  });

  expect(declined.ability).toBeLessThan(baseline.ability);
  expect(improved.ability).toBeGreaterThan(baseline.ability);
  expect(Math.abs(improved.historyAdjustment)).toBeLessThanOrEqual(
    improved.ability * marketPolicy.historicalCap,
  );
});
