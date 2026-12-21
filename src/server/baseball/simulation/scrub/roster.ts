import { scrubDefaults } from '#data/generation/scrub';
import { randomFor, sampleDistinct, pick } from '#helpers/generation/selection';
import type {
  AvailablePitcher,
  ExhibitionFixture,
  ExhibitionTeam,
  FieldingPosition,
  LineupPlayer,
} from '#models/exhibition';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { projectTimeSkills, type SkillOverrides } from '#server/baseball/players/time/projection';
import { emergencyPitcher } from '#simulation/decisions/managers/emergency-pitcher';
import { assignDefense } from '#simulation/rules/substitutions/emergency-lineup';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';

export interface ScrubPerson {
  readonly role: 'batter' | 'pitcher';
  readonly profile: LeagueBatter | LeaguePitcher;
  readonly readiness: number;
  readonly timeOverrides?: SkillOverrides;
}
export type ScrubLineupAssignments = Readonly<
  Record<'away' | 'home', readonly { readonly id: string; readonly position: FieldingPosition }[]>
>;
const fieldingPositions = new Set(['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']);

export function validScrubAssignments(
  pool: readonly ScrubPerson[],
  assignments: unknown,
): assignments is ScrubLineupAssignments {
  if (!assignments || typeof assignments !== 'object') return false;
  const eligible = new Set(pool.map(({ profile }) => profile.id));
  const selected = new Set<string>();
  for (const side of ['away', 'home'] as const) {
    const lineup = (assignments as Record<string, unknown>)[side];
    if (!Array.isArray(lineup) || lineup.length !== 9) return false;
    const positions = new Set<string>();
    for (const entry of lineup) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        typeof entry.id !== 'string' ||
        !eligible.has(entry.id) ||
        selected.has(entry.id) ||
        !fieldingPositions.has(entry.position) ||
        positions.has(entry.position)
      )
        return false;
      selected.add(entry.id);
      positions.add(entry.position);
    }
    if (lineup[8].position !== 'P') return false;
  }
  return true;
}

export function assignmentsFromFixture(fixture: ExhibitionFixture): ScrubLineupAssignments {
  const assignments = (side: 'away' | 'home') =>
    fixture[side].lineup.map(({ id, position }) => ({
      id,
      position: position as FieldingPosition,
    }));
  return { away: assignments('away'), home: assignments('home') };
}
interface ProjectedPerson {
  readonly batter: LineupPlayer;
  readonly pitcher: AvailablePitcher;
  readonly trained: boolean;
}

/** Select participants before fitting roles. A sufficient pool never fails position eligibility. */
export function buildScrubFixture(
  pool: readonly ScrubPerson[],
  seed: number,
  assignments?: ScrubLineupAssignments,
): ExhibitionFixture | undefined {
  if (pool.length < 18) return undefined;
  const ordered = [...pool].sort((a, b) =>
    a.profile.id < b.profile.id ? -1 : a.profile.id > b.profile.id ? 1 : 0,
  );
  if (new Set(ordered.map(({ profile }) => profile.id)).size !== ordered.length)
    throw new Error('The scrub pool must contain distinct people.');
  if (validScrubAssignments(ordered, assignments))
    return plannedFixture(ordered, seed, assignments);
  const starters = sampleDistinct(ordered, 18, randomFor(seed, 'scrub/participants'));
  const sides = sampleDistinct(starters, 18, randomFor(seed, 'scrub/sides'));
  const selected = new Set(starters.map(({ profile }) => profile.id));
  const reserves = ordered.filter(({ profile }) => !selected.has(profile.id)).map(projectPerson);
  return {
    seed,
    park: scrubDefaults.park,
    rules: { ...scrubDefaults.rules },
    away: scrubClub(sides.slice(0, 9).map(projectPerson), reserves, seed, 'away'),
    home: scrubClub(sides.slice(9).map(projectPerson), reserves, seed, 'home'),
  };
}

function plannedFixture(
  pool: readonly ScrubPerson[],
  seed: number,
  assignments: ScrubLineupAssignments,
): ExhibitionFixture {
  const selected = new Set([...assignments.away, ...assignments.home].map(({ id }) => id));
  const people = new Map(pool.map((person) => [person.profile.id, projectPerson(person)]));
  const reserves = pool
    .filter(({ profile }) => !selected.has(profile.id))
    .map(({ profile }) => people.get(profile.id)!);
  function club(side: 'away' | 'home'): ExhibitionTeam {
    const lineup = assignments[side].map(({ id, position }) => {
      const person = people.get(id)!;
      if (position === 'P') return { ...person.pitcher, position };
      return {
        ...person.batter,
        position,
        unfamiliarPosition: !canCover(person.batter, position) || undefined,
      };
    });
    return {
      ...scrubDefaults[side],
      lineup,
      startingPitcher: people.get(lineup[8].id)!.pitcher,
      available: {
        bench: reserves.map(({ batter }) => batter),
        relief: reserves.map(({ pitcher }) => pitcher),
      },
    };
  }
  return {
    seed,
    park: scrubDefaults.park,
    rules: { ...scrubDefaults.rules },
    away: club('away'),
    home: club('home'),
  };
}

function projectPerson({ role, profile, readiness, timeOverrides }: ScrubPerson): ProjectedPerson {
  const base = battingPerson(role, profile);
  const arm: AvailablePitcher =
    role === 'pitcher'
      ? {
          ...(profile as LeaguePitcher),
          ...base,
          throws: profile.throws,
          repertoire: (profile as LeaguePitcher).repertoire,
          workloadRole: 'long',
          trainedPitcher: true,
        }
      : emergencyPitcher(base, { throws: profile.throws });
  return {
    batter: projectTimeSkills(base, readiness, timeOverrides),
    pitcher: projectTimeSkills(arm, readiness, timeOverrides),
    trained: role === 'pitcher' || profile.twoWay?.role === 'pitcher',
  };
}

function battingPerson(role: ScrubPerson['role'], profile: ScrubPerson['profile']): LineupPlayer {
  if (role === 'batter')
    return withTrainedPositions({ ...(profile as LeagueBatter), trainedPitcher: false });
  const twoWay = profile.twoWay;
  if (twoWay?.role === 'batter')
    return withTrainedPositions({ ...profile, ...twoWay, trainedPitcher: true });
  return { ...profile, position: 'P', trainedPositions: [], trainedPitcher: true };
}

function scrubClub(
  starters: readonly ProjectedPerson[],
  reserves: readonly ProjectedPerson[],
  seed: number,
  side: 'away' | 'home',
): ExhibitionTeam {
  const trained = starters.filter((person) => person.trained);
  const pitcher = pick(
    trained.length ? trained : starters,
    randomFor(seed, trained.length ? `scrub/pitcher/${side}` : `scrub/fallback/${side}`),
  );
  const lineup = sampleDistinct(starters, 9, randomFor(seed, `scrub/roles/${side}`)).map(
    ({ batter }) => ({ ...batter }),
  );
  const slot = lineup.findIndex(({ id }) => id === pitcher.batter.id);
  lineup[slot] = { ...pitcher.pitcher, position: 'P' };
  const alignment = assignDefense(lineup, slot);
  if (!alignment) throw new Error('A nine-person scrub side must fit the field.');
  return {
    ...scrubDefaults[side],
    lineup: [
      ...alignment.lineup.filter((player) => player.position !== 'P'),
      alignment.lineup[slot],
    ],
    startingPitcher: pitcher.pitcher,
    available: {
      bench: reserves.map(({ batter }) => batter),
      relief: reserves.map(({ pitcher }) => pitcher),
    },
  };
}
