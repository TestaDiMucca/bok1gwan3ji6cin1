import { expect, it } from 'vitest';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { openingState } from '#simulation/rules/game-flow';
import { createScorecard } from '#simulation/scoring/score-game';
import { playGame } from '#simulation/game';
import { activeFielders, createActiveClubs } from './active-clubs.ts';

it('replaces an ejected batter during an unfinished appearance, even without a manager', () => {
  const { away } = exhibitionFixture;
  const batter = away.lineup[0];
  const replacement = { ...batter, id: 'replacement' };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      managerAbsent: true,
      available: { bench: [replacement], relief: [] },
    },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3));
  const count = { balls: 1, strikes: 2 };
  clubs.eject({ side: 'away', playerId: batter.id, role: 'batter', reason: 'arguingCall' });
  const prepared = clubs.prepare({ ...openingState, outs: 2 }, false, false, count);
  expect(prepared.forfeit).toBeUndefined();
  expect(prepared.state.nextBatter.away).toBe(0);
  expect(prepared.state.outs).toBe(2);
  expect(count).toEqual({ balls: 1, strikes: 2 });
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({
      outgoingId: batter.id,
      incomingId: replacement.id,
      reason: 'ejectedPositionPlayer',
    }),
  );
  expect(clubs.fixture().away.lineup[0].id).toBe(replacement.id);
  expect(clubs.strikeoutBatterId('away', replacement.id)).toBe(batter.id);
  expect(new Set(Object.values(activeFielders(clubs.fixture().away))).size).toBe(9);
  expect(clubs.prepare(prepared.state, false, false, count).changes).toEqual([]);
  clubs.prepare(prepared.state, true, false, { balls: 0, strikes: 0 });
  expect(clubs.strikeoutBatterId('away', replacement.id)).toBeUndefined();
});

it('replaces an ejected pitcher after ball four without removing the walked runner', () => {
  const { home, away } = exhibitionFixture;
  const pitcher = home.startingPitcher;
  const relief = {
    ...pitcher,
    id: 'replacement-pitcher',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: { ...home, managerAbsent: true, available: { bench: [], relief: [relief] } },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3));
  clubs.eject({ side: 'home', playerId: pitcher.id, role: 'pitcher', reason: 'arguingCall' });
  const state = {
    ...openingState,
    bases: [away.lineup[0].id, null, null] as const,
    nextBatter: { away: 1, home: 0 },
  };
  const prepared = clubs.prepare(state, true, false, { balls: 0, strikes: 0 });
  expect(prepared.state.bases).toEqual(state.bases);
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({
      outgoingId: pitcher.id,
      incomingId: relief.id,
      reason: 'ejectedPitcher',
    }),
  );
  expect(clubs.fixture().home.startingPitcher.id).toBe(relief.id);
});

it('forfeits when an ejected non-DH pitcher cannot be legally replaced', () => {
  const { home } = exhibitionFixture;
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      lineup: [
        ...home.lineup.filter(({ position }) => position !== 'DH'),
        { ...home.startingPitcher, position: 'P' as const },
      ],
      available: { bench: [], relief: [] },
    },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3), true);
  clubs.eject({
    side: 'home',
    playerId: home.startingPitcher.id,
    role: 'pitcher',
    reason: 'arguingCall',
  });
  const result = clubs.prepare(openingState, false, false, { balls: 1, strikes: 1 });
  expect(result.forfeit).toBe('home');
  expect(clubs.fixture().home.startingPitcher.id).toBe(home.startingPitcher.id);
});

it('replaces a batter after the third out before that club next takes the field', () => {
  const { away } = exhibitionFixture;
  const batter = away.lineup[0];
  const replacement = { ...batter, id: 'fielder' };
  const fixture = {
    ...exhibitionFixture,
    away: { ...away, available: { bench: [replacement], relief: [] } },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3));
  clubs.eject({ side: 'away', playerId: batter.id, role: 'batter', reason: 'arguingCall' });
  const prepared = clubs.prepare({ ...openingState, batting: 'home' }, true);
  expect(prepared.forfeit).toBeUndefined();
  expect(prepared.changes).toContainEqual(
    expect.objectContaining({ outgoingId: batter.id, incomingId: replacement.id }),
  );
  expect(Object.values(activeFielders(clubs.fixture().away))).not.toContain(batter.id);
});

