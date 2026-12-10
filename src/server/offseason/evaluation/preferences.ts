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
): T | null {
  const scored = offers.flatMap((offer) => {
    const score = offerUtility(offer, preferences, policy);
    return score === null
      ? []
      : [
          {
            offer,
            score: Math.round(score * policy.tiePrecision),
            tie: randomFor(tieSeed, `${policy.version}/${offer.id}/tie`)(),
          },
        ];
  });
  scored.sort((a, b) => b.score - a.score || b.tie - a.tie || a.offer.id.localeCompare(b.offer.id));
  return scored[0]?.offer ?? null;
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
    preferences.continuity * Number(offer.continuity);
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
