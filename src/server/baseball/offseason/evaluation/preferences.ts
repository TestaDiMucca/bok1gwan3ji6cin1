import { randomFor } from '#helpers/generation/selection';
import { marketPolicy, type MarketPolicy } from '#data/offseason/market-policy';
import { bounded, finite, type PlayerOffer, type PlayerPreferences } from './models.ts';

/** Persist this versioned result once. The round key is deliberately absent from preference draws. */
export function createPreferences(
  playerId: string,
  seed: number,
  policy: MarketPolicy = marketPolicy,
): PlayerPreferences {
  const draw = randomFor(seed, `${policy.version}/${playerId}/preferences`);
  const weights = Object.fromEntries(
    Object.entries(policy.preferenceWeights).map(([key, weight]) => [
      key,
      weight * (1 + policy.preferenceVariation * draw()),
    ]),
  ) as Record<keyof typeof policy.preferenceWeights, number>;
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  const normalize = (key: keyof typeof weights) => weights[key] / total;
  return {
    policyVersion: policy.version,
    salary: normalize('salary'),
    term: normalize('term'),
    opportunity: normalize('opportunity'),
    prestige: normalize('prestige'),
    hometown: normalize('hometown'),
    scene: normalize('scene'),
    continuity: normalize('continuity'),
    minimumSalaryFactor:
      policy.minimumOfferFactor.low +
      draw() * (policy.minimumOfferFactor.high - policy.minimumOfferFactor.low),
  };
}

/** Compare one person's already valid collected offers; neither budget nor membership is mutated. */
export function choosePlayerOffer<T extends PlayerOffer>(
  offers: readonly T[],
  preferences: PlayerPreferences,
  tieSeed: number,
  policy: MarketPolicy = marketPolicy,
  observe?: (decision: OfferChoiceObservation<T>) => void,
): T | null {
  const decisions = offers.map((offer) => {
    const score = offerUtility(offer, preferences, policy);
    return {
      offer,
      utility: score,
      ...(score !== null && {
        score: Math.round(score * policy.tiePrecision),
        tie: randomFor(tieSeed, `${policy.version}/${offer.id}/tie`)(),
      }),
    };
  });
  const scored = decisions.filter(
    (decision): decision is typeof decision & { score: number; tie: number } =>
      decision.utility !== null,
  );
  scored.sort((a, b) => b.score - a.score || b.tie - a.tie || a.offer.id.localeCompare(b.offer.id));
  const selected = scored[0];
  for (const decision of decisions)
    observe?.({
      offer: decision.offer,
      utility: decision.utility,
      roundedUtility: decision.utility === null ? null : (decision.score ?? null),
      tieBreak: decision.utility === null ? null : (decision.tie ?? null),
      selected: decision.offer.id === selected?.offer.id,
    });
  return selected?.offer ?? null;
}

export interface OfferChoiceObservation<T extends PlayerOffer> {
  readonly offer: T;
  readonly utility: number | null;
  readonly roundedUtility: number | null;
  readonly tieBreak: number | null;
  readonly selected: boolean;
}

export function offerUtility(
  offer: PlayerOffer,
  preferences: PlayerPreferences,
  policy: MarketPolicy = marketPolicy,
): number | null {
  if (
    !validOffer(offer, policy) ||
    offer.salary <
      Math.max(policy.minimumSalary, offer.reservationSalary * preferences.minimumSalaryFactor)
  )
    return null;
  const salary = Math.log2(
    1 + offer.salary / Math.max(policy.minimumSalary, offer.reservationSalary),
  );
  const guarantee = Math.log2(
    1 +
      (offer.salary * offer.seasons) /
        Math.max(policy.minimumSalary, offer.reservationSalary * policy.maximumTerm),
  );
  const utility =
    preferences.salary * salary +
    preferences.term * guarantee +
    preferences.opportunity * bounded(offer.opportunity) * bounded(offer.fit) +
    preferences.prestige * policy.prestige[offer.classification] +
    preferences.hometown * Number(offer.affinity.hometown) +
    preferences.scene * bounded(offer.affinity.scene) +
    (preferences.continuity + policy.loyaltyContinuityBonus * bounded(preferences.loyalty ?? 0)) *
      Number(offer.continuity);
  return utility >= policy.minimumUtility ? utility : null;
}

function validOffer(offer: PlayerOffer, policy: MarketPolicy) {
  return (
    finite(offer.salary) &&
    offer.salary >= policy.minimumSalary &&
    Number.isInteger(offer.seasons) &&
    offer.seasons >= 1 &&
    offer.seasons <= policy.maximumTerm &&
    finite(offer.reservationSalary) &&
    offer.reservationSalary > 0
  );
}