it('removes an ejected two-way pitcher from both the mound and the DH slot', () => {
  const { home } = exhibitionFixture;
  const dh = home.lineup.find(({ position }) => position === 'DH')!;
  const pitcher = { ...home.startingPitcher, id: dh.id };
  const reliever = {
    ...home.startingPitcher,
    id: 'reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      startingPitcher: pitcher,
      available: { bench: [{ ...dh, id: 'dh-replacement' }], relief: [reliever] },
    },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3));
  clubs.eject({ side: 'home', playerId: pitcher.id, role: 'pitcher', reason: 'arguingCall' });
  const result = clubs.prepare(openingState, true);
  expect(result.forfeit).toBeUndefined();
  expect(clubs.fixture().home.startingPitcher.id).toBe(reliever.id);
  expect(clubs.fixture().home.lineup.some(({ id }) => id === pitcher.id)).toBe(false);
  expect(result.changes.map(({ reason }) => reason)).toEqual(
    expect.arrayContaining(['ejectedPitcher', 'ejectedPositionPlayer']),
  );
});

it('uses the sole reliever on the mound and loses the DH when a two-way pitcher is ejected', () => {
  const { home } = exhibitionFixture;
  const slot = home.lineup.findIndex(({ position }) => position === 'DH');
  const pitcher = { ...home.startingPitcher, id: home.lineup[slot].id };
  const reliever = {
    ...home.startingPitcher,
    id: 'sole-reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      startingPitcher: pitcher,
      managerAbsent: true,
      available: { bench: [], relief: [reliever] },
    },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score);
  clubs.eject({ side: 'home', playerId: pitcher.id, role: 'pitcher', reason: 'arguingCall' });
  const result = clubs.prepare(openingState, false, false, { balls: 0, strikes: 1 });
  const active = clubs.fixture().home;
  expect(result.forfeit).toBeUndefined();
  expect(active.startingPitcher.id).toBe(reliever.id);
  expect(active.lineup[slot]).toMatchObject({ id: reliever.id, position: 'P' });
  expect(active.lineup.some(({ position }) => position === 'DH')).toBe(false);
  expect(new Set(Object.values(activeFielders(active))).size).toBe(9);
  expect(result.changes).toContainEqual(
    expect.objectContaining({
      outgoingId: pitcher.id,
      incomingId: reliever.id,
      reason: 'ejectedPositionPlayer',
    }),
  );
  expect(result.changes).toContainEqual({
    team: 'home',
    outgoingId: reliever.id,
    incomingId: reliever.id,
    position: 'P',
    slot,
    reason: 'reassignment',
  });
  expect(
    score.boxScore().home.battingOrder?.find(({ playerId }) => playerId === reliever.id)?.roles,
  ).toContain('P');
});

it('retains the DH when separate relievers can fill both positions', () => {
  const { home } = exhibitionFixture;
  const dh = home.lineup.find(({ position }) => position === 'DH')!;
  const pitcher = { ...home.startingPitcher, id: dh.id };
  const reliever = {
    ...home.startingPitcher,
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      startingPitcher: pitcher,
      managerAbsent: true,
      available: {
        bench: [],
        relief: [
          { ...reliever, id: 'hitting-reliever' },
          { ...reliever, id: 'pitching-reliever' },
        ],
      },
    },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3));
  clubs.eject({ side: 'home', playerId: pitcher.id, role: 'pitcher', reason: 'arguingCall' });
  const result = clubs.prepare(openingState, true);
  const active = clubs.fixture().home;
  expect(result.forfeit).toBeUndefined();
  expect(active.lineup.find(({ position }) => position === 'DH')?.id).toBe('hitting-reliever');
  expect(active.startingPitcher.id).toBe('pitching-reliever');
});

it('records a pending pinch hitter moving to pitcher as a reassignment', () => {
  const { away } = exhibitionFixture;
  const pitcher = away.startingPitcher;
  const reliever = {
    ...pitcher,
    id: 'batting-reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      managerAbsent: true,
      lineup: [
        ...away.lineup.filter(({ position }) => position !== 'DH'),
        { ...pitcher, position: 'P' as const },
      ],
      available: { bench: [], relief: [reliever] },
    },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score);
  clubs.eject({ side: 'away', playerId: pitcher.id, role: 'batter', reason: 'arguingCall' });
  const state = { ...openingState, nextBatter: { away: 8, home: 0 } };
  const offense = clubs.prepare(state, false, false, { balls: 1, strikes: 2 });
  expect(offense.forfeit).toBeUndefined();
  expect(offense.changes).toContainEqual(
    expect.objectContaining({
      outgoingId: pitcher.id,
      incomingId: reliever.id,
      position: 'PH',
      reason: 'ejectedPitcher',
    }),
  );
  expect(clubs.strikeoutBatterId('away', reliever.id)).toBe(pitcher.id);
  const defense = clubs.prepare({ ...openingState, batting: 'home' }, true);
  expect(defense.forfeit).toBeUndefined();
  expect(defense.changes).toContainEqual({
    team: 'away',
    outgoingId: reliever.id,
    incomingId: reliever.id,
    position: 'P',
    slot: 8,
    reason: 'reassignment',
  });
  expect(clubs.fixture().away.startingPitcher.id).toBe(reliever.id);
  expect(
    score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === reliever.id)?.roles,
  ).toEqual(['PH', 'P']);
});

