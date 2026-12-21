import { expect, it } from 'vitest';
import { generateRoster } from '#server/world/seeding/players/roster';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { simulateGame } from '#simulation/game';
import {
  assignmentsFromFixture,
  buildScrubFixture,
  validScrubAssignments,
  type ScrubPerson,
} from './roster.ts';

const roster = generateRoster({ teamId: 'scrub-test', seed: 81, style: 'balanced' });
function pool(role: 'batter' | 'pitcher', count: number): ScrubPerson[] {
  const source = role === 'batter' ? roster.lineup : roster.rotation;
  return Array.from({ length: count }, (_, index) => ({
    role,
    profile: { ...source[index % source.length], id: `${role}-${index}` },
    readiness: -0.2,
  }));
}
const ids = (fixture: NonNullable<ReturnType<typeof buildScrubFixture>>) =>
  [...fixture.away.lineup, ...fixture.home.lineup].map((player) => player.id);

it('preserves advertised starters when reserves change and refreshes their current profiles and readiness', () => {
  const people = [...pool('batter', 20), ...pool('pitcher', 8)];
  const original = buildScrubFixture(people, 105)!;
  const assignments = assignmentsFromFixture(original);
  const selected = new Set(ids(original));
  const updated = people
    .filter(({ profile }) => selected.has(profile.id))
    .map((person) =>
      person.profile.id === assignments.away[0].id
        ? { ...person, profile: { ...person.profile, name: 'Current profile' }, readiness: 0.3 }
        : person,
    );
  updated.push({ ...pool('batter', 1)[0], profile: { ...roster.lineup[0], id: 'new-reserve' } });
  const fixture = buildScrubFixture(updated, 105, assignments)!;
  expect(assignmentsFromFixture(fixture)).toEqual(assignments);
  expect(fixture.away.lineup[0].name).toBe('Current profile');
  expect(fixture.away.lineup[0].battingProfile).not.toEqual(original.away.lineup[0].battingProfile);
  expect(fixture.away.available!.bench.map(({ id }) => id)).toEqual(['new-reserve']);
  expect(fixture.home.available).toEqual(fixture.away.available);
  expect(fixture.away.startingPitcher.trainedPitcher).toBe(
    original.away.startingPitcher.trainedPitcher,
  );
});

it('rebuilds stale or malformed assignments and retains unfamiliar penalties without granting training', () => {
  const people = pool('pitcher', 22);
  const original = buildScrubFixture(people, 105)!;
  const assignments = assignmentsFromFixture(original);
  expect(validScrubAssignments(people, assignments)).toBe(true);
  const unavailable = people.filter(({ profile }) => profile.id !== assignments.away[0].id);
  expect(validScrubAssignments(unavailable, assignments)).toBe(false);
  expect(buildScrubFixture(unavailable, 105, assignments)).toEqual(
    buildScrubFixture(unavailable, 105),
  );
  for (const invalid of [
    null,
    {},
    { ...assignments, away: [] },
    {
      ...assignments,
      away: [...assignments.away.slice(1), assignments.away[0]],
    },
    { ...assignments, home: assignments.away },
    { ...assignments, away: assignments.away.map((entry) => ({ ...entry, position: 'P' })) },
  ])
    expect(validScrubAssignments(people, invalid)).toBe(false);
  const refreshed = buildScrubFixture(people, 105, assignments)!;
  expect(assignmentsFromFixture(refreshed)).toEqual(assignments);
  for (const side of ['away', 'home'] as const) {
    for (const player of refreshed[side].lineup.slice(0, 8)) {
      expect(player.unfamiliarPosition).toBe(true);
      expect(player.trainedPositions).toEqual([]);
    }
    expect(refreshed[side].startingPitcher.trainedPitcher).toBe(true);
  }
});

it('selects eighteen distinct starters independently of pool order and preserves every saved profile', () => {
  const people = [...pool('batter', 20), ...pool('pitcher', 8)];
  const original = structuredClone(people);
  expect(buildScrubFixture(people.slice(0, 17), 81)).toBeUndefined();
  const frozen = buildScrubFixture(people, 81)!;
  expect(buildScrubFixture([...people].reverse(), 81)).toEqual(frozen);
  expect(new Set(ids(frozen)).size).toBe(18);
  expect(frozen.away.available!.bench.map((player) => player.id)).toEqual(
    frozen.home.available!.bench.map((player) => player.id),
  );
  expect(frozen.away.available!.bench.every((player) => !ids(frozen).includes(player.id))).toBe(
    true,
  );
  expect(frozen.rules).toEqual({
    regulationInnings: 9,
    designatedHitter: false,
    automaticRunner: true,
    sharedReserves: true,
  });
  expect(people).toEqual(original);
  expect(() => buildScrubFixture([...people, people[0]], 81)).toThrow('distinct');
});

