import type { Player } from '#models/exhibition';
import { centeredPerformance, type PerformanceSample } from '#simulation/differentiation/review';
import { quirkStrength } from '#simulation/differentiation/quirks';
import type { CohesionBand, CohesionFit } from '#models/cohesion';
import { cohesionPolicy } from '#data/cohesion/policy';
import type { NewQuirkTuning } from '#data/differentiation/new-quirk-tuning';

export type CohesionPerson = Pick<Player, 'id' | 'interests' | 'quirks'> & {
  readonly sample?: PerformanceSample;
};

function centered(person: CohesionPerson) {
  const sample = person.sample;
  return sample && sample.opportunities >= cohesionPolicy.minimumOpportunities
    ? centeredPerformance(sample)
    : undefined;
}

function sharedInterests(a: CohesionPerson, b: CohesionPerson) {
  const first = new Set(a.interests ?? []);
  const second = new Set(b.interests ?? []);
  const union = new Set([...first, ...second]);
  return union.size ? [...first].filter((interest) => second.has(interest)).length / union.size : 0;
}

/** Evaluate one person against unique teammates, excluding their own roster entry. */
export function cohesionFit(
  person: CohesionPerson,
  roster: readonly CohesionPerson[],
  expanded?: NewQuirkTuning,
): CohesionFit {
  const others = [
    ...new Map(roster.filter(({ id }) => id !== person.id).map((p) => [p.id, p])).values(),
  ];
  if (!others.length) return { interests: 0, hothead: 0, jealousy: 0, leadership: 0, fit: 0 };
  const interests =
    (cohesionPolicy.sharedInterest *
      others.reduce((sum, other) => sum + sharedInterests(person, other), 0)) /
    others.length;
  const hothead =
    (-cohesionPolicy.hothead *
      others.reduce(
        (sum, other) =>
          sum + Math.min(quirkStrength(person, 'hothead'), quirkStrength(other, 'hothead')),
        0,
      )) /
    others.length;
  const own = centered(person);
  const jealousy =
    own !== undefined &&
    others.some((other) => {
      const score = centered(other);
      return score !== undefined && score > 0 && score > own;
    })
      ? -cohesionPolicy.jealousy * quirkStrength(person, 'jealousy')
      : 0;
  const leadership =
    cohesionPolicy.leadership *
    Math.max(
      0,
      ...others.map((other) =>
        Math.max(quirkStrength(other, 'leader'), quirkStrength(other, 'lockerRoomCoach')),
      ),
    );
  const toxicity = expanded
    ? -0.65 *
      Math.max(
        quirkStrength(person, 'toxic'),
        ...others.map((other) => quirkStrength(other, 'toxic')),
      )
    : 0;
  const fit = Math.max(-1, Math.min(1, interests + hothead + jealousy + leadership + toxicity));
  return { interests, hothead, jealousy, leadership, fit, ...(toxicity && { toxicity }) };
}

export function rosterCohesion(roster: readonly CohesionPerson[], expanded?: NewQuirkTuning) {
  const unique = [...new Map(roster.map((person) => [person.id, person])).values()];
  const individuals = Object.fromEntries(
    unique.map((person) => [person.id, cohesionFit(person, unique, expanded)]),
  );
  const average = unique.length
    ? Object.values(individuals).reduce((sum, { fit }) => sum + fit, 0) / unique.length
    : 0;
  const band: CohesionBand =
    average < cohesionPolicy.strainedThreshold
      ? 'strained'
      : average > cohesionPolicy.supportiveThreshold
        ? 'supportive'
        : 'mixed';
  return { version: cohesionPolicy.version, individuals, average, band };
}