it('keeps the only reliever available after replacing an ejected two-way batter', () => {
  const { away } = exhibitionFixture;
  const slot = away.lineup.findIndex(({ position }) => position === 'DH');
  const pitcher = { ...away.startingPitcher, id: away.lineup[slot].id };
  const reliever = {
    ...away.startingPitcher,
    id: 'two-way-reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      startingPitcher: pitcher,
      managerAbsent: true,
      available: { bench: [], relief: [reliever] },
    },
  };
  const clubs = createActiveClubs(fixture, standardV5.staff, createScorecard(fixture, 3));
  clubs.eject({ side: 'away', playerId: pitcher.id, role: 'batter', reason: 'arguingCall' });
  const offense = clubs.prepare(
    { ...openingState, nextBatter: { away: slot, home: 0 } },
    false,
    false,
    { balls: 0, strikes: 2 },
  );
  expect(offense.forfeit).toBeUndefined();
  expect(clubs.strikeoutBatterId('away', reliever.id)).toBe(pitcher.id);
  const defense = clubs.prepare({ ...openingState, batting: 'home' }, true);
  expect(defense.forfeit).toBeUndefined();
  expect(defense.changes).toContainEqual(
    expect.objectContaining({
      outgoingId: reliever.id,
      incomingId: reliever.id,
      position: 'P',
      reason: 'reassignment',
    }),
  );
  expect(clubs.fixture().away.lineup[slot]).toMatchObject({ id: reliever.id, position: 'P' });
  expect(clubs.fixture().away.startingPitcher.id).toBe(reliever.id);
});

it('charges the original batter when their replacement strikes out with an inherited count', () => {
  const { away } = exhibitionFixture;
  const batter = away.lineup[0];
  const fixture = {
    ...exhibitionFixture,
    differentiation: { quirks: true, modifiers: false },
    away: {
      ...away,
      lineup: [
        { ...batter, quirks: [{ key: 'hothead' as const, strength: 0.5 }] },
        ...away.lineup.slice(1),
      ],
      available: { bench: [{ ...batter, id: 'substitute' }], relief: [] },
    },
  };
  const tuning = {
    ...standardV16,
    injuries: undefined,
    pitching: { ...standardV16.pitching, zoneRate: 1 },
    batter: {
      ...standardV16.batter,
      zoneSwingRate: 0,
      chaseSwingRate: 0,
      twoStrikeSwingBoost: 0,
    },
    v3: {
      ...standardV16.v3,
      commandMiss: 0,
      pitchMatchup: undefined,
      buntAttempt: 0,
      hothead: { edgeWidth: 2, chance: 0.1 },
    },
  };
  let verified = false;
  for (let seed = 1; seed <= 200 && !verified; seed++) {
    const game = playGame({ ...fixture, seed }, exhibitionPitching, tuning, 7);
    for (let pitch = 0; pitch < 100; pitch++) {
      const current = game.next();
      if (current.done) break;
      const event = current.value.event;
      if (!event.ejection || event.batterId !== batter.id || event.pitch?.countBefore.strikes !== 1)
        continue;
      const next = game.next();
      if (next.done || next.value.event.play?.outcome !== 'strikeout') break;
      expect(next.value.event.batterId).toBe('substitute');
      expect(next.value.event.pitch?.countBefore.strikes).toBe(2);
      expect(next.value.event.play.strikeoutBatterId).toBe(batter.id);
      expect(
        next.value.boxScore.away.batting.find(({ playerId }) => playerId === batter.id),
      ).toMatchObject({ atBats: 1, strikeouts: 1 });
      expect(
        next.value.boxScore.away.batting.find(({ playerId }) => playerId === 'substitute'),
      ).toMatchObject({ atBats: 0, strikeouts: 0 });
      verified = true;
      break;
    }
  }
  expect(verified).toBe(true);
});