it.each(['batter', 'pitcher'] as const)(
  'fits an all-%s pool without changing training or native pitching skills',
  (role) => {
    const people = pool(role, 18);
    const frozen = buildScrubFixture(people, 90)!;
    for (const side of ['away', 'home'] as const) {
      const club = frozen[side];
      expect(new Set(club.lineup.map((player) => player.position))).toEqual(
        new Set(['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']),
      );
      expect(
        club.lineup.filter((player) => player.position === 'P').map((player) => player.id),
      ).toEqual([club.startingPitcher.id]);
      const original = people.find(
        ({ profile }) => profile.id === club.startingPitcher.id,
      )!.profile;
      if (role === 'pitcher') {
        expect(club.startingPitcher.trainedPitcher).toBe(true);
        expect((club.startingPitcher as (typeof roster.rotation)[0]).repertoire).toEqual(
          (original as (typeof roster.rotation)[0]).repertoire,
        );
        expect(club.startingPitcher.pitchingProfile?.command).toBeCloseTo(
          Math.max(-1, (original as (typeof roster.rotation)[0]).pitchingProfile.command! - 0.2),
        );
        expect(
          club.lineup
            .filter((player) => player.position !== 'P')
            .every((player) => player.unfamiliarPosition),
        ).toBe(true);
        expect(
          club.lineup
            .filter((player) => player.position !== 'P')
            .every((player) => player.trainedPositions?.length === 0),
        ).toBe(true);
      } else expect(club.startingPitcher.trainedPitcher).toBe(false);
    }
  },
);

const completionCases = [3, 105, 2026].flatMap((seed) => [
  { kind: 'weak fallback pitchers', seed, people: pool('batter', 22) },
  { kind: 'all pitchers', seed, people: pool('pitcher', 22) },
  { kind: 'mixed roles', seed, people: [...pool('batter', 14), ...pool('pitcher', 8)] },
]);

it.each(completionCases)(
  'completes and replays $kind with legal ownership (seed $seed)',
  ({ kind, seed, people }) => {
    const initial = buildScrubFixture(people, seed)!;
    const fixture = buildScrubFixture(people, seed, assignmentsFromFixture(initial))!;
    for (const side of ['away', 'home'] as const) {
      expect(new Set(fixture[side].lineup.map((player) => player.position))).toEqual(
        new Set(['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']),
      );
      expect(fixture[side].lineup[8].id).toBe(fixture[side].startingPitcher.id);
      if (kind === 'weak fallback pitchers') {
        expect(fixture[side].startingPitcher.trainedPitcher).toBe(false);
        expect(fixture[side].startingPitcher.pitchingProfile?.command).toBe(-1);
      }
    }
    const tuning = {
      ...leagueTuningProfiles[currentSeasonEngine.tuningProfile],
      injuries: undefined,
    };
    const pitchers = {
      away: (fixture.away.startingPitcher as (typeof roster.rotation)[0]).repertoire,
      home: (fixture.home.startingPitcher as (typeof roster.rotation)[0]).repertoire,
    };
    const result = simulateGame(fixture, pitchers, tuning, currentSeasonEngine.engine);
    expect(result.forfeit).toBeUndefined();
    expect(result.injuries ?? []).toEqual([]);
    expect(result.away.runs).not.toBe(result.home.runs);
    expect(
      simulateGame(
        JSON.parse(JSON.stringify(fixture)),
        pitchers,
        tuning,
        currentSeasonEngine.engine,
      ),
    ).toEqual(result);
    const owners = new Map(
      ids(fixture).map((id) => [
        id,
        fixture.away.lineup.some((player) => player.id === id) ? 'away' : 'home',
      ]),
    );
    for (const event of result.substitutions ?? [])
      for (const change of event.changes) {
        expect(owners.get(change.incomingId) ?? change.team).toBe(change.team);
        owners.set(change.incomingId, change.team);
      }
  },
);
